//! The user's own folder (#68): a folder on their Mac with XP's icons and wallpapers (#69).
//! Engine XP never ships, downloads or writes these files; it only reads known file names from
//! the one folder the user picked.
//!
//! Rules (security, reviewed by hamon-cto):
//! - The folder comes only from the native folder picker (the app, not the web view, opens it)
//!   and is saved as a path in `own-folder.json` in the app's config folder. Nothing else.
//! - Only [`known`] names are read: the slot paths in `src/icons/own-folder.json` (kind ->
//!   its folder in the windows-ui-assets collection -> slots, paths from the collection root),
//!   each also without its kind's folder part (the user may pick the root or that folder; the UI
//!   finds out which by probing these same names), plus `<slot>[-16|-24|-32].png|.ico` for icon
//!   slots, plus (#69) for a kind with a `list` of file types (wallpapers): any file of those
//!   types lying DIRECTLY in that kind's folder (`<folder>/<file>`, or `<file>` only when the
//!   pick IS that folder, found like the UI's `detectPickPoint`, [`pick_point`]). A name is
//!   never a path from outside: anything else is refused before the disk is touched.
//! - The resolved file must lie inside the resolved folder: `..` and symlinks that lead out are
//!   refused (links that stay inside are fine). The final open uses `O_NOFOLLOW` (a link swapped
//!   in after the check fails) and `O_NONBLOCK` (a FIFO can't hang the read); then it must be a
//!   regular file no bigger than its kind's cap ([`max_bytes`]).
//! - Only a listing kind's own folder is ever listed ([`list`]), and only names that pass
//!   [`known`] come back; any other missing name is just missing.
//! - The one file outside the folder (#69): the picture the user chose with Display Properties'
//!   Browse... (the native file picker, opened by the app). It stays pending in memory until the
//!   user presses OK/Apply on it ([`OwnFolder::commit_picture`]); only then is its path saved,
//!   next to the folder. The web view can ask for "the chosen (or pending) picture" but never
//!   names a path.

use crate::hermes::HermesError;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// Largest icon file read (XP's .ico files are ~25 KB; slot PNGs are small too).
pub const ICON_MAX_BYTES: u64 = 512 * 1024;

/// Largest wallpaper read (#69), also for the Browse... picture. XP's Bliss.bmp is 1.4 MB
/// (800x600, 24 bit); an uncompressed 24-bit BMP at 4K (3840x2160) is ~24.9 MB, the biggest
/// picture a Mac screen needs. 32 MiB holds that with room and keeps one read bounded.
pub const WALLPAPER_MAX_BYTES: u64 = 32 * 1024 * 1024;

/// At most this many names come back from one listing (the collection has 20 wallpapers).
const LIST_MAX: usize = 500;

/// The mapping, shared with the UI.
const MAPPING_JSON: &str = include_str!("../../../src/icons/own-folder.json");

/// The one kind whose slots also take slot-name files (`folder-16.png`).
const ICONS: &str = "icons";
/// The kind whose files are wallpapers (bigger cap).
const WALLPAPERS: &str = "wallpapers";
/// Sizes a slot-name file may name (`folder-16.png`); none = any size.
const SLOT_SIZES: [&str; 4] = ["", "-16", "-24", "-32"];
const SLOT_TYPES: [&str; 2] = [".png", ".ico"];
/// File types Display Properties' Browse... takes (XP's "Background Files" minus .dib/.htm).
pub const PICTURE_TYPES: [&str; 5] = ["bmp", "gif", "jpg", "jpeg", "png"];

/// One kind of file (icons, wallpapers): its folder in the collection, its slots, and (for a
/// listing kind) the file types any file directly in that folder may have.
#[derive(Deserialize)]
struct Kind {
    folder: String,
    slots: BTreeMap<String, Option<String>>,
    #[serde(default)]
    list: Vec<String>,
}

#[derive(Deserialize)]
struct Mapping {
    kinds: BTreeMap<String, Kind>,
}

/// A slot path as seen from a pick of the kind's own folder: `folder/` taken off the front.
/// None when the path does not lie in that folder (such a path is never read).
fn inside_kind_folder<'a>(folder: &str, path: &'a str) -> Option<&'a str> {
    path.strip_prefix(folder)?
        .strip_prefix('/')
        .filter(|rest| !rest.is_empty())
}

fn mapping() -> &'static Mapping {
    static MAPPING: OnceLock<Mapping> = OnceLock::new();
    MAPPING.get_or_init(|| {
        // The JSON is part of the build; a broken file fails the tests, never a user.
        serde_json::from_str(MAPPING_JSON).unwrap_or(Mapping {
            kinds: BTreeMap::new(),
        })
    })
}

/// Every fixed name that may be read from the folder, with its kind.
fn known_names() -> &'static BTreeMap<String, String> {
    static NAMES: OnceLock<BTreeMap<String, String>> = OnceLock::new();
    NAMES.get_or_init(|| {
        let mut names = BTreeMap::new();
        for (kind, Kind { folder, slots, .. }) in &mapping().kinds {
            for (slot, path) in slots {
                if !is_slot_name(slot) {
                    continue;
                }
                if let Some(path) = path.as_deref().filter(|p| is_safe_relative(p)) {
                    if let Some(short) = inside_kind_folder(folder, path) {
                        names.insert(path.to_string(), kind.clone());
                        names.insert(short.to_string(), kind.clone());
                    }
                }
                if kind == ICONS {
                    for size in SLOT_SIZES {
                        for ext in SLOT_TYPES {
                            names.insert(format!("{slot}{size}{ext}"), kind.clone());
                        }
                    }
                }
            }
        }
        names
    })
}

/// The file type of a plain file name (`Bliss.bmp` -> `bmp`), lowercase.
fn file_type(file: &str) -> Option<String> {
    let (stem, ext) = file.rsplit_once('.')?;
    (!stem.is_empty()).then(|| ext.to_ascii_lowercase())
}

/// The listing kind a name belongs to: a file of one of the kind's types lying directly in the
/// kind's folder (`Wallpapers/Windows XP/Desktop/Ripple.jpg`) or, for a pick of that folder,
/// directly in the pick (`Ripple.jpg`). Never deeper, never another folder.
fn listed_kind(name: &str) -> Option<&'static str> {
    if !is_safe_relative(name) {
        return None;
    }
    mapping().kinds.iter().find_map(|(kind, k)| {
        if k.list.is_empty() {
            return None;
        }
        let file = match name.strip_prefix(k.folder.as_str()) {
            Some(rest) => rest.strip_prefix('/')?,
            None => name,
        };
        let plain = !file.contains('/') && file.len() <= 120;
        let typed = file_type(file).is_some_and(|t| k.list.contains(&t));
        (plain && typed).then_some(kind.as_str())
    })
}

/// Where `root` sits in the collection, like the UI's `detectPickPoint`: `"root"` when a mapped
/// file lies there under its root path, else the first kind whose mapped files lie there
/// without the kind's folder part, else None. Only mapped names are looked at (no listing).
fn pick_point(root: &Path) -> Option<&'static str> {
    let present = |name: &str| root.join(name).symlink_metadata().is_ok();
    let kinds = &mapping().kinds;
    let mapped = |k: &'static Kind| {
        k.slots
            .iter()
            .filter(|(slot, _)| is_slot_name(slot))
            .filter_map(|(_, path)| path.as_deref().filter(|p| is_safe_relative(p)))
    };
    if kinds.values().any(|k| mapped(k).any(present)) {
        return Some("root");
    }
    kinds.iter().find_map(|(kind, k)| {
        mapped(k)
            .filter_map(|p| inside_kind_folder(&k.folder, p))
            .any(present)
            .then_some(kind.as_str())
    })
}

/// A bare listed file (`Ripple.jpg`, no folder part) counts only when the pick IS its kind's
/// folder; in any other pick (the collection root, the icons folder) it is never read.
fn bare_listed_allowed(root: &Path, name: &str) -> bool {
    if name.contains('/') {
        return true;
    }
    match listed_kind(name) {
        Some(kind) => pick_point(root) == Some(kind),
        None => true,
    }
}

/// The kind of a known name (`icons`, `wallpapers`), or None for a name that is never read.
fn kind_of(name: &str) -> Option<&'static str> {
    if !is_safe_relative(name) {
        return None;
    }
    known_names()
        .get(name)
        .map(String::as_str)
        .or_else(|| listed_kind(name))
}

/// Slot names are lowercase words with hyphens (`nav-back`).
fn is_slot_name(slot: &str) -> bool {
    !slot.is_empty()
        && slot.len() <= 40
        && slot
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// A relative path of plain parts: no root, no `..`/`.`, no hidden part (defence in depth; the
/// known list is ours).
fn is_safe_relative(name: &str) -> bool {
    let path = Path::new(name);
    !name.is_empty()
        && name.len() <= 200
        && !name.contains('\\')
        && !name.contains('\0')
        && path.components().all(|c| match c {
            Component::Normal(part) => !part.to_string_lossy().starts_with('.'),
            _ => false,
        })
}

/// True if `name` is one of the known file names.
pub fn known(name: &str) -> bool {
    kind_of(name).is_some()
}

/// The cap for a known name, by its kind: wallpapers [`WALLPAPER_MAX_BYTES`], icons (and
/// anything else) [`ICON_MAX_BYTES`].
pub fn max_bytes(name: &str) -> u64 {
    match kind_of(name) {
        Some(WALLPAPERS) => WALLPAPER_MAX_BYTES,
        _ => ICON_MAX_BYTES,
    }
}

/// Why a known file can't be used. `Missing` is the normal case.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Problem {
    /// Not on the known list (never read).
    NotKnown,
    /// No folder chosen, or it is gone.
    NoFolder,
    Missing,
    /// It resolves outside the folder (`..` or a symlink out).
    Outside,
    /// A folder, FIFO, device, ...: not a regular file.
    NotAFile,
    TooBig,
    /// The system refused (permissions, a link swapped in, ...).
    Unreadable,
}

/// Opens a known file inside `root` for reading, after every check above.
fn open_known(root: &Path, name: &str) -> Result<(File, u64), Problem> {
    if !known(name) {
        return Err(Problem::NotKnown);
    }
    let root = std::fs::canonicalize(root).map_err(|_| Problem::NoFolder)?;
    if !root.is_dir() {
        return Err(Problem::NoFolder);
    }
    if !bare_listed_allowed(&root, name) {
        return Err(Problem::NotKnown);
    }
    let real = match std::fs::canonicalize(root.join(name)) {
        Ok(real) => real,
        Err(e) if e.kind() == ErrorKind::NotFound => return Err(Problem::Missing),
        // e.g. a part of the name is a file (ENOTDIR): missing as far as we care.
        Err(e) if e.raw_os_error() == Some(libc::ENOTDIR) => return Err(Problem::Missing),
        Err(_) => return Err(Problem::Unreadable),
    };
    if !real.starts_with(&root) || real == root {
        return Err(Problem::Outside);
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&real)
        .map_err(|_| Problem::Unreadable)?;
    let meta = file.metadata().map_err(|_| Problem::Unreadable)?;
    if !meta.is_file() {
        return Err(Problem::NotAFile);
    }
    if meta.len() > max_bytes(name) {
        return Err(Problem::TooBig);
    }
    Ok((file, meta.len()))
}

/// The bytes of a known file inside `root` (at most its cap, even if it grows meanwhile).
pub fn read_known(root: &Path, name: &str) -> Result<Vec<u8>, Problem> {
    let (file, len) = open_known(root, name)?;
    read_capped(file, len, max_bytes(name))
}

/// One known name that is present (usable or not); missing names are left out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Found {
    pub name: String,
    /// `None` = usable.
    pub problem: Option<Problem>,
}

/// Which of `names` are present in `root`. Unknown names are left out like missing ones.
pub fn probe(root: &Path, names: &[String]) -> Vec<Found> {
    names
        .iter()
        .filter_map(|name| match open_known(root, name) {
            Ok(_) => Some(Found {
                name: name.clone(),
                problem: None,
            }),
            Err(Problem::Missing | Problem::NotKnown | Problem::NoFolder) => None,
            Err(problem) => Some(Found {
                name: name.clone(),
                problem: Some(problem),
            }),
        })
        .collect()
}

/// The files of a listing kind (wallpapers) lying directly in `dir` inside `root`: `dir` is
/// that kind's folder from the collection root, or `""` for a pick of the kind's folder itself.
/// Any other `dir` lists nothing. Each name is checked like a read ([`open_known`]), so a file
/// that would be refused comes back with its problem; names are sorted, at most [`LIST_MAX`].
pub fn list(root: &Path, dir: &str) -> Vec<Found> {
    let listing = dir.is_empty()
        || mapping()
            .kinds
            .values()
            .any(|k| !k.list.is_empty() && k.folder == dir);
    if !listing || !(dir.is_empty() || is_safe_relative(dir)) {
        return Vec::new();
    }
    let Ok(root_real) = std::fs::canonicalize(root) else {
        return Vec::new();
    };
    // The listed folder itself must lie inside the pick (a linked folder that leads out is
    // never listed).
    let Ok(folder) = std::fs::canonicalize(root_real.join(dir)) else {
        return Vec::new();
    };
    if !folder.starts_with(&root_real) || !folder.is_dir() {
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(&folder) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .map(|file| {
            if dir.is_empty() {
                file
            } else {
                format!("{dir}/{file}")
            }
        })
        .filter(|name| listed_kind(name).is_some())
        .collect();
    names.sort();
    names.truncate(LIST_MAX);
    names
        .into_iter()
        .filter_map(|name| match open_known(&root_real, &name) {
            Ok(_) => Some(Found {
                name,
                problem: None,
            }),
            Err(Problem::Missing | Problem::NotKnown | Problem::NoFolder) => None,
            Err(problem) => Some(Found {
                name,
                problem: Some(problem),
            }),
        })
        .collect()
}

/// The Browse... picture (#69): `path` must be a full path to a regular file of one of the
/// [`PICTURE_TYPES`], no bigger than [`WALLPAPER_MAX_BYTES`]. Opened like a folder file
/// (`O_NOFOLLOW` on the resolved path, `O_NONBLOCK`).
fn open_picture(path: &Path) -> Result<(File, u64), Problem> {
    if !path.is_absolute() {
        return Err(Problem::NotKnown);
    }
    let real = std::fs::canonicalize(path).map_err(|e| match e.kind() {
        ErrorKind::NotFound => Problem::Missing,
        _ => Problem::Unreadable,
    })?;
    let typed = real
        .file_name()
        .and_then(|n| n.to_str())
        .and_then(file_type)
        .is_some_and(|t| PICTURE_TYPES.contains(&t.as_str()));
    if !typed {
        return Err(Problem::NotKnown);
    }
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&real)
        .map_err(|_| Problem::Unreadable)?;
    let meta = file.metadata().map_err(|_| Problem::Unreadable)?;
    if !meta.is_file() {
        return Err(Problem::NotAFile);
    }
    if meta.len() > WALLPAPER_MAX_BYTES {
        return Err(Problem::TooBig);
    }
    Ok((file, meta.len()))
}

/// Reads an opened file to the end, at most `cap` bytes (even if it grows meanwhile).
fn read_capped(file: File, len: u64, cap: u64) -> Result<Vec<u8>, Problem> {
    let mut bytes = Vec::with_capacity(len.min(cap) as usize);
    file.take(cap + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Problem::Unreadable)?;
    if bytes.len() as u64 > cap {
        return Err(Problem::TooBig);
    }
    Ok(bytes)
}

#[derive(Default, Clone, Serialize, Deserialize)]
struct Saved {
    folder: Option<PathBuf>,
    /// The Browse... picture (#69), if the user chose one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    picture: Option<PathBuf>,
}

/// The chosen folder and Browse... picture, saved in `own-folder.json` (paths only), plus the
/// Browse... picture still waiting for OK/Apply (memory only, gone after a restart).
pub struct OwnFolder {
    file: PathBuf,
    saved: Mutex<Saved>,
    pending: Mutex<Option<PathBuf>>,
}

fn file_error(command: &str, message: String) -> HermesError {
    HermesError::File {
        command: command.to_string(),
        message,
    }
}

impl OwnFolder {
    /// Reads the saved choice; a missing or broken file = no folder.
    pub fn load(file: PathBuf) -> Self {
        let saved: Saved = std::fs::read_to_string(&file)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let saved = Saved {
            folder: saved.folder.filter(|p| p.is_absolute()),
            picture: saved.picture.filter(|p| p.is_absolute()),
        };
        Self {
            file,
            saved: Mutex::new(saved),
            pending: Mutex::new(None),
        }
    }

    pub fn get(&self) -> Option<PathBuf> {
        self.lock().folder.clone()
    }

    /// The user picked `folder` (from the folder picker). Must be an existing folder.
    pub fn set(&self, folder: &Path) -> Result<PathBuf, HermesError> {
        let command = "choose folder";
        if !folder.is_absolute() {
            return Err(file_error(
                command,
                format!("{} is not a full path", folder.display()),
            ));
        }
        let real = std::fs::canonicalize(folder)
            .map_err(|e| file_error(command, format!("{}: {e}", folder.display())))?;
        if !real.is_dir() {
            return Err(file_error(
                command,
                format!("{} is not a folder", real.display()),
            ));
        }
        let picture = self.lock().picture.clone();
        self.save(Saved {
            folder: Some(real.clone()),
            picture,
        })?;
        Ok(real)
    }

    /// Reset: back to Engine XP's own look (icons and wallpaper): the folder and the Browse...
    /// picture (saved or pending) are all forgotten.
    pub fn clear(&self) -> Result<(), HermesError> {
        *self.lock_pending() = None;
        self.save(Saved::default())
    }

    /// The Browse... picture's file name, if one is chosen.
    pub fn picture(&self) -> Option<String> {
        let picture = self.lock().picture.clone()?;
        Some(picture.file_name()?.to_string_lossy().into_owned())
    }

    /// The user chose `path` with Browse... (the native file picker): it must be a readable
    /// picture ([`open_picture`]). It is only kept as PENDING (memory): nothing is saved and the
    /// saved picture stays until [`Self::commit_picture`] (OK/Apply). Returns its file name.
    pub fn browse_picture(&self, path: &Path) -> Result<String, HermesError> {
        if let Err(problem) = open_picture(path) {
            return Err(file_error(
                "choose picture",
                format!("{}: {}", path.display(), problem_text(&problem)),
            ));
        }
        *self.lock_pending() = Some(path.to_path_buf());
        Ok(file_name_of(path))
    }

    /// OK/Apply on the pending Browse... picture: checked again, then its path is saved as THE
    /// picture (replacing the old one). Returns its file name.
    pub fn commit_picture(&self) -> Result<String, HermesError> {
        let command = "choose picture";
        let path = self
            .lock_pending()
            .clone()
            .ok_or_else(|| file_error(command, "no picture was chosen with Browse...".into()))?;
        if let Err(problem) = open_picture(&path) {
            return Err(file_error(
                command,
                format!("{}: {}", path.display(), problem_text(&problem)),
            ));
        }
        let folder = self.lock().folder.clone();
        self.save(Saved {
            folder,
            picture: Some(path.clone()),
        })?;
        *self.lock_pending() = None;
        Ok(file_name_of(&path))
    }

    /// Browse... then OK in one step (tests).
    #[cfg(test)]
    fn set_picture(&self, path: &Path) -> Result<String, HermesError> {
        self.browse_picture(path)?;
        self.commit_picture()
    }

    /// The bytes of the saved Browse... picture, or (`pending`) of the one waiting for OK.
    pub fn read_picture(&self, pending: bool) -> Result<Vec<u8>, Problem> {
        let path = if pending {
            self.lock_pending().clone()
        } else {
            self.lock().picture.clone()
        };
        let (file, len) = open_picture(&path.ok_or(Problem::Missing)?)?;
        read_capped(file, len, WALLPAPER_MAX_BYTES)
    }

    /// [`list`] in the chosen folder (nothing without one).
    pub fn list(&self, dir: &str) -> Vec<Found> {
        match self.get() {
            Some(root) => list(&root, dir),
            None => Vec::new(),
        }
    }

    fn save(&self, saved: Saved) -> Result<(), HermesError> {
        let command = "save own folder";
        let text =
            serde_json::to_string_pretty(&saved).map_err(|e| file_error(command, e.to_string()))?;
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|e| file_error(command, format!("{}: {e}", dir.display())))?;
        }
        // Write next to it, then rename: a crash never leaves a half-written file.
        let tmp = self.file.with_extension("json.tmp");
        std::fs::write(&tmp, text + "\n")
            .map_err(|e| file_error(command, format!("{}: {e}", tmp.display())))?;
        std::fs::rename(&tmp, &self.file)
            .map_err(|e| file_error(command, format!("{}: {e}", self.file.display())))?;
        *self.lock() = saved;
        Ok(())
    }

    /// [`probe`] in the chosen folder (nothing found without one).
    pub fn probe(&self, names: &[String]) -> Vec<Found> {
        match self.get() {
            Some(root) => probe(&root, names),
            None => Vec::new(),
        }
    }

    /// [`read_known`] in the chosen folder.
    pub fn read(&self, name: &str) -> Result<Vec<u8>, Problem> {
        let root = self.get().ok_or(Problem::NoFolder)?;
        read_known(&root, name)
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Saved> {
        self.saved.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn lock_pending(&self) -> std::sync::MutexGuard<'_, Option<PathBuf>> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn file_name_of(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Plain words for a problem with a picture, for error messages.
pub fn problem_text(problem: &Problem) -> String {
    match problem {
        Problem::NotKnown => "not a picture type Engine XP reads (.bmp, .gif, .jpg, .png)".into(),
        Problem::NoFolder => "no folder chosen".into(),
        Problem::Missing => "not found".into(),
        Problem::Outside => "leads outside the folder".into(),
        Problem::NotAFile => "not a file".into(),
        Problem::TooBig => format!(
            "too big (more than {} MB)",
            WALLPAPER_MAX_BYTES / (1024 * 1024)
        ),
        Problem::Unreadable => "could not be read".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hermes::test_support::tmp;
    use std::fs;
    use std::os::unix::fs::symlink;

    const FOLDER_ICO: &str = "Icons/Windows XP/ico/shell32.dll/ICON4_1.ico";
    /// The same file as seen from a pick of `Icons/Windows XP`.
    const SHORT_FOLDER_ICO: &str = "ico/shell32.dll/ICON4_1.ico";

    /// A made-up collection: one mapped file, slot files, and things that must be refused.
    fn folder(name: &str) -> (PathBuf, PathBuf) {
        let base = fs::canonicalize(tmp(name)).unwrap();
        let root = base.join("assets");
        fs::create_dir_all(root.join("Icons/Windows XP/ico/shell32.dll")).unwrap();
        fs::write(root.join(FOLDER_ICO), b"made-up ico").unwrap();
        fs::write(root.join("nav-back.png"), b"made-up png").unwrap();
        fs::write(root.join("notes.txt"), b"not known").unwrap();
        let outside = base.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.png"), b"made-up secret").unwrap();
        (root, outside)
    }

    #[test]
    fn the_known_list_is_the_mapping_plus_slot_names() {
        assert!(known(FOLDER_ICO));
        assert!(known("Icons/Windows XP/ico/shell32.dll/ICON282_1.ico"));
        for name in [
            "folder.png",
            "folder-16.ico",
            "nav-back-24.png",
            "go-32.png",
            "views.ico",
        ] {
            assert!(known(name), "{name}");
        }
        for name in [
            "notes.txt",
            "folder-48.png",
            "folder.svg",
            "Folder.png",
            "../folder.png",
            "/folder.png",
            "Icons/Windows XP/ico/shell32.dll/ICON3_1.ico",
            "Icons/Windows XP/ico/shell32.dll/../shell32.dll/ICON4_1.ico",
            "ico/shell32.dll/ICON3_1.ico",
            // Only the kind's own folder part comes off, never another part.
            "Windows XP/ico/shell32.dll/ICON4_1.ico",
            "shell32.dll/ICON4_1.ico",
            "ICON4_1.ico",
            "",
        ] {
            assert!(!known(name), "{name}");
        }
        // Every mapped value is a plain relative path inside its kind's folder, known in both
        // forms (picked at the collection root, or at the kind's folder).
        let mapping: Mapping = serde_json::from_str(MAPPING_JSON).unwrap();
        assert_eq!(
            mapping.kinds.keys().collect::<Vec<_>>(),
            [ICONS, WALLPAPERS]
        );
        assert!(mapping.kinds[ICONS].list.is_empty());
        let icons = &mapping.kinds[ICONS];
        assert_eq!(icons.folder, "Icons/Windows XP");
        assert!(icons.slots.len() >= 21);
        for (slot, file) in &icons.slots {
            assert!(is_slot_name(slot), "{slot}");
            if let Some(file) = file {
                assert!(is_safe_relative(file), "{file}");
                assert!(known(file), "{file}");
                let short = inside_kind_folder(&icons.folder, file).expect(file);
                assert!(known(short), "{short}");
            }
        }
        assert!(known(SHORT_FOLDER_ICO));
    }

    #[test]
    fn only_the_kind_folder_part_comes_off() {
        let folder = "Icons/Windows XP";
        assert_eq!(
            inside_kind_folder(folder, FOLDER_ICO),
            Some("ico/shell32.dll/ICON4_1.ico")
        );
        assert_eq!(inside_kind_folder(folder, "Icons/Windows XPx/a.ico"), None);
        assert_eq!(inside_kind_folder(folder, "Icons/Windows XP/"), None);
        assert_eq!(inside_kind_folder(folder, "Icons/Windows XP"), None);
        assert_eq!(inside_kind_folder(folder, "Wallpapers/a.jpg"), None);
    }

    #[test]
    fn the_icons_folder_can_be_the_pick_and_nothing_above_it_is_read() {
        let (root, _) = folder("own-icons-pick");
        let icons = root.join("Icons/Windows XP");
        // Picked at the icons folder: the short name works, the root form does not exist there.
        assert_eq!(
            read_known(&icons, SHORT_FOLDER_ICO).unwrap(),
            b"made-up ico"
        );
        assert_eq!(read_known(&icons, FOLDER_ICO), Err(Problem::Missing));
        // Slot files are read in the picked folder only, never from the root above it.
        assert_eq!(read_known(&icons, "nav-back.png"), Err(Problem::Missing));
        // A short-name file that is a link up to the collection root is refused.
        fs::create_dir_all(icons.join("ico/shell32.dll")).unwrap();
        fs::remove_file(icons.join(SHORT_FOLDER_ICO)).unwrap();
        symlink(root.join("nav-back.png"), icons.join(SHORT_FOLDER_ICO)).unwrap();
        assert_eq!(read_known(&icons, SHORT_FOLDER_ICO), Err(Problem::Outside));
        // Picked at the root, both the full name and (if someone has it there) the short one.
        fs::create_dir_all(root.join("ico/shell32.dll")).unwrap();
        fs::write(root.join(SHORT_FOLDER_ICO), b"short at root").unwrap();
        assert_eq!(
            read_known(&root, SHORT_FOLDER_ICO).unwrap(),
            b"short at root"
        );
    }

    #[test]
    fn reads_known_files_inside_the_folder() {
        let (root, _) = folder("own-read");
        assert_eq!(read_known(&root, FOLDER_ICO).unwrap(), b"made-up ico");
        assert_eq!(read_known(&root, "nav-back.png").unwrap(), b"made-up png");
        assert_eq!(read_known(&root, "go.png"), Err(Problem::Missing));
        assert_eq!(read_known(&root, "notes.txt"), Err(Problem::NotKnown));
        assert_eq!(
            read_known(&root, "../outside/secret.png"),
            Err(Problem::NotKnown)
        );
        assert_eq!(
            read_known(&root.join("gone"), "go.png"),
            Err(Problem::NoFolder)
        );
    }

    #[test]
    fn symlinks_out_of_the_folder_are_refused_inside_ones_work() {
        let (root, outside) = folder("own-links");
        symlink(outside.join("secret.png"), root.join("folder.png")).unwrap();
        assert_eq!(read_known(&root, "folder.png"), Err(Problem::Outside));
        // A linked folder that leads out.
        fs::remove_dir_all(root.join("Icons")).unwrap();
        fs::create_dir_all(outside.join("Windows XP/ico/shell32.dll")).unwrap();
        fs::write(outside.join("Windows XP/ico/shell32.dll/ICON4_1.ico"), b"x").unwrap();
        symlink(&outside, root.join("Icons")).unwrap();
        assert_eq!(read_known(&root, FOLDER_ICO), Err(Problem::Outside));
        // A link that stays inside the folder.
        symlink(root.join("nav-back.png"), root.join("nav-forward.png")).unwrap();
        assert_eq!(
            read_known(&root, "nav-forward.png").unwrap(),
            b"made-up png"
        );
        // The folder itself reached through a link is fine (resolved first).
        let link = root.parent().unwrap().join("assets-link");
        symlink(&root, &link).unwrap();
        assert_eq!(read_known(&link, "nav-back.png").unwrap(), b"made-up png");
    }

    #[test]
    fn only_regular_files_under_the_cap_are_read() {
        let (root, _) = folder("own-kinds");
        fs::create_dir_all(root.join("views.png")).unwrap();
        assert_eq!(read_known(&root, "views.png"), Err(Problem::NotAFile));
        let fifo = root.join("go.png");
        let c = std::ffi::CString::new(fifo.to_string_lossy().as_bytes()).unwrap();
        // SAFETY: plain mkfifo on a path we own.
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
        // Must not hang on the FIFO.
        assert_eq!(read_known(&root, "go.png"), Err(Problem::NotAFile));
        fs::write(
            root.join("nav-up.png"),
            vec![0u8; ICON_MAX_BYTES as usize + 1],
        )
        .unwrap();
        assert_eq!(read_known(&root, "nav-up.png"), Err(Problem::TooBig));
        fs::write(root.join("nav-up.ico"), vec![7u8; ICON_MAX_BYTES as usize]).unwrap();
        assert_eq!(
            read_known(&root, "nav-up.ico").unwrap().len(),
            ICON_MAX_BYTES as usize
        );
    }

    #[test]
    fn probe_lists_present_names_with_their_problems() {
        let (root, outside) = folder("own-probe");
        symlink(outside.join("secret.png"), root.join("folder.png")).unwrap();
        let names: Vec<String> = [
            FOLDER_ICO,
            "nav-back.png",
            "go.png",
            "folder.png",
            "notes.txt",
        ]
        .map(String::from)
        .to_vec();
        assert_eq!(
            probe(&root, &names),
            [
                Found {
                    name: FOLDER_ICO.into(),
                    problem: None
                },
                Found {
                    name: "nav-back.png".into(),
                    problem: None
                },
                Found {
                    name: "folder.png".into(),
                    problem: Some(Problem::Outside)
                },
            ]
        );
    }

    #[test]
    fn the_choice_is_saved_as_the_folder_path_only() {
        let (root, _) = folder("own-saved");
        let file = root.parent().unwrap().join("cfg/own-folder.json");
        let own = OwnFolder::load(file.clone());
        assert_eq!(own.get(), None);
        assert!(own.probe(&["nav-back.png".into()]).is_empty());
        assert_eq!(own.read("nav-back.png"), Err(Problem::NoFolder));
        assert!(own.set(Path::new("relative")).is_err());
        assert!(own.set(&root.join("nav-back.png")).is_err());
        assert_eq!(own.set(&root).unwrap(), root);
        let saved: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(saved, serde_json::json!({ "folder": root }));
        assert_eq!(OwnFolder::load(file.clone()).get(), Some(root.clone()));
        assert_eq!(own.read("nav-back.png").unwrap(), b"made-up png");
        own.clear().unwrap();
        assert_eq!(OwnFolder::load(file.clone()).get(), None);
        // A broken or relative saved value = no folder.
        fs::write(&file, "{ not json").unwrap();
        assert_eq!(OwnFolder::load(file.clone()).get(), None);
        fs::write(&file, r#"{"folder":"assets"}"#).unwrap();
        assert_eq!(OwnFolder::load(file).get(), None);
        // Nothing was written into the user's folder.
        let mut names: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(names, ["Icons", "nav-back.png", "notes.txt"]);
    }

    const DESKTOP: &str = "Wallpapers/Windows XP/Desktop";

    /// A made-up collection with wallpapers (the bytes are not real pictures; Rust never
    /// decodes them).
    fn wallpapers(name: &str) -> (PathBuf, PathBuf) {
        let (root, outside) = folder(name);
        let desk = root.join(DESKTOP);
        fs::create_dir_all(desk.join("Old")).unwrap();
        fs::write(desk.join("Bliss.bmp"), b"BM made-up").unwrap();
        fs::write(desk.join("Moon flower.jpg"), b"made-up jpg").unwrap();
        fs::write(desk.join("Azul.JPEG"), b"made-up jpeg").unwrap();
        fs::write(desk.join("readme.txt"), b"not a picture").unwrap();
        fs::write(desk.join("Peace.png"), b"png is not a wallpaper type here").unwrap();
        fs::write(desk.join(".hidden.jpg"), b"hidden").unwrap();
        fs::write(desk.join("Old/Deeper.jpg"), b"one level too deep").unwrap();
        fs::write(outside.join("Far.jpg"), b"made-up far").unwrap();
        symlink(outside.join("Far.jpg"), desk.join("Link out.jpg")).unwrap();
        (root, outside)
    }

    #[test]
    fn wallpaper_names_are_files_of_the_listed_types_directly_in_the_folder() {
        for name in [
            "Wallpapers/Windows XP/Desktop/Bliss.bmp",
            "Wallpapers/Windows XP/Desktop/Ripple.jpg",
            "Wallpapers/Windows XP/Desktop/Azul.JPEG",
            "Wallpapers/Windows XP/Desktop/Moon flower.jpg",
            // A pick of the Desktop folder itself.
            "Bliss.bmp",
            "Tulips.jpg",
        ] {
            assert!(known(name), "{name}");
            assert_eq!(max_bytes(name), WALLPAPER_MAX_BYTES, "{name}");
        }
        for name in [
            "Wallpapers/Windows XP/Desktop/Old/Deeper.jpg",
            "Wallpapers/Windows XP/Desktop/readme.txt",
            "Wallpapers/Windows XP/Desktop/Peace.png",
            "Wallpapers/Windows XP/Desktop/.hidden.jpg",
            "Wallpapers/Windows XP/Desktop/../Desktop/Bliss.bmp",
            "Wallpapers/Windows XP/Desktop/",
            "Wallpapers/Windows XP/Bliss.bmp",
            "Wallpapers/Windows XP/Desktopx/Bliss.bmp",
            "Wallpapers/Other/Bliss.bmp",
            "Icons/Windows XP/Bliss.bmp",
            "/Bliss.bmp",
            ".jpg",
            "Bliss",
        ] {
            assert!(!known(name), "{name}");
        }
        // Icons keep their own small cap.
        assert_eq!(max_bytes(FOLDER_ICO), ICON_MAX_BYTES);
        assert_eq!(max_bytes("folder-16.png"), ICON_MAX_BYTES);
        const { assert!(WALLPAPER_MAX_BYTES > 1_440_054) }; // XP's Bliss.bmp
    }

    #[test]
    fn listing_returns_only_wallpapers_directly_in_the_folder() {
        let (root, _) = wallpapers("own-list");
        let names = |found: Vec<Found>| -> Vec<(String, Option<Problem>)> {
            found.into_iter().map(|f| (f.name, f.problem)).collect()
        };
        assert_eq!(
            names(list(&root, DESKTOP)),
            [
                (format!("{DESKTOP}/Azul.JPEG"), None),
                (format!("{DESKTOP}/Bliss.bmp"), None),
                (format!("{DESKTOP}/Link out.jpg"), Some(Problem::Outside)),
                (format!("{DESKTOP}/Moon flower.jpg"), None),
            ]
        );
        // Picked at the Desktop folder: bare names.
        let desk = root.join(DESKTOP);
        assert_eq!(
            names(list(&desk, ""))
                .into_iter()
                .map(|(n, _)| n)
                .collect::<Vec<_>>(),
            ["Azul.JPEG", "Bliss.bmp", "Link out.jpg", "Moon flower.jpg"]
        );
        assert_eq!(read_known(&desk, "Bliss.bmp").unwrap(), b"BM made-up");
        assert_eq!(read_known(&desk, "Link out.jpg"), Err(Problem::Outside));
        // No other folder is ever listed.
        for dir in [
            "Icons/Windows XP",
            "Wallpapers",
            "Wallpapers/Windows XP",
            "Wallpapers/Windows XP/Desktop/Old",
            "../outside",
            "/",
        ] {
            assert!(list(&root, dir).is_empty(), "{dir}");
        }
        // A Desktop folder that is a link leading out is not listed.
        let (root2, outside2) = folder("own-list-link");
        fs::create_dir_all(outside2.join("Desk")).unwrap();
        fs::write(outside2.join("Desk/Bliss.bmp"), b"BM").unwrap();
        fs::create_dir_all(root2.join("Wallpapers/Windows XP")).unwrap();
        symlink(outside2.join("Desk"), root2.join(DESKTOP)).unwrap();
        assert!(list(&root2, DESKTOP).is_empty());
        assert_eq!(
            read_known(&root2, &format!("{DESKTOP}/Bliss.bmp")),
            Err(Problem::Outside)
        );
    }

    #[test]
    fn wallpapers_take_the_bigger_cap() {
        let (root, _) = wallpapers("own-wall-cap");
        let big = vec![1u8; ICON_MAX_BYTES as usize * 3];
        fs::write(root.join(DESKTOP).join("Big.jpg"), &big).unwrap();
        assert_eq!(
            read_known(&root, &format!("{DESKTOP}/Big.jpg"))
                .unwrap()
                .len(),
            big.len()
        );
        let file = File::create(root.join(DESKTOP).join("Huge.bmp")).unwrap();
        file.set_len(WALLPAPER_MAX_BYTES + 1).unwrap();
        assert_eq!(
            read_known(&root, &format!("{DESKTOP}/Huge.bmp")),
            Err(Problem::TooBig)
        );
        let found = list(&root, DESKTOP);
        assert!(found.contains(&Found {
            name: format!("{DESKTOP}/Huge.bmp"),
            problem: Some(Problem::TooBig)
        }));
    }

    #[test]
    fn the_browse_picture_is_saved_as_a_path_and_reset_forgets_it() {
        let (root, outside) = wallpapers("own-picture");
        let file = root.parent().unwrap().join("cfg/own-folder.json");
        let own = OwnFolder::load(file.clone());
        assert_eq!(own.picture(), None);
        assert_eq!(own.read_picture(false), Err(Problem::Missing));
        assert_eq!(own.read_picture(true), Err(Problem::Missing));
        // Not a picture type, not a file, relative: refused, nothing kept or saved.
        assert!(own.browse_picture(&root.join("notes.txt")).is_err());
        assert!(own.browse_picture(&root.join(DESKTOP).join("Old")).is_err());
        assert!(own.browse_picture(Path::new("Far.jpg")).is_err());
        assert!(own.commit_picture().is_err());
        assert!(!file.exists());
        own.set(&root).unwrap();
        let far = outside.join("Far.jpg");
        assert_eq!(own.browse_picture(&far).unwrap(), "Far.jpg");
        assert_eq!(own.commit_picture().unwrap(), "Far.jpg");
        assert_eq!(own.read_picture(false).unwrap(), b"made-up far");
        assert_eq!(own.read_picture(true), Err(Problem::Missing));
        let saved: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(saved, serde_json::json!({ "folder": root, "picture": far }));
        // Kept over a restart and over a new folder pick.
        let again = OwnFolder::load(file.clone());
        assert_eq!(again.picture().as_deref(), Some("Far.jpg"));
        again.set(&root.join(DESKTOP)).unwrap();
        assert_eq!(again.picture().as_deref(), Some("Far.jpg"));
        // A picture swapped for a FIFO later is refused, not hung on.
        fs::remove_file(&far).unwrap();
        let c = std::ffi::CString::new(far.to_string_lossy().as_bytes()).unwrap();
        // SAFETY: plain mkfifo on a path we own.
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
        assert_eq!(again.read_picture(false), Err(Problem::NotAFile));
        // Reset forgets both.
        again.clear().unwrap();
        let after = OwnFolder::load(file);
        assert_eq!((after.get(), after.picture()), (None, None));
    }

    #[test]
    fn a_browse_picture_is_only_saved_on_ok() {
        let (root, outside) = wallpapers("own-picture-pending");
        let file = root.parent().unwrap().join("cfg/own-folder.json");
        let own = OwnFolder::load(file.clone());
        own.set(&root).unwrap();
        let far = outside.join("Far.jpg");
        let beach = outside.join("Beach.jpg");
        fs::write(&beach, b"made-up beach").unwrap();
        own.set_picture(&far).unwrap();
        let before = fs::read_to_string(&file).unwrap();

        // Browse... Beach: pending only. The saved picture and the file stay as they were.
        assert_eq!(own.browse_picture(&beach).unwrap(), "Beach.jpg");
        assert_eq!(own.read_picture(true).unwrap(), b"made-up beach");
        assert_eq!(own.picture().as_deref(), Some("Far.jpg"));
        assert_eq!(own.read_picture(false).unwrap(), b"made-up far");
        assert_eq!(fs::read_to_string(&file).unwrap(), before);

        // Cancel = never committed: after a restart Far is still the picture, nothing pending.
        let again = OwnFolder::load(file.clone());
        assert_eq!(again.picture().as_deref(), Some("Far.jpg"));
        assert_eq!(again.read_picture(true), Err(Problem::Missing));
        assert!(again.commit_picture().is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), before);

        // Browse... Beach then OK: saved, also after a restart.
        again.browse_picture(&beach).unwrap();
        assert_eq!(again.commit_picture().unwrap(), "Beach.jpg");
        assert_eq!(again.read_picture(false).unwrap(), b"made-up beach");
        let restarted = OwnFolder::load(file.clone());
        assert_eq!(restarted.picture().as_deref(), Some("Beach.jpg"));
        assert_eq!(restarted.get().as_deref(), Some(root.as_path()));

        // A pending picture that went away before OK is refused; the saved one stays.
        let gone = outside.join("Gone.jpg");
        fs::write(&gone, b"made-up").unwrap();
        restarted.browse_picture(&gone).unwrap();
        fs::remove_file(&gone).unwrap();
        assert!(restarted.commit_picture().is_err());
        assert_eq!(restarted.picture().as_deref(), Some("Beach.jpg"));
    }

    #[test]
    fn bare_wallpapers_count_only_in_a_pick_of_the_desktop_folder() {
        let (root, _) = wallpapers("own-bare");
        fs::write(root.join("rootpic.jpg"), b"made-up").unwrap();
        fs::write(root.join("Bliss.bmp"), b"BM made-up").unwrap();
        fs::write(root.join("Icons/Windows XP/iconsdir.jpg"), b"made-up").unwrap();
        let desk = root.join(DESKTOP);
        assert_eq!(pick_point(&root), Some("root"));
        assert_eq!(pick_point(&root.join("Icons/Windows XP")), Some(ICONS));
        assert_eq!(pick_point(&desk), Some(WALLPAPERS));
        // The collection root: bare pictures there are never read, even mapped names.
        assert_eq!(read_known(&root, "rootpic.jpg"), Err(Problem::NotKnown));
        assert_eq!(read_known(&root, "Bliss.bmp"), Err(Problem::NotKnown));
        assert!(probe(&root, &["Bliss.bmp".into()]).is_empty());
        assert!(list(&root, "").is_empty());
        // The icons folder: same.
        let icons = root.join("Icons/Windows XP");
        assert_eq!(read_known(&icons, "iconsdir.jpg"), Err(Problem::NotKnown));
        assert!(list(&icons, "").is_empty());
        assert_eq!(
            read_known(&icons, SHORT_FOLDER_ICO).unwrap(),
            b"made-up ico"
        );
        // The Desktop folder itself: bare names work.
        assert_eq!(
            read_known(&desk, "Moon flower.jpg").unwrap(),
            b"made-up jpg"
        );
        // A Desktop folder without Bliss is no known pick: nothing bare is read there.
        fs::remove_file(desk.join("Bliss.bmp")).unwrap();
        assert_eq!(pick_point(&desk), None);
        assert_eq!(read_known(&desk, "Moon flower.jpg"), Err(Problem::NotKnown));
        // From the root, the full name still works.
        assert_eq!(
            read_known(&root, &format!("{DESKTOP}/Moon flower.jpg")).unwrap(),
            b"made-up jpg"
        );
    }
}

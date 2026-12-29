//! The user's own folders (#68, #106): folders on their Mac with icons and wallpapers (#69):
//! a self-made set named after our slots, or a known download (the high-resolution icon pack,
//! the windows-ui-assets collection). Engine XP never ships, downloads or writes these files;
//! it only reads known file names from the folders the user picked (at most one per source,
//! [`Source`]: a new pick of the same source replaces the old one).
//!
//! Rules (security):
//! - A folder comes only from the native folder picker (the app, not the web view, opens it)
//!   and is saved as a path in `own-folder.json` in the app's config folder. Nothing else.
//! - Only [`known`] names are read, from `src/icons/own-folder.json`: the open format's
//!   slot-name files `<slot>[-16|-24|-32|-48].svg|.png|.ico` (`format`; also under an old slot
//!   name in `aliases`, #148); each known download's
//!   table (`packs`, and `kinds` = the collection: kind -> its folder -> slots, paths from the
//!   download's root), each path also without its folder part (the user may pick the root or
//!   that folder; [`pack_point`] / [`pick_point`] find out which by probing these same names);
//!   for a kind with a `list` of file types (the collection's wallpapers, #69) any file of
//!   those types lying DIRECTLY in that kind's folder (`<folder>/<file>`, or `<file>` only when
//!   the pick IS that folder); and (#106) pictures lying directly in the pick's `wallpapers/`
//!   subfolder. A name is never a path from outside: anything else is refused before the disk
//!   is touched. Icons are only ever probed by name; the icon folder is never listed.
//! - The resolved file must lie inside the resolved folder: `..` and symlinks that lead out are
//!   refused (links that stay inside are fine). The final open uses `O_NOFOLLOW` (a link swapped
//!   in after the check fails) and `O_NONBLOCK` (a FIFO can't hang the read); then it must be a
//!   regular file no bigger than its kind's cap ([`max_bytes`]).
//! - Only a listing kind's own folder and the `wallpapers/` subfolder are ever listed
//!   ([`list`]), one level, and only names that pass [`known`] come back; any other missing
//!   name is just missing.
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

/// Largest icon file read, SVG included (#106): XP's .ico files are ~25 KB, the
/// high-resolution pack's 1024 px PNGs reach 855 KB.
pub const ICON_MAX_BYTES: u64 = 1024 * 1024;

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
/// The source of a folder that is no known download: a self-made set (slot-name files and
/// `wallpapers/` only).
pub const OWN: &str = "own";
/// The source id of the windows-ui-assets collection (the mapping's `kinds`).
pub const COLLECTION: &str = "windows-ui-assets";
/// At most this many folders are kept (one per source: own, the pack, the collection).
const FOLDERS_MAX: usize = 3;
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

/// The open format (#106): slot-name file sizes and types, the wallpapers subfolder.
#[derive(Deserialize, Default)]
struct Format {
    sizes: Vec<u32>,
    types: Vec<String>,
    wallpapers: String,
    #[serde(rename = "wallpaperTypes")]
    wallpaper_types: Vec<String>,
}

/// A known icon download (#106): its icons folder and its slot table (paths from its root).
#[derive(Deserialize)]
struct Pack {
    folder: String,
    slots: BTreeMap<String, Option<String>>,
}

#[derive(Deserialize, Default)]
struct Mapping {
    #[serde(default)]
    format: Format,
    #[serde(default)]
    order: Vec<String>,
    #[serde(default)]
    packs: BTreeMap<String, Pack>,
    kinds: BTreeMap<String, Kind>,
    /// Old icon slot names (#148: `clippy` -> `assistant`): their slot-name files are read too.
    #[serde(default)]
    aliases: BTreeMap<String, String>,
}

/// The icon slot names whose slot-name files may be read: every icons slot, plus each old name
/// (alias) that points to one of them.
fn icon_slot_names() -> impl Iterator<Item = &'static str> {
    let mapping = mapping();
    let slots = mapping.kinds.get(ICONS).map(|icons| &icons.slots);
    let own = slots.into_iter().flat_map(|s| s.keys().map(String::as_str));
    let aliases = mapping
        .aliases
        .iter()
        .filter(move |(_, slot)| slots.is_some_and(|s| s.contains_key(slot.as_str())))
        .map(|(old, _)| old.as_str());
    own.chain(aliases).filter(|slot| is_slot_name(slot))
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
        serde_json::from_str(MAPPING_JSON).unwrap_or_default()
    })
}

/// A pack's mapped paths (plain, safe, slot names only).
fn pack_paths(pack: &'static Pack) -> impl Iterator<Item = &'static str> {
    pack.slots
        .iter()
        .filter(|(slot, _)| is_slot_name(slot))
        .filter_map(|(_, path)| path.as_deref().filter(|p| is_safe_relative(p)))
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
            }
        }
        // Slot-name files (#106) for the icon slots and their old names (#148).
        let format = &mapping().format;
        for slot in icon_slot_names() {
            let sizes = std::iter::once(String::new())
                .chain(format.sizes.iter().map(|size| format!("-{size}")));
            for size in sizes {
                for ext in &format.types {
                    names.insert(format!("{slot}{size}.{ext}"), ICONS.to_string());
                }
            }
        }
        // The known downloads' tables (#106): icons, full and as seen from their icons folder.
        for pack in mapping().packs.values() {
            for path in pack_paths(pack) {
                if let Some(short) = inside_kind_folder(&pack.folder, path) {
                    names.insert(path.to_string(), ICONS.to_string());
                    names.insert(short.to_string(), ICONS.to_string());
                }
            }
        }
        names
    })
}

/// A picture lying directly in the pick's `wallpapers/` subfolder (#106), any pick.
fn own_wallpaper(name: &str) -> bool {
    let format = &mapping().format;
    if format.wallpapers.is_empty() {
        return false;
    }
    name.strip_prefix(format.wallpapers.as_str())
        .and_then(|rest| rest.strip_prefix('/'))
        .is_some_and(|file| {
            !file.contains('/')
                && file.len() <= 120
                && file_type(file).is_some_and(|t| format.wallpaper_types.contains(&t))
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
    if own_wallpaper(name) {
        return Some(WALLPAPERS);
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

/// How many of a pack's own file names must be present before a folder counts as that pack:
/// a self-made set holding one or two pack files copied without renaming (`Back.png`) stays
/// an own set (#106 QA).
pub const PACK_MIN_NAMES: usize = 3;

/// Where `root` sits in a known icon pack (#106): `(pack id, "root")` when at least
/// [`PACK_MIN_NAMES`] mapped files lie there under their root path, `(pack id, "icons")` when
/// that many lie there without the pack's icons folder part. Only mapped names are looked at
/// (no listing).
fn pack_point(root: &Path) -> Option<(&'static str, &'static str)> {
    let present = |name: &&str| root.join(name).symlink_metadata().is_ok();
    mapping().packs.iter().find_map(|(id, pack)| {
        if pack_paths(pack).filter(present).count() >= PACK_MIN_NAMES {
            return Some((id.as_str(), "root"));
        }
        let found = pack_paths(pack)
            .filter_map(|p| inside_kind_folder(&pack.folder, p))
            // `Desktop.png` would find a self-made `desktop.png` on the Mac's case-insensitive
            // disk: such names never tell a pack apart from an own set.
            .filter(|short| !like_slot_file(short))
            .filter(present)
            .count();
        (found >= PACK_MIN_NAMES).then_some((id.as_str(), ICONS))
    })
}

/// True if `name`, ignoring case, is a slot-name file (`Desktop.png` ~ `desktop.png`).
fn like_slot_file(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    let stem = lower
        .rsplit_once('.')
        .map_or(lower.as_str(), |(stem, _)| stem);
    icon_slot_names().any(|slot| slot == stem)
}

/// One picked folder: which source it is (found by probing known names) and where the pick
/// sits in it (`root`, or a kind's folder: `icons`, `wallpapers`; none for an own set).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Folder {
    pub source: String,
    pub path: PathBuf,
    pub at: Option<String>,
}

/// The source of a folder: a known pack, the collection, or an own set.
fn detect(root: &Path) -> (&'static str, Option<&'static str>) {
    if let Some((id, at)) = pack_point(root) {
        return (id, Some(at));
    }
    match pick_point(root) {
        Some(at) => (COLLECTION, Some(at)),
        None => (OWN, None),
    }
}

/// Sort rank of a source: own first, then the mapping's `order`.
fn source_rank(source: &str) -> usize {
    if source == OWN {
        return 0;
    }
    let order = &mapping().order;
    order
        .iter()
        .position(|s| s == source)
        .map_or(order.len() + 1, |i| i + 1)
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
    let own_dir = &mapping().format.wallpapers;
    let listing = dir.is_empty()
        || (!own_dir.is_empty() && dir == own_dir)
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
    /// The picked folders (#106), at most one per source.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    folders: Vec<PathBuf>,
    /// The one folder of #68/#69 (read only: an older save becomes `folders`).
    #[serde(default, skip_serializing)]
    folder: Option<PathBuf>,
    /// The Browse... picture (#69), if the user chose one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    picture: Option<PathBuf>,
}

/// The chosen folders and Browse... picture, saved in `own-folder.json` (paths only), plus
/// the Browse... picture still waiting for OK/Apply (memory only, gone after a restart).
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
        let mut folders: Vec<PathBuf> = if saved.folders.is_empty() {
            saved.folder.into_iter().collect()
        } else {
            saved.folders
        };
        folders.retain(|p| p.is_absolute());
        folders.truncate(FOLDERS_MAX);
        let saved = Saved {
            folders,
            folder: None,
            picture: saved.picture.filter(|p| p.is_absolute()),
        };
        Self {
            file,
            saved: Mutex::new(saved),
            pending: Mutex::new(None),
        }
    }

    /// The picked folders with their sources, own set first, then the mapping's `order`. If
    /// two saved folders turn out to be the same source, the later pick wins.
    pub fn folders(&self) -> Vec<Folder> {
        let paths = self.lock().folders.clone();
        let mut folders: Vec<Folder> = Vec::new();
        for path in paths {
            let (source, at) = detect(&path);
            folders.retain(|f| f.source != source);
            folders.push(Folder {
                source: source.to_string(),
                path,
                at: at.map(str::to_string),
            });
        }
        folders.sort_by_key(|f| source_rank(&f.source));
        folders
    }

    /// The folder picked for `source`, if any.
    fn root_of(&self, source: &str) -> Option<PathBuf> {
        self.folders()
            .into_iter()
            .find(|f| f.source == source)
            .map(|f| f.path)
    }

    /// The most recently picked folder (the picker opens there).
    pub fn last(&self) -> Option<PathBuf> {
        self.lock().folders.last().cloned()
    }

    /// The user picked `folder` (from the folder picker). Must be an existing folder. It
    /// replaces the folder of the same source (and the same folder picked again); the others
    /// stay. Returns the folders now in use.
    pub fn set(&self, folder: &Path) -> Result<Vec<Folder>, HermesError> {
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
        let (source, _) = detect(&real);
        let mut folders: Vec<PathBuf> = self
            .folders()
            .into_iter()
            .filter(|f| f.source != source && f.path != real)
            .map(|f| f.path)
            .collect();
        folders.push(real);
        let picture = self.lock().picture.clone();
        self.save(Saved {
            folders,
            folder: None,
            picture,
        })?;
        Ok(self.folders())
    }

    /// Remove: forget the folder of `source` only; the other folders and the Browse... picture
    /// stay. Nothing to forget is fine. Returns the folders now in use.
    pub fn remove(&self, source: &str) -> Result<Vec<Folder>, HermesError> {
        let folders: Vec<PathBuf> = self
            .folders()
            .into_iter()
            .filter(|f| f.source != source)
            .map(|f| f.path)
            .collect();
        let picture = self.lock().picture.clone();
        self.save(Saved {
            folders,
            folder: None,
            picture,
        })?;
        Ok(self.folders())
    }

    /// Reset: back to Engine XP's own look (icons and wallpaper): every folder and the
    /// Browse... picture (saved or pending) are all forgotten.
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
        let folders = self.lock().folders.clone();
        self.save(Saved {
            folders,
            folder: None,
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

    /// [`list`] in the folder of `source` (nothing without one).
    pub fn list(&self, source: &str, dir: &str) -> Vec<Found> {
        match self.root_of(source) {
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

    /// [`probe`] in the folder of `source` (nothing found without one).
    pub fn probe(&self, source: &str, names: &[String]) -> Vec<Found> {
        match self.root_of(source) {
            Some(root) => probe(&root, names),
            None => Vec::new(),
        }
    }

    /// [`read_known`] in the folder of `source`.
    pub fn read(&self, source: &str, name: &str) -> Result<Vec<u8>, Problem> {
        let root = self.root_of(source).ok_or(Problem::NoFolder)?;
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
    use crate::hermes::test_support::{canonical_tmp, TmpDir};
    use std::fs;
    use std::os::unix::fs::symlink;

    const FOLDER_ICO: &str = "Icons/Windows XP/ico/shell32.dll/ICON4_1.ico";
    /// The same file as seen from a pick of `Icons/Windows XP`.
    const SHORT_FOLDER_ICO: &str = "ico/shell32.dll/ICON4_1.ico";

    /// A made-up collection: one mapped file, slot files, and things that must be refused.
    fn folder(name: &str) -> (TmpDir, PathBuf, PathBuf) {
        let base = canonical_tmp(name);
        let root = base.join("assets");
        fs::create_dir_all(root.join("Icons/Windows XP/ico/shell32.dll")).unwrap();
        fs::write(root.join(FOLDER_ICO), b"made-up ico").unwrap();
        fs::write(root.join("nav-back.png"), b"made-up png").unwrap();
        fs::write(root.join("notes.txt"), b"not known").unwrap();
        let outside = base.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.png"), b"made-up secret").unwrap();
        (base, root, outside)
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
            // #106: 48 px and SVG.
            "folder-48.png",
            "folder.svg",
            "nav-refresh-48.svg",
            "chats-16.svg",
        ] {
            assert!(known(name), "{name}");
            assert_eq!(max_bytes(name), ICON_MAX_BYTES, "{name}");
        }
        for name in [
            "notes.txt",
            "folder-64.png",
            "folder-48.gif",
            "folder.svgz",
            "Folder.png",
            "made-up.svg",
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
    fn old_slot_names_are_read_as_their_slot() {
        // #148: a folder made for Clippy still works; the aliases point to icon slots.
        let mapping: Mapping = serde_json::from_str(MAPPING_JSON).unwrap();
        assert_eq!(
            mapping.aliases.get("clippy").map(String::as_str),
            Some("assistant")
        );
        assert_eq!(
            mapping.aliases.get("clippy-figure").map(String::as_str),
            Some("assistant-figure")
        );
        for slot in mapping.aliases.values() {
            assert!(mapping.kinds[ICONS].slots.contains_key(slot), "{slot}");
        }
        // The old names are no slots of their own.
        assert!(!mapping.kinds[ICONS].slots.contains_key("clippy"));
        for name in [
            "clippy.png",
            "clippy-16.ico",
            "clippy-32.svg",
            "clippy-figure.png",
            "clippy-figure-48.png",
            "assistant.png",
            "assistant-figure.svg",
            "assistant-figure-announcing-32.png",
        ] {
            assert!(known(name), "{name}");
            assert_eq!(max_bytes(name), ICON_MAX_BYTES, "{name}");
        }
        for name in [
            "clippy-64.png",
            "Clippy.png",
            "clippy.gif",
            "clippy-announcing.png",
        ] {
            assert!(!known(name), "{name}");
        }
        // Read from a folder like any slot file.
        let (_dir, root, _) = folder("aliases");
        fs::write(root.join("clippy.png"), b"made-up png").unwrap();
        assert_eq!(read_known(&root, "clippy.png").unwrap(), b"made-up png");
        // An old-name file counts as a slot-name file (case ignored), so pack probing skips it
        // and it never makes a folder look like a pack.
        assert!(like_slot_file("Clippy.png"));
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
        let (_dir, root, _) = folder("own-icons-pick");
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
        let (_dir, root, _) = folder("own-read");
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
        let (_dir, root, outside) = folder("own-links");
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
        let (_dir, root, _) = folder("own-kinds");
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
        let (_dir, root, outside) = folder("own-probe");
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
        let (_dir, root, _) = folder("own-saved");
        let file = root.parent().unwrap().join("cfg/own-folder.json");
        let own = OwnFolder::load(file.clone());
        assert_eq!(own.folders(), []);
        assert!(own.probe(COLLECTION, &["nav-back.png".into()]).is_empty());
        assert_eq!(own.read(COLLECTION, "nav-back.png"), Err(Problem::NoFolder));
        assert!(own.set(Path::new("relative")).is_err());
        assert!(own.set(&root.join("nav-back.png")).is_err());
        let collection = Folder {
            source: COLLECTION.into(),
            path: root.clone(),
            at: Some("root".into()),
        };
        assert_eq!(own.set(&root).unwrap(), std::slice::from_ref(&collection));
        let saved: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(saved, serde_json::json!({ "folders": [root] }));
        assert_eq!(OwnFolder::load(file.clone()).folders(), [collection]);
        assert_eq!(
            own.read(COLLECTION, "nav-back.png").unwrap(),
            b"made-up png"
        );
        // Another source's name finds nothing.
        assert_eq!(own.read(OWN, "nav-back.png"), Err(Problem::NoFolder));
        own.clear().unwrap();
        assert_eq!(OwnFolder::load(file.clone()).folders(), []);
        // A broken or relative saved value = no folder.
        fs::write(&file, "{ not json").unwrap();
        assert_eq!(OwnFolder::load(file.clone()).folders(), []);
        fs::write(&file, r#"{"folders":["assets"]}"#).unwrap();
        assert_eq!(OwnFolder::load(file.clone()).folders(), []);
        // The one folder saved by #68/#69 still loads.
        fs::write(
            &file,
            serde_json::json!({ "folder": root }).to_string().as_bytes(),
        )
        .unwrap();
        assert_eq!(OwnFolder::load(file).folders().len(), 1);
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
    fn wallpapers(name: &str) -> (TmpDir, PathBuf, PathBuf) {
        let (dir, root, outside) = folder(name);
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
        (dir, root, outside)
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
        let (_dir, root, _) = wallpapers("own-list");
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
        let (_dir, root2, outside2) = folder("own-list-link");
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
        let (_dir, root, _) = wallpapers("own-wall-cap");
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
        let (_dir, root, outside) = wallpapers("own-picture");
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
        assert_eq!(
            saved,
            serde_json::json!({ "folders": [root], "picture": far })
        );
        // Kept over a restart and over a new folder pick.
        let again = OwnFolder::load(file.clone());
        assert_eq!(again.picture().as_deref(), Some("Far.jpg"));
        // The Desktop folder is the collection again: it replaces the root pick.
        let folders = again.set(&root.join(DESKTOP)).unwrap();
        assert_eq!(folders.len(), 1);
        assert_eq!(folders[0].at.as_deref(), Some(WALLPAPERS));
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
        assert_eq!((after.folders(), after.picture()), (vec![], None));
    }

    #[test]
    fn a_browse_picture_is_only_saved_on_ok() {
        let (_dir, root, outside) = wallpapers("own-picture-pending");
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
        assert_eq!(restarted.last().as_deref(), Some(root.as_path()));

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
        let (_dir, root, _) = wallpapers("own-bare");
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

    const PACK: &str = "marchmountain";
    const PACK_BACK: &str = "Windows XP Icons/Back.png";

    /// A made-up icon pack laid out like the high-resolution pack (names only, made-up bytes),
    /// in a folder whose path has spaces.
    fn pack(name: &str) -> (TmpDir, PathBuf) {
        let base = canonical_tmp(name);
        let root = base.join("Windows XP High Resolution Icon Pack");
        fs::create_dir_all(root.join("Windows XP Icons")).unwrap();
        fs::create_dir_all(root.join("Whistler Icons")).unwrap();
        fs::write(root.join(PACK_BACK), b"made-up back").unwrap();
        fs::write(
            root.join("Windows XP Icons/Folder Closed.png"),
            b"made-up folder",
        )
        .unwrap();
        fs::write(root.join("Windows XP Icons/Up.png"), b"made-up up").unwrap();
        fs::write(
            root.join("Windows XP Icons/Task Manager.png"),
            b"never read",
        )
        .unwrap();
        fs::write(
            root.join("Whistler Icons/Whistler - Back.png"),
            b"never read",
        )
        .unwrap();
        (base, root)
    }

    #[test]
    fn the_pack_table_is_known_from_its_root_and_its_icons_folder() {
        let mapping: Mapping = serde_json::from_str(MAPPING_JSON).unwrap();
        assert_eq!(mapping.order, [PACK, COLLECTION]);
        let table = &mapping.packs[PACK];
        assert_eq!(table.folder, "Windows XP Icons");
        // The pack's slots are the icon slots (none extra), each a plain path in its folder.
        let slots: Vec<_> = mapping.kinds[ICONS].slots.keys().collect();
        assert_eq!(table.slots.keys().collect::<Vec<_>>(), slots);
        for path in table.slots.values().flatten() {
            assert!(is_safe_relative(path), "{path}");
            assert!(known(path), "{path}");
            let short = inside_kind_folder(&table.folder, path).expect(path);
            assert!(known(short), "{short}");
            assert_eq!(max_bytes(path), ICON_MAX_BYTES);
        }
        assert_eq!(
            table.slots["chats"].as_deref(),
            Some("Windows XP Icons/MSN Messenger.png")
        );
        assert_eq!(
            table.slots["board"].as_deref(),
            Some("Windows XP Icons/Checklist.png")
        );
        // Kept free for later windows; the Windows flag stays ours.
        for name in [
            "Windows XP Icons/Task Manager.png",
            "Windows XP Icons/Scheduled Tasks.png",
            "Windows XP Icons/Windows Update.png",
            "Task Manager.png",
            "Whistler Icons/Whistler - Back.png",
            "Icon Pack.png",
        ] {
            assert!(!known(name), "{name}");
        }
        assert_eq!(table.slots["start"], None);
    }

    #[test]
    fn a_pack_is_found_at_its_root_or_icons_folder_never_from_slot_files() {
        let (_pack, root) = pack("own-pack-find");
        assert_eq!(pack_point(&root), Some((PACK, "root")));
        assert_eq!(detect(&root), (PACK, Some("root")));
        let icons = root.join("Windows XP Icons");
        assert_eq!(detect(&icons), (PACK, Some(ICONS)));
        assert_eq!(read_known(&root, PACK_BACK).unwrap(), b"made-up back");
        assert_eq!(read_known(&icons, "Back.png").unwrap(), b"made-up back");
        assert_eq!(
            read_known(&icons, "Task Manager.png"),
            Err(Problem::NotKnown)
        );
        // A self-made set whose slot files look like pack names on a case-insensitive disk
        // (`desktop.png` ~ `Desktop.png`) is an own set, not the pack.
        let base = canonical_tmp("own-pack-flat");
        let flat = base.join("My icons");
        fs::create_dir_all(&flat).unwrap();
        for name in [
            "Desktop.png",
            "Notepad.png",
            "Go.png",
            "Power.png",
            "desktop.png",
        ] {
            fs::write(flat.join(name), b"made-up").unwrap();
        }
        assert_eq!(detect(&flat), (OWN, None));
        // A self-made set with a few pack files copied in unrenamed (QA): fewer than
        // PACK_MIN_NAMES distinctive pack names = still an own set.
        let copied = base.join("My copied icons");
        fs::create_dir_all(copied.join("Windows XP Icons")).unwrap();
        fs::write(copied.join("folder.png"), b"made-up").unwrap();
        fs::write(copied.join("Back.png"), b"made-up").unwrap();
        assert_eq!(detect(&copied), (OWN, None));
        fs::write(copied.join("Forward.png"), b"made-up").unwrap();
        fs::write(copied.join(PACK_BACK), b"made-up").unwrap();
        assert_eq!(PACK_MIN_NAMES, 3);
        assert_eq!(detect(&copied), (OWN, None));
        // The third distinctive name makes it the pack.
        fs::write(copied.join("Up.png"), b"made-up").unwrap();
        assert_eq!(detect(&copied), (PACK, Some(ICONS)));
        // The collection is still the collection.
        let (_dir, collection, _) = folder("own-pack-coll");
        assert_eq!(detect(&collection), (COLLECTION, Some("root")));
    }

    #[test]
    fn one_folder_per_source_a_new_pick_of_the_same_source_replaces_it() {
        let (_pack, packed) = pack("own-multi-pack");
        let (_dir, collection, _) = folder("own-multi-coll");
        let base = canonical_tmp("own-multi-flat");
        let flat = base.join("My own set");
        fs::create_dir_all(&flat).unwrap();
        fs::write(flat.join("folder-16.svg"), b"<svg/>").unwrap();
        let file = base.join("cfg/own-folder.json");
        let own = OwnFolder::load(file.clone());

        own.set(&collection).unwrap();
        own.set(&packed).unwrap();
        let folders = own.set(&flat).unwrap();
        let sources: Vec<_> = folders.iter().map(|f| f.source.as_str()).collect();
        // Own set first, then the mapping's order.
        assert_eq!(sources, [OWN, PACK, COLLECTION]);
        assert_eq!(own.read(OWN, "folder-16.svg").unwrap(), b"<svg/>");
        assert_eq!(own.read(PACK, PACK_BACK).unwrap(), b"made-up back");
        assert_eq!(own.read(COLLECTION, FOLDER_ICO).unwrap(), b"made-up ico");
        // Each source reads only its own folder.
        assert_eq!(own.read(OWN, PACK_BACK), Err(Problem::Missing));

        // The pack's icons folder is the same source: it replaces the pack root.
        let folders = own.set(&packed.join("Windows XP Icons")).unwrap();
        assert_eq!(folders.len(), 3);
        let pack_folder = folders.iter().find(|f| f.source == PACK).unwrap();
        assert_eq!(pack_folder.at.as_deref(), Some(ICONS));
        assert_eq!(own.read(PACK, "Back.png").unwrap(), b"made-up back");
        // Kept over a restart.
        assert_eq!(OwnFolder::load(file.clone()).folders(), folders);

        // Remove forgets only that source (also after a restart); the picture stays.
        let picture = base.join("Hill.jpg");
        fs::write(&picture, b"made-up jpg").unwrap();
        own.set_picture(&picture).unwrap();
        let left = own.remove(PACK).unwrap();
        let sources: Vec<_> = left.iter().map(|f| f.source.as_str()).collect();
        assert_eq!(sources, [OWN, COLLECTION]);
        assert_eq!(own.read(PACK, "Back.png"), Err(Problem::NoFolder));
        assert_eq!(own.read(OWN, "folder-16.svg").unwrap(), b"<svg/>");
        let reloaded = OwnFolder::load(file.clone());
        assert_eq!(reloaded.folders(), left);
        assert_eq!(reloaded.picture().as_deref(), Some("Hill.jpg"));
        // Removing a source with no folder changes nothing.
        assert_eq!(own.remove(PACK).unwrap(), left);

        // Reset forgets all of them.
        own.clear().unwrap();
        assert_eq!(OwnFolder::load(file).folders(), []);
    }

    #[test]
    fn the_wallpapers_subfolder_lists_pictures_only_one_level_inside_the_pick() {
        let base = canonical_tmp("own-wall-sub");
        let root = base.join("My own set");
        let walls = root.join("wallpapers");
        fs::create_dir_all(walls.join("Older ones")).unwrap();
        fs::write(walls.join("Green hill.jpg"), b"made-up jpg").unwrap();
        fs::write(walls.join("Sky.PNG"), b"made-up png").unwrap();
        fs::write(walls.join("Old.bmp"), b"BM made-up").unwrap();
        fs::write(walls.join("Tiny.jpeg"), b"made-up jpeg").unwrap();
        fs::write(walls.join("Moving.gif"), b"gif is not listed").unwrap();
        fs::write(walls.join("notes.txt"), b"not a picture").unwrap();
        fs::write(walls.join(".hidden.jpg"), b"hidden").unwrap();
        fs::write(walls.join("Older ones/Deep.jpg"), b"too deep").unwrap();
        fs::write(
            root.join("Top level.jpg"),
            b"top-level pictures are no wallpapers",
        )
        .unwrap();
        let outside = base.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("Far.jpg"), b"made-up far").unwrap();
        symlink(outside.join("Far.jpg"), walls.join("Link out.jpg")).unwrap();

        let names = |found: Vec<Found>| -> Vec<(String, Option<Problem>)> {
            found.into_iter().map(|f| (f.name, f.problem)).collect()
        };
        assert_eq!(
            names(list(&root, "wallpapers")),
            [
                ("wallpapers/Green hill.jpg".to_string(), None),
                (
                    "wallpapers/Link out.jpg".to_string(),
                    Some(Problem::Outside)
                ),
                ("wallpapers/Old.bmp".to_string(), None),
                ("wallpapers/Sky.PNG".to_string(), None),
                ("wallpapers/Tiny.jpeg".to_string(), None),
            ]
        );
        assert_eq!(
            read_known(&root, "wallpapers/Green hill.jpg").unwrap(),
            b"made-up jpg"
        );
        assert_eq!(max_bytes("wallpapers/Old.bmp"), WALLPAPER_MAX_BYTES);
        for name in [
            "Top level.jpg",
            "wallpapers/Older ones/Deep.jpg",
            "wallpapers/Moving.gif",
            "wallpapers/notes.txt",
            "wallpapers/.hidden.jpg",
            "wallpapers/../Top level.jpg",
        ] {
            assert_eq!(read_known(&root, name), Err(Problem::NotKnown), "{name}");
        }
        assert!(list(&root, "wallpapers/Older ones").is_empty());
        // A wallpapers folder that is a link leading out is never listed.
        fs::remove_dir_all(&walls).unwrap();
        symlink(&outside, &walls).unwrap();
        assert!(list(&root, "wallpapers").is_empty());
        assert_eq!(
            read_known(&root, "wallpapers/Far.jpg"),
            Err(Problem::Outside)
        );
    }

    #[test]
    fn icons_up_to_one_megabyte_svg_too() {
        let base = canonical_tmp("own-icon-cap");
        let root = base.join("cap set");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("folder.svg"), vec![b' '; ICON_MAX_BYTES as usize]).unwrap();
        assert_eq!(
            read_known(&root, "folder.svg").unwrap().len(),
            ICON_MAX_BYTES as usize
        );
        fs::write(root.join("go.svg"), vec![b' '; ICON_MAX_BYTES as usize + 1]).unwrap();
        assert_eq!(read_known(&root, "go.svg"), Err(Problem::TooBig));
        const { assert!(ICON_MAX_BYTES >= 855_069) }; // the pack's largest file
    }
}

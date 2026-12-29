//! The user's own folder (#68): a folder on their Mac with XP's icons (later also wallpaper and
//! fonts, #69). Engine XP never ships, downloads or writes these files; it only reads a fixed
//! list of known file names from the one folder the user picked.
//!
//! Rules (security, reviewed by hamon-cto):
//! - The folder comes only from the native folder picker (the app, not the web view, opens it)
//!   and is saved as a path in `own-folder.json` in the app's config folder. Nothing else.
//! - Only [`known`] names are read: the slot paths in `src/icons/own-folder.json` (kind ->
//!   its folder in the windows-ui-assets collection -> slots, paths from the collection root),
//!   each also without its kind's folder part (the user may pick the root or that folder; the UI
//!   finds out which by probing these same names), plus `<slot>[-16|-24|-32].png|.ico` for icon
//!   slots. A name is never a path from outside: anything else is refused before the disk is
//!   touched.
//! - The resolved file must lie inside the resolved folder: `..` and symlinks that lead out are
//!   refused (links that stay inside are fine). The final open uses `O_NOFOLLOW` (a link swapped
//!   in after the check fails) and `O_NONBLOCK` (a FIFO can't hang the read); then it must be a
//!   regular file no bigger than its cap.
//! - Nothing is listed: a missing name is just missing.

use crate::hermes::HermesError;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// Largest icon file read (XP's .ico files are ~25 KB; slot PNGs are small too).
pub const ICON_MAX_BYTES: u64 = 512 * 1024;

/// The mapping, shared with the UI.
const MAPPING_JSON: &str = include_str!("../../../src/icons/own-folder.json");

/// The one kind whose slots also take slot-name files (`folder-16.png`).
const ICONS: &str = "icons";
/// Sizes a slot-name file may name (`folder-16.png`); none = any size.
const SLOT_SIZES: [&str; 4] = ["", "-16", "-24", "-32"];
const SLOT_TYPES: [&str; 2] = [".png", ".ico"];

/// One kind of file (icons now; wallpapers in #69): its folder in the collection and its slots.
#[derive(Deserialize)]
struct Kind {
    folder: String,
    slots: BTreeMap<String, Option<String>>,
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

/// Every name that may be read from the folder.
fn known_names() -> &'static BTreeSet<String> {
    static NAMES: OnceLock<BTreeSet<String>> = OnceLock::new();
    NAMES.get_or_init(|| {
        // The JSON is part of the build; a broken file fails the tests, never a user.
        let mapping: Mapping = serde_json::from_str(MAPPING_JSON).unwrap_or(Mapping {
            kinds: BTreeMap::new(),
        });
        let mut names = BTreeSet::new();
        for (kind, Kind { folder, slots }) in &mapping.kinds {
            for (slot, path) in slots {
                if !is_slot_name(slot) {
                    continue;
                }
                if let Some(path) = path.as_deref().filter(|p| is_safe_relative(p)) {
                    if let Some(short) = inside_kind_folder(folder, path) {
                        names.insert(path.to_string());
                        names.insert(short.to_string());
                    }
                }
                if kind == ICONS {
                    for size in SLOT_SIZES {
                        for ext in SLOT_TYPES {
                            names.insert(format!("{slot}{size}{ext}"));
                        }
                    }
                }
            }
        }
        names
    })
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
    known_names().contains(name) && is_safe_relative(name)
}

/// The cap for a known name.
pub fn max_bytes(_name: &str) -> u64 {
    ICON_MAX_BYTES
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
    let cap = max_bytes(name);
    let mut bytes = Vec::with_capacity(len.min(cap) as usize);
    file.take(cap + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Problem::Unreadable)?;
    if bytes.len() as u64 > cap {
        return Err(Problem::TooBig);
    }
    Ok(bytes)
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

#[derive(Default, Serialize, Deserialize)]
struct Saved {
    folder: Option<PathBuf>,
}

/// The chosen folder, saved in `own-folder.json` (the path only).
pub struct OwnFolder {
    file: PathBuf,
    folder: Mutex<Option<PathBuf>>,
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
        let folder = saved.folder.filter(|p| p.is_absolute());
        Self {
            file,
            folder: Mutex::new(folder),
        }
    }

    pub fn get(&self) -> Option<PathBuf> {
        self.lock().clone()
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
        self.save(Some(real.clone()))?;
        Ok(real)
    }

    /// Reset: back to Engine XP's own icons.
    pub fn clear(&self) -> Result<(), HermesError> {
        self.save(None)
    }

    fn save(&self, folder: Option<PathBuf>) -> Result<(), HermesError> {
        let command = "save own folder";
        let text = serde_json::to_string_pretty(&Saved {
            folder: folder.clone(),
        })
        .map_err(|e| file_error(command, e.to_string()))?;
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
        *self.lock() = folder;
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

    fn lock(&self) -> std::sync::MutexGuard<'_, Option<PathBuf>> {
        self.folder.lock().unwrap_or_else(|e| e.into_inner())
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
        assert_eq!(mapping.kinds.keys().collect::<Vec<_>>(), [ICONS]);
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
}

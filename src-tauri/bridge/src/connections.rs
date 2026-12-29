//! Where Hermes is: the connection list. v1 has exactly one entry, "This Mac" (local Hermes);
//! the list shape keeps the door open for remote machines later.
//!
//! The `hermes` path is data, never a bare name looked up at call time:
//! - a path the user entered is saved in `connections.json` (in the app's config folder);
//! - otherwise the path is probed once ([`find_hermes`]) and kept in memory for this run, so an
//!   install that moved is found again on the next start.
//!
//! `hermes --version` text is kept per connection for the UI (folder status bars, My Computer >
//! Properties).

use crate::hermes::{find_hermes, is_executable, HermesError, NOT_FOUND};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const THIS_MAC: &str = "this-mac";

/// What the UI sees for one connection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInfo {
    pub id: String,
    pub name: String,
    /// The `hermes` executable in use, if known yet.
    pub hermes_path: Option<PathBuf>,
    /// `"user"` (entered by the user), `"probed"` (found by the app) or `None` (not found yet).
    pub path_source: Option<&'static str>,
    /// First line of `hermes --version`, once it has been asked.
    pub version: Option<String>,
}

/// The saved part of a connection (`connections.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    id: String,
    name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    hermes_path: Option<PathBuf>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct File {
    connections: Vec<Saved>,
}

#[derive(Debug, Clone)]
struct Connection {
    saved: Saved,
    probed: Option<PathBuf>,
    version: Option<String>,
}

/// The connection list, shared by all Tauri commands.
pub struct Connections {
    file: PathBuf,
    list: Mutex<Vec<Connection>>,
}

impl Connections {
    /// Loads `file`. A missing file gives the default list (one "This Mac" entry). A file we
    /// cannot read is an error: the user's entered path must not be silently dropped.
    pub fn load(file: PathBuf) -> Result<Self, String> {
        let mut saved = match std::fs::read_to_string(&file) {
            Ok(text) => {
                serde_json::from_str::<File>(&text)
                    .map_err(|e| format!("{}: {e}", file.display()))?
                    .connections
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(e) => return Err(format!("{}: {e}", file.display())),
        };
        if !saved.iter().any(|c| c.id == THIS_MAC) {
            saved.insert(
                0,
                Saved {
                    id: THIS_MAC.into(),
                    name: "This Mac".into(),
                    hermes_path: None,
                },
            );
        }
        let list = saved
            .into_iter()
            .map(|saved| Connection {
                saved,
                probed: None,
                version: None,
            })
            .collect();
        Ok(Self {
            file,
            list: Mutex::new(list),
        })
    }

    pub fn list(&self) -> Vec<ConnectionInfo> {
        self.lock().iter().map(info).collect()
    }

    /// The `hermes` path for a connection: the user's path if set (it must still be an
    /// executable file), else the probed one, probing now if needed. May take up to ~5 s on
    /// the first call (login-shell lookup): call it off the UI thread.
    pub fn hermes_path(&self, id: &str) -> Result<PathBuf, HermesError> {
        self.hermes_path_with(id, find_hermes)
    }

    fn hermes_path_with(
        &self,
        id: &str,
        probe: impl FnOnce() -> Option<PathBuf>,
    ) -> Result<PathBuf, HermesError> {
        let (user, probed) = {
            let list = self.lock();
            let c = find(&list, id)?;
            (c.saved.hermes_path.clone(), c.probed.clone())
        };
        if let Some(path) = user {
            return if is_executable(&path) {
                Ok(path)
            } else {
                Err(HermesError::NotFound {
                    message: format!(
                        "Hermes not found at {}. Check the path you entered.",
                        path.display()
                    ),
                })
            };
        }
        if let Some(path) = probed.filter(|p| is_executable(p)) {
            return Ok(path);
        }
        // Probe without holding the lock (it can take seconds).
        let found = probe().ok_or_else(|| HermesError::NotFound {
            message: NOT_FOUND.into(),
        })?;
        if let Ok(c) = find_mut(&mut self.lock(), id) {
            c.probed = Some(found.clone());
        }
        Ok(found)
    }

    /// The user entered a `hermes` path (or cleared it with `None`, back to probing). Saved to
    /// `connections.json`. The path must be an absolute path to an executable file.
    pub fn set_hermes_path(
        &self,
        id: &str,
        path: Option<PathBuf>,
    ) -> Result<ConnectionInfo, String> {
        if let Some(p) = &path {
            if !p.is_absolute() || !is_executable(p) {
                return Err(format!("{} is not an executable file", p.display()));
            }
        }
        let mut list = self.lock();
        let c = find_mut(&mut list, id).map_err(|e| e.to_string())?;
        c.saved.hermes_path = path;
        c.version = None; // another hermes may have another version
        let result = info(c);
        save(&self.file, &list)?;
        Ok(result)
    }

    /// Keep the `hermes --version` text of a connection.
    pub fn set_version(&self, id: &str, version: String) {
        if let Ok(c) = find_mut(&mut self.lock(), id) {
            c.version = Some(version);
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<Connection>> {
        self.list.lock().unwrap_or_else(|e| e.into_inner())
    }
}

fn info(c: &Connection) -> ConnectionInfo {
    let (hermes_path, path_source) = match (&c.saved.hermes_path, &c.probed) {
        (Some(p), _) => (Some(p.clone()), Some("user")),
        (None, Some(p)) => (Some(p.clone()), Some("probed")),
        (None, None) => (None, None),
    };
    ConnectionInfo {
        id: c.saved.id.clone(),
        name: c.saved.name.clone(),
        hermes_path,
        path_source,
        version: c.version.clone(),
    }
}

fn unknown(id: &str) -> HermesError {
    HermesError::NotFound {
        message: format!("unknown connection {id:?}"),
    }
}

fn find<'a>(list: &'a [Connection], id: &str) -> Result<&'a Connection, HermesError> {
    list.iter()
        .find(|c| c.saved.id == id)
        .ok_or_else(|| unknown(id))
}

fn find_mut<'a>(list: &'a mut [Connection], id: &str) -> Result<&'a mut Connection, HermesError> {
    list.iter_mut()
        .find(|c| c.saved.id == id)
        .ok_or_else(|| unknown(id))
}

fn save(file: &Path, list: &[Connection]) -> Result<(), String> {
    let data = File {
        connections: list.iter().map(|c| c.saved.clone()).collect(),
    };
    let text = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    // Write next to it, then rename: a crash never leaves a half-written file.
    let tmp = file.with_extension("json.tmp");
    std::fs::write(&tmp, text + "\n").map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, file).map_err(|e| format!("{}: {e}", file.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hermes::test_support::{fake_hermes, tmp};

    #[test]
    fn no_file_gives_one_this_mac_entry() {
        let dir = tmp("c-default");
        let c = Connections::load(dir.join("connections.json")).unwrap();
        assert_eq!(
            c.list(),
            [ConnectionInfo {
                id: "this-mac".into(),
                name: "This Mac".into(),
                hermes_path: None,
                path_source: None,
                version: None,
            }]
        );
    }

    #[test]
    fn probed_path_is_kept_as_data_and_probed_once() {
        let dir = tmp("c-probe");
        let h = fake_hermes(&dir, "");
        let c = Connections::load(dir.join("connections.json")).unwrap();
        assert_eq!(c.hermes_path_with(THIS_MAC, || Some(h.clone())).unwrap(), h);
        let again = c
            .hermes_path_with(THIS_MAC, || panic!("probed twice"))
            .unwrap();
        assert_eq!(again, h);
        assert_eq!(c.list()[0].path_source, Some("probed"));
        assert!(
            !dir.join("connections.json").exists(),
            "a probe is not saved"
        );
    }

    #[test]
    fn nothing_found_is_hermes_not_found() {
        let dir = tmp("c-none");
        let c = Connections::load(dir.join("connections.json")).unwrap();
        assert_eq!(
            c.hermes_path_with(THIS_MAC, || None).unwrap_err(),
            HermesError::NotFound {
                message: NOT_FOUND.into()
            }
        );
    }

    #[test]
    fn a_user_path_is_saved_wins_over_probing_and_survives_a_restart() {
        let dir = tmp("c-user");
        let h = fake_hermes(&dir.join("bin"), "");
        let file = dir.join("cfg/connections.json");
        let c = Connections::load(file.clone()).unwrap();
        c.set_version(THIS_MAC, "Hermes Agent v1".into());
        let info = c.set_hermes_path(THIS_MAC, Some(h.clone())).unwrap();
        assert_eq!(info.path_source, Some("user"));
        assert_eq!(
            info.version, None,
            "version is asked again for another hermes"
        );
        assert_eq!(
            c.hermes_path_with(THIS_MAC, || panic!("probed")).unwrap(),
            h
        );

        let reloaded = Connections::load(file.clone()).unwrap();
        assert_eq!(reloaded.list()[0].hermes_path, Some(h.clone()));

        // A saved path that is gone is reported, not replaced by a probe.
        std::fs::remove_file(&h).unwrap();
        let err = reloaded
            .hermes_path_with(THIS_MAC, || panic!("probed"))
            .unwrap_err();
        assert!(matches!(err, HermesError::NotFound { .. }));

        // Clearing goes back to probing.
        reloaded.set_hermes_path(THIS_MAC, None).unwrap();
        assert_eq!(Connections::load(file).unwrap().list()[0].hermes_path, None);
    }

    #[test]
    fn entered_paths_must_be_absolute_executables() {
        let dir = tmp("c-bad");
        std::fs::write(dir.join("plain"), "x").unwrap();
        let c = Connections::load(dir.join("connections.json")).unwrap();
        for bad in ["hermes", "relative/hermes", "/nope/hermes"] {
            assert!(
                c.set_hermes_path(THIS_MAC, Some(bad.into())).is_err(),
                "{bad}"
            );
        }
        assert!(c
            .set_hermes_path(THIS_MAC, Some(dir.join("plain")))
            .is_err());
        assert!(c.set_hermes_path("elsewhere", None).is_err());
        assert!(!dir.join("connections.json").exists());
    }

    #[test]
    fn version_is_kept_per_connection() {
        let dir = tmp("c-version");
        let c = Connections::load(dir.join("connections.json")).unwrap();
        c.set_version(THIS_MAC, "Hermes Agent v1.1.0".into());
        assert_eq!(c.list()[0].version.as_deref(), Some("Hermes Agent v1.1.0"));
    }

    #[test]
    fn an_unreadable_file_is_an_error_not_a_reset() {
        let dir = tmp("c-broken");
        let file = dir.join("connections.json");
        std::fs::write(&file, "{not json").unwrap();
        assert!(Connections::load(file).is_err());
    }
}

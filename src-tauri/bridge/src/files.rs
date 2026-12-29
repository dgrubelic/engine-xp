//! The project's real files (#29): list a folder inside a project and open a file or folder with
//! macOS `open` (the user's default app; no viewers of ours). These are the user's files, never
//! Hermes's own.
//!
//! Every path must lie inside one of the project's folders as the last `projects` snapshot
//! listed them ([`Roots`]); the check runs on the resolved path, so `..` and symlinks that lead
//! out of the project are refused. `open` gets the path as ONE argv entry (no shell string).

use crate::hermes::HermesError;
use crate::projects::Snapshot;
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

/// macOS's `open`: a file opens in its default app, a folder in Finder.
pub const OPEN: &str = "/usr/bin/open";

/// One entry of a listed folder.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    /// The folder's path joined with `name` (pass it back to list or open it).
    pub path: String,
    pub is_dir: bool,
    /// Last modified, Unix seconds.
    pub modified: Option<f64>,
}

/// The folders of every desktop folder per connection, from the last `projects` snapshot.
#[derive(Default)]
pub struct Roots(Mutex<HashMap<String, HashMap<String, Vec<String>>>>);

impl Roots {
    /// Remember the snapshot's folders (all folders of every merged project, per folder key).
    pub fn set(&self, connection_id: &str, snapshot: &Snapshot) {
        let folders = snapshot
            .folders
            .iter()
            .map(|f| {
                let paths = f.projects.iter().flat_map(|p| p.folders.clone()).collect();
                (f.key.clone(), paths)
            })
            .collect();
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(connection_id.to_string(), folders);
    }

    /// `path`, resolved, if it lies inside one of the desktop folder's project folders.
    pub fn inside(
        &self,
        connection_id: &str,
        folder: &str,
        path: &str,
        command: &str,
    ) -> Result<PathBuf, HermesError> {
        let roots = self
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(connection_id)
            .and_then(|m| m.get(folder))
            .cloned()
            .unwrap_or_default();
        inside(&roots, path, command)
    }
}

fn file_error(command: &str, message: String) -> HermesError {
    HermesError::File {
        command: command.to_string(),
        message,
    }
}

/// `path` resolved (symlinks, `..`) if it lies inside one of `roots` (resolved as well).
pub fn inside(roots: &[String], path: &str, command: &str) -> Result<PathBuf, HermesError> {
    if !Path::new(path).is_absolute() {
        return Err(file_error(command, format!("{path} is not a full path")));
    }
    let real =
        std::fs::canonicalize(path).map_err(|e| file_error(command, format!("{path}: {e}")))?;
    let within = roots
        .iter()
        .filter_map(|r| std::fs::canonicalize(r).ok())
        .any(|root| real.starts_with(&root));
    if within {
        Ok(real)
    } else {
        Err(file_error(
            command,
            format!("{path} is not inside this project's folders"),
        ))
    }
}

/// The folder's entries, folders first, then by name (case-insensitive). Hidden entries (a
/// leading `.`) are left out, as Finder does.
pub fn list(dir: &Path, shown: &str) -> Result<Vec<Entry>, HermesError> {
    let command = "list folder";
    let read = std::fs::read_dir(dir).map_err(|e| file_error(command, format!("{shown}: {e}")))?;
    let mut entries = Vec::new();
    for item in read {
        let item = item.map_err(|e| file_error(command, format!("{shown}: {e}")))?;
        let name = item.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        // Follows symlinks: a link to a folder browses like a folder (and is checked on entry).
        let meta = std::fs::metadata(item.path()).ok();
        entries.push(Entry {
            path: Path::new(shown).join(&name).to_string_lossy().into_owned(),
            name,
            is_dir: meta.as_ref().is_some_and(|m| m.is_dir()),
            modified: meta
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs_f64()),
        });
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

/// Runs `program <path>` (`open` in the app): the path is one argv entry, never a shell string.
/// The resolved path is absolute, so it can't be read as an option. `open`'s own error text
/// comes back unchanged.
pub fn open(program: &Path, path: &Path) -> Result<(), HermesError> {
    let command = format!("open {}", path.display());
    let out = Command::new(program)
        .arg(OsStr::new(path))
        .stdin(Stdio::null())
        .output()
        .map_err(|e| HermesError::Spawn {
            command: command.clone(),
            message: e.to_string(),
        })?;
    if out.status.success() {
        return Ok(());
    }
    Err(HermesError::Exit {
        command,
        code: out.status.code(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hermes::test_support::TmpDir;
    use crate::projects::{Folder, Project};
    use std::fs;
    use std::os::unix::fs::PermissionsExt;

    /// A fresh canonical temp dir per test name, removed when the guard is dropped.
    fn tmp(name: &str) -> TmpDir {
        TmpDir::canonical("xp-files", name)
    }

    fn s(p: &Path) -> String {
        p.to_string_lossy().into_owned()
    }

    /// A project folder with a sub folder, two files, a hidden file and an outside folder (and the
    /// guard that removes them).
    fn tree(name: &str) -> (TmpDir, PathBuf, PathBuf) {
        let base = tmp(name);
        let site = base.join("site");
        fs::create_dir_all(site.join("photos")).unwrap();
        fs::write(site.join("README.md"), "made-up").unwrap();
        fs::write(site.join("b menu $(touch pwned).pdf"), "made-up").unwrap();
        fs::write(site.join(".env.example"), "").unwrap();
        let outside = base.join("site-old");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), "made-up").unwrap();
        (base, site, outside)
    }

    #[test]
    fn lists_folders_first_then_names_without_hidden_entries() {
        let (_dir, site, _) = tree("list");
        let entries = list(&site, &s(&site)).unwrap();
        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["photos", "b menu $(touch pwned).pdf", "README.md"]);
        assert!(entries[0].is_dir);
        assert_eq!(entries[2].path, s(&site.join("README.md")));
        assert!(entries[2].modified.is_some());
    }

    #[test]
    fn only_paths_inside_the_project_folders_pass() {
        let (_dir, site, outside) = tree("inside");
        let roots = vec![s(&site)];
        assert_eq!(
            inside(&roots, &s(&site.join("README.md")), "open").unwrap(),
            site.join("README.md")
        );
        assert_eq!(inside(&roots, &s(&site), "open").unwrap(), site);
        // A sibling whose name starts the same ("site-old") is not inside "site".
        let err = inside(&roots, &s(&outside.join("secret.txt")), "open").unwrap_err();
        assert!(matches!(err, HermesError::File { .. }), "{err:?}");
        // `..` out of the project.
        let dotdot = format!("{}/../site-old/secret.txt", s(&site));
        assert!(inside(&roots, &dotdot, "open").is_err());
        // A symlink inside the project that points out of it.
        std::os::unix::fs::symlink(&outside, site.join("link")).unwrap();
        assert!(inside(&roots, &s(&site.join("link/secret.txt")), "open").is_err());
        // Relative paths are refused.
        assert!(inside(&roots, "README.md", "open").is_err());
        // No roots known (e.g. no snapshot yet): nothing passes.
        assert!(inside(&[], &s(&site.join("README.md")), "open").is_err());
    }

    #[test]
    fn roots_come_from_the_snapshot_per_connection_and_folder() {
        let (_dir, site, outside) = tree("roots");
        let project = |folders: Vec<String>| Project {
            profile: "ann".into(),
            id: "p_1".into(),
            slug: "site".into(),
            name: "site".into(),
            primary: folders.first().cloned(),
            folders,
            archived: false,
        };
        let snapshot = Snapshot {
            folders: vec![Folder {
                key: s(&site),
                name: "site".into(),
                path: Some(s(&site)),
                also_called: vec![],
                same_name: false,
                projects: vec![project(vec![s(&site)])],
            }],
            chats: vec![],
            errors: vec![],
        };
        let roots = Roots::default();
        let file = s(&site.join("README.md"));
        assert!(roots.inside("this-mac", &s(&site), &file, "open").is_err());
        roots.set("this-mac", &snapshot);
        assert!(roots.inside("this-mac", &s(&site), &file, "open").is_ok());
        assert!(roots.inside("other", &s(&site), &file, "open").is_err());
        assert!(roots
            .inside("this-mac", "another-folder", &file, "open")
            .is_err());
        let out = s(&outside.join("secret.txt"));
        assert!(roots.inside("this-mac", &s(&site), &out, "open").is_err());
    }

    /// A fake `open` that writes each argv entry on its own line.
    fn fake_open(dir: &Path, exit: i32) -> PathBuf {
        let script = dir.join("open");
        fs::write(
            &script,
            format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" --end-- >> \"$0.argv\"\necho 'made-up open error' >&2\nexit {exit}\n"
            ),
        )
        .unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        script
    }

    /// `open` with a retry on ETXTBSY: another test's fork can briefly hold the fresh script.
    fn run_open(program: &Path, path: &Path) -> Result<(), HermesError> {
        for _ in 0..20 {
            match open(program, path) {
                Err(HermesError::Spawn { message, .. }) if message.contains("busy") => {
                    std::thread::sleep(std::time::Duration::from_millis(20));
                }
                other => return other,
            }
        }
        open(program, path)
    }

    #[test]
    fn open_gets_the_path_as_one_argument_never_a_shell_string() {
        let (_dir, site, _) = tree("open");
        let bin = tmp("open-bin");
        let program = fake_open(&bin, 0);
        let file = site.join("b menu $(touch pwned).pdf");
        run_open(&program, &file).unwrap();
        let argv = fs::read_to_string(bin.join("open.argv")).unwrap();
        assert_eq!(argv, format!("{}\n--end--\n", s(&file)));
        assert!(!site.join("pwned").exists(), "no shell ran the name");
        assert!(!bin.join("pwned").exists());
    }

    #[test]
    fn open_failure_comes_back_with_its_own_text() {
        let (_dir, site, _) = tree("open-fail");
        let bin = tmp("open-fail-bin");
        let program = fake_open(&bin, 1);
        let err = run_open(&program, &site.join("README.md")).unwrap_err();
        match err {
            HermesError::Exit {
                code,
                stderr,
                command,
                ..
            } => {
                assert_eq!(code, Some(1));
                assert_eq!(stderr, "made-up open error\n");
                assert!(command.starts_with("open "));
            }
            other => panic!("{other:?}"),
        }
    }
}

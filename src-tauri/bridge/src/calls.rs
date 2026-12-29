//! The Hermes CLI calls the app makes, each with its own timeout. All go through
//! [`spawn_hermes`] (or [`stream_hermes`] for the export); this file only picks the args and
//! reads the answer.

use crate::hermes::{spawn_hermes, stream_hermes, HermesError};
use crate::profiles::{self, Profile};
use crate::projects;
use serde_json::Value;
use std::path::Path;
use std::time::Duration;

/// `--version`, `profile list`, `project list/show` are quick; a cold first run can still
/// prepare Hermes's runtime, so leave room.
const QUICK: Duration = Duration::from_secs(30);
/// `kanban list`, `pause`, `resume`.
const BOARD: Duration = Duration::from_secs(30);
/// `sessions export`: every chat with its whole transcript; size unknown on real profiles.
const EXPORT: Duration = Duration::from_secs(120);

/// `hermes --version`: the first line, e.g. `Hermes Agent v1.1.0 (2026.9.24) · stable · local
/// 064c0c9df2d1`. The later lines (install directory, Python, ...) are not kept: they hold the
/// user's paths and the UI only shows the version.
pub fn version(hermes: &Path) -> Result<String, HermesError> {
    let out = spawn_hermes(hermes, &["--version"], QUICK)?;
    out.stdout
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_string)
        .ok_or_else(|| HermesError::Parse {
            command: "hermes --version".into(),
            message: "Hermes printed no version".into(),
            output: out.stdout.clone(),
        })
}

/// `hermes profile list`, parsed from the human table (see `profiles`).
pub fn profile_list(hermes: &Path) -> Result<Vec<Profile>, HermesError> {
    let out = spawn_hermes(hermes, &["profile", "list"], QUICK)?;
    profiles::parse_profile_list(&out.stdout)
}

/// `hermes kanban list --json`, passed on as Hermes's JSON (no shape of our own on top).
pub fn kanban_list(hermes: &Path) -> Result<Value, HermesError> {
    let out = spawn_hermes(hermes, &["kanban", "list", "--json"], BOARD)?;
    serde_json::from_str(&out.stdout).map_err(|e| HermesError::Parse {
        command: "hermes kanban list --json".into(),
        message: format!("not JSON: {e}"),
        output: out.stdout,
    })
}

/// `hermes -p <profile> project list` (active projects; the text, parsed in `projects`).
pub fn project_list(hermes: &Path, profile: &str) -> Result<String, HermesError> {
    Ok(spawn_hermes(hermes, &["-p", profile, "project", "list"], QUICK)?.stdout)
}

/// `hermes -p <profile> project show <slug>` (the text, parsed in `projects`). Hermes prints
/// "no such project" on stdout with exit 1; that comes back as `Exit` with its text.
pub fn project_show(hermes: &Path, profile: &str, slug: &str) -> Result<String, HermesError> {
    Ok(spawn_hermes(hermes, &["-p", profile, "project", "show", slug], QUICK)?.stdout)
}

/// `hermes -p <profile> sessions export --format jsonl -`, streamed: only the metadata of the
/// chats plain `sessions list` shows is kept (see `projects::read_export`). The export holds
/// every transcript, so it is never collected, kept or logged. Hermes prints its export errors
/// on stdout with exit 1; that text comes back in `Exit.stdout`, unchanged.
pub fn sessions_export(hermes: &Path, profile: &str) -> Result<Vec<projects::Row>, HermesError> {
    let args = [
        "-p", profile, "sessions", "export", "--format", "jsonl", "-",
    ];
    stream_hermes(hermes, &args, EXPORT, projects::read_export)
}

/// `hermes pause`: Hermes's global stop for NEW work (running turns finish). Only ever called
/// from a user's click. Returns what Hermes printed.
pub fn pause(hermes: &Path) -> Result<String, HermesError> {
    Ok(spawn_hermes(hermes, &["pause"], BOARD)?.stdout)
}

/// `hermes resume`: undo `pause`. Only ever called from a user's click.
pub fn resume(hermes: &Path) -> Result<String, HermesError> {
    Ok(spawn_hermes(hermes, &["resume"], BOARD)?.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hermes::test_support::{fake_hermes, tmp};

    /// A fake Hermes that logs its argv to `<dir>/argv` and answers per subcommand.
    fn fake(name: &str) -> std::path::PathBuf {
        fake_hermes(
            &tmp(name),
            r#"echo "$*" >> "$0.argv"
case "$1" in
  --version) printf 'Hermes Agent v1.1.0 (2026.9.24) · stable · local 064c0c9df2d1\nInstall directory: /Users/someone/.hermes/hermes-agent\n' ;;
  profile) cat "$(dirname "$0")/table" ;;
  kanban) printf '[{"id":"t_1","title":"x","status":"ready"}]\n' ;;
  pause) printf 'Hermes paused.\n' ;;
  resume) printf 'Hermes resumed.\n' ;;
esac"#,
        )
    }

    fn argv(h: &Path) -> String {
        std::fs::read_to_string(h.with_extension("argv")).unwrap_or_default()
    }

    #[test]
    fn version_keeps_only_the_first_line() {
        let h = fake("version");
        assert_eq!(
            version(&h).unwrap(),
            "Hermes Agent v1.1.0 (2026.9.24) · stable · local 064c0c9df2d1"
        );
        assert_eq!(argv(&h), "--version\n");
    }

    #[test]
    fn empty_version_output_is_a_parse_error() {
        let h = fake_hermes(&tmp("noversion"), "printf '\\n'");
        assert!(matches!(version(&h), Err(HermesError::Parse { .. })));
    }

    #[test]
    fn profile_list_runs_the_cli_and_parses() {
        let h = fake("profiles");
        std::fs::write(
            h.parent().unwrap().join("table"),
            include_str!("../tests/fixtures/profile-list-1.1.0.txt"),
        )
        .unwrap();
        let names: Vec<_> = profile_list(&h)
            .unwrap()
            .into_iter()
            .map(|p| p.name)
            .collect();
        assert_eq!(
            names,
            ["default", "fun-bot-with-a-long-profile-name", "xptest"]
        );
        assert_eq!(argv(&h), "profile list\n");
    }

    #[test]
    fn kanban_list_passes_hermes_json_through() {
        let h = fake("kanban");
        let v = kanban_list(&h).unwrap();
        assert_eq!(v[0]["id"], "t_1");
        assert_eq!(argv(&h), "kanban list --json\n");
    }

    #[test]
    fn kanban_list_that_is_not_json_fails_visibly() {
        let h = fake_hermes(&tmp("kanbanbad"), "echo 'Board not found'");
        match kanban_list(&h) {
            Err(HermesError::Parse { output, .. }) => assert_eq!(output, "Board not found\n"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn pause_and_resume_run_exactly_those_commands() {
        let h = fake("pause");
        assert_eq!(pause(&h).unwrap(), "Hermes paused.\n");
        assert_eq!(resume(&h).unwrap(), "Hermes resumed.\n");
        assert_eq!(argv(&h), "pause\nresume\n");
    }
}

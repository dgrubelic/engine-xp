//! The Hermes CLI calls the app makes, each with its own timeout. All go through
//! [`spawn_hermes`] (or [`stream_hermes`] for the export); this file only picks the args and
//! reads the answer.

use crate::hermes::{spawn_hermes, stream_hermes, valid_profile_name, HermesError};
use crate::profiles::{self, Profile};
use crate::projects;
use serde_json::Value;
use std::path::Path;
use std::time::Duration;

/// `--version`, `profile list`, `project list/show` are quick; a cold first run can still
/// prepare Hermes's runtime, so leave room.
const QUICK: Duration = Duration::from_secs(30);
/// `kanban list`, `pause`, `resume`, `status`.
const BOARD: Duration = Duration::from_secs(30);
/// `sessions export`: every chat with its whole transcript; size unknown on real profiles.
const EXPORT: Duration = Duration::from_secs(120);
/// `profile create`: copies a profile or seeds Hermes's bundled skills.
const CREATE: Duration = Duration::from_secs(120);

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

/// `hermes kanban runs --json <task>`: one task's attempts (profile, outcome, started/ended,
/// Hermes's own summary), passed on as Hermes's JSON. Clippy's log is built from these (#31).
pub fn kanban_runs(hermes: &Path, task_id: &str) -> Result<Value, HermesError> {
    if !valid_task_id(task_id) {
        return Err(HermesError::Spawn {
            command: "hermes kanban runs".into(),
            message: format!("not a task id Hermes uses: {task_id:?}"),
        });
    }
    let out = spawn_hermes(hermes, &["kanban", "runs", "--json", task_id], BOARD)?;
    serde_json::from_str(&out.stdout).map_err(|e| HermesError::Parse {
        command: format!("hermes kanban runs --json {task_id}"),
        message: format!("not JSON: {e}"),
        output: out.stdout,
    })
}

/// A board task id as Hermes makes them (`t_` + hex); only letters, digits, `_` and `-`, never
/// starting with `-`, so it can only ever be read as the task id.
pub fn valid_task_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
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

/// `hermes -p <profile> sessions rename -- <id> <title>`: only from the user's rename. `--` keeps a
/// title that starts with `-` a title. Returns what Hermes printed.
pub fn session_rename(
    hermes: &Path,
    profile: &str,
    id: &str,
    title: &str,
) -> Result<String, HermesError> {
    let args = ["-p", profile, "sessions", "rename", "--", id, title];
    Ok(spawn_hermes(hermes, &checked(profile, &args)?, QUICK)?.stdout)
}

/// `hermes -p <profile> sessions pin|unpin -- <id>`: only from the user's click.
pub fn session_pin(
    hermes: &Path,
    profile: &str,
    id: &str,
    pinned: bool,
) -> Result<String, HermesError> {
    let verb = if pinned { "pin" } else { "unpin" };
    let args = ["-p", profile, "sessions", verb, "--", id];
    Ok(spawn_hermes(hermes, &checked(profile, &args)?, QUICK)?.stdout)
}

/// The args, if `profile` is a name Hermes accepts (it never reaches an argv otherwise).
fn checked<'a>(profile: &str, args: &[&'a str]) -> Result<Vec<&'a str>, HermesError> {
    if valid_profile_name(profile) {
        Ok(args.to_vec())
    } else {
        Err(HermesError::Spawn {
            command: format!("hermes sessions {}", args[3]),
            message: format!("not a profile name Hermes accepts: {profile:?}"),
        })
    }
}

/// `hermes profile create`: only from the user's click in Add agent. Returns what Hermes printed.
pub fn profile_create(
    hermes: &Path,
    name: &str,
    description: &str,
    clone_from: Option<&str>,
) -> Result<String, HermesError> {
    let args = create_args(name, description, clone_from)?;
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    Ok(spawn_hermes(hermes, &args, CREATE)?.stdout)
}

/// The argv of `profile create`, one element per value (a description stays one arg whatever
/// it holds). `clone_from` = `--clone-from <profile>` (config, keys, SOUL.md, skills; no
/// messaging channels); none = `--no-credentials`, so the agent really starts with no model
/// or keys of its own, as the dialog says. Names Hermes would refuse never reach an argv.
fn create_args(
    name: &str,
    description: &str,
    clone_from: Option<&str>,
) -> Result<Vec<String>, HermesError> {
    if let Some(bad) = std::iter::once(name)
        .chain(clone_from)
        .find(|n| !valid_profile_name(n))
    {
        return Err(HermesError::Spawn {
            command: "hermes profile create".into(),
            message: format!("not a profile name Hermes accepts: {bad:?}"),
        });
    }
    let mut args = vec!["profile".to_string(), "create".to_string()];
    match clone_from {
        Some(source) => args.push(format!("--clone-from={source}")),
        None => args.push("--no-credentials".into()),
    }
    if !description.trim().is_empty() {
        // `--opt=value`: a description that starts with `-` is still the value.
        args.push(format!("--description={description}"));
    }
    args.push("--".into());
    args.push(name.into());
    Ok(args)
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

/// Whether Hermes is paused, as `hermes status` says it: its pause banner line
/// (`⏸️  PAUSED (global emergency stop …)`, Hermes 1.1.0 `hermes_cli/status.py`), or `None`
/// when the output has no such line. Read-only; nothing else of the status output is kept.
pub fn pause_state(hermes: &Path) -> Result<Option<String>, HermesError> {
    let out = spawn_hermes(hermes, &["status"], BOARD)?.stdout;
    Ok(paused_line(&out))
}

fn paused_line(status: &str) -> Option<String> {
    status
        .lines()
        .map(str::trim)
        .find(|line| line.contains("PAUSED (global emergency stop"))
        .map(str::to_string)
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
    fn kanban_runs_passes_hermes_json_through() {
        let h = fake_hermes(
            &tmp("runs"),
            r#"echo "$*" >> "$0.argv"
printf '[{"profile":"coder","outcome":"completed","ended_at":1798520000,"summary":"Done: x"}]\n'"#,
        );
        let v = kanban_runs(&h, "t_e5a68fe0").unwrap();
        assert_eq!(v[0]["summary"], "Done: x");
        assert_eq!(argv(&h), "kanban runs --json t_e5a68fe0\n");
    }

    #[test]
    fn kanban_runs_refuses_ids_hermes_would_not_make() {
        let h = fake("runsbad");
        for id in ["", "-h", "--all", "t 1", "t;id", "$(id)", "t_1\n"] {
            assert!(
                matches!(kanban_runs(&h, id), Err(HermesError::Spawn { .. })),
                "{id:?}"
            );
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn kanban_runs_errors_come_back_as_hermes_wrote_them() {
        let h = fake_hermes(&tmp("runsfail"), "echo 'no such task: t_x' >&2; exit 1");
        match kanban_runs(&h, "t_x") {
            Err(HermesError::Exit { stderr, .. }) => assert_eq!(stderr, "no such task: t_x\n"),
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

    #[test]
    fn pause_state_reads_the_banner_of_hermes_status() {
        // Hermes 1.1.0 `hermes status` header while paused (hermes_cli/status.py).
        let paused = "┌──┐\n│ ☤ Hermes Agent Status │\n└──┘\n\n⏸️  PAUSED (global emergency stop — reason: lunch; `hermes resume` to lift)\n\n  Model:  x\n";
        let h = fake_hermes(
            &tmp("status-paused"),
            &format!("echo \"$*\" >> \"$0.argv\"\nprintf '%s' '{paused}'"),
        );
        assert_eq!(
            pause_state(&h).unwrap().as_deref(),
            Some("⏸️  PAUSED (global emergency stop — reason: lunch; `hermes resume` to lift)")
        );
        assert_eq!(argv(&h), "status\n");
        let h = fake_hermes(
            &tmp("status-running"),
            "printf '  Model:  x\\n  Jobs:  0\\n'",
        );
        assert_eq!(pause_state(&h).unwrap(), None);
    }

    #[test]
    fn rename_and_pin_pass_id_and_title_as_single_args() {
        let h = fake("sessions");
        session_rename(&h, "xptest", "20261229_1", "-a new  title").unwrap();
        session_pin(&h, "xptest", "20261229_1", true).unwrap();
        session_pin(&h, "xptest", "20261229_1", false).unwrap();
        assert_eq!(
            argv(&h),
            "-p xptest sessions rename -- 20261229_1 -a new  title\n\
             -p xptest sessions pin -- 20261229_1\n\
             -p xptest sessions unpin -- 20261229_1\n"
        );
    }

    /// A fake Hermes that writes each arg on its own line, ending each call with `--end--`.
    fn one_arg_per_line(name: &str) -> std::path::PathBuf {
        fake_hermes(
            &tmp(name),
            r#"printf '%s\n' "$@" --end-- >> "$0.argv"
printf "Profile '%s' created\n" "$1""#,
        )
    }

    #[test]
    fn profile_create_passes_every_input_as_one_arg() {
        let h = one_arg_per_line("create");
        let tricky = "Writes \"docs\"; $(rm -rf ~) `id` & more";
        profile_create(&h, "docs-bot", tricky, Some("coder")).unwrap();
        profile_create(&h, "bare_1", "-starts with a dash", None).unwrap();
        profile_create(&h, "nodesc", "  ", None).unwrap();
        assert_eq!(
            argv(&h),
            format!(
                "profile\ncreate\n--clone-from=coder\n--description={tricky}\n--\ndocs-bot\n--end--\n\
                 profile\ncreate\n--no-credentials\n--description=-starts with a dash\n--\nbare_1\n--end--\n\
                 profile\ncreate\n--no-credentials\n--\nnodesc\n--end--\n"
            )
        );
    }

    #[test]
    fn profile_create_refuses_names_hermes_would_refuse() {
        let h = one_arg_per_line("createbad");
        for (name, source) in [
            ("Docs", None),
            ("-x", None),
            ("a b", None),
            ("a;b", None),
            ("ok", Some("$(id)")),
            ("", None),
        ] {
            assert!(
                matches!(
                    profile_create(&h, name, "", source),
                    Err(HermesError::Spawn { .. })
                ),
                "{name:?} / {source:?}"
            );
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn profile_create_returns_hermes_errors_unchanged() {
        let h = fake_hermes(
            &tmp("createfail"),
            "echo \"Error: A profile named 'coder' already exists.\"; exit 1",
        );
        match profile_create(&h, "coder", "", None) {
            Err(HermesError::Exit { stdout, code, .. }) => {
                assert_eq!(stdout, "Error: A profile named 'coder' already exists.\n");
                assert_eq!(code, Some(1));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_bad_profile_name_never_reaches_the_cli() {
        let h = fake("badprofile");
        assert!(session_pin(&h, "-x", "c1", true).is_err());
        assert!(session_rename(&h, "a b", "c1", "t").is_err());
        assert_eq!(argv(&h), "");
    }
}

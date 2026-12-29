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
/// `archived` adds `--archived` (Hermes then lists archived tasks too); the Board asks for it
/// only while View ▸ Show archived tasks is ticked (#92).
pub fn kanban_list(hermes: &Path, archived: bool) -> Result<Value, HermesError> {
    let args: &[&str] = if archived {
        &["kanban", "list", "--json", "--archived"]
    } else {
        &["kanban", "list", "--json"]
    };
    let out = spawn_hermes(hermes, args, BOARD)?;
    serde_json::from_str(&out.stdout).map_err(|e| HermesError::Parse {
        command: args.iter().fold("hermes".to_string(), |s, a| s + " " + a),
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

/// `hermes kanban show --json <task>`: one task with its comments, events and runs (the Board's
/// detail pane, #91), passed on as Hermes's JSON. Read-only; run only for the selected task.
pub fn kanban_show(hermes: &Path, task_id: &str) -> Result<Value, HermesError> {
    if !valid_task_id(task_id) {
        return Err(HermesError::Spawn {
            command: "hermes kanban show".into(),
            message: format!("not a task id Hermes uses: {task_id:?}"),
        });
    }
    let out = spawn_hermes(hermes, &["kanban", "show", "--json", task_id], BOARD)?;
    serde_json::from_str(&out.stdout).map_err(|e| HermesError::Parse {
        command: format!("hermes kanban show --json {task_id}"),
        message: format!("not JSON: {e}"),
        output: out.stdout,
    })
}

/// A board task id as Hermes makes them (`t_` + lowercase hex, `kanban_db.py`
/// `"t_" + secrets.token_hex(4)`), so it can only ever be read as the task id.
pub fn valid_task_id(id: &str) -> bool {
    id.strip_prefix("t_").is_some_and(|hex| {
        !hex.is_empty()
            && hex.len() <= 62
            && hex
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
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
            command: format!("hermes {} {}", args[2], args[3]),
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

/// `hermes -p <profile> project create -- <name> <folder>` (New Project, #61): only from the
/// user's click. Hermes 1.1.0 takes the folders as positionals after the name (the first is the
/// primary); `--` keeps a name or folder that starts with `-` a value. Hermes decides on
/// duplicates; its error comes back unchanged. Returns what Hermes printed.
pub fn project_create(
    hermes: &Path,
    profile: &str,
    name: &str,
    folder: &str,
) -> Result<String, HermesError> {
    if name.trim().is_empty() || folder.is_empty() {
        return Err(HermesError::Spawn {
            command: "hermes project create".into(),
            message: "a project needs a name and a folder".into(),
        });
    }
    let args = ["-p", profile, "project", "create", "--", name, folder];
    Ok(spawn_hermes(hermes, &checked(profile, &args)?, QUICK)?.stdout)
}

/// An agent's default model, Hermes's own non-interactive way (#62): `hermes -p <profile>
/// config set model.default <model>`, then `config set model.provider <provider>`. Only from
/// the user's OK in Change model; the values are the ones Hermes listed (ACP `availableModels`).
/// New chats use it; chats already open keep theirs (checked live on Hermes 1.1.0).
///
/// Never half-written silently: `model.default` is read first (`config get`), and when the
/// provider write fails it is set back. Hermes's error comes back as it wrote it, its command
/// line saying what happened to `model.default`.
pub fn set_default_model(
    hermes: &Path,
    profile: &str,
    model: &str,
    provider: &str,
) -> Result<String, HermesError> {
    if !valid_profile_name(profile) {
        return Err(HermesError::Spawn {
            command: "hermes config set".into(),
            message: format!("not a profile name Hermes accepts: {profile:?}"),
        });
    }
    if let Some(bad) = [model, provider]
        .into_iter()
        .find(|v| !valid_model_value(v))
    {
        return Err(HermesError::Spawn {
            command: "hermes config set".into(),
            message: format!("not a model or provider Hermes listed: {bad:?}"),
        });
    }
    let set = |key: &str, value: &str| {
        // `--`: a value that starts with `-` is still the value (checked on Hermes 1.1.0).
        let args = ["-p", profile, "config", "set", "--", key, value];
        spawn_hermes(hermes, &args, QUICK).map(|out| out.stdout)
    };
    // `config get` exits 1 with "Config key not set" when there is none: nothing to restore.
    let before = spawn_hermes(
        hermes,
        &["-p", profile, "config", "get", "model.default"],
        QUICK,
    )
    .ok()
    .and_then(|out| {
        let value = out.stdout.trim().to_string();
        (valid_model_value(&value) && !value.contains('\n')).then_some(value)
    });
    let mut printed = set("model.default", model)?;
    match set("model.provider", provider) {
        Ok(out) => {
            printed.push_str(&out);
            Ok(printed)
        }
        Err(err) => {
            let note = match &before {
                Some(old) => match set("model.default", old) {
                    Ok(_) => format!("model.default was set back to {old}"),
                    Err(e) => format!(
                        "model.default is now {model}; setting it back to {old} failed too: {e}"
                    ),
                },
                None => format!(
                    "model.default is now {model}; it had no value before, so nothing was set back"
                ),
            };
            Err(with_note(err, &note))
        }
    }
}

/// A model id or provider as Hermes lists them: one line, not empty, no control characters.
fn valid_model_value(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 512 && !value.chars().any(char::is_control)
}

/// Hermes's error unchanged, with `(note)` after its command line.
fn with_note(err: HermesError, note: &str) -> HermesError {
    match err {
        HermesError::NotFound { message } => HermesError::NotFound {
            message: format!("{message} ({note})"),
        },
        HermesError::Spawn { command, message } => HermesError::Spawn {
            command: format!("{command} ({note})"),
            message,
        },
        HermesError::Timeout {
            command,
            seconds,
            stderr,
        } => HermesError::Timeout {
            command: format!("{command} ({note})"),
            seconds,
            stderr,
        },
        HermesError::Exit {
            command,
            code,
            stdout,
            stderr,
        } => HermesError::Exit {
            command: format!("{command} ({note})"),
            code,
            stdout,
            stderr,
        },
        HermesError::Parse {
            command,
            message,
            output,
        } => HermesError::Parse {
            command: format!("{command} ({note})"),
            message,
            output,
        },
        HermesError::Acp {
            command,
            message,
            output,
        } => HermesError::Acp {
            command: format!("{command} ({note})"),
            message,
            output,
        },
        HermesError::File { command, message } => HermesError::File {
            command: format!("{command} ({note})"),
            message,
        },
    }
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
        let v = kanban_list(&h, false).unwrap();
        assert_eq!(v[0]["id"], "t_1");
        assert_eq!(argv(&h), "kanban list --json\n");
    }

    #[test]
    fn kanban_list_with_archived_adds_the_flag() {
        let h = fake("kanbanarch");
        kanban_list(&h, true).unwrap();
        assert_eq!(argv(&h), "kanban list --json --archived\n");
    }

    #[test]
    fn kanban_list_that_is_not_json_fails_visibly() {
        let h = fake_hermes(&tmp("kanbanbad"), "echo 'Board not found'");
        match kanban_list(&h, false) {
            Err(HermesError::Parse {
                output, command, ..
            }) => {
                assert_eq!(output, "Board not found\n");
                assert_eq!(command, "hermes kanban list --json");
            }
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
        let h = fake_hermes(&tmp("runsfail"), "echo 'no such task: t_0' >&2; exit 1");
        match kanban_runs(&h, "t_0") {
            Err(HermesError::Exit { stderr, .. }) => assert_eq!(stderr, "no such task: t_0\n"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn task_ids_are_t_and_lowercase_hex_only() {
        for id in [
            "t_0",
            "t_8835da72",
            "t_e5a68fe0",
            &format!("t_{}", "a".repeat(62)),
        ] {
            assert!(valid_task_id(id), "{id:?}");
        }
        for id in [
            "",
            "t_",
            "t",
            "8835da72",
            "T_8835da72",
            "t_8835DA72",
            "t_x",
            "t_88-35",
            "t_8835da72 ",
            "-t_1",
            "--json",
            "t_1\n",
            "t_1;id",
            &format!("t_{}", "a".repeat(63)),
        ] {
            assert!(!valid_task_id(id), "{id:?}");
        }
    }

    #[test]
    fn kanban_show_runs_exactly_show_json_with_the_id_as_one_arg() {
        let h = fake_hermes(
            &tmp("show"),
            r#"printf '%s\n' "$@" --end-- >> "$0.argv"
printf '{"task":{"id":"t_8835da72","title":"Draft the menu page"},"latest_summary":null,"parents":[],"children":[],"comments":[],"events":[],"runs":[]}\n'"#,
        );
        let v = kanban_show(&h, "t_8835da72").unwrap();
        assert_eq!(v["task"]["title"], "Draft the menu page");
        assert_eq!(argv(&h), "kanban\nshow\n--json\nt_8835da72\n--end--\n");
    }

    #[test]
    fn kanban_show_refuses_bad_ids_before_anything_runs() {
        let h = fake("showbad");
        for id in [
            "", "-h", "--all", "t_x", "t 1", "t_1;id", "$(id)", "t_1\n", "../t_1",
        ] {
            match kanban_show(&h, id) {
                Err(HermesError::Spawn { command, message }) => {
                    assert_eq!(command, "hermes kanban show");
                    assert!(
                        message.starts_with("not a task id Hermes uses"),
                        "{message}"
                    );
                }
                other => panic!("{id:?}: {other:?}"),
            }
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn kanban_show_errors_come_back_as_hermes_wrote_them() {
        // Hermes 1.1.0: `no such task: <id>` on stderr, exit 1 (checked on the throwaway board).
        let h = fake_hermes(&tmp("showfail"), "echo 'no such task: t_0' >&2; exit 1");
        match kanban_show(&h, "t_0") {
            Err(HermesError::Exit { stderr, code, .. }) => {
                assert_eq!(stderr, "no such task: t_0\n");
                assert_eq!(code, Some(1));
            }
            other => panic!("{other:?}"),
        }
        let h = fake_hermes(&tmp("shownotjson"), "echo 'Board not found'");
        match kanban_show(&h, "t_0") {
            Err(HermesError::Parse {
                output, command, ..
            }) => {
                assert_eq!(output, "Board not found\n");
                assert_eq!(command, "hermes kanban show --json t_0");
            }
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

    /// A fake Hermes for `config get/set`: one arg per line in `$0.argv`; `config get` prints
    /// `$0.old` (exit 1 "Config key not set" without it); `config set` of a key listed in
    /// `$0.fail` fails like Hermes does (its text on stdout, exit 1).
    fn fake_config(name: &str, old: Option<&str>, fail: &[&str]) -> std::path::PathBuf {
        let h = fake_hermes(
            &tmp(name),
            r#"printf '%s\n' "$@" --end-- >> "$0.argv"
if [ "$4" = get ]; then
  if [ -f "$0.old" ]; then cat "$0.old"; else echo "Config key not set: $5"; exit 1; fi
  exit 0
fi
if grep -qx -- "$6" "$0.fail" 2>/dev/null; then echo "✗ cannot write $6"; exit 1; fi
echo "✓ Set $6 = $7 in config.yaml""#,
        );
        if let Some(old) = old {
            std::fs::write(h.with_extension("old"), format!("{old}\n")).unwrap();
        }
        std::fs::write(h.with_extension("fail"), fail.join("\n")).unwrap();
        h
    }

    fn config_calls(h: &Path) -> Vec<String> {
        argv(h)
            .split("--end--\n")
            .filter(|c| !c.is_empty())
            .map(|c| c.trim_end().replace('\n', " | "))
            .collect()
    }

    #[test]
    fn set_default_model_runs_the_two_config_sets_with_each_value_as_one_arg() {
        let h = fake_config("model-ok", Some("mock-a1"), &[]);
        let out = set_default_model(&h, "xptest", "-odd model; $(id)", "custom:mock b").unwrap();
        assert_eq!(
            out,
            "✓ Set model.default = -odd model; $(id) in config.yaml\n\
             ✓ Set model.provider = custom:mock b in config.yaml\n"
        );
        assert_eq!(
            config_calls(&h),
            [
                "-p | xptest | config | get | model.default",
                "-p | xptest | config | set | -- | model.default | -odd model; $(id)",
                "-p | xptest | config | set | -- | model.provider | custom:mock b",
            ]
        );
    }

    #[test]
    fn a_failed_model_write_stops_before_the_provider() {
        let h = fake_config("model-fail", Some("mock-a1"), &["model.default"]);
        match set_default_model(&h, "xptest", "mock-b1", "custom:mockb") {
            Err(HermesError::Exit {
                command, stdout, ..
            }) => {
                assert!(!command.contains('('), "{command}");
                assert_eq!(stdout, "✗ cannot write model.default\n");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(config_calls(&h).len(), 2);
    }

    #[test]
    fn a_failed_provider_write_sets_the_model_back_and_says_so() {
        let h = fake_config("provider-fail", Some("mock-a1"), &["model.provider"]);
        match set_default_model(&h, "xptest", "mock-b1", "custom:mockb") {
            Err(HermesError::Exit {
                command, stdout, ..
            }) => {
                assert!(
                    command.ends_with(
                        "model.provider custom:mockb (model.default was set back to mock-a1)"
                    ),
                    "{command}"
                );
                assert_eq!(stdout, "✗ cannot write model.provider\n");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(
            config_calls(&h)[3],
            "-p | xptest | config | set | -- | model.default | mock-a1"
        );
    }

    #[test]
    fn a_failed_provider_write_with_no_earlier_model_says_nothing_was_set_back() {
        let h = fake_config("provider-fail-new", None, &["model.provider"]);
        match set_default_model(&h, "xptest", "mock-b1", "custom:mockb") {
            Err(HermesError::Exit { command, .. }) => assert!(
                command.ends_with(
                    "(model.default is now mock-b1; it had no value before, so nothing was set back)"
                ),
                "{command}"
            ),
            other => panic!("{other:?}"),
        }
        assert_eq!(config_calls(&h).len(), 3);
    }

    #[test]
    fn a_failed_set_back_is_said_too() {
        let h = fake_config("provider-fail-twice", Some("mock-a1"), &["model.provider"]);
        // Only the write back (model.default = mock-a1) fails.
        let script = std::fs::read_to_string(&h).unwrap().replace(
            "if grep -qx",
            "if [ \"$6\" = model.default ] && [ \"$7\" = mock-a1 ]; then echo '✗ locked'; exit 1; fi\nif grep -qx",
        );
        std::fs::write(&h, script).unwrap();
        match set_default_model(&h, "xptest", "mock-b1", "custom:mockb") {
            Err(HermesError::Exit { command, .. }) => assert!(
                command.contains(
                    "model.default is now mock-b1; setting it back to mock-a1 failed too:"
                ),
                "{command}"
            ),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn values_hermes_would_not_list_never_reach_the_cli() {
        let h = fake_config("model-bad", Some("mock-a1"), &[]);
        for (profile, model, provider) in [
            ("-x", "m", "p"),
            ("xptest", "", "p"),
            ("xptest", "m", "  "),
            ("xptest", "m\n--force", "p"),
            ("xptest", "m", "p\u{0}"),
        ] {
            assert!(
                matches!(
                    set_default_model(&h, profile, model, provider),
                    Err(HermesError::Spawn { .. })
                ),
                "{profile:?} {model:?} {provider:?}"
            );
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn project_create_passes_name_and_folder_as_single_args() {
        let h = one_arg_per_line("projcreate");
        project_create(&h, "coder", "-Garden journal; $(id)", "/Users/a b/-site").unwrap();
        assert_eq!(
            argv(&h),
            "-p\ncoder\nproject\ncreate\n--\n-Garden journal; $(id)\n/Users/a b/-site\n--end--\n"
        );
    }

    #[test]
    fn project_create_refuses_bad_profiles_and_blank_input() {
        let h = one_arg_per_line("projcreatebad");
        for (profile, name, folder) in [
            ("-x", "n", "/f"),
            ("a b", "n", "/f"),
            ("coder", "  ", "/f"),
            ("coder", "n", ""),
        ] {
            assert!(
                matches!(
                    project_create(&h, profile, name, folder),
                    Err(HermesError::Spawn { .. })
                ),
                "{profile:?} {name:?} {folder:?}"
            );
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn project_create_returns_hermes_errors_unchanged() {
        // Hermes 1.1.0, live on a throwaway profile: exit 2, its text on stderr.
        let text = "project: folder already belongs to project 'my-proj' (p_d469c309); switch to it instead of creating a duplicate";
        let h = fake_hermes(
            &tmp("projcreatefail"),
            &format!("echo \"{text}\" >&2; exit 2"),
        );
        match project_create(&h, "coder", "My Proj", "/f") {
            Err(HermesError::Exit { stderr, code, .. }) => {
                assert_eq!(stderr, format!("{text}\n"));
                assert_eq!(code, Some(2));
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

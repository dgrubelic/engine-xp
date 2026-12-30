//! The Hermes CLI calls the app makes, each with its own timeout. All go through
//! [`spawn_hermes`] (or [`stream_hermes`] for the export); this file only picks the args and
//! reads the answer.

use crate::hermes::{
    spawn_hermes, spawn_hermes_columns, stream_hermes, valid_profile_name, HermesError,
};
use crate::profiles::{self, Profile};
use crate::projects;
use crate::skills;
use serde::Serialize;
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

/// A Hermes board slug (`^[a-z0-9][a-z0-9_-]{0,63}$`, Hermes 1.1.0 `kanban_db.py`), checked
/// on the exact string: no trimming, no lower-casing. Anything else never reaches argv.
pub fn valid_board_slug(slug: &str) -> bool {
    let b = slug.as_bytes();
    let first = |c: u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    !b.is_empty()
        && b.len() <= 64
        && first(b[0])
        && b[1..].iter().all(|&c| first(c) || c == b'_' || c == b'-')
}

/// `--board <slug>` goes BEFORE the verb: Hermes 1.1.0 accepts it only there ("unrecognized
/// arguments" after the verb), and it applies to that one process only (the user's current
/// board is never changed; we never run `boards switch` or set `HERMES_KANBAN_BOARD`).
fn board_args<'a>(
    command: &str,
    board: &'a str,
    verb: &[&'a str],
) -> Result<Vec<&'a str>, HermesError> {
    if !valid_board_slug(board) {
        return Err(HermesError::Spawn {
            command: format!("hermes {command}"),
            message: format!("not a board name Hermes uses: {board:?}"),
        });
    }
    let mut args = vec!["kanban", "--board", board];
    args.extend_from_slice(verb);
    Ok(args)
}

fn json_of(args: &[&str], out: crate::hermes::Output) -> Result<Value, HermesError> {
    serde_json::from_str(&out.stdout).map_err(|e| HermesError::Parse {
        command: args.iter().fold("hermes".to_string(), |s, a| s + " " + a),
        message: format!("not JSON: {e}"),
        output: out.stdout,
    })
}

/// `hermes kanban boards list --json`: every board that is not archived (never `--all`), with
/// `is_current`, `project_id`/`project_profile` and the rest, passed on as Hermes's JSON. Its
/// `db_path` and `default_workdir` go through untouched: nothing here (or in the UI) opens them.
pub fn kanban_boards(hermes: &Path) -> Result<Value, HermesError> {
    let args = ["kanban", "boards", "list", "--json"];
    let out = spawn_hermes(hermes, &args, BOARD)?;
    json_of(&args, out)
}

/// `hermes kanban --board <slug> list --json`, passed on as Hermes's JSON (no shape of our own
/// on top). `archived` adds `--archived` (Hermes then lists archived tasks too); the Board asks
/// for it only while View ▸ Show archived tasks is ticked (#92).
pub fn kanban_list(hermes: &Path, board: &str, archived: bool) -> Result<Value, HermesError> {
    let verb: &[&str] = if archived {
        &["list", "--json", "--archived"]
    } else {
        &["list", "--json"]
    };
    let args = board_args("kanban list", board, verb)?;
    let out = spawn_hermes(hermes, &args, BOARD)?;
    json_of(&args, out)
}

fn task_args<'a>(
    verb: &'a str,
    board: &'a str,
    task_id: &'a str,
) -> Result<Vec<&'a str>, HermesError> {
    if !valid_task_id(task_id) {
        return Err(HermesError::Spawn {
            command: format!("hermes kanban {verb}"),
            message: format!("not a task id Hermes uses: {task_id:?}"),
        });
    }
    board_args(&format!("kanban {verb}"), board, &[verb, "--json", task_id])
}

/// `hermes kanban --board <slug> runs --json <task>`: one task's attempts (profile, outcome,
/// started/ended, Hermes's own summary), passed on as Hermes's JSON. The log of Wingy (assistant) is built from
/// these (#31). Task ids repeat across boards, so the board is always named (#128).
pub fn kanban_runs(hermes: &Path, board: &str, task_id: &str) -> Result<Value, HermesError> {
    let args = task_args("runs", board, task_id)?;
    let out = spawn_hermes(hermes, &args, BOARD)?;
    json_of(&args, out)
}

/// `hermes kanban --board <slug> show --json <task>`: one task with its comments, events and
/// runs (the Board's detail pane, #91), passed on as Hermes's JSON. Read-only; run only for the
/// selected task.
pub fn kanban_show(hermes: &Path, board: &str, task_id: &str) -> Result<Value, HermesError> {
    let args = task_args("show", board, task_id)?;
    let out = spawn_hermes(hermes, &args, BOARD)?;
    json_of(&args, out)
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

// ---- Board writes (#192 Answer, #193 Take Off Agent) ----------------------------------------
// Each write is ONE Hermes call, only ever from the user's click, on the task's own board
// (named before the verb, as for the reads). The task id sits after `--`, so nothing that
// follows it can be read as an option; fixed options of ours go before it. No profile is
// named: Hermes records its own default author for a CLI call.

/// The argv of a board write: `kanban --board <slug> <verb> [opts...] -- <task> [rest...]`.
fn write_args<'a>(
    verb: &'a str,
    board: &'a str,
    opts: &[&'a str],
    task_id: &'a str,
    rest: &[&'a str],
) -> Result<Vec<&'a str>, HermesError> {
    if !valid_task_id(task_id) {
        return Err(HermesError::Spawn {
            command: format!("hermes kanban {verb}"),
            message: format!("not a task id Hermes uses: {task_id:?}"),
        });
    }
    let mut verb_args = vec![verb];
    verb_args.extend_from_slice(opts);
    verb_args.extend_from_slice(&["--", task_id]);
    verb_args.extend_from_slice(rest);
    board_args(&format!("kanban {verb}"), board, &verb_args)
}

/// `hermes kanban --board <slug> comment -- <task> <text>`: the text as ONE argv element,
/// whatever it holds (lines, quotes, a leading `-`); Hermes stores it as the comment body.
/// Text that is empty or only whitespace never runs (Hermes would refuse it with a traceback).
/// Returns what Hermes printed.
pub fn kanban_comment(
    hermes: &Path,
    board: &str,
    task_id: &str,
    text: &str,
) -> Result<String, HermesError> {
    if text.trim().is_empty() {
        return Err(HermesError::Spawn {
            command: "hermes kanban comment".into(),
            message: "no text to send".into(),
        });
    }
    let args = write_args("comment", board, &[], task_id, &[text])?;
    Ok(spawn_hermes(hermes, &args, BOARD)?.stdout)
}

/// `hermes kanban --board <slug> unblock -- <task>`: blocked (or scheduled) -> Hermes's
/// resume phase (ready, or todo while parents are open). Without `--reason`, so Hermes adds
/// no comment of its own. A task that is not blocked any more: Hermes's refusal (stderr,
/// exit 1) comes back as is. Returns what Hermes printed.
pub fn kanban_unblock(hermes: &Path, board: &str, task_id: &str) -> Result<String, HermesError> {
    let args = write_args("unblock", board, &[], task_id, &[])?;
    Ok(spawn_hermes(hermes, &args, BOARD)?.stdout)
}

/// The reason Hermes stores on the reclaimed run (`manual_reclaim: <reason>` in its history).
pub const TAKE_OFF_REASON: &str = "Taken off in Engine XP";

/// `hermes kanban --board <slug> reassign --reclaim --reason "Taken off in Engine XP" -- <task>
/// none` (#193): the task loses its assignee and stays on the board. Checked live on Hermes
/// 1.1.0 (throwaway board): a running task's worker on this machine gets SIGTERM (SIGKILL after
/// ~5 s), its run ends `reclaimed` with that reason, and the task goes back to `ready` (or to
/// `review` when the run was claimed from review, Hermes's `_retry_status_for_run`); todo,
/// ready and blocked tasks keep their status. The dispatcher skips unassigned tasks (unless the
/// user set `kanban.default_assignee`). An unknown id: Hermes's refusal (stderr, exit 1) comes
/// back as is.
/// The board limit (30 s) covers Hermes's ~5 s wait for the worker to stop.
pub fn kanban_take_off(hermes: &Path, board: &str, task_id: &str) -> Result<String, HermesError> {
    let args = write_args(
        "reassign",
        board,
        &["--reclaim", "--reason", TAKE_OFF_REASON],
        task_id,
        &["none"],
    )?;
    Ok(spawn_hermes(hermes, &args, BOARD)?.stdout)
}

/// `hermes -p <profile> project list` (active projects; the text, parsed in `projects`).
pub fn project_list(hermes: &Path, profile: &str) -> Result<String, HermesError> {
    Ok(spawn_hermes(hermes, &["-p", profile, "project", "list"], QUICK)?.stdout)
}

/// One agent's installed skills (#196): `hermes -p <profile> skills list` (the table, parsed in
/// `skills`; `COLUMNS=500` comes from the one spawn function, one-shot calls only) and, at the
/// same time, `hermes profile show <profile>` for the profile folder. Each listed skill then
/// gets its description through `skills::read_description`, the one local file read
/// (project-file exception); a remote connection (later) must skip that step and leave
/// descriptions empty.
pub fn skills(hermes: &Path, profile: &str) -> Result<Vec<skills::Skill>, HermesError> {
    let (mut rows, dir) = listed_skills(hermes, profile)?;
    for row in &mut rows {
        row.description = skills::read_description(&dir, &row.source, &row.category, &row.name);
    }
    Ok(rows)
}

/// `skills list` and `profile show` in parallel: the rows and the profile folder, the only
/// sources of the path `skills::read_description` / `skills::read_skill_text` open.
fn listed_skills(
    hermes: &Path,
    profile: &str,
) -> Result<(Vec<skills::Skill>, std::path::PathBuf), HermesError> {
    if !valid_profile_name(profile) {
        return Err(HermesError::Spawn {
            command: "hermes skills list".into(),
            message: format!("not a profile name Hermes accepts: {profile:?}"),
        });
    }
    let (list, show) = std::thread::scope(|s| {
        let show = s.spawn(|| spawn_hermes(hermes, &["profile", "show", profile], QUICK));
        let list = spawn_hermes(hermes, &["-p", profile, "skills", "list"], QUICK);
        let show = show.join().unwrap_or_else(|_| {
            Err(HermesError::Spawn {
                command: "hermes profile show".into(),
                message: "the call stopped unexpectedly".into(),
            })
        });
        (list, show)
    });
    let rows = skills::parse_skills_list(&list?.stdout)?;
    let show = show?.stdout;
    let dir = skills::parse_profile_path(&show).ok_or_else(|| HermesError::Parse {
        command: format!("hermes profile show {profile}"),
        message: "could not find the profile's Path line".into(),
        output: show.clone(),
    })?;
    Ok((rows, dir))
}

/// A skill name as the window got it from `skills list` (checked before any call; it is only
/// compared with the rows Hermes lists again, never used to build a path).
fn valid_listed_name(name: &str) -> bool {
    name.trim() == name
        && !name.is_empty()
        && name.len() <= 200
        && !name.chars().any(char::is_control)
}

/// Properties (#204), General tab of an INSTALLED skill: its whole SKILL.md, read when the
/// dialog opens (never before, never cached). The agent's `skills list` and `profile show` are
/// read again here, and the path comes only from Hermes's row with this name AND source (the
/// window's own copy of the row is never trusted for the path); then
/// `skills::read_skill_text` (the widened one-file-read exception, same function as the
/// description). `None` = "Hermes doesn't show this skill's text." (the row is gone, its
/// source is another tier, or the file can't be read within the limits). A remote connection
/// (later) must not call this.
pub fn skill_text(
    hermes: &Path,
    profile: &str,
    name: &str,
    source: &str,
) -> Result<Option<skills::SkillText>, HermesError> {
    if !valid_listed_name(name) || !valid_listed_name(source) {
        return Err(HermesError::Spawn {
            command: "hermes skills list".into(),
            message: format!("not a skill Hermes listed: {name:?} ({source:?})"),
        });
    }
    let (rows, dir) = listed_skills(hermes, profile)?;
    Ok(rows
        .iter()
        .find(|r| r.name == name && r.source == source)
        .and_then(|row| skills::read_skill_text(&dir, row)))
}

/// `skills inspect` fetches from the hub (2.5-5 s measured, plus a cold start).
const INSPECT: Duration = Duration::from_secs(90);
/// `COLUMNS` for `skills inspect`: its text panel is drawn this wide, so long lines don't wrap
/// (a wrap can't be told from a real line break).
const INSPECT_COLUMNS: u16 = 1000;

/// Properties (#204), General tab of a REGISTRY skill (an Add New Skills result):
/// `hermes -p <profile> skills inspect -- <identifier>` with the full identifier from the
/// search row as ONE argv element (so Hermes never takes its "Did you mean" path). Hermes 1.1.0
/// prints only the first 50 lines (hard-coded) and exits 0 even when it finds nothing: the text
/// is there only when its "SKILL.md (first 50 lines)" panel is (`skills::parse_inspect`), else
/// `None`. An identifier starting with `-` (or any the install call refuses) is refused before
/// any call.
pub fn skill_inspect(
    hermes: &Path,
    profile: &str,
    identifier: &str,
) -> Result<Option<skills::SkillText>, HermesError> {
    let command = format!("hermes -p {profile} skills inspect");
    if !valid_profile_name(profile) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a profile name Hermes accepts: {profile:?}"),
        });
    }
    if !skills::valid_identifier(identifier) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a skill identifier from the skills hub: {identifier:?}"),
        });
    }
    let args = ["-p", profile, "skills", "inspect", "--", identifier];
    let out = spawn_hermes_columns(hermes, &args, INSPECT, INSPECT_COLUMNS)?;
    Ok(skills::parse_inspect(&out.stdout).map(|text| skills::SkillText { text, cut: false }))
}

/// Properties (#204), Agents tab: the hub identifier of an installed hub skill, for the install
/// check when the user ticks an agent that doesn't have it. `skills list` doesn't print it;
/// `hermes -p <profile> skills snapshot export -` does (JSON on stdout, from Hermes's hub lock
/// file). `None` when Hermes has no record of that name from that source.
pub fn skill_identifier(
    hermes: &Path,
    profile: &str,
    name: &str,
    source: &str,
) -> Result<Option<String>, HermesError> {
    let command = format!("hermes -p {profile} skills snapshot export -");
    if !valid_profile_name(profile) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a profile name Hermes accepts: {profile:?}"),
        });
    }
    if !valid_listed_name(name) || !valid_listed_name(source) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a skill Hermes listed: {name:?} ({source:?})"),
        });
    }
    let args = ["-p", profile, "skills", "snapshot", "export", "-"];
    let out = spawn_hermes(hermes, &args, QUICK)?;
    skills::parse_snapshot_identifier(&out.stdout, name, source, &command)
}

/// `skills search`: Hermes asks every hub source in parallel with its own 30 s limit (plus a
/// short fallback pass); leave room for that and a cold start.
const SEARCH: Duration = Duration::from_secs(90);

/// Add New Skills (#198): `hermes -p <profile> skills search --json -- <text>`, the user's
/// text as ONE argv element after `--` (so `-h` or `pdf; x` are just the query), results in
/// Hermes's order. Hermes 1.1.0 prints `[]` for nothing found, and also when a hub source
/// fails (it swallows per-source errors, exit 0); its own failures (exit != 0) come back as
/// they are, and output of another shape is a [`HermesError::Parse`].
pub fn skills_search(
    hermes: &Path,
    profile: &str,
    text: &str,
) -> Result<Vec<skills::HubSkill>, HermesError> {
    let command = format!("hermes -p {profile} skills search");
    if !valid_profile_name(profile) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a profile name Hermes accepts: {profile:?}"),
        });
    }
    if !skills::valid_search_text(text) {
        return Err(HermesError::Spawn {
            command,
            message: format!(
                "search text must be 1 to {} characters on one line",
                skills::SEARCH_TEXT_MAX
            ),
        });
    }
    let args = ["-p", profile, "skills", "search", "--json", "--", text];
    let out = spawn_hermes(hermes, &args, SEARCH)?;
    skills::parse_search(&out.stdout, &command)
}

/// `skills install`: Hermes fetches the bundle, scans it and (with `--yes`) copies it; leave
/// room for a slow hub and a cold start (the live check took 4-10 s).
const INSTALL: Duration = Duration::from_secs(180);

/// The argv of every install call (#199): `-p <profile> skills install [--yes] -- <identifier>`.
/// The profile and the identifier are each ONE argv element, checked before any call; the
/// identifier sits after `--`. There is no way to add `--force` here: the window never forces.
fn install_args<'a>(
    profile: &'a str,
    identifier: &'a str,
    yes: bool,
) -> Result<(Vec<&'a str>, String), HermesError> {
    let command = format!("hermes -p {profile} skills install");
    if !valid_profile_name(profile) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a profile name Hermes accepts: {profile:?}"),
        });
    }
    if !skills::valid_identifier(identifier) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a skill identifier from the skills hub: {identifier:?}"),
        });
    }
    let mut args = vec!["-p", profile, "skills", "install"];
    if yes {
        args.push("--yes");
    }
    args.extend_from_slice(&["--", identifier]);
    Ok((args, command))
}

/// The install check (#199): ONE consent run, `hermes -p <profile> skills install --
/// <identifier>` WITHOUT `--yes`. The one spawn function gives one-shot calls no stdin, so
/// Hermes's `Confirm [y/N]:` reads EOF and cancels: it fetches and scans, prints its report and
/// disclaimer, installs nothing (checked live on Hermes 1.1.0, exit 0). A scan block (exit !=
/// 0 with a report and `Not installed:`) is [`skills::InstallCheck::Blocked`]; every other
/// failure comes back as Hermes's error.
pub fn skill_install_check(
    hermes: &Path,
    profile: &str,
    identifier: &str,
) -> Result<skills::InstallCheck, HermesError> {
    let (args, command) = install_args(profile, identifier, false)?;
    match spawn_hermes(hermes, &args, INSTALL) {
        Ok(out) => skills::parse_install_check(&out.stdout, &command),
        Err(HermesError::Exit {
            command: c,
            code,
            stdout,
            stderr,
        }) => skills::blocked_check(&stdout).ok_or(HermesError::Exit {
            command: c,
            code,
            stdout,
            stderr,
        }),
        Err(e) => Err(e),
    }
}

/// Install for one agent (#199), only after the user's Install click:
/// `hermes -p <profile> skills install --yes -- <identifier>`. Hermes fetches and scans again
/// under that agent's own config. "already installed" exits 0 in Hermes 1.1.0, so it comes
/// back as [`skills::InstallResult::Already`], never as installed; a failure (exit != 0, e.g. a
/// scan block or a download error) comes back as Hermes's error.
pub fn skill_install(
    hermes: &Path,
    profile: &str,
    identifier: &str,
) -> Result<skills::InstallResult, HermesError> {
    let (args, command) = install_args(profile, identifier, true)?;
    let out = spawn_hermes(hermes, &args, INSTALL)?;
    skills::parse_install(&out.stdout, &command)
}

/// `skills uninstall` removes local files only; room for a cold start.
const UNINSTALL: Duration = Duration::from_secs(60);

/// Remove for ONE agent (#200), only after the user's Yes: `hermes -p <profile> skills
/// uninstall --yes -- <name>` (`--yes` = Hermes's own non-interactive confirm). The profile
/// and the name are each ONE argv element, checked before any call (a name starting with `-`
/// is refused). Returns Hermes's `Uninstalled '<n>' from <p>` line. Hermes refuses anything
/// that is not hub-installed (exit 1, its `Error:` line on stdout, passed on as is), so an
/// agent's own built-in or local skill of that name is never touched. A cancelled removal
/// (exit 0) is an error too, never a success.
pub fn skill_uninstall(hermes: &Path, profile: &str, name: &str) -> Result<String, HermesError> {
    let command = format!("hermes -p {profile} skills uninstall");
    if !valid_profile_name(profile) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a profile name Hermes accepts: {profile:?}"),
        });
    }
    if !skills::valid_skill_name(name) {
        return Err(HermesError::Spawn {
            command,
            message: format!("not a skill name Hermes listed: {name:?}"),
        });
    }
    let args = ["-p", profile, "skills", "uninstall", "--yes", "--", name];
    let out = spawn_hermes(hermes, &args, UNINSTALL)?;
    skills::parse_uninstall(&out.stdout, &command)
}

/// `hermes -p <profile> config get skills.disabled` -> the agent's global off list. Hermes
/// 1.1.0 answers exit 1 "Config key not set: skills.disabled" when there is none: that is an
/// empty list; any other failure comes back as Hermes wrote it.
fn disabled_skills(hermes: &Path, profile: &str) -> Result<Vec<String>, HermesError> {
    let args = ["-p", profile, "config", "get", skills::DISABLED_KEY];
    match spawn_hermes(hermes, &args, QUICK) {
        Ok(out) => skills::parse_disabled(
            &out.stdout,
            &format!("hermes -p {profile} config get {}", skills::DISABLED_KEY),
        ),
        Err(HermesError::Exit {
            code: Some(1),
            stdout,
            stderr,
            ..
        }) if format!("{stdout}{stderr}").trim()
            == format!("Config key not set: {}", skills::DISABLED_KEY) =>
        {
            Ok(Vec::new())
        }
        Err(e) => Err(e),
    }
}

/// Turns one skill on or off for one agent (#197): Hermes 1.1.0 has no `skills enable|disable`,
/// so this is a read-modify-write of the GLOBAL off list, the way the round-1 facts verified:
/// `config get skills.disabled`, add or remove this one name (every other entry kept as is,
/// also names of skills that are not installed), `config set -- skills.disabled <JSON list>`
/// (the whole value ONE argv element; JSON is YAML flow), then read the list again. Only
/// `skills.disabled` is written (never `skills` as a mapping; `platform_disabled` untouched).
/// When the list read back does not show the change (e.g. a managed pin), the result is
/// [`HermesError::Unchanged`] with what the set printed, minus Hermes's false "not a recognized
/// config key" warning. An essential skill (`hermes-agent`) is refused before any call.
/// Returns the list as read back.
pub fn skill_set_enabled(
    hermes: &Path,
    profile: &str,
    name: &str,
    enabled: bool,
) -> Result<Vec<String>, HermesError> {
    let command = format!("hermes -p {profile} config set {}", skills::DISABLED_KEY);
    let refuse = |message: String| HermesError::Spawn {
        command: command.clone(),
        message,
    };
    if !valid_profile_name(profile) {
        return Err(refuse(format!(
            "not a profile name Hermes accepts: {profile:?}"
        )));
    }
    if name.trim() != name
        || name.is_empty()
        || name.len() > 200
        || name.chars().any(char::is_control)
    {
        return Err(refuse(format!("not a skill name Hermes listed: {name:?}")));
    }
    if skills::ESSENTIAL_SKILLS.contains(&name) {
        return Err(refuse(format!(
            "Hermes keeps {name} on for every agent; it can't be turned off"
        )));
    }
    let mut list = disabled_skills(hermes, profile)?;
    let before = list.clone();
    if enabled {
        list.retain(|n| n != name);
    } else if !list.iter().any(|n| n == name) {
        list.push(name.to_string());
    }
    if list == before {
        return Ok(list); // already as asked: nothing to write
    }
    let value = serde_json::to_string(&list).map_err(|e| refuse(e.to_string()))?;
    let args = [
        "-p",
        profile,
        "config",
        "set",
        "--",
        skills::DISABLED_KEY,
        &value,
    ];
    let printed = spawn_hermes(hermes, &args, QUICK)?.stdout;
    let after = disabled_skills(hermes, profile)?;
    if after.iter().any(|n| n == name) == enabled {
        return Err(HermesError::Unchanged {
            command,
            message: format!(
                "Hermes reported no error, but {} {} {name} when read again",
                skills::DISABLED_KEY,
                if enabled {
                    "still lists"
                } else {
                    "does not list"
                }
            ),
            output: skills::without_key_warning(&printed),
        });
    }
    Ok(after)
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

/// One chat's transcript, as `sessions export --session-id <id>` prints it, cut down to what
/// the Board's read-only run viewer shows (#94). Hermes's text is kept word for word.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatExport {
    pub title: Option<String>,
    /// The working folder Hermes stored for the chat (its `cwd`); null when it has none. The
    /// Board opens an ended run's chat with exactly this folder: any other cwd in
    /// `session/load` makes Hermes move the chat there for good (ACP `_resume` ->
    /// `_move_workspace`), so there is no fallback.
    pub cwd: Option<String>,
    /// Hermes's `ended_at` (epoch seconds); null while the chat is still going.
    pub ended_at: Option<f64>,
    pub messages: Vec<ExportMessage>,
}

/// One message of an exported chat (`user`, `assistant`, `tool`, ...), the fields shown.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportMessage {
    pub role: String,
    /// The text; parts of a multi-part message joined; null when there is none.
    pub content: Option<String>,
    pub tool_calls: Vec<ExportToolCall>,
    pub tool_name: Option<String>,
    pub tool_call_id: Option<String>,
    pub timestamp: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ExportToolCall {
    pub id: Option<String>,
    pub name: Option<String>,
    /// The arguments as Hermes stored them (a JSON text).
    pub arguments: Option<String>,
}

/// A chat id Hermes makes (`local-<hex>`, `20261229_103000_ab12cd`, ...): letters, digits,
/// `-`, `_`, `.`, `:`, starting with a letter or digit, at most 128 chars. Anything else never
/// reaches an argv.
pub fn valid_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id.bytes().enumerate().all(|(i, b)| {
            b.is_ascii_alphanumeric() || (i > 0 && matches!(b, b'-' | b'_' | b'.' | b':'))
        })
}

/// `hermes -p <profile> sessions export --session-id <id> --format jsonl -` (#94): one chat,
/// read-only, for the Board's run viewer (a live board run's chat, which `session/load`
/// refuses while its worker runs). Streamed and cut down to [`ChatExport`] on the fly; nothing
/// is kept or logged. Hermes prints "No session '<id>'. ..." on stdout with exit 1; that text
/// comes back in `Exit.stdout`, unchanged.
pub fn session_export(
    hermes: &Path,
    profile: &str,
    session_id: &str,
) -> Result<ChatExport, HermesError> {
    if !valid_session_id(session_id) {
        return Err(HermesError::Spawn {
            command: "hermes sessions export".into(),
            message: format!("not a chat id Hermes uses: {session_id:?}"),
        });
    }
    let args = [
        "-p",
        profile,
        "sessions",
        "export",
        "--session-id",
        session_id,
        "--format",
        "jsonl",
        "-",
    ];
    let args = checked(profile, &args)?;
    stream_hermes(hermes, &args, EXPORT, read_chat_export)
}

/// The first JSON line of a one-chat export as a [`ChatExport`]; Hermes's own text (not JSON)
/// as [`Unreadable::Text`] (first line, max 2 KB).
pub fn read_chat_export(
    reader: &mut dyn std::io::BufRead,
) -> Result<ChatExport, crate::hermes::Unreadable> {
    use crate::hermes::Unreadable;
    let starts_json = match reader.fill_buf() {
        Ok(buf) => buf
            .iter()
            .find(|b| !b.is_ascii_whitespace())
            .is_some_and(|&b| b == b'{'),
        Err(e) => return Err(Unreadable::Shape(e.to_string())),
    };
    if !starts_json {
        let mut head = Vec::new();
        let _ = std::io::BufRead::read_until(
            &mut std::io::Read::take(&mut *reader, 2048),
            b'\n',
            &mut head,
        );
        return Err(Unreadable::Text(
            String::from_utf8_lossy(&head).trim().to_string(),
        ));
    }
    let shape = |e: String| Unreadable::Shape(format!("unexpected export shape: {e}"));
    let chat: Value = serde_json::Deserializer::from_reader(reader)
        .into_iter::<Value>()
        .next()
        .ok_or_else(|| shape("empty".into()))?
        .map_err(|e| shape(e.to_string()))?;
    let text = |v: Option<&Value>| v.and_then(Value::as_str).map(str::to_string);
    let messages = chat
        .get("messages")
        .and_then(Value::as_array)
        .ok_or_else(|| shape("no messages list".into()))?
        .iter()
        .map(|m| ExportMessage {
            role: text(m.get("role")).unwrap_or_default(),
            content: content_text(m.get("content")),
            tool_calls: m
                .get("tool_calls")
                .and_then(Value::as_array)
                .map(|calls| {
                    calls
                        .iter()
                        .map(|c| ExportToolCall {
                            id: text(c.get("id")).or_else(|| text(c.get("call_id"))),
                            name: text(c.pointer("/function/name")),
                            arguments: text(c.pointer("/function/arguments")),
                        })
                        .collect()
                })
                .unwrap_or_default(),
            tool_name: text(m.get("tool_name")),
            tool_call_id: text(m.get("tool_call_id")),
            timestamp: m.get("timestamp").and_then(Value::as_f64),
        })
        .collect();
    Ok(ChatExport {
        title: text(chat.get("title")),
        // Exactly as stored; only a missing or blank one is "none".
        cwd: text(chat.get("cwd")).filter(|c| !c.trim().is_empty()),
        ended_at: chat.get("ended_at").and_then(Value::as_f64),
        messages,
    })
}

/// A message's content as text: a string as is, the text parts of a multi-part list joined
/// with blank lines, anything else as its JSON; null/empty = none.
fn content_text(v: Option<&Value>) -> Option<String> {
    let text = match v? {
        Value::Null => return None,
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts
            .iter()
            .map(|p| match p.get("text").and_then(Value::as_str) {
                Some(t) => t.to_string(),
                None => p.to_string(),
            })
            .collect::<Vec<_>>()
            .join("\n\n"),
        other => other.to_string(),
    };
    (!text.is_empty()).then_some(text)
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

/// `hermes -p <profile> sessions delete --yes -- <id>`: permanent, only after the user's Yes in
/// Confirm Chat Delete (#131). `--yes` skips Hermes's own y/N prompt (the dialog asked). Hermes
/// refuses a busy chat itself and prints why on stdout with exit 1; that text comes back in
/// `Exit.stdout`, unchanged. Returns what Hermes printed.
pub fn session_delete(hermes: &Path, profile: &str, id: &str) -> Result<String, HermesError> {
    let args = ["-p", profile, "sessions", "delete", "--yes", "--", id];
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
        HermesError::Unchanged {
            command,
            message,
            output,
        } => HermesError::Unchanged {
            command: format!("{command} ({note})"),
            message,
            output,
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
    use crate::hermes::test_support::{fake_hermes, fake_hermes_in, tmp, FakeHermes};

    /// A fake Hermes that logs its argv to `<dir>/argv` and answers per subcommand.
    fn fake(name: &str) -> FakeHermes {
        fake_hermes_in(
            name,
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

    /// One line of `sessions export --session-id <id> --format jsonl -`: the shape Hermes 1.1.0
    /// printed for a kanban worker chat on the throwaway board (#94), text made up and most
    /// fields left out.
    const ONE_CHAT: &str = r#"{"id":"local-5e55a0d1","source":"kanban","title":"Draft the menu page","cwd":"/w/bakery-site","ended_at":null,"messages":[{"role":"user","content":"Work kanban task t_1","tool_calls":null,"tool_name":null,"tool_call_id":null,"timestamp":1798555272.5,"reasoning":"x"},{"role":"assistant","content":"","tool_calls":[{"call_id":"call_s0","function":{"arguments":"{\"command\": \"echo hi\"}","name":"terminal"},"id":"call_s0","type":"function"}],"tool_name":null,"tool_call_id":null,"timestamp":1798555273.1},{"role":"tool","content":"{\"output\": \"hi\"}","tool_calls":null,"tool_name":"terminal","tool_call_id":"call_s0","timestamp":1798555273.3},{"role":"assistant","content":[{"type":"text","text":"Part one."},{"type":"text","text":"Part two."}],"tool_calls":null,"tool_name":null,"tool_call_id":null,"timestamp":null}]}"#;

    #[test]
    fn skills_lists_with_columns_500_and_reads_descriptions_from_the_listed_paths() {
        let home = tmp("skills-home");
        let profile = home.join("profiles/xp196a");
        let skill = |rel: &str, body: &str| {
            let p = profile.join("skills").join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, body).unwrap();
        };
        skill(
            "creative/claude-design/SKILL.md",
            "---\nname: claude-design\ndescription: Design one-off HTML artifacts.\n---\n",
        );
        skill(
            "skill-creator/SKILL.md",
            "---\nname: skill-creator\ndescription: \"Guide for creating skills.\"\n---\n",
        );
        skill("model/SKILL.md", "---\ndescription: >\n  block\n---\n");
        let table = "┃ Name ┃ Category ┃ Source ┃ Trust ┃ Status ┃\n\
            │ model         │          │ local   │ local   │ enabled │\n\
            │ skill-creator │          │ github  │ trusted │ enabled │\n\
            │ claude-design │ creative │ builtin │ builtin │ disabled │\n\
            │ arxiv         │ research │ builtin │ builtin │ enabled │\n\
            0 hub-installed, 4 builtin, 0 local — 3 enabled, 1 disabled\n";
        std::fs::write(home.join("table"), table).unwrap();
        let h = fake_hermes_in(
            "skills-calls",
            &format!(
                "echo \"$*|COLUMNS=$COLUMNS\" >> \"$0.argv\"\n\
                 case \"$1\" in\n  profile) printf '\\nProfile: xp196a\\nPath:    {}\\n' ;;\n  \
                 -p) cat '{}' ;;\nesac",
                profile.display(),
                home.join("table").display()
            ),
        );
        let rows = skills(&h, "xp196a").unwrap();
        let mut calls: Vec<String> = argv(&h).lines().map(String::from).collect();
        calls.sort();
        assert_eq!(
            calls,
            [
                "-p xp196a skills list|COLUMNS=500",
                "profile show xp196a|COLUMNS=500"
            ]
        );
        let got: Vec<_> = rows
            .iter()
            .map(|r| (r.name.as_str(), r.status.as_str(), r.description.as_deref()))
            .collect();
        assert_eq!(
            got,
            [
                ("model", "enabled", None),
                (
                    "skill-creator",
                    "enabled",
                    Some("Guide for creating skills.")
                ),
                (
                    "claude-design",
                    "disabled",
                    Some("Design one-off HTML artifacts.")
                ),
                ("arxiv", "enabled", None),
            ]
        );
    }

    #[test]
    fn skills_refuses_a_bad_profile_name_and_fails_without_a_path_line() {
        let h = fake("skills-bad");
        assert!(matches!(skills(&h, "../x"), Err(HermesError::Spawn { .. })));
        assert_eq!(argv(&h), "");
        let h = fake_hermes_in(
            "skills-nopath",
            "case \"$1\" in\n  profile) echo 'Profile: x' ;;\n  -p) printf '┃ Name ┃ Category ┃ Source ┃ Trust ┃ Status ┃\\n0 hub-installed, 0 builtin, 0 local — 0 enabled, 0 disabled\\n' ;;\nesac",
        );
        match skills(&h, "xp196a") {
            Err(HermesError::Parse {
                command, output, ..
            }) => {
                assert_eq!(command, "hermes profile show xp196a");
                assert_eq!(output, "Profile: x\n");
            }
            other => panic!("{other:?}"),
        }
        // Hermes's own error (exit 1) comes back as is.
        let h = fake_hermes_in(
            "skills-exit",
            "echo \"Error: Profile 'nosuch' does not exist.\"; exit 1",
        );
        assert!(matches!(
            skills(&h, "nosuch"),
            Err(HermesError::Exit { code: Some(1), .. })
        ));
    }

    /// A fake Hermes for #204: `profile show` -> a Path line, `-p <p> skills list` -> `table`.
    fn fake_listing(
        name: &str,
        profile: &Path,
        table: &str,
    ) -> crate::hermes::test_support::FakeHermes {
        // The table lives in the fake's own temp folder, removed with it.
        let h = fake_hermes_in(
            name,
            &format!(
                "echo \"$*|COLUMNS=$COLUMNS\" >> \"$0.argv\"\n\
                 case \"$1\" in\n  profile) printf '\\nProfile: x\\nPath:    {}\\n' ;;\n  \
                 -p) cat \"$(dirname \"$0\")/table\" ;;\nesac",
                profile.display(),
            ),
        );
        std::fs::write(h.with_file_name("table"), table).unwrap();
        h
    }

    #[test]
    fn skill_text_reads_only_the_row_hermes_lists_again_by_name_and_source() {
        let home = tmp("skill-text-home");
        let profile = home.join("profiles/xp204a");
        for rel in ["creative/claude-design", "shadow"] {
            let p = profile.join("skills").join(rel);
            std::fs::create_dir_all(&p).unwrap();
            std::fs::write(p.join("SKILL.md"), format!("# {rel}\n<b>x</b>\r\n")).unwrap();
        }
        let table = "┃ Name ┃ Category ┃ Source ┃ Trust ┃ Status ┃\n\
            │ claude-design │ creative │ builtin │ builtin │ enabled │\n\
            │ shadow        │          │ project │ local   │ enabled │\n\
            0 hub-installed, 1 builtin, 1 local — 2 enabled, 0 disabled\n";
        let h = fake_listing("skill-text", &profile, table);
        assert_eq!(
            skill_text(&h, "xp204a", "claude-design", "builtin").unwrap(),
            Some(skills::SkillText {
                text: "# creative/claude-design\n<b>x</b>\n".into(),
                cut: false
            })
        );
        let mut calls: Vec<String> = argv(&h).lines().map(String::from).collect();
        calls.sort();
        assert_eq!(
            calls,
            [
                "-p xp204a skills list|COLUMNS=500",
                "profile show xp204a|COLUMNS=500"
            ]
        );
        // Another source than Hermes lists, a name it doesn't list, a project-tier row (its file
        // under the profile is a shadowed copy): no text.
        assert_eq!(
            skill_text(&h, "xp204a", "claude-design", "local").unwrap(),
            None
        );
        assert_eq!(skill_text(&h, "xp204a", "nosuch", "builtin").unwrap(), None);
        assert_eq!(skill_text(&h, "xp204a", "shadow", "project").unwrap(), None);
        // Refused before any call.
        let quiet = fake("skill-text-bad");
        for (p, n, s) in [
            ("../x", "a", "builtin"),
            ("xp204a", "a\n", "builtin"),
            ("xp204a", "", "local"),
            ("xp204a", "a", " local"),
        ] {
            assert!(
                matches!(skill_text(&quiet, p, n, s), Err(HermesError::Spawn { .. })),
                "{p} {n:?} {s:?}"
            );
        }
        assert_eq!(argv(&quiet), "");
    }

    fn fixture(name: &str) -> String {
        format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))
    }

    #[test]
    fn skill_inspect_sends_the_identifier_as_one_arg_after_a_double_dash_at_1000_columns() {
        let printing = |name: &str, file: &str| {
            fake_hermes_in(
                name,
                &format!(
                    "for a in \"$@\"; do printf '[%s]' \"$a\" >> \"$0.argv\"; done; echo \"|COLUMNS=$COLUMNS\" >> \"$0.argv\"\ncat '{}'",
                    fixture(file)
                ),
            )
        };
        let h = printing("inspect-ok", "skills-inspect-1.1.0-official.txt");
        let text = skill_inspect(&h, "xp204a", "official/mlops/chroma")
            .unwrap()
            .unwrap();
        assert!(text.text.starts_with("---\nname: chroma\n"));
        assert!(text.text.ends_with("... (361 more lines)"));
        assert!(!text.cut);
        assert_eq!(
            argv(&h),
            "[-p][xp204a][skills][inspect][--][official/mlops/chroma]|COLUMNS=1000\n"
        );
        // Hermes's exit-0 failures: no text.
        for file in [
            "skills-inspect-1.1.0-could-not-find.txt",
            "skills-inspect-1.1.0-no-skill-named.txt",
            "skills-inspect-1.1.0-did-you-mean.txt",
        ] {
            let h = printing("inspect-none", file);
            assert_eq!(
                skill_inspect(&h, "xp204a", "o/r/x").unwrap(),
                None,
                "{file}"
            );
        }
        // Refused before any call: a leading dash, a URL, spaces, a bad profile.
        let quiet = fake("inspect-bad");
        for (p, id) in [
            ("xp204a", "-h"),
            ("xp204a", "--force"),
            ("xp204a", "https://x.test/SKILL.md"),
            ("xp204a", "a b"),
            ("../x", "o/r/x"),
        ] {
            assert!(
                matches!(skill_inspect(&quiet, p, id), Err(HermesError::Spawn { .. })),
                "{p} {id}"
            );
        }
        assert_eq!(argv(&quiet), "");
        // Hermes's own failure (exit != 0) comes back as is.
        let failing = fake_hermes_in("inspect-exit", "echo 'boom'; exit 2");
        assert!(matches!(
            skill_inspect(&failing, "xp204a", "o/r/x"),
            Err(HermesError::Exit { code: Some(2), .. })
        ));
    }

    #[test]
    fn skill_identifier_reads_hermes_snapshot_export_on_stdout() {
        let h = fake_hermes_in(
            "snapshot",
            &format!(
                "for a in \"$@\"; do printf '[%s]' \"$a\" >> \"$0.argv\"; done; echo >> \"$0.argv\"\ncat '{}'",
                fixture("skills-snapshot-1.1.0.json")
            ),
        );
        assert_eq!(
            skill_identifier(&h, "xp204a", "openhue", "official").unwrap(),
            Some("official/smart-home/openhue".into())
        );
        assert_eq!(argv(&h), "[-p][xp204a][skills][snapshot][export][-]\n");
        assert_eq!(
            skill_identifier(&h, "xp204a", "openhue", "local").unwrap(),
            None
        );
        let quiet = fake("snapshot-bad");
        assert!(matches!(
            skill_identifier(&quiet, "-x", "openhue", "official"),
            Err(HermesError::Spawn { .. })
        ));
        assert_eq!(argv(&quiet), "");
    }

    #[test]
    fn skills_search_sends_the_text_as_one_arg_after_a_double_dash() {
        let h = fake_hermes_in(
            "skills-search",
            "printf '%s\\n' \"$@\" --end-- >> \"$0.argv\"\nprintf '[{\"name\":\"docx\",\"identifier\":\"anthropics/skills/skills/docx\",\"source\":\"github\",\"trust_level\":\"trusted\",\"description\":\"Word files.\"}]\\n'",
        );
        let hits = skills_search(&h, "xp198a", "-h; echo $(id) \"x\"").unwrap();
        assert_eq!(
            argv(&h),
            "-p\nxp198a\nskills\nsearch\n--json\n--\n-h; echo $(id) \"x\"\n--end--\n"
        );
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].trust, "trusted");
        assert_eq!(hits[0].identifier, "anthropics/skills/skills/docx");
    }

    #[test]
    fn skills_search_refuses_bad_input_before_any_call_and_passes_hermes_failures_on() {
        let h = fake("skills-search-bad");
        for (profile, text) in [
            ("../x", "docx"),
            ("xp198a", ""),
            ("xp198a", "  "),
            ("xp198a", "a\nb"),
            ("xp198a", &"a".repeat(201)),
        ] {
            assert!(
                matches!(
                    skills_search(&h, profile, text),
                    Err(HermesError::Spawn { .. })
                ),
                "{profile} {text:?}"
            );
        }
        assert_eq!(argv(&h), "");
        // Hermes's own failure comes back as is.
        let h = fake_hermes_in(
            "skills-search-exit",
            "echo 'Error: hub index unavailable' >&2; exit 1",
        );
        match skills_search(&h, "xp198a", "docx") {
            Err(HermesError::Exit { code, stderr, .. }) => {
                assert_eq!(code, Some(1));
                assert_eq!(stderr.trim(), "Error: hub index unavailable");
            }
            other => panic!("{other:?}"),
        }
        // Exit 0 with something that is not the JSON list: a parse error, not a guess.
        let h = fake_hermes_in("skills-search-text", "echo 'No skills found.'");
        match skills_search(&h, "xp198a", "docx") {
            Err(HermesError::Parse {
                command, output, ..
            }) => {
                assert_eq!(command, "hermes -p xp198a skills search");
                assert_eq!(output, "No skills found.\n");
            }
            other => panic!("{other:?}"),
        }
    }

    /// A fake Hermes that logs its argv (one arg per line) and whether stdin was closed, then
    /// prints a recorded Hermes 1.1.0 output and exits with `code`.
    fn install_fake(
        name: &str,
        fixture: &str,
        code: i32,
    ) -> crate::hermes::test_support::FakeHermes {
        let file = format!("{}/tests/fixtures/{fixture}", env!("CARGO_MANIFEST_DIR"));
        fake_hermes_in(
            name,
            &format!(
                "printf '%s\\n' \"$@\" --end-- >> \"$0.argv\"\n\
                 if read -r _; then echo stdin:open >> \"$0.argv\"; else echo stdin:eof >> \"$0.argv\"; fi\n\
                 cat '{file}'\nexit {code}"
            ),
        )
    }

    #[test]
    fn the_install_check_is_one_run_without_yes_and_with_stdin_closed() {
        let h = install_fake("install-check", "skills-install-check-1.1.0-docx.txt", 0);
        let check = skill_install_check(&h, "xp199a", "anthropics/skills/skills/docx").unwrap();
        assert_eq!(
            argv(&h),
            "-p\nxp199a\nskills\ninstall\n--\nanthropics/skills/skills/docx\n--end--\nstdin:eof\n"
        );
        match check {
            skills::InstallCheck::Ready { name, verdict, .. } => {
                assert_eq!((name.as_str(), verdict.as_str()), ("docx", "CAUTION"));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn an_install_is_one_run_per_agent_with_yes_and_already_installed_is_not_success() {
        let h = install_fake("install-ok", "skills-install-1.1.0-installed.txt", 0);
        assert!(matches!(
            skill_install(&h, "xp199b", "openai/skills/skill-creator").unwrap(),
            skills::InstallResult::Installed { .. }
        ));
        assert_eq!(
            argv(&h),
            "-p\nxp199b\nskills\ninstall\n--yes\n--\nopenai/skills/skill-creator\n--end--\nstdin:eof\n"
        );
        let h = install_fake("install-already", "skills-install-1.1.0-already.txt", 0);
        assert!(matches!(
            skill_install(&h, "xp199b", "openai/skills/skill-creator").unwrap(),
            skills::InstallResult::Already { .. }
        ));
        // A download error: exit 1, Hermes's words on stdout, passed on as is.
        let h = install_fake("install-bad", "skills-install-1.1.0-not-found.txt", 1);
        match skill_install(&h, "xp199b", "openai/skills/no-such-skill-xp199") {
            Err(HermesError::Exit { code, stdout, .. }) => {
                assert_eq!(code, Some(1));
                assert!(stdout.contains("Error: Could not download"));
            }
            other => panic!("{other:?}"),
        }
        // The same failure in the check is NOT a block (no scan report): Hermes's error.
        let h = install_fake("check-bad", "skills-install-1.1.0-not-found.txt", 1);
        assert!(matches!(
            skill_install_check(&h, "xp199b", "openai/skills/no-such-skill-xp199"),
            Err(HermesError::Exit { .. })
        ));
    }

    #[test]
    fn an_uninstall_is_one_run_per_agent_with_yes_and_the_name_as_one_arg() {
        let h = install_fake("uninstall-ok", "skills-uninstall-1.1.0-removed.txt", 0);
        assert_eq!(
            skill_uninstall(&h, "xp200a", "openhue").unwrap(),
            "Uninstalled 'openhue' from smart-home/openhue"
        );
        assert_eq!(
            argv(&h),
            "-p\nxp200a\nskills\nuninstall\n--yes\n--\nopenhue\n--end--\nstdin:eof\n"
        );
    }

    #[test]
    fn a_cancelled_or_refused_uninstall_is_an_error_with_hermes_text() {
        // Cancelled: exit 0 in Hermes 1.1.0, never a success.
        let h = install_fake(
            "uninstall-cancel",
            "skills-uninstall-1.1.0-cancelled.txt",
            0,
        );
        match skill_uninstall(&h, "xp200a", "openhue") {
            Err(HermesError::Unchanged { output, .. }) => {
                assert!(output.ends_with("Confirm [y/N]: Cancelled."));
            }
            other => panic!("{other:?}"),
        }
        // Refused (an agent's own local copy is not a hub skill): exit 1, Hermes's words.
        let h = install_fake("uninstall-local", "skills-uninstall-1.1.0-not-hub.txt", 1);
        match skill_uninstall(&h, "xp200c", "openhue") {
            Err(HermesError::Exit { code, stdout, .. }) => {
                assert_eq!(code, Some(1));
                assert!(stdout.starts_with("Error: 'openhue' is not a hub-installed skill"));
            }
            other => panic!("{other:?}"),
        }
        // Exit 0 without "Uninstalled": not a success either.
        let h = install_fake("uninstall-odd", "skills-install-1.1.0-installed.txt", 0);
        assert!(matches!(
            skill_uninstall(&h, "xp200a", "openhue"),
            Err(HermesError::Parse { .. })
        ));
    }

    #[test]
    fn the_uninstall_call_refuses_bad_input_before_any_call() {
        let h = fake("uninstall-refuse");
        for (profile, name) in [
            ("../x", "openhue"),
            ("xp200a", "-h"),
            ("xp200a", "--yes"),
            ("xp200a", ""),
            ("xp200a", "a b"),
            ("xp200a", "a/b"),
            ("xp200a", "a\nb"),
        ] {
            assert!(matches!(
                skill_uninstall(&h, profile, name),
                Err(HermesError::Spawn { .. })
            ));
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn the_install_calls_refuse_bad_input_before_any_call() {
        let h = fake("install-refuse");
        for (profile, id) in [
            ("../x", "openai/skills/skill-creator"),
            ("xp199a", "--force"),
            ("xp199a", "-h"),
            ("xp199a", "a b"),
            ("xp199a", ""),
            ("xp199a", "https://x.test/SKILL.md"),
        ] {
            assert!(matches!(
                skill_install_check(&h, profile, id),
                Err(HermesError::Spawn { .. })
            ));
            assert!(matches!(
                skill_install(&h, profile, id),
                Err(HermesError::Spawn { .. })
            ));
        }
        assert_eq!(argv(&h), "");
    }

    /// The window never forces an install (#199). (1) No argv either install call builds
    /// holds `--force`, whatever the input. (2) The bridge and the app crate have no `--force`
    /// string literal outside tests at all, so no other call can pass it either.
    #[test]
    fn no_argv_ever_holds_force() {
        let h = install_fake("install-force", "skills-install-1.1.0-installed.txt", 0);
        for id in ["openai/skills/skill-creator", "a/--force", "x/-f"] {
            let _ = skill_install(&h, "xp199a", id);
            let _ = skill_install_check(&h, "xp199a", id);
        }
        let log = argv(&h);
        assert!(log.lines().filter(|l| *l == "--yes").count() >= 1);
        assert!(!log
            .lines()
            .any(|l| l == "--force" || l.starts_with("--force=")));
        for (name, src) in [
            ("bridge/src/calls.rs", include_str!("calls.rs")),
            ("bridge/src/skills.rs", include_str!("skills.rs")),
            ("bridge/src/hermes.rs", include_str!("hermes.rs")),
            ("src/main.rs", include_str!("../../src/main.rs")),
        ] {
            let code = src.split("#[cfg(test)]").next().unwrap_or(src);
            let literal = ["\"--", "force\""].concat();
            assert!(!code.contains(&literal), "{name} has a --force literal");
        }
    }

    #[test]
    fn session_export_asks_for_one_chat_with_its_id_as_one_arg() {
        let h = fake_hermes_in(
            "export-one",
            &format!("printf '%s\\n' \"$@\" --end-- >> \"$0.argv\"\ncat <<'EOF'\n{ONE_CHAT}\nEOF"),
        );
        let chat = session_export(&h, "xptest", "local-5e55a0d1").unwrap();
        assert_eq!(
            argv(&h),
            "-p\nxptest\nsessions\nexport\n--session-id\nlocal-5e55a0d1\n--format\njsonl\n-\n--end--\n"
        );
        assert_eq!(chat.title.as_deref(), Some("Draft the menu page"));
        assert_eq!(chat.ended_at, None);
        assert_eq!(chat.cwd.as_deref(), Some("/w/bakery-site"));
        let roles: Vec<&str> = chat.messages.iter().map(|m| m.role.as_str()).collect();
        assert_eq!(roles, ["user", "assistant", "tool", "assistant"]);
        assert_eq!(
            chat.messages[0].content.as_deref(),
            Some("Work kanban task t_1")
        );
        // An empty assistant text with a tool call: no text, the call kept as Hermes stored it.
        assert_eq!(chat.messages[1].content, None);
        assert_eq!(
            chat.messages[1].tool_calls,
            vec![ExportToolCall {
                id: Some("call_s0".into()),
                name: Some("terminal".into()),
                arguments: Some("{\"command\": \"echo hi\"}".into()),
            }]
        );
        assert_eq!(chat.messages[2].tool_call_id.as_deref(), Some("call_s0"));
        assert_eq!(chat.messages[2].tool_name.as_deref(), Some("terminal"));
        assert_eq!(chat.messages[2].timestamp, Some(1798555273.3));
        assert_eq!(
            chat.messages[3].content.as_deref(),
            Some("Part one.\n\nPart two.")
        );
    }

    #[test]
    fn chat_export_cwd_is_none_when_hermes_stored_none_or_a_blank_one() {
        for (row, want) in [
            (ONE_CHAT.replace(r#""cwd":"/w/bakery-site","#, ""), None),
            (ONE_CHAT.replace(r#""/w/bakery-site""#, "null"), None),
            (ONE_CHAT.replace(r#""/w/bakery-site""#, r#""  ""#), None),
            (
                ONE_CHAT.replace("/w/bakery-site", "/w/a b/site "),
                Some("/w/a b/site "),
            ),
        ] {
            let chat = read_chat_export(&mut row.as_bytes()).unwrap();
            assert_eq!(chat.cwd.as_deref(), want, "{row}");
        }
    }

    #[test]
    fn session_export_never_spawns_for_a_bad_id_or_profile() {
        let h = fake("export-bad");
        for id in [
            "",
            "-rf",
            "--all",
            "a b",
            "a/b",
            "a;b",
            "a\nb",
            &"x".repeat(129),
        ] {
            match session_export(&h, "xptest", id) {
                Err(HermesError::Spawn { message, .. }) => {
                    assert!(message.starts_with("not a chat id"), "{message}");
                }
                other => panic!("{id:?}: {other:?}"),
            }
        }
        assert!(matches!(
            session_export(&h, "-p", "local-1"),
            Err(HermesError::Spawn { .. })
        ));
        assert_eq!(argv(&h), "");
        assert!(valid_session_id("local-7f93c240ef41"));
        assert!(valid_session_id("20261229_103000_ab12cd"));
    }

    #[test]
    fn session_export_errors_come_back_as_hermes_wrote_them() {
        // Hermes 1.1.0 on the throwaway profile: this text on stdout, exit 1.
        let h = fake_hermes_in(
            "export-none",
            "echo \"No session 'local-9'. Run: hermes sessions list to find the id.\"; exit 1",
        );
        match session_export(&h, "xptest", "local-9") {
            Err(HermesError::Exit { stdout, code, .. }) => {
                assert_eq!(
                    stdout,
                    "No session 'local-9'. Run: hermes sessions list to find the id."
                );
                assert_eq!(code, Some(1));
            }
            other => panic!("{other:?}"),
        }
        let h = fake_hermes_in("export-shape", "echo '{\"title\": \"x\"}'");
        assert!(matches!(
            session_export(&h, "xptest", "local-9"),
            Err(HermesError::Parse { .. })
        ));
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
        let h = fake_hermes_in("noversion", "printf '\\n'");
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
    fn kanban_list_names_its_board_before_the_verb() {
        let h = fake("kanban");
        let v = kanban_list(&h, "default", false).unwrap();
        assert_eq!(v[0]["id"], "t_1");
        assert_eq!(argv(&h), "kanban --board default list --json\n");
    }

    #[test]
    fn kanban_list_with_archived_adds_the_flag_after_the_verb() {
        let h = fake("kanbanarch");
        kanban_list(&h, "site-2", true).unwrap();
        assert_eq!(argv(&h), "kanban --board site-2 list --json --archived\n");
    }

    #[test]
    fn kanban_list_that_is_not_json_fails_visibly() {
        let h = fake_hermes_in("kanbanbad", "echo 'Board not found'");
        match kanban_list(&h, "default", false) {
            Err(HermesError::Parse {
                output, command, ..
            }) => {
                assert_eq!(output, "Board not found\n");
                assert_eq!(command, "hermes kanban --board default list --json");
            }
            other => panic!("{other:?}"),
        }
    }

    /// Hermes 1.1.0 `boards list --json` (fields as `hermes_cli/kanban.py` prints them),
    /// made-up boards; `db_path`/`default_workdir` point at paths that do not exist.
    const BOARDS: &str = r#"[{"slug":"default","name":"Default","description":"","icon":"","color":"","archived":false,"is_current":true,"project_id":null,"project_profile":null,"counts":{"ready":1},"total":1,"default_workdir":"/nonexistent-xp128/work","db_path":"/nonexistent-xp128/kanban.db"}]"#;

    #[test]
    fn kanban_boards_runs_boards_list_json_and_passes_db_path_through_unopened() {
        let dir = tmp("boards");
        let h = fake_hermes(
            &dir,
            &format!("printf '%s\\n' \"$@\" --end-- >> \"$0.argv\"\nprintf '%s\\n' '{BOARDS}'"),
        );
        let v = kanban_boards(&h).unwrap();
        assert_eq!(argv(&h), "kanban\nboards\nlist\n--json\n--end--\n");
        assert_eq!(v[0]["slug"], "default");
        // Handed on as Hermes printed it, never opened or created.
        assert_eq!(v[0]["db_path"], "/nonexistent-xp128/kanban.db");
        assert_eq!(v[0]["default_workdir"], "/nonexistent-xp128/work");
        assert!(!Path::new("/nonexistent-xp128").exists());
    }

    #[test]
    fn every_board_read_carries_board_before_the_verb_and_never_switch() {
        let h = fake_hermes_in(
            "boardargs",
            r#"printf '%s\n' "$@" --end-- >> "$0.argv"
case "$4" in
  list|runs) printf '[]\n' ;;
  show) printf '{"task":{"id":"t_1"},"parents":[],"children":[],"comments":[],"events":[],"runs":[]}\n' ;;
esac"#,
        );
        kanban_list(&h, "b", false).unwrap();
        kanban_runs(&h, "b", "t_1").unwrap();
        kanban_show(&h, "b", "t_1").unwrap();
        let calls: Vec<Vec<String>> = argv(&h)
            .split("--end--\n")
            .filter(|c| !c.is_empty())
            .map(|c| c.lines().map(str::to_string).collect())
            .collect();
        assert_eq!(calls.len(), 3);
        for (call, verb) in calls.iter().zip(["list", "runs", "show"]) {
            assert_eq!(&call[..4], ["kanban", "--board", "b", verb], "{call:?}");
            assert!(
                !call.iter().any(|a| a == "switch" || a == "--all"),
                "{call:?}"
            );
        }
    }

    #[test]
    fn board_slugs_follow_hermes_form_on_the_exact_string() {
        for ok in ["default", "a", "0", "site-2", "my_board", &"a".repeat(64)] {
            assert!(valid_board_slug(ok), "{ok:?}");
        }
        for bad in [
            "",
            "-h",
            "--all",
            "_a",
            "Default",
            "a b",
            " a",
            "a ",
            "a\n",
            "a/b",
            "../a",
            "a;id",
            "$(id)",
            "é",
            &"a".repeat(65),
        ] {
            assert!(!valid_board_slug(bad), "{bad:?}");
        }
    }

    #[test]
    fn bad_board_slugs_never_reach_argv() {
        let h = fake("slugbad");
        for bad in ["", "-h", "--all", "A", "a b", "a\n", "switch default"] {
            assert!(
                matches!(kanban_list(&h, bad, false), Err(HermesError::Spawn { .. })),
                "{bad:?}"
            );
            assert!(
                matches!(kanban_runs(&h, bad, "t_1"), Err(HermesError::Spawn { .. })),
                "{bad:?}"
            );
            match kanban_show(&h, bad, "t_1") {
                Err(HermesError::Spawn { command, message }) => {
                    assert_eq!(command, "hermes kanban show");
                    assert!(
                        message.starts_with("not a board name Hermes uses"),
                        "{message}"
                    );
                }
                other => panic!("{bad:?}: {other:?}"),
            }
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn kanban_runs_passes_hermes_json_through() {
        let h = fake_hermes_in(
            "runs",
            r#"echo "$*" >> "$0.argv"
printf '[{"profile":"coder","outcome":"completed","ended_at":1798520000,"summary":"Done: x"}]\n'"#,
        );
        let v = kanban_runs(&h, "default", "t_e5a68fe0").unwrap();
        assert_eq!(v[0]["summary"], "Done: x");
        assert_eq!(argv(&h), "kanban --board default runs --json t_e5a68fe0\n");
    }

    #[test]
    fn kanban_runs_refuses_ids_hermes_would_not_make() {
        let h = fake("runsbad");
        for id in ["", "-h", "--all", "t 1", "t;id", "$(id)", "t_1\n"] {
            assert!(
                matches!(
                    kanban_runs(&h, "default", id),
                    Err(HermesError::Spawn { .. })
                ),
                "{id:?}"
            );
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn kanban_runs_errors_come_back_as_hermes_wrote_them() {
        let h = fake_hermes_in("runsfail", "echo 'no such task: t_0' >&2; exit 1");
        match kanban_runs(&h, "default", "t_0") {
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
        let h = fake_hermes_in(
            "show",
            r#"printf '%s\n' "$@" --end-- >> "$0.argv"
printf '{"task":{"id":"t_8835da72","title":"Draft the menu page"},"latest_summary":null,"parents":[],"children":[],"comments":[],"events":[],"runs":[]}\n'"#,
        );
        let v = kanban_show(&h, "site", "t_8835da72").unwrap();
        assert_eq!(v["task"]["title"], "Draft the menu page");
        assert_eq!(
            argv(&h),
            "kanban\n--board\nsite\nshow\n--json\nt_8835da72\n--end--\n"
        );
    }

    #[test]
    fn kanban_show_refuses_bad_ids_before_anything_runs() {
        let h = fake("showbad");
        for id in [
            "", "-h", "--all", "t_x", "t 1", "t_1;id", "$(id)", "t_1\n", "../t_1",
        ] {
            match kanban_show(&h, "default", id) {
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

    /// A fake Hermes that logs one arg per line (`--end--` after each call), then runs `body`.
    fn writer(name: &str, body: &str) -> FakeHermes {
        fake_hermes_in(
            name,
            &format!("printf '%s\\n' \"$@\" --end-- >> \"$0.argv\"\n{body}"),
        )
    }

    #[test]
    fn kanban_comment_puts_the_text_in_one_arg_after_the_id() {
        let h = writer("comment", "echo 'Comment added to t_8835da72'");
        // Lines, quotes, shell characters and a leading dash: one argv element, unchanged.
        let text = "-h Use the blue logo.\nNot \"red\"; $(id) `x` 'y'";
        let out = kanban_comment(&h, "site-2", "t_8835da72", text).unwrap();
        assert_eq!(out, "Comment added to t_8835da72\n");
        assert_eq!(
            argv(&h),
            format!("kanban\n--board\nsite-2\ncomment\n--\nt_8835da72\n{text}\n--end--\n")
        );
    }

    #[test]
    fn kanban_unblock_names_the_board_and_adds_no_reason() {
        let h = writer("unblock", "echo 'Unblocked t_8835da72'");
        assert_eq!(
            kanban_unblock(&h, "default", "t_8835da72").unwrap(),
            "Unblocked t_8835da72\n"
        );
        assert_eq!(
            argv(&h),
            "kanban\n--board\ndefault\nunblock\n--\nt_8835da72\n--end--\n"
        );
    }

    #[test]
    fn board_writes_refuse_bad_ids_boards_and_empty_text_before_anything_runs() {
        let h = writer("writebad", "exit 0");
        for id in ["", "-h", "t_x", "t_1;id", "t_1\n", "--"] {
            assert!(matches!(
                kanban_comment(&h, "default", id, "x"),
                Err(HermesError::Spawn { .. })
            ));
            match kanban_unblock(&h, "default", id) {
                Err(HermesError::Spawn { command, .. }) => {
                    assert_eq!(command, "hermes kanban unblock")
                }
                other => panic!("{id:?}: {other:?}"),
            }
        }
        for bad in ["", "-h", "A", "a b", "switch default"] {
            assert!(matches!(
                kanban_comment(&h, bad, "t_1", "x"),
                Err(HermesError::Spawn { .. })
            ));
            assert!(matches!(
                kanban_unblock(&h, bad, "t_1"),
                Err(HermesError::Spawn { .. })
            ));
        }
        for empty in ["", " ", "\n\t "] {
            match kanban_comment(&h, "default", "t_1", empty) {
                Err(HermesError::Spawn { message, .. }) => assert_eq!(message, "no text to send"),
                other => panic!("{empty:?}: {other:?}"),
            }
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn unblock_refusal_comes_back_as_hermes_wrote_it() {
        // Hermes 1.1.0 `_cmd_unblock` on a task that is not blocked: stderr, exit 1.
        let h = writer(
            "unblockfail",
            "echo 'cannot unblock t_1 (not blocked/scheduled?)' >&2; exit 1",
        );
        match kanban_unblock(&h, "default", "t_1") {
            Err(HermesError::Exit {
                stderr,
                code,
                command,
                ..
            }) => {
                assert_eq!(stderr, "cannot unblock t_1 (not blocked/scheduled?)\n");
                assert_eq!(code, Some(1));
                assert_eq!(command, "hermes kanban --board default unblock -- t_1");
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn kanban_take_off_reclaims_and_unassigns_on_the_named_board() {
        let h = writer(
            "takeoff",
            "echo 'Reassigned t_8835da72 to (unassigned) (claim reclaimed)'",
        );
        assert_eq!(
            kanban_take_off(&h, "site-2", "t_8835da72").unwrap(),
            "Reassigned t_8835da72 to (unassigned) (claim reclaimed)\n"
        );
        // Our fixed options before `--`, the id and `none` after it (argparse reads `none` as
        // the profile: Hermes's word for unassigned).
        assert_eq!(
            argv(&h),
            "kanban\n--board\nsite-2\nreassign\n--reclaim\n--reason\nTaken off in Engine XP\n--\nt_8835da72\nnone\n--end--\n"
        );
    }

    #[test]
    fn kanban_take_off_refuses_bad_ids_and_boards_before_anything_runs() {
        let h = writer("takeoffbad", "exit 0");
        for id in ["", "-h", "t_x", "t_1;id", "t_1\n", "--", "none"] {
            match kanban_take_off(&h, "default", id) {
                Err(HermesError::Spawn { command, .. }) => {
                    assert_eq!(command, "hermes kanban reassign")
                }
                other => panic!("{id:?}: {other:?}"),
            }
        }
        for bad in ["", "-h", "A", "a b", "switch default"] {
            assert!(matches!(
                kanban_take_off(&h, bad, "t_1"),
                Err(HermesError::Spawn { .. })
            ));
        }
        assert_eq!(argv(&h), "");
    }

    #[test]
    fn take_off_refusal_comes_back_as_hermes_wrote_it() {
        // Hermes 1.1.0 `_cmd_reassign` on an unknown id (checked on the throwaway board).
        let h = writer(
            "takeofffail",
            "echo 'cannot reassign t_1 (unknown id, or still running — pass --reclaim to release first)' >&2; exit 1",
        );
        match kanban_take_off(&h, "default", "t_1") {
            Err(HermesError::Exit {
                stderr,
                code,
                command,
                ..
            }) => {
                assert!(
                    stderr.starts_with("cannot reassign t_1 (unknown id"),
                    "{stderr}"
                );
                assert_eq!(code, Some(1));
                assert_eq!(
                    command,
                    // The shown command line (args joined by spaces, as for every call).
                    "hermes kanban --board default reassign --reclaim --reason Taken off in Engine XP -- t_1 none"
                );
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn kanban_show_errors_come_back_as_hermes_wrote_them() {
        // Hermes 1.1.0: `no such task: <id>` on stderr, exit 1 (checked on the throwaway board).
        let h = fake_hermes_in("showfail", "echo 'no such task: t_0' >&2; exit 1");
        match kanban_show(&h, "default", "t_0") {
            Err(HermesError::Exit { stderr, code, .. }) => {
                assert_eq!(stderr, "no such task: t_0\n");
                assert_eq!(code, Some(1));
            }
            other => panic!("{other:?}"),
        }
        let h = fake_hermes_in("shownotjson", "echo 'Board not found'");
        match kanban_show(&h, "default", "t_0") {
            Err(HermesError::Parse {
                output, command, ..
            }) => {
                assert_eq!(output, "Board not found\n");
                assert_eq!(command, "hermes kanban --board default show --json t_0");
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
        let h = fake_hermes_in(
            "status-paused",
            &format!("echo \"$*\" >> \"$0.argv\"\nprintf '%s' '{paused}'"),
        );
        assert_eq!(
            pause_state(&h).unwrap().as_deref(),
            Some("⏸️  PAUSED (global emergency stop — reason: lunch; `hermes resume` to lift)")
        );
        assert_eq!(argv(&h), "status\n");
        let h = fake_hermes_in("status-running", "printf '  Model:  x\\n  Jobs:  0\\n'");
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

    #[test]
    fn delete_passes_the_id_as_one_arg_after_yes_and_dashes() {
        let h = one_arg_per_line("delete");
        session_delete(&h, "xptest", "-20261229_1 x").unwrap();
        assert_eq!(
            argv(&h),
            "-p\nxptest\nsessions\ndelete\n--yes\n--\n-20261229_1 x\n--end--\n"
        );
        // A name Hermes would not accept never reaches an argv.
        let err = session_delete(&h, "../x", "20261229_1").unwrap_err();
        assert!(matches!(err, HermesError::Spawn { .. }));
        assert_eq!(argv(&h).matches("--end--").count(), 1);
    }

    #[test]
    fn delete_refusal_comes_back_with_hermes_text() {
        // Hermes 1.1.0 `_cmd_delete`: the refusal on stdout, exit 1.
        let h = fake_hermes_in(
            "delete-busy",
            "echo \"Cannot delete session 'abc': it has a queued or running turn. Wait for it to finish (or stop it), then retry.\"\nexit 1",
        );
        match session_delete(&h, "xptest", "abc").unwrap_err() {
            HermesError::Exit { code, stdout, .. } => {
                assert_eq!(code, Some(1));
                assert!(stdout.starts_with("Cannot delete session 'abc': it has a queued"));
            }
            other => panic!("not an exit: {other:?}"),
        }
    }

    /// A fake Hermes that writes each arg on its own line, ending each call with `--end--`.
    fn one_arg_per_line(name: &str) -> FakeHermes {
        fake_hermes_in(
            name,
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
        let h = fake_hermes_in(
            "createfail",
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
    fn fake_config(name: &str, old: Option<&str>, fail: &[&str]) -> FakeHermes {
        let h = fake_hermes_in(
            name,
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

    /// A fake Hermes for `config get/set skills.disabled` (#197), printing what Hermes 1.1.0
    /// printed on the throwaway profile: one arg per line in `$0.argv`; the Nth `config get`
    /// prints `$0.getN` (exit 1 "Config key not set" when that file is missing; the false key
    /// warning on stderr); `config set` prints Hermes's success lines with the warning, or fails
    /// (exit 1) when `$0.setfail` exists.
    fn fake_disabled(name: &str, gets: &[Option<&str>]) -> FakeHermes {
        let h = fake_hermes_in(
            name,
            r#"printf '%s\n' "$@" --end-- >> "$0.argv"
if [ "$4" = get ]; then
  n=$(( $(cat "$0.n" 2>/dev/null || echo 0) + 1 )); echo $n > "$0.n"
  if [ -f "$0.get$n" ]; then
    cat "$0.get$n"
    echo "⚠ 'skills.disabled' is not a recognized config key — Hermes may not read it; the value printed above comes from your config file." >&2
    exit 0
  fi
  echo "Config key not set: $5" >&2; exit 1
fi
if [ -f "$0.setfail" ]; then echo "✗ config.yaml is read-only"; exit 1; fi
echo "✓ Set $6 = $7 in /h/.hermes/profiles/$2/config.yaml"
echo "⚠ '$6' is not a recognized config key — it was saved anyway, but Hermes may not read it."
echo "  (Use --force to skip this notice.)""#,
        );
        for (i, get) in gets.iter().enumerate() {
            if let Some(text) = get {
                std::fs::write(h.with_extension(format!("get{}", i + 1)), text).unwrap();
            }
        }
        h
    }

    #[test]
    fn turning_off_adds_one_name_keeps_every_other_entry_and_reads_back() {
        let h = fake_disabled(
            "skill-off",
            &[
                Some("  - codex\n  - not-installed-any-more\n"),
                Some("  - codex\n  - not-installed-any-more\n  - humanizer\n"),
            ],
        );
        let after = skill_set_enabled(&h, "xp197a", "humanizer", false).unwrap();
        assert_eq!(after, ["codex", "not-installed-any-more", "humanizer"]);
        assert_eq!(
            config_calls(&h),
            [
                "-p | xp197a | config | get | skills.disabled",
                r#"-p | xp197a | config | set | -- | skills.disabled | ["codex","not-installed-any-more","humanizer"]"#,
                "-p | xp197a | config | get | skills.disabled",
            ]
        );
    }

    #[test]
    fn turning_on_removes_only_that_name_and_an_unset_key_is_an_empty_list() {
        let h = fake_disabled(
            "skill-on",
            &[Some("  - codex\n  - humanizer\n"), Some("  - humanizer\n")],
        );
        assert_eq!(
            skill_set_enabled(&h, "xp197a", "codex", true).unwrap(),
            ["humanizer"]
        );
        assert!(config_calls(&h)[1].ends_with(r#"skills.disabled | ["humanizer"]"#));

        // Key not set yet: the first switch-off writes a one-name list.
        let h = fake_disabled("skill-off-unset", &[None, Some("  - codex\n")]);
        assert_eq!(
            skill_set_enabled(&h, "xp197a", "codex", false).unwrap(),
            ["codex"]
        );
        assert!(config_calls(&h)[1].ends_with(r#"skills.disabled | ["codex"]"#));

        // Last one back on: `[]`.
        let h = fake_disabled("skill-on-last", &[Some("  - codex\n"), Some("[]\n")]);
        assert_eq!(
            skill_set_enabled(&h, "xp197a", "codex", true).unwrap(),
            Vec::<String>::new()
        );
        assert!(config_calls(&h)[1].ends_with("skills.disabled | []"));
    }

    #[test]
    fn a_switch_already_as_asked_writes_nothing() {
        let h = fake_disabled("skill-same", &[None]);
        assert_eq!(
            skill_set_enabled(&h, "xp197a", "codex", true).unwrap(),
            Vec::<String>::new()
        );
        let h2 = fake_disabled("skill-same-off", &[Some("  - codex\n")]);
        assert_eq!(
            skill_set_enabled(&h2, "xp197a", "codex", false).unwrap(),
            ["codex"]
        );
        assert_eq!(config_calls(&h).len() + config_calls(&h2).len(), 2);
    }

    #[test]
    fn a_set_the_list_does_not_show_is_an_error_with_hermes_text_without_the_false_warning() {
        let h = fake_disabled("skill-pinned", &[Some("[]\n"), Some("[]\n")]);
        match skill_set_enabled(&h, "xp197a", "codex", false) {
            Err(HermesError::Unchanged {
                command,
                message,
                output,
            }) => {
                assert_eq!(command, "hermes -p xp197a config set skills.disabled");
                assert_eq!(
                    message,
                    "Hermes reported no error, but skills.disabled does not list codex when read again"
                );
                assert_eq!(
                    output,
                    r#"✓ Set skills.disabled = ["codex"] in /h/.hermes/profiles/xp197a/config.yaml"#
                );
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_failed_set_or_get_comes_back_as_hermes_wrote_it() {
        let h = fake_disabled("skill-setfail", &[Some("[]\n")]);
        std::fs::write(h.with_extension("setfail"), "").unwrap();
        match skill_set_enabled(&h, "xp197a", "codex", false) {
            Err(HermesError::Exit { code, stdout, .. }) => {
                assert_eq!(code, Some(1));
                assert_eq!(stdout, "✗ config.yaml is read-only\n");
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(config_calls(&h).len(), 2, "no read-back after a failed set");

        let h = fake_disabled("skill-oddget", &[Some("codex\n")]);
        assert!(matches!(
            skill_set_enabled(&h, "xp197a", "humanizer", false),
            Err(HermesError::Parse { .. })
        ));
        assert_eq!(
            config_calls(&h).len(),
            1,
            "never written after a list it could not read"
        );
    }

    #[test]
    fn hermes_agent_and_bad_names_never_reach_the_cli() {
        let h = fake_disabled("skill-refuse", &[Some("[]\n")]);
        for (profile, name) in [
            ("xp197a", "hermes-agent"),
            ("../x", "codex"),
            ("xp197a", ""),
            ("xp197a", " codex"),
            ("xp197a", "co\ndex"),
        ] {
            for enabled in [true, false] {
                assert!(
                    matches!(
                        skill_set_enabled(&h, profile, name, enabled),
                        Err(HermesError::Spawn { .. })
                    ),
                    "{profile} {name:?}"
                );
            }
        }
        assert!(config_calls(&h).is_empty());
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
        let h = fake_hermes_in("projcreatefail", &format!("echo \"{text}\" >&2; exit 2"));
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

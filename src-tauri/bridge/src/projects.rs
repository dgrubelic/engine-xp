//! Hermes projects and which chats belong to them (#21). Data only; the desktop folders, the
//! project folder window, the agent window and My Computer read the [`Snapshot`].
//!
//! Where the data comes from (Hermes 1.1.0, facts: hamon-cto `engine-xp-chats-redraw-facts.md`):
//! - Projects: `hermes -p <profile> project list` (slugs only, archived left out), then
//!   `project show <slug>` for id, name, primary and folders. Keyed on the id: slugs do not
//!   follow names.
//! - Chats: `hermes -p <profile> sessions export --format jsonl -`, read as a stream and cut down
//!   to metadata on the fly ([`read_export`]). Transcripts are never kept or logged.
//!   `sessions list --workspace` is NOT used: it false-matches (`site` also finds `site-old`).
//!
//! The rules below are Hermes's own, copied from its source, not ideas of ours:
//! - Which chats count: what plain `sessions list` shows ([`listed`]).
//! - Which project a chat is in: the Hermes desktop's longest-folder rule ([`place`]).
//! - Path compare: Unicode NFC + trailing-slash strip, nothing more (no symlinks, no case).
//!
//! Ours (the founder's merge rules for desktop folders): one folder per primary path across
//! profiles, the most common name as label, other names as "Also called", and a `same_name`
//! flag so the UI shows the path under names used by more than one folder.

use crate::calls;
use crate::hermes::{valid_profile_name, HermesError, Unreadable};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::io::BufRead;
use std::path::Path;
use unicode_normalization::UnicodeNormalization;

/// A project as `hermes project show` prints it (one profile). Deserialize: the UI hands the
/// snapshot's projects back for placing board tasks ([`place_tasks`]).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub profile: String,
    /// `p_<hex>`: the key. Unique per profile only.
    pub id: String,
    pub slug: String,
    pub name: String,
    pub primary: Option<String>,
    /// All folders, primary included, as Hermes prints them.
    pub folders: Vec<String>,
    #[serde(skip)]
    pub archived: bool,
}

/// One desktop folder: one primary path (projects of several profiles merged), or one
/// folder-less project on its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    /// Stable key: the compared primary path (`/a/b`), or `profile:<profile>/<id>` for a project
    /// without folders.
    pub key: String,
    /// Most common name among the merged projects (tie: alphabetical first).
    pub name: String,
    /// The primary path as Hermes printed it (first project's spelling); `None` without folders.
    pub path: Option<String>,
    /// The other names, each with the profiles that use it ("Also called: My Site (xp12b)").
    pub also_called: Vec<OtherName>,
    /// Another folder has the same `name`: show `path` under the name (founder, 2026-12-29).
    pub same_name: bool,
    /// The merged projects, in profile order.
    pub projects: Vec<Project>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherName {
    pub name: String,
    pub profiles: Vec<String>,
}

/// One chat's metadata (never its messages).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    pub profile: String,
    /// Hermes's session id (open it with ACP `session/load`).
    pub id: String,
    pub title: Option<String>,
    /// `cli`, `local` (ACP), `telegram`, ... as Hermes stores it.
    pub source: Option<String>,
    pub cwd: Option<String>,
    pub git_repo_root: Option<String>,
    /// Unix seconds.
    pub last_active: Option<f64>,
    pub started_at: Option<f64>,
    /// Hermes's pin (`sessions pin`, the Desktop's "Pinned" section).
    pub pinned: bool,
    /// Compressed by Hermes into more than one session row (a compression chain, see
    /// [`project_compression_tips`]). Hermes 1.1.0's CLI `sessions delete` removes one row of
    /// such a chain only, so Chats refuses to delete it (#131).
    pub compressed: bool,
    /// The project it is in (id in its own profile); `None` = Hermes's "No project".
    pub project_id: Option<String>,
    /// The desktop folder it shows in ([`Folder::key`]); `None` = My Computer.
    pub folder: Option<String>,
}

/// A profile whose projects or chats could not be read. Its chats are left out entirely (they
/// would otherwise land in "No project" by mistake); the UI shows `error` as Hermes wrote it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileError {
    pub profile: String,
    pub error: HermesError,
}

/// Everything the windows need, read on open and on refresh (never polled).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    /// Sorted by name, then path.
    pub folders: Vec<Folder>,
    /// Newest first (last active, else started; then id), like Hermes.
    pub chats: Vec<Chat>,
    pub errors: Vec<ProfileError>,
}

// ---- Reading Hermes ------------------------------------------------------------------------

/// Read every profile's projects and chats (profiles in parallel, `show` calls in parallel) and
/// build the snapshot. Profile names that Hermes would not accept never reach an argv.
pub fn load(hermes: &Path, profiles: &[String]) -> Snapshot {
    let results: Vec<_> = std::thread::scope(|s| {
        let handles: Vec<_> = profiles
            .iter()
            .map(|p| s.spawn(move || (p.clone(), load_profile(hermes, p))))
            .collect();
        handles
            .into_iter()
            .map(|h| h.join().expect("profile reader panicked"))
            .collect()
    });
    let mut projects = Vec::new();
    let mut rows = Vec::new();
    let mut errors = Vec::new();
    for (profile, result) in results {
        match result {
            Ok((p, r)) => {
                projects.extend(p);
                rows.extend(r.into_iter().map(|row| (profile.clone(), row)));
            }
            Err(error) => errors.push(ProfileError { profile, error }),
        }
    }
    build(projects, rows, errors)
}

/// One profile: its active projects and its listed chats, or the first error.
fn load_profile(hermes: &Path, profile: &str) -> Result<(Vec<Project>, Vec<Row>), HermesError> {
    if !valid_profile_name(profile) {
        return Err(HermesError::Parse {
            command: "hermes profile list".into(),
            message: format!("not a profile name Hermes accepts: {profile:?}"),
            output: String::new(),
        });
    }
    std::thread::scope(|s| {
        let chats = s.spawn(|| calls::sessions_export(hermes, profile));
        let projects = load_projects(hermes, profile);
        let chats = chats.join().expect("sessions export panicked");
        Ok((projects?, chats?))
    })
}

/// `project list`, then every `project show` in parallel; archived projects dropped.
fn load_projects(hermes: &Path, profile: &str) -> Result<Vec<Project>, HermesError> {
    let slugs = parse_project_list(&calls::project_list(hermes, profile)?)?;
    let texts: Vec<_> = std::thread::scope(|s| {
        let shows: Vec<_> = slugs
            .iter()
            .map(|slug| s.spawn(move || calls::project_show(hermes, profile, slug)))
            .collect();
        shows
            .into_iter()
            .map(|h| h.join().expect("project show panicked"))
            .collect()
    });
    let mut out = Vec::new();
    for (slug, text) in slugs.iter().zip(texts) {
        let project = parse_project_show(profile, slug, &text?)?;
        if !project.archived {
            out.push(project);
        }
    }
    Ok(out)
}

/// Slugs from `hermes project list`, in Hermes's order. Lines look like
/// `* site                     Site  [2 folder(s)]` (`*` = active project). Only the slug is
/// taken; names may hold spaces or brackets, so they come from `show`.
pub fn parse_project_list(out: &str) -> Result<Vec<String>, HermesError> {
    let fail = |message: String| HermesError::Parse {
        command: "hermes project list".into(),
        message,
        output: out.to_string(),
    };
    if out.trim_start().starts_with("No projects") {
        return Ok(Vec::new());
    }
    let mut slugs = Vec::new();
    for line in out.lines().filter(|l| !l.trim().is_empty()) {
        let rest = line.strip_prefix("* ").unwrap_or(line);
        let slug = rest.split_whitespace().next().unwrap_or_default();
        if !line.contains("folder(s)]") || slug.starts_with('-') {
            return Err(fail(format!("unexpected line: {line:?}")));
        }
        slugs.push(slug.to_string());
    }
    Ok(slugs)
}

/// `hermes project show <slug>`:
/// ```text
/// site  [p_9dbc3c85] (archived)
///   name:    Site
///   primary: /Users/someone/code/site
///   folders:
///     * /Users/someone/code/site
///       /Users/someone/code/other
/// ```
/// `(archived)`, `primary:` and `folders:` may be missing.
pub fn parse_project_show(profile: &str, slug: &str, out: &str) -> Result<Project, HermesError> {
    let fail = |message: &str| HermesError::Parse {
        command: format!("hermes project show {slug}"),
        message: message.into(),
        output: out.to_string(),
    };
    let mut lines = out.lines();
    let head = lines.next().unwrap_or_default();
    let after_slug = head
        .strip_prefix(slug)
        .ok_or_else(|| fail("first line does not start with the project's slug"))?;
    let (id, tail) = after_slug
        .trim_start()
        .strip_prefix('[')
        .and_then(|r| r.split_once(']'))
        .ok_or_else(|| fail("no [id] after the slug"))?;
    let (mut name, mut primary, mut folders, mut in_folders) = (None, None, Vec::new(), false);
    for line in lines {
        let body = line.trim_start();
        if let Some(v) = body.strip_prefix("name:") {
            name = Some(v.trim_start().to_string());
        } else if let Some(v) = body.strip_prefix("primary:") {
            primary = Some(v.trim_start().to_string());
        } else if body == "folders:" {
            in_folders = true;
        } else if in_folders && !body.is_empty() {
            folders.push(body.strip_prefix("* ").unwrap_or(body).to_string());
        }
    }
    let name = name.ok_or_else(|| fail("no name: line"))?;
    if id.is_empty() {
        return Err(fail("empty project id"));
    }
    Ok(Project {
        profile: profile.into(),
        id: id.into(),
        slug: slug.into(),
        name,
        primary: primary.or_else(|| folders.first().cloned()),
        folders,
        archived: tail.trim() == "(archived)",
    })
}

/// The metadata of one exported chat. Every other field (`messages`, `system_prompt`, ...) is
/// skipped by the parser without being stored.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Row {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub git_repo_root: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub parent_session_id: Option<String>,
    #[serde(default)]
    pub archived: Option<Value>,
    #[serde(default)]
    pub hidden: Option<Value>,
    /// Hermes's durable keep flag (`sessions pin`), behind its Desktop's "Pinned" section.
    #[serde(default)]
    pub pinned: Option<Value>,
    #[serde(default)]
    pub message_count: Option<u64>,
    /// JSON text (or an object); only its `_branched_from` / `_reset_from` / `_delegate_from`
    /// markers are read.
    #[serde(default)]
    pub model_config: Option<Value>,
    #[serde(default)]
    pub last_active: Option<f64>,
    #[serde(default)]
    pub started_at: Option<f64>,
    #[serde(default)]
    pub ended_at: Option<f64>,
    /// `compression` marks a chat continued in a new segment (see [`project_compression_tips`]).
    #[serde(default)]
    pub end_reason: Option<String>,
    #[serde(default)]
    pub created_source: Option<String>,
    /// Not in the export: set by [`project_compression_tips`] when the chat has more than one
    /// segment.
    #[serde(skip)]
    pub compressed: bool,
}

/// What Hermes 1.1.0 prints instead of JSON lines when a profile has no chats (exit 0).
const NO_SESSIONS: &str = "No sessions found.";

/// Stream-parse `sessions export --format jsonl` output into the chats plain `sessions list`
/// shows ([`listed`], compressed chats projected onto their tips). On a shape we don't
/// understand: [`Unreadable::Shape`] without the output (it would hold transcripts). Output
/// that is not JSON at all is Hermes's own text (e.g. an `Error: ...` it printed on stdout):
/// [`Unreadable::Text`] with its first line only (max 2 KB); "No sessions found." = no chats.
pub fn read_export(reader: &mut dyn BufRead) -> Result<Vec<Row>, Unreadable> {
    let starts_json = match reader.fill_buf() {
        Ok(buf) => buf
            .iter()
            .find(|b| !b.is_ascii_whitespace())
            .is_none_or(|&b| b == b'{'),
        Err(e) => return Err(Unreadable::Shape(e.to_string())),
    };
    if !starts_json {
        let mut head = Vec::new();
        let _ = std::io::Read::take(&mut *reader, 2048).read_until(b'\n', &mut head);
        let line = String::from_utf8_lossy(&head).trim().to_string();
        return if line == NO_SESSIONS {
            Ok(Vec::new())
        } else {
            Err(Unreadable::Text(line))
        };
    }
    let mut rows = Vec::new();
    for row in serde_json::Deserializer::from_reader(reader).into_iter::<Row>() {
        rows.push(row.map_err(|e| Unreadable::Shape(format!("unexpected export shape: {e}")))?);
    }
    Ok(project_compression_tips(rows))
}

/// The [`listed`] rows, each compressed chat shown with its live tip's fields, the way
/// `sessions list` does (`session_list.py` `project_compression_tips`): title (an untitled tip
/// takes the nearest titled segment's), last active, cwd and git root come from the tip; the
/// ROOT id stays (ACP's logical id for `session/load`), as do `started_at` and `project_id`.
pub fn project_compression_tips(rows: Vec<Row>) -> Vec<Row> {
    let mut children: HashMap<&str, Vec<&Row>> = HashMap::new();
    for r in &rows {
        if let Some(parent) = r.parent_session_id.as_deref().filter(|p| !p.is_empty()) {
            children.entry(parent).or_default().push(r);
        }
    }
    let mut out = Vec::new();
    for root in rows.iter().filter(|r| listed(r)) {
        let mut chain = vec![root];
        while let Some(next) = next_segment(chain[chain.len() - 1], &children) {
            if chain.iter().any(|r| r.id == next.id) || chain.len() >= 1000 {
                break;
            }
            chain.push(next);
        }
        let mut row = root.clone();
        if let [segments @ .., tip] = chain.as_slice() {
            if !segments.is_empty() {
                row.title = tip
                    .title
                    .clone()
                    .or_else(|| segments.iter().rev().find_map(|s| s.title.clone()));
                row.last_active = tip.last_active;
                row.cwd = tip.cwd.clone();
                row.git_repo_root = tip.git_repo_root.clone();
                row.compressed = true;
            }
        }
        out.push(row);
    }
    out
}

/// The continuation of a chat that ended with `compression` (compression.py `_CHAIN_STEP_SQL`):
/// a child that is no branch, reset, sub-agent or `tool` run; preferring one that was itself
/// compressed, then a live one, then the most recently active. Not copied: the legacy reset
/// heuristic for rows without a `_reset_from` marker.
fn next_segment<'a>(current: &Row, children: &HashMap<&str, Vec<&'a Row>>) -> Option<&'a Row> {
    if current.end_reason.as_deref() != Some("compression") {
        return None;
    }
    let worker = current.created_source.as_deref() == Some("subagent")
        || current.source.as_deref() == Some("subagent")
        || config_marker(current, "_delegate_from");
    let rank = |r: &Row| match (r.end_reason.as_deref(), r.ended_at) {
        (Some("compression"), _) => 0,
        (_, None) => 1,
        _ => 2,
    };
    let time = |r: &Row| r.last_active.or(r.started_at).unwrap_or(0.0);
    children
        .get(current.id.as_str())?
        .iter()
        .copied()
        .filter(|c| {
            !config_has(c, "_branched_from")
                && !config_has(c, "_delegate_from")
                && !config_has(c, "_reset_from")
                && c.source.as_deref() != Some("tool")
                && (worker || c.created_source.as_deref() != Some("subagent"))
        })
        .min_by(|a, b| {
            rank(a)
                .cmp(&rank(b))
                .then_with(|| time(b).total_cmp(&time(a)))
                .then_with(|| {
                    b.started_at
                        .unwrap_or(0.0)
                        .total_cmp(&a.started_at.unwrap_or(0.0))
                })
                .then_with(|| b.id.cmp(&a.id))
        })
}

/// The row's `model_config` as JSON (Hermes stores it as JSON text).
fn model_config(row: &Row) -> Option<Value> {
    match &row.model_config {
        Some(Value::String(s)) => serde_json::from_str::<Value>(s).ok(),
        Some(v @ Value::Object(_)) => Some(v.clone()),
        _ => None,
    }
}

/// `model_config` has `key` with a non-empty value (Hermes's `COALESCE(..., '') <> ''`).
fn config_marker(row: &Row, key: &str) -> bool {
    model_config(row)
        .and_then(|c| c.get(key).cloned())
        .is_some_and(|v| !v.is_null() && v != "")
}

/// `model_config` has `key` with any non-null value (Hermes's `json_extract(...) IS NOT NULL`).
fn config_has(row: &Row, key: &str) -> bool {
    model_config(row)
        .and_then(|c| c.get(key).cloned())
        .is_some_and(|v| !v.is_null())
}

/// Sources plain `hermes sessions list` leaves out (`_AUTOMATED_SOURCES`, sessions_cmd.py).
const AUTOMATED_SOURCES: [&str; 6] = ["cron", "webhook", "push", "kanban", "tool", "oneshot"];

/// The chats plain `hermes sessions list` shows (sessions_cmd.py `_listing_scope` +
/// `_session_filter_where`): not archived, not hidden, not an automated source, at least one
/// message, and no child rows except branches and resets (sub-agent runs and compression
/// continuations are hidden; the conversation shows as its root, with its tip's fields via
/// [`project_compression_tips`]).
/// Not copied: the voice-only-chat and compression-lineage exceptions to the message floor,
/// the legacy branch heuristic for rows without markers, and local reset lineages (Hermes
/// joins them through its `state_meta` receipts, which the export does not carry, so such a
/// chat may show as two rows).
pub fn listed(row: &Row) -> bool {
    let marker = |key: &str| config_marker(row, key);
    let child_ok = row.parent_session_id.as_deref().unwrap_or("").is_empty()
        || marker("_branched_from")
        || marker("_reset_from");
    !truthy(&row.archived)
        && !truthy(&row.hidden)
        && !AUTOMATED_SOURCES.contains(&row.source.as_deref().unwrap_or(""))
        && row.message_count.unwrap_or(0) >= 1
        && child_ok
        && !marker("_delegate_from")
}

fn truthy(v: &Option<Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64() != Some(0.0),
        _ => false,
    }
}

// ---- Placing and merging -------------------------------------------------------------------

/// A path as Hermes compares it: NFC segments, empty ones and trailing slashes dropped
/// (`project_tree.py` `_comparison_segments`).
pub fn path_key(path: &str) -> String {
    let segs: Vec<String> = path
        .split('/')
        .filter(|s| !s.is_empty())
        .map(|s| s.nfc().collect())
        .collect();
    format!("/{}", segs.join("/"))
}

/// Which of the profile's active `projects` a chat belongs to (`project_tree.py` `build_tree`):
/// - an explicit `project_id` naming an active project wins; `""` means "no project";
/// - else the project whose folder (any folder, not only the primary) is the LONGEST ancestor
///   of the chat's cwd or git root; ties between cwd and root keep the cwd, ties between
///   projects keep the first in Hermes's order;
/// - no match: `None` ("No project").
///
/// Hermes asks git for the repo root of a live cwd; we only have the root Hermes stored with
/// the chat (`git_repo_root`), which is what Hermes falls back to as well.
pub fn place<'a>(row: &Row, projects: &[&'a Project]) -> Option<&'a Project> {
    match row.project_id.as_deref() {
        Some("") => return None,
        Some(id) => {
            if let Some(p) = projects.iter().find(|p| p.id == id) {
                return Some(p);
            }
        }
        None => {}
    }
    let mut index: HashMap<String, (&'a Project, usize)> = HashMap::new();
    for &p in projects {
        for folder in &p.folders {
            let key = path_key(folder);
            let depth = key.matches('/').count();
            if key != "/" && index.get(&key).is_none_or(|(_, d)| depth > *d) {
                index.insert(key, (p, depth));
            }
        }
    }
    let lookup = |target: &str| -> Option<(&'a Project, usize)> {
        let key = path_key(target);
        let mut prefix = key.as_str();
        while prefix.len() > 1 {
            if let Some(&(p, d)) = index.get(prefix) {
                return Some((p, d));
            }
            prefix = &prefix[..prefix.rfind('/').unwrap_or(0)];
        }
        None
    };
    fn field(v: &Option<String>) -> Option<&str> {
        v.as_deref().map(str::trim).filter(|s| !s.is_empty())
    }
    let mut best: Option<(&'a Project, usize)> = None;
    for target in [field(&row.cwd), field(&row.git_repo_root)]
        .into_iter()
        .flatten()
    {
        if let Some(hit) = lookup(target) {
            if best.is_none_or(|(_, d)| hit.1 > d) {
                best = Some(hit);
            }
        }
    }
    best.map(|(p, _)| p)
}

/// The fields of one board task (`kanban list/show --json`, Hermes's names) that say where it
/// works. Everything else in the task is not read.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct TaskWhere {
    pub id: String,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub created_by: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub workspace_kind: Option<String>,
    #[serde(default)]
    pub workspace_path: Option<String>,
    /// The project the task's BOARD is bound to (`boards list` `project_id` +
    /// `project_profile`, #128); used only when the task has no `project_id` of its own.
    #[serde(default)]
    pub board_project_id: Option<String>,
    #[serde(default)]
    pub board_project_profile: Option<String>,
}

/// Which rule put a board task in its project.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PlacedBy {
    /// Hermes's own `project_id` on the task (a board's bound project is stored there too:
    /// Hermes copies it into `project_id` when the task is created).
    ProjectId,
    /// The task's `workspace_path`, by the same longest-folder rule as chats ([`place`]).
    WorkingFolder,
    /// The project its board is bound to (`hermes project bind-board`), for a task without a
    /// `project_id` of its own (#128).
    Board,
}

/// Where one board task shows: a desktop folder, or No project (`folder` `None`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskProject {
    pub task_id: String,
    /// [`Folder::key`] of the desktop folder; `None` = No project.
    pub folder: Option<String>,
    /// The matched project (its profile and id); `None` = No project.
    pub profile: Option<String>,
    pub project_id: Option<String>,
    pub placed_by: Option<PlacedBy>,
    /// The working folder that placed it (for "placed by working folder <path>"), as Hermes
    /// printed it; only with [`PlacedBy::WorkingFolder`].
    pub path: Option<String>,
}

/// Which desktop folder each board task belongs to, with the projects the desktop already
/// loaded (the [`Snapshot`]'s, handed back by the UI; nothing is read from Hermes here):
/// 1. Hermes's `project_id`, matched by id;
/// 2. otherwise the project its board is bound to (`board_project_id`, in
///    `board_project_profile`'s projects; #128), matched by id;
/// 3. otherwise the `workspace_path`, through [`place`] (the chats' longest-folder rule, so
///    `site-old` never matches `site`);
/// 4. never the title. Anything else, and every `scratch` workspace, is No project.
///
/// Project ids are unique per profile only, so the creator's projects are tried first (Hermes
/// resolves `project_id` in the creator's store), then the assignee's, then everyone else's.
/// A board binding is looked up in its `project_profile`'s projects first.
pub fn place_tasks(projects: &[Project], tasks: &[TaskWhere]) -> Vec<TaskProject> {
    fn field(v: &Option<String>) -> Option<&str> {
        v.as_deref().map(str::trim).filter(|s| !s.is_empty())
    }
    tasks
        .iter()
        .map(|task| {
            let own_id = field(&task.project_id);
            let by_board = own_id.is_none() && field(&task.board_project_id).is_some();
            let rank = |p: &Project| {
                if by_board && field(&task.board_project_profile) == Some(p.profile.as_str()) {
                    0
                } else if field(&task.created_by) == Some(p.profile.as_str()) {
                    1
                } else if field(&task.assignee) == Some(p.profile.as_str()) {
                    2
                } else {
                    3
                }
            };
            let mut ordered: Vec<&Project> = projects.iter().collect();
            ordered.sort_by_key(|p| rank(p)); // stable: Hermes's order within each rank
            let project_id = own_id.or_else(|| field(&task.board_project_id));
            let path = match field(&task.workspace_kind) {
                Some("scratch") => None,
                _ => field(&task.workspace_path),
            };
            let row = Row {
                id: task.id.clone(),
                // Never `Some("")`: that is a chat's explicit "no project" in `place`.
                project_id: project_id.map(str::to_string),
                cwd: path.map(str::to_string),
                ..Row::default()
            };
            let hit = place(&row, &ordered);
            let placed_by = hit.map(|p| {
                if Some(p.id.as_str()) == project_id {
                    if by_board {
                        PlacedBy::Board
                    } else {
                        PlacedBy::ProjectId
                    }
                } else {
                    PlacedBy::WorkingFolder
                }
            });
            TaskProject {
                task_id: task.id.clone(),
                folder: hit.map(folder_key),
                profile: hit.map(|p| p.profile.clone()),
                project_id: hit.map(|p| p.id.clone()),
                path: (placed_by == Some(PlacedBy::WorkingFolder))
                    .then(|| path.map(str::to_string))
                    .flatten(),
                placed_by,
            }
        })
        .collect()
}

fn folder_key(p: &Project) -> String {
    match &p.primary {
        Some(primary) => path_key(primary),
        None => format!("profile:{}/{}", p.profile, p.id),
    }
}

/// Merge the projects into desktop folders, place every chat, sort.
pub fn build(
    projects: Vec<Project>,
    rows: Vec<(String, Row)>,
    errors: Vec<ProfileError>,
) -> Snapshot {
    let mut by_profile: HashMap<&str, Vec<&Project>> = HashMap::new();
    for p in &projects {
        by_profile.entry(p.profile.as_str()).or_default().push(p);
    }
    let mut chats: Vec<Chat> = rows
        .into_iter()
        .map(|(profile, row)| {
            let own = by_profile
                .get(profile.as_str())
                .map(Vec::as_slice)
                .unwrap_or(&[]);
            let project = place(&row, own);
            Chat {
                project_id: project.map(|p| p.id.clone()),
                folder: project.map(folder_key),
                profile,
                id: row.id,
                title: row.title,
                source: row.source,
                cwd: row.cwd,
                git_repo_root: row.git_repo_root,
                last_active: row.last_active,
                started_at: row.started_at,
                pinned: truthy(&row.pinned),
                compressed: row.compressed,
            }
        })
        .collect();
    let time = |c: &Chat| c.last_active.or(c.started_at).unwrap_or(0.0);
    chats.sort_by(|a, b| time(b).total_cmp(&time(a)).then_with(|| b.id.cmp(&a.id)));

    let mut groups: Vec<(String, Vec<Project>)> = Vec::new();
    for p in projects {
        let key = folder_key(&p);
        match groups.iter_mut().find(|(k, _)| *k == key) {
            Some((_, list)) => list.push(p),
            None => groups.push((key, vec![p])),
        }
    }
    let mut folders: Vec<Folder> = groups
        .into_iter()
        .map(|(key, projects)| {
            let mut names: BTreeMap<&str, Vec<String>> = BTreeMap::new();
            for p in &projects {
                names
                    .entry(p.name.as_str())
                    .or_default()
                    .push(p.profile.clone());
            }
            // BTreeMap order = alphabetical, so max_by_key keeping the FIRST max needs a reverse.
            let name = names
                .iter()
                .rev()
                .max_by_key(|(_, profiles)| profiles.len())
                .map(|(n, _)| n.to_string())
                .unwrap_or_default();
            let also_called = names
                .iter()
                .filter(|(n, _)| **n != name)
                .map(|(n, profiles)| OtherName {
                    name: n.to_string(),
                    profiles: profiles.clone(),
                })
                .collect();
            Folder {
                path: projects[0].primary.clone(),
                key,
                name,
                also_called,
                same_name: false,
                projects,
            }
        })
        .collect();
    let mut count: HashMap<String, usize> = HashMap::new();
    for f in &folders {
        *count.entry(f.name.clone()).or_default() += 1;
    }
    for f in &mut folders {
        f.same_name = count[&f.name] > 1;
    }
    folders.sort_by(|a, b| {
        a.name
            .to_lowercase()
            .cmp(&b.name.to_lowercase())
            .then_with(|| a.key.cmp(&b.key))
    });
    Snapshot {
        folders,
        chats,
        errors,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Made-up paths and names only.
    fn project(profile: &str, id: &str, name: &str, folders: &[&str]) -> Project {
        Project {
            profile: profile.into(),
            id: id.into(),
            slug: name.to_lowercase().replace(' ', "-"),
            name: name.into(),
            primary: folders.first().map(|f| f.to_string()),
            folders: folders.iter().map(|f| f.to_string()).collect(),
            archived: false,
        }
    }

    fn row(id: &str, cwd: Option<&str>, root: Option<&str>) -> Row {
        Row {
            id: id.into(),
            cwd: cwd.map(Into::into),
            git_repo_root: root.map(Into::into),
            message_count: Some(2),
            source: Some("cli".into()),
            ..Row::default()
        }
    }

    fn folder_of(s: &Snapshot, chat: &str) -> Option<String> {
        s.chats
            .iter()
            .find(|c| c.id == chat)
            .unwrap()
            .folder
            .clone()
    }

    fn task(id: &str, kind: &str, path: Option<&str>, project_id: Option<&str>) -> TaskWhere {
        TaskWhere {
            id: id.into(),
            assignee: Some("ann".into()),
            created_by: Some("user".into()),
            project_id: project_id.map(Into::into),
            workspace_kind: Some(kind.into()),
            workspace_path: path.map(Into::into),
            ..TaskWhere::default()
        }
    }

    fn placed(projects: &[Project], t: TaskWhere) -> TaskProject {
        place_tasks(projects, &[t]).remove(0)
    }

    #[test]
    fn board_binding_places_tasks_without_a_project_id_of_their_own() {
        // Two profiles with the same project id: the binding's profile is looked up first.
        let projects = [
            project("user", "p_1", "Site", &["/Users/someone/code/site"]),
            project("bob", "p_1", "Bob's", &["/Users/someone/code/bob"]),
            project("user", "p_2", "Bakery", &["/Users/someone/code/bakery"]),
        ];
        let bound = |t: TaskWhere| TaskWhere {
            board_project_id: Some("p_1".into()),
            board_project_profile: Some("bob".into()),
            ..t
        };
        let p = placed(&projects, bound(task("t_1", "scratch", None, None)));
        assert_eq!(p.folder.as_deref(), Some("/Users/someone/code/bob"));
        assert_eq!(p.profile.as_deref(), Some("bob"));
        assert_eq!(p.placed_by, Some(PlacedBy::Board));
        // The task's own project_id wins over its board's binding.
        let p = placed(&projects, bound(task("t_2", "scratch", None, Some("p_2"))));
        assert_eq!(p.project_id.as_deref(), Some("p_2"));
        assert_eq!(p.placed_by, Some(PlacedBy::ProjectId));
        // A binding the desktop does not know falls back to the working folder.
        let p = placed(
            &projects,
            TaskWhere {
                board_project_id: Some("p_9".into()),
                ..task("t_3", "dir", Some("/Users/someone/code/bakery/x"), None)
            },
        );
        assert_eq!(p.placed_by, Some(PlacedBy::WorkingFolder));
    }

    #[test]
    fn board_task_by_project_id_first() {
        let projects = [
            project("ann", "p_1", "Site", &["/Users/someone/code/site"]),
            project("ann", "p_2", "Bakery", &["/Users/someone/code/bakery"]),
        ];
        // The id wins over a working folder that lies in another project.
        let p = placed(
            &projects,
            task(
                "t_1",
                "dir",
                Some("/Users/someone/code/site/sub"),
                Some("p_2"),
            ),
        );
        assert_eq!(p.folder.as_deref(), Some("/Users/someone/code/bakery"));
        assert_eq!(p.project_id.as_deref(), Some("p_2"));
        assert_eq!(p.placed_by, Some(PlacedBy::ProjectId));
        assert_eq!(p.path, None);
        // A worktree task of a project-linked board: placed by the id, not by its path.
        let p = placed(
            &projects,
            task(
                "t_2",
                "worktree",
                Some("/elsewhere/.worktrees/t_2"),
                Some("p_1"),
            ),
        );
        assert_eq!(p.placed_by, Some(PlacedBy::ProjectId));
        assert_eq!(p.folder.as_deref(), Some("/Users/someone/code/site"));
    }

    #[test]
    fn board_task_by_working_folder_uses_the_chat_rule() {
        let projects = [
            project("ann", "p_1", "Site", &["/Users/someone/code/site"]),
            project("ann", "p_2", "Site Old", &["/Users/someone/code/site-old"]),
            project("ann", "p_3", "Docs", &["/Users/someone/code/site/docs"]),
        ];
        let p = placed(
            &projects,
            task("t_1", "dir", Some("/Users/someone/code/site-old/x"), None),
        );
        assert_eq!(p.folder.as_deref(), Some("/Users/someone/code/site-old"));
        assert_eq!(p.placed_by, Some(PlacedBy::WorkingFolder));
        assert_eq!(p.path.as_deref(), Some("/Users/someone/code/site-old/x"));
        // site vs site-old: a sibling with a longer name is never an ancestor.
        let p = placed(
            &projects,
            task("t_2", "dir", Some("/Users/someone/code/site-older"), None),
        );
        assert_eq!(p.folder, None);
        assert_eq!(p.placed_by, None);
        // Longest folder wins; a worktree under the repo is inside it.
        let p = placed(
            &projects,
            task("t_3", "dir", Some("/Users/someone/code/site/docs/a/"), None),
        );
        assert_eq!(p.project_id.as_deref(), Some("p_3"));
        let p = placed(
            &projects,
            task(
                "t_4",
                "worktree",
                Some("/Users/someone/code/site/.worktrees/t_4"),
                None,
            ),
        );
        assert_eq!(p.project_id.as_deref(), Some("p_1"));
        // An id the desktop does not know (archived, unread profile) falls back to the folder.
        let p = placed(
            &projects,
            task(
                "t_5",
                "dir",
                Some("/Users/someone/code/site"),
                Some("p_gone"),
            ),
        );
        assert_eq!(p.project_id.as_deref(), Some("p_1"));
        assert_eq!(p.placed_by, Some(PlacedBy::WorkingFolder));
    }

    #[test]
    fn board_task_with_scratch_or_nothing_is_no_project() {
        let projects = [project("ann", "p_1", "Site", &["/Users/someone/code/site"])];
        let none = |t: TaskWhere| {
            let p = placed(&projects, t);
            assert_eq!(
                (p.folder, p.project_id, p.placed_by, p.path),
                (None, None, None, None)
            );
        };
        // A scratch path is Hermes's temp dir, even when it happens to lie in a project.
        none(task(
            "t_1",
            "scratch",
            Some("/Users/someone/code/site/tmp"),
            None,
        ));
        none(task("t_2", "dir", None, None));
        none(task("t_3", "dir", Some("  "), Some("")));
        none(task("t_4", "dir", Some("/Users/someone/elsewhere"), None));
        // Never the title: a task named like the project with no link or folder.
        none(TaskWhere {
            id: "t_5".into(),
            ..TaskWhere::default()
        });
        assert!(
            place_tasks(&[], &[task("t_6", "dir", Some("/a"), Some("p_1"))])[0]
                .folder
                .is_none()
        );
    }

    #[test]
    fn board_task_project_id_is_looked_up_in_the_creator_first() {
        // Ids are unique per profile only: the same id in two profiles.
        let projects = [
            project("bob", "p_1", "Bob's", &["/Users/someone/code/bob"]),
            project("ann", "p_1", "Ann's", &["/Users/someone/code/ann"]),
            project("cid", "p_1", "Cid's", &["/Users/someone/code/cid"]),
        ];
        let mut t = task("t_1", "dir", None, Some("p_1"));
        t.created_by = Some("cid".into());
        assert_eq!(placed(&projects, t.clone()).profile.as_deref(), Some("cid"));
        t.created_by = Some("user".into());
        assert_eq!(placed(&projects, t.clone()).profile.as_deref(), Some("ann"));
        t.assignee = None;
        assert_eq!(placed(&projects, t).profile.as_deref(), Some("bob"));
    }

    #[test]
    fn board_tasks_deserialize_from_hermes_rows_and_projects_from_the_snapshot() {
        let tasks: Vec<TaskWhere> = serde_json::from_str(
            r#"[{"id":"t_1","title":"x","assignee":"ann","created_by":"user","project_id":null,
                "workspace_kind":"dir","workspace_path":"/Users/someone/code/site","body":"y"}]"#,
        )
        .unwrap();
        let projects: Vec<Project> = serde_json::from_str(
            r#"[{"profile":"ann","id":"p_1","slug":"site","name":"Site",
                "primary":"/Users/someone/code/site","folders":["/Users/someone/code/site"]}]"#,
        )
        .unwrap();
        let out = serde_json::to_value(place_tasks(&projects, &tasks)).unwrap();
        assert_eq!(
            out,
            serde_json::json!([{
                "taskId": "t_1",
                "folder": "/Users/someone/code/site",
                "profile": "ann",
                "projectId": "p_1",
                "placedBy": "workingFolder",
                "path": "/Users/someone/code/site",
            }])
        );
    }

    #[test]
    fn site_does_not_take_site_old_chats() {
        let s = build(
            vec![
                project("ann", "p_1", "Site", &["/Users/someone/code/site"]),
                project("ann", "p_2", "Site Old", &["/Users/someone/code/site-old"]),
            ],
            vec![
                (
                    "ann".into(),
                    row("c1", Some("/Users/someone/code/site"), None),
                ),
                (
                    "ann".into(),
                    row("c2", Some("/Users/someone/code/site-old"), None),
                ),
                (
                    "ann".into(),
                    row("c3", Some("/Users/someone/code/site-older/x"), None),
                ),
            ],
            vec![],
        );
        assert_eq!(
            folder_of(&s, "c1").as_deref(),
            Some("/Users/someone/code/site")
        );
        assert_eq!(
            folder_of(&s, "c2").as_deref(),
            Some("/Users/someone/code/site-old")
        );
        assert_eq!(folder_of(&s, "c3"), None);
    }

    #[test]
    fn nested_folders_go_to_the_deepest_project_and_any_folder_counts() {
        let site = project("ann", "p_1", "Site", &["/w/site", "/w/assets"]);
        let sub = project("ann", "p_2", "Sub", &["/w/site/sub"]);
        let all = [&site, &sub];
        let at = |cwd: &str| place(&row("c", Some(cwd), None), &all).map(|p| p.id.clone());
        assert_eq!(at("/w/site/sub/deep").as_deref(), Some("p_2"));
        assert_eq!(at("/w/site/other").as_deref(), Some("p_1"));
        assert_eq!(at("/w/assets/img").as_deref(), Some("p_1"), "second folder");
        assert_eq!(at("/w/site/").as_deref(), Some("p_1"), "trailing slash");
        assert_eq!(at("/w"), None);
    }

    #[test]
    fn git_root_places_a_chat_whose_cwd_matches_nothing_and_the_longer_match_wins() {
        let site = project("ann", "p_1", "Site", &["/w/site"]);
        let tools = project("ann", "p_2", "Tools", &["/w/site/tools"]);
        let all = [&site, &tools];
        let at = |cwd: Option<&str>, root: Option<&str>| {
            place(&row("c", cwd, root), &all).map(|p| p.id.clone())
        };
        assert_eq!(
            at(Some("/tmp/scratch"), Some("/w/site")).as_deref(),
            Some("p_1")
        );
        assert_eq!(
            at(None, Some("/w/site")).as_deref(),
            Some("p_1"),
            "root only"
        );
        assert_eq!(
            at(Some("/w/site/tools/x"), Some("/w/site")).as_deref(),
            Some("p_2")
        );
        assert_eq!(
            at(Some("/w/site/a"), Some("/w/site/tools")).as_deref(),
            Some("p_2")
        );
        assert_eq!(at(Some(""), Some("")), None);
    }

    #[test]
    fn explicit_project_id_wins_and_empty_means_no_project() {
        let a = project("ann", "p_1", "A", &["/w/a"]);
        let b = project("ann", "p_2", "B", &["/w/b"]);
        let all = [&a, &b];
        let mut r = row("c", Some("/w/a"), None);
        r.project_id = Some("p_2".into());
        assert_eq!(place(&r, &all).unwrap().id, "p_2");
        r.project_id = Some("p_gone".into());
        assert_eq!(
            place(&r, &all).unwrap().id,
            "p_1",
            "unknown id: folder rule"
        );
        r.project_id = Some(String::new());
        assert!(place(&r, &all).is_none());
    }

    #[test]
    fn nfc_and_nfd_spellings_are_the_same_folder() {
        let p = project("ann", "p_1", "Café", &["/w/cafe\u{301}"]);
        let r = row("c", Some("/w/caf\u{e9}/x"), None);
        assert_eq!(place(&r, &[&p]).unwrap().id, "p_1");
        assert_eq!(path_key("/w/cafe\u{301}/"), path_key("/w/caf\u{e9}"));
    }

    #[test]
    fn two_profiles_holding_one_project_give_one_folder_with_also_called() {
        let s = build(
            vec![
                project("ann", "p_1", "Site", &["/w/site"]),
                project("bob", "p_9", "My Site", &["/w/site/"]),
                project("cid", "p_5", "Site", &["/w/site"]),
            ],
            vec![
                ("ann".into(), row("a1", Some("/w/site"), None)),
                ("bob".into(), row("b1", Some("/w/site/x"), None)),
            ],
            vec![],
        );
        assert_eq!(s.folders.len(), 1);
        let f = &s.folders[0];
        assert_eq!((f.key.as_str(), f.name.as_str()), ("/w/site", "Site"));
        assert_eq!(
            f.also_called,
            [OtherName {
                name: "My Site".into(),
                profiles: vec!["bob".into()]
            }]
        );
        assert!(!f.same_name);
        assert_eq!(f.projects.len(), 3);
        assert_eq!(folder_of(&s, "a1").as_deref(), Some("/w/site"));
        let b1 = s.chats.iter().find(|c| c.id == "b1").unwrap();
        assert_eq!(
            (b1.folder.as_deref(), b1.project_id.as_deref()),
            (Some("/w/site"), Some("p_9"))
        );
    }

    #[test]
    fn a_name_tie_takes_the_alphabetical_first() {
        let s = build(
            vec![
                project("ann", "p_1", "Zeta", &["/w/z"]),
                project("bob", "p_2", "Alpha", &["/w/z"]),
            ],
            vec![],
            vec![],
        );
        assert_eq!(s.folders[0].name, "Alpha");
        assert_eq!(s.folders[0].also_called[0].name, "Zeta");
    }

    #[test]
    fn same_name_different_projects_are_flagged_unique_names_are_not() {
        let s = build(
            vec![
                project("ann", "p_1", "Site", &["/w/site"]),
                project("bob", "p_2", "Site", &["/w/other"]),
                project("bob", "p_3", "Notes", &["/w/notes"]),
            ],
            vec![],
            vec![],
        );
        let flags: Vec<_> = s
            .folders
            .iter()
            .map(|f| (f.name.as_str(), f.path.as_deref(), f.same_name))
            .collect();
        assert_eq!(
            flags,
            [
                ("Notes", Some("/w/notes"), false),
                ("Site", Some("/w/other"), true),
                ("Site", Some("/w/site"), true),
            ]
        );
    }

    #[test]
    fn chats_use_their_own_profiles_projects_only() {
        let s = build(
            vec![project("ann", "p_1", "Site", &["/w/site"])],
            vec![("bob".into(), row("b1", Some("/w/site"), None))],
            vec![],
        );
        assert_eq!(folder_of(&s, "b1"), None, "bob has no project there");
    }

    #[test]
    fn a_project_without_folders_is_its_own_folder() {
        let s = build(vec![project("ann", "p_1", "Bare", &[])], vec![], vec![]);
        assert_eq!(s.folders[0].key, "profile:ann/p_1");
        assert_eq!(s.folders[0].path, None);
    }

    #[test]
    fn chats_are_sorted_newest_first() {
        let mut a = row("a", None, None);
        a.last_active = Some(10.0);
        let mut b = row("b", None, None);
        b.started_at = Some(20.0);
        let s = build(vec![], vec![("x".into(), a), ("x".into(), b)], vec![]);
        let ids: Vec<_> = s.chats.iter().map(|c| c.id.as_str()).collect();
        assert_eq!(ids, ["b", "a"]);
    }

    // ---- end to end through a fake Hermes ----

    /// A fake `hermes` answering `-p <profile> project list|show <slug>` and `sessions export`
    /// from files next to it; it logs its argv.
    fn fake_cli(name: &str) -> std::path::PathBuf {
        use crate::hermes::test_support::{fake_hermes, tmp};
        let dir = tmp(name);
        let h = fake_hermes(
            &dir,
            r#"d="$(dirname "$0")"; echo "$*" >> "$d/argv"
case "$3 $4" in
  "project list") cat "$d/$2.list" ;;
  "project show") cat "$d/$2.show.$5" || exit 1 ;;
  "sessions export") cat "$d/$2.export"; if [ -e "$d/$2.fail" ]; then exit 1; fi ;;
esac"#,
        );
        let put = |f: &str, s: &str| std::fs::write(dir.join(f), s).unwrap();
        put("ann.list", "* site                     Site  [1 folder(s)]\n  old                      Old  [1 folder(s)]\n");
        put(
            "ann.show.site",
            "site  [p_a1]\n  name:    Site\n  primary: /w/site\n  folders:\n    * /w/site\n",
        );
        put(
            "ann.show.old",
            "old  [p_a2] (archived)\n  name:    Old\n  primary: /w/old\n  folders:\n    * /w/old\n",
        );
        put(
            "bob.list",
            "  my-site                  My Site  [1 folder(s)]\n",
        );
        put(
            "bob.show.my-site",
            "my-site  [p_b1]\n  name:    My Site\n  primary: /w/site\n  folders:\n    * /w/site\n",
        );
        let chat = |id: &str, cwd: &str| {
            format!(
                "{{\"id\":\"{id}\",\"cwd\":\"{cwd}\",\"source\":\"cli\",\"message_count\":3,\"archived\":0,\"hidden\":0,\"messages\":[{{\"content\":\"made-up\"}}]}}\n"
            )
        };
        put(
            "ann.export",
            &(chat("a1", "/w/site/x") + &chat("a2", "/w/old") + &chat("a3", "/tmp/elsewhere")),
        );
        put("bob.export", &chat("b1", "/w/site"));
        put(
            "cid.list",
            "No projects yet. Create one with `hermes project create <name>`.\n",
        );
        // Hermes prints export errors on stdout and exits 1 (its max_export_messages guard).
        put(
            "cid.export",
            "Error: made-up session has 20001 messages, over sessions.max_export_messages\n",
        );
        put("cid.fail", "");
        // A profile with no chats: Hermes 1.1.0 prints this on stdout with exit 0.
        put(
            "eve.list",
            "* notes                    Notes  [1 folder(s)]\n",
        );
        put(
            "eve.show.notes",
            "notes  [p_e1]\n  name:    Notes\n  primary: /w/notes\n  folders:\n    * /w/notes\n",
        );
        put("eve.export", "No sessions found.\n");
        h
    }

    #[test]
    fn load_reads_every_profile_and_reports_a_broken_one() {
        let h = fake_cli("load");
        let s = load(
            &h,
            &["ann".into(), "bob".into(), "cid".into(), "eve".into()],
        );
        let names: Vec<_> = s.folders.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(
            names,
            ["My Site", "Notes"],
            "archived Old left out, Site merged, eve's Notes shown although eve has no chats"
        );
        assert_eq!(s.folders[0].name, "My Site", "tie: alphabetical first");
        assert_eq!(s.folders[0].also_called[0].name, "Site");
        let place: Vec<_> = s
            .chats
            .iter()
            .map(|c| (c.profile.as_str(), c.id.as_str(), c.folder.as_deref()))
            .collect();
        assert!(place.contains(&("ann", "a1", Some("/w/site"))));
        assert!(
            place.contains(&("ann", "a2", None)),
            "archived project: No project"
        );
        assert!(place.contains(&("ann", "a3", None)));
        assert!(place.contains(&("bob", "b1", Some("/w/site"))));
        assert_eq!(s.errors.len(), 1, "{:?}", s.errors);
        assert_eq!(s.errors[0].profile, "cid");
        assert!(
            matches!(
                &s.errors[0].error,
                HermesError::Exit { code: Some(1), stdout, .. }
                    if stdout == "Error: made-up session has 20001 messages, over sessions.max_export_messages"
            ),
            "Hermes's stdout text reaches the error unchanged: {:?}",
            s.errors[0].error
        );
        let argv = std::fs::read_to_string(h.parent().unwrap().join("argv")).unwrap();
        for want in [
            "-p ann project list",
            "-p ann project show site",
            "-p ann sessions export --format jsonl -",
            "-p bob project show my-site",
        ] {
            assert!(argv.lines().any(|l| l == want), "{want} not in {argv}");
        }
        assert!(!argv.contains("--workspace"));
    }

    #[test]
    fn a_profile_name_hermes_would_refuse_never_reaches_the_cli() {
        let h = fake_cli("badname");
        let s = load(&h, &["-x; rm".into()]);
        assert_eq!(s.errors.len(), 1);
        assert!(!h.parent().unwrap().join("argv").exists());
    }

    // ---- parsing ----

    const LIST: &str = "* site                     Site  [2 folder(s)]\n  \
bare                     Bare  [0 folder(s)]\n  spaced-x                 Spaced [x] (archived)  [1 folder(s)]\n";

    #[test]
    fn project_list_gives_slugs_in_order() {
        assert_eq!(
            parse_project_list(LIST).unwrap(),
            ["site", "bare", "spaced-x"]
        );
        let empty = "No projects yet. Create one with `hermes project create <name>`.\n";
        assert!(parse_project_list(empty).unwrap().is_empty());
        assert!(matches!(
            parse_project_list("Something else entirely\n"),
            Err(HermesError::Parse { .. })
        ));
    }

    #[test]
    fn project_show_is_parsed_with_spaces_and_brackets_in_names_and_paths() {
        let out = "spaced-x  [p_d1ca1634]\n  name:    Spaced [x] (archived)\n  primary: /Users/someone/my folder\n  folders:\n    * /Users/someone/my folder\n      /Users/someone/two\n";
        let p = parse_project_show("ann", "spaced-x", out).unwrap();
        assert_eq!(p.id, "p_d1ca1634");
        assert_eq!(p.name, "Spaced [x] (archived)");
        assert_eq!(p.primary.as_deref(), Some("/Users/someone/my folder"));
        assert_eq!(
            p.folders,
            ["/Users/someone/my folder", "/Users/someone/two"]
        );
        assert!(!p.archived, "the name says archived, the project is not");
    }

    #[test]
    fn archived_and_folder_less_projects_are_recognised() {
        let archived = "site-old  [p_effa6481] (archived)\n  name:    Site Old\n  primary: /w/site-old\n  folders:\n    * /w/site-old\n";
        assert!(
            parse_project_show("ann", "site-old", archived)
                .unwrap()
                .archived
        );
        let bare =
            parse_project_show("ann", "bare", "bare  [p_9c7756df]\n  name:    Bare\n").unwrap();
        assert_eq!((bare.primary, bare.folders.len()), (None, 0));
    }

    #[test]
    fn archived_projects_are_left_out_of_the_snapshot() {
        // `load_profile` drops `archived`; `project list` without --all already leaves them out.
        let p = parse_project_show(
            "ann",
            "old",
            "old  [p_1] (archived)\n  name:    Old\n  primary: /w/old\n  folders:\n    * /w/old\n",
        )
        .unwrap();
        let kept: Vec<_> = [p].into_iter().filter(|p| !p.archived).collect();
        let s = build(
            kept,
            vec![("ann".into(), row("c", Some("/w/old"), None))],
            vec![],
        );
        assert!(s.folders.is_empty());
        assert_eq!(folder_of(&s, "c"), None);
    }

    #[test]
    fn an_unexpected_show_fails_visibly_with_hermes_text() {
        let err =
            parse_project_show("ann", "site", "project: no such project: site\n").unwrap_err();
        match err {
            HermesError::Parse { output, .. } => {
                assert_eq!(output, "project: no such project: site\n")
            }
            other => panic!("{other:?}"),
        }
    }

    fn export(lines: &[Value]) -> String {
        lines.iter().map(|l| format!("{l}\n")).collect()
    }

    #[test]
    fn export_keeps_metadata_and_filters_like_sessions_list() {
        let base = serde_json::json!({
            "id": "c1", "title": "Fix header", "source": "cli", "cwd": "/w/site",
            "git_repo_root": "/w/site", "project_id": null, "archived": 0, "hidden": 0,
            "message_count": 4, "parent_session_id": null, "model_config": "{}",
            "last_active": 1798500000.5, "started_at": 1798490000.0,
            "messages": [{"role": "user", "content": "made-up private text"}],
            "system_prompt": "made-up prompt"
        });
        let with = |id: &str, k: &str, v: Value| {
            let mut x = base.clone();
            x["id"] = id.into();
            x[k] = v;
            x
        };
        let text = export(&[
            base.clone(),
            with("archived", "archived", 1.into()),
            with("hidden", "hidden", 1.into()),
            with("cron", "source", "cron".into()),
            with("kanban", "source", "kanban".into()),
            with("empty", "message_count", 0.into()),
            with("child", "parent_session_id", "c1".into()),
            {
                let mut b = with("branch", "parent_session_id", "c1".into());
                b["model_config"] = r#"{"_branched_from":"c1"}"#.into();
                b
            },
            {
                let mut d = with("subagent", "parent_session_id", "c1".into());
                d["model_config"] = r#"{"_delegate_from":"c1"}"#.into();
                d
            },
            with("telegram", "source", "telegram".into()),
            with("pinned", "pinned", 1.into()),
        ]);
        let rows = read_export(&mut text.as_bytes()).unwrap();
        let ids: Vec<_> = rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["c1", "branch", "telegram", "pinned"]);
        assert_eq!(rows[0].title.as_deref(), Some("Fix header"));
        assert_eq!(rows[0].last_active, Some(1798500000.5));
        let kept = format!("{:?}", rows);
        assert!(!kept.contains("private") && !kept.contains("made-up prompt"));
        let pins: Vec<_> = build(
            vec![],
            rows.into_iter().map(|r| ("ann".into(), r)).collect(),
            vec![],
        )
        .chats
        .into_iter()
        .filter(|c| c.pinned)
        .map(|c| c.id)
        .collect();
        assert_eq!(pins, ["pinned"]);
    }

    #[test]
    fn export_errors_never_carry_transcripts_but_hermes_text_is_kept() {
        let bad = "{\"id\": 5, \"messages\": [\"made-up private text\"]}\n";
        let err = format!("{:?}", read_export(&mut bad.as_bytes()).unwrap_err());
        assert!(err.contains("unexpected export shape"), "{err}");
        assert!(!err.contains("private"), "{err}");
        // Hermes's text: the first line only, so a later line (a transcript after a warning)
        // never reaches the error.
        let text = "Error: profile is locked\n{\"messages\": [\"made-up private text\"]}\n";
        assert_eq!(
            read_export(&mut text.as_bytes()).unwrap_err(),
            Unreadable::Text("Error: profile is locked".into())
        );
        assert!(read_export(&mut "".as_bytes()).unwrap().is_empty());
    }

    #[test]
    fn a_profile_without_chats_is_an_empty_export_not_an_error() {
        // Hermes 1.1.0 `sessions export --format jsonl -` on a profile with no chats, exit 0.
        let rows = read_export(&mut "No sessions found.\n".as_bytes()).unwrap();
        assert!(rows.is_empty());
    }

    #[test]
    fn a_compressed_chat_shows_with_its_tips_fields_and_keeps_its_root_id() {
        let seg = |id: &str, parent: Option<&str>, end: Option<&str>, active: f64| {
            serde_json::json!({
                "id": id, "source": "cli", "message_count": 5, "archived": 0, "hidden": 0,
                "parent_session_id": parent, "end_reason": end, "model_config": "{}",
                "started_at": active - 100.0, "last_active": active,
                "ended_at": if end.is_some() { Value::from(active) } else { Value::Null },
                "title": null, "cwd": "/w/old-place", "git_repo_root": null,
                "messages": [{"content": "made-up private text"}]
            })
        };
        let mut root = seg("root1", None, Some("compression"), 1000.0);
        root["title"] = "Long chat".into();
        root["project_id"] = "p_1".into();
        let mid = seg("mid1", Some("root1"), Some("compression"), 2000.0);
        let mut tip = seg("tip1", Some("mid1"), None, 9000.0);
        tip["cwd"] = "/w/site".into();
        tip["git_repo_root"] = "/w/site".into();
        // Not the continuation: a stale closed sibling, a branch, and a sub-agent run.
        let stale = seg("stale1", Some("mid1"), Some("ws_orphan_reap"), 9500.0);
        let mut branch = seg("branch1", Some("root1"), None, 9900.0);
        branch["model_config"] = r#"{"_branched_from":"root1"}"#.into();
        branch["title"] = "A branch".into();
        let mut worker = seg("worker1", Some("mid1"), None, 9800.0);
        worker["created_source"] = "subagent".into();
        // A plain chat that ended for another reason is left as it is.
        let plain = seg("plain1", None, Some("acp_disconnect"), 500.0);
        let text = export(&[root, mid, tip, stale, branch, worker, plain]);
        let rows = read_export(&mut text.as_bytes()).unwrap();
        let ids: Vec<_> = rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["root1", "branch1", "plain1"], "segments stay hidden");
        let compressed: Vec<_> = rows.iter().map(|r| r.compressed).collect();
        assert_eq!(
            compressed,
            [true, false, false],
            "only the chain is compressed"
        );
        let r = &rows[0];
        assert_eq!(
            r.last_active,
            Some(9000.0),
            "tip's, not the stale sibling's"
        );
        assert_eq!(r.started_at, Some(900.0), "root's");
        assert_eq!(
            r.title.as_deref(),
            Some("Long chat"),
            "untitled tip: nearest title"
        );
        assert_eq!(
            (r.cwd.as_deref(), r.git_repo_root.as_deref()),
            (Some("/w/site"), Some("/w/site"))
        );
        assert_eq!(r.project_id.as_deref(), Some("p_1"), "root's");
        assert_eq!(rows[1].title.as_deref(), Some("A branch"));
        assert_eq!(rows[2].last_active, Some(500.0));

        // A titled tip keeps its own title; placement follows the tip's folder.
        let mut root = seg("r", None, Some("compression"), 1.0);
        root["title"] = "Old title".into();
        let mut tip = seg("t", Some("r"), None, 5.0);
        tip["title"] = "New title".into();
        tip["cwd"] = "/w/site/x".into();
        let rows = read_export(&mut export(&[root, tip]).as_bytes()).unwrap();
        assert_eq!(rows[0].title.as_deref(), Some("New title"));
        let s = build(
            vec![project("ann", "p_1", "Site", &["/w/site"])],
            vec![("ann".into(), rows[0].clone())],
            vec![],
        );
        assert_eq!(s.chats[0].id, "r");
        assert!(s.chats[0].compressed, "carried onto the Chat (#131)");
        assert_eq!(s.chats[0].folder.as_deref(), Some("/w/site"));
    }
}

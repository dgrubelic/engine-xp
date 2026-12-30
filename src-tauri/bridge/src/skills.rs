//! `hermes -p <p> skills list` -> installed skills (#196), and the ONE local file read of the
//! app: a listed skill's `description:` line ([`read_description`]).
//!
//! Hermes 1.1.0 has no machine-readable skills list (no `--json`): this parses the rich table,
//! so it breaks when Hermes changes the table. It fails visibly: a cut cell (`…`), an unknown
//! status, a missing table or footer, or a row count that disagrees with Hermes's own footer is
//! a [`HermesError::Parse`] carrying Hermes's output, never a guess. The call runs with
//! `COLUMNS=500` (set for one-shot calls in the one spawn function), otherwise rich cuts long
//! names at 80 columns.

use crate::hermes::HermesError;
use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const COMMAND: &str = "hermes skills list";

/// One row of `skills list`, plus its description when it could be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Skill {
    pub name: String,
    /// Empty for hub installs (Hermes prints an empty cell).
    pub category: String,
    /// As Hermes prints it: `builtin`, `local`, or a hub source such as `github`.
    pub source: String,
    pub trust: String,
    /// `enabled`, `disabled` or `revoked` (the only values Hermes 1.1.0 prints).
    pub status: String,
    /// Hermes's extra line under the status (e.g. a slash-command clash), as is.
    pub note: Option<String>,
    /// The `description:` line of the skill's SKILL.md (see [`read_description`]).
    pub description: Option<String>,
}

const STATUSES: [&str; 3] = ["enabled", "disabled", "revoked"];

/// The table of `skills list` (descriptions not filled in).
pub fn parse_skills_list(text: &str) -> Result<Vec<Skill>, HermesError> {
    let fail = |message: String| HermesError::Parse {
        command: COMMAND.into(),
        message,
        output: text.into(),
    };
    let mut rows: Vec<Skill> = Vec::new();
    let mut header = false;
    let mut footer = None;
    for line in text.lines() {
        let line = line.trim_end();
        if line.starts_with('┃') && line.contains("Name") && line.contains("Status") {
            header = true;
            continue;
        }
        if let Some(counts) = parse_footer(line) {
            footer = Some(counts);
            continue;
        }
        if !line.starts_with('│') {
            continue;
        }
        if line.contains('…') {
            return Err(fail(format!(
                "a cell is cut off (\"…\"), so a name may be wrong: {}",
                line.trim()
            )));
        }
        let cells: Vec<&str> = line
            .trim_start_matches('│')
            .trim_end_matches('│')
            .split('│')
            .map(str::trim)
            .collect();
        let [name, category, source, trust, status] = cells[..] else {
            return Err(fail(format!("expected 5 cells in a row: {}", line.trim())));
        };
        if name.is_empty() {
            // A cell that wrapped onto a second table line: Hermes 1.1.0 does this only for the
            // note under the status (slash-command clash). Anything else is a surprise.
            match rows.last_mut() {
                Some(row)
                    if category.is_empty()
                        && source.is_empty()
                        && trust.is_empty()
                        && !status.is_empty() =>
                {
                    let note = row.note.get_or_insert_with(String::new);
                    if !note.is_empty() {
                        note.push(' ');
                    }
                    note.push_str(status);
                }
                _ => return Err(fail(format!("a row without a name: {}", line.trim()))),
            }
            continue;
        }
        if !STATUSES.contains(&status) {
            return Err(fail(format!("unknown status {status:?} for {name}")));
        }
        rows.push(Skill {
            name: name.into(),
            category: category.into(),
            source: source.into(),
            trust: trust.into(),
            status: status.into(),
            note: None,
            description: None,
        });
    }
    if !header {
        return Err(fail(
            "could not find the skills table in Hermes's output".into(),
        ));
    }
    let Some((total, enabled)) = footer else {
        return Err(fail(
            "could not find the skill counts under the table".into(),
        ));
    };
    let on = rows.iter().filter(|r| r.status == "enabled").count();
    if rows.len() != total || on != enabled {
        return Err(fail(format!(
            "read {} skills ({on} enabled), but Hermes counts {total} ({enabled} enabled)",
            rows.len()
        )));
    }
    Ok(rows)
}

/// `N hub-installed, N builtin, N local — N enabled, N disabled` -> (total, enabled).
fn parse_footer(line: &str) -> Option<(usize, usize)> {
    let (left, right) = line.trim().split_once(" — ")?;
    let num = |part: &str, word: &str| -> Option<usize> {
        let (n, w) = part.trim().split_once(' ')?;
        (w == word).then(|| n.parse().ok())?
    };
    let mut l = left.split(',');
    let hub = num(l.next()?, "hub-installed")?;
    let builtin = num(l.next()?, "builtin")?;
    let local = num(l.next()?, "local")?;
    let mut r = right.split(',');
    let enabled = num(r.next()?, "enabled")?;
    let disabled = num(r.next()?, "disabled")?;
    let total = hub + builtin + local;
    (l.next().is_none() && r.next().is_none() && enabled + disabled == total)
        .then_some((total, enabled))
}

/// The profile folder from `hermes profile show <p>` (its `Path:` line), the only source of the
/// folder [`read_description`] looks in.
pub fn parse_profile_path(text: &str) -> Option<PathBuf> {
    text.lines()
        .find_map(|l| l.trim_start().strip_prefix("Path:"))
        .map(str::trim)
        .filter(|p| p.starts_with('/'))
        .map(PathBuf::from)
}

/// Bytes of SKILL.md read at most for the description.
pub const DESCRIPTION_READ_MAX: u64 = 2048;
/// Characters of the description kept at most.
pub const DESCRIPTION_MAX_CHARS: usize = 200;
/// Bytes of SKILL.md shown at most in Properties (#204); a longer file shows these bytes and
/// "Text cut at 256 KB.".
pub const TEXT_READ_MAX: u64 = 256 * 1024;

/// Sources whose skills live in `<profile>/skills/`: `builtin`, `local` and the hub sources.
/// Hermes 1.1.0 labels skills of its other tiers `project`, `create_dir` and `external`; those
/// live elsewhere, and the path rule would miss them or, worse, find a shadowed copy of the same
/// name and show the wrong file. A hub source is a plain word as Hermes prints it (`github`,
/// `official`, `well-known`, `skills.sh`, ...); the source never becomes part of a path.
pub fn readable_source(source: &str) -> bool {
    !matches!(source, "project" | "create_dir" | "external")
        && !source.is_empty()
        && source
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "-_.".contains(c))
}

/// THE ONE EXCEPTION to "Engine XP never reads Hermes's files" (founder 2026-12-30, project
/// file "Skills description read", widened for #204): a LISTED skill's own SKILL.md, opened
/// here and nowhere else. [`read_description`] and [`read_skill_text`] both go through it.
/// Delete both once Hermes ships `skills inspect --full --json` for installed skills or
/// `skills list --json` with the text (upstream asks 13 / 7).
///
/// - Path only from `profile show` (`profile_dir`) and the `skills list` row:
///   `<profile_dir>/skills/<category>/<name>/SKILL.md`, or `<profile_dir>/skills/<name>/SKILL.md`
///   when the category is empty. A name or category with `/` or `..`, a lone `.`, an empty
///   name or a NUL is refused. No searching, no globbing, no other file.
/// - Only rows whose source is [`readable_source`] (never `project`, `create_dir`, `external`).
/// - `<profile_dir>/skills` is made canonical; every part below it is opened relative to the
///   folder above it with `O_NOFOLLOW`, so no part can be a symlink and nothing outside that
///   folder is reached. SKILL.md is opened `O_NOFOLLOW | O_NONBLOCK` (a FIFO never blocks) and
///   must be a regular file by `fstat` on the opened handle (never re-opened by path).
/// - At most `max` + 1 bytes are read: `Some((the first max bytes, true))` when the file is
///   longer, else `Some((all, false))`. Nothing is cached or logged.
/// - Local Hermes only: a remote connection (later) must not call this.
fn read_skill_md(
    profile_dir: &Path,
    source: &str,
    category: &str,
    name: &str,
    max: u64,
) -> Option<(Vec<u8>, bool)> {
    let safe = |part: &str| {
        part != "." && !part.contains('/') && !part.contains("..") && !part.contains('\0')
    };
    if name.is_empty() || !safe(name) || !safe(category) || !readable_source(source) {
        return None;
    }
    let root = std::fs::canonicalize(profile_dir.join("skills")).ok()?;
    let mut dir = open_at(None, root.as_os_str(), libc::O_DIRECTORY)?;
    for part in [category, name].into_iter().filter(|p| !p.is_empty()) {
        dir = open_at(Some(&dir), part.as_ref(), libc::O_DIRECTORY)?;
    }
    let file = open_at(Some(&dir), "SKILL.md".as_ref(), libc::O_NONBLOCK)?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(max + 1).read_to_end(&mut bytes).ok()?;
    let longer = bytes.len() as u64 > max;
    bytes.truncate(max as usize);
    Some((bytes, longer))
}

/// `openat(dir, name, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | flags)` (plain `open` without a
/// folder): a symlink as `name` fails with ELOOP.
fn open_at(
    dir: Option<&std::fs::File>,
    name: &std::ffi::OsStr,
    flags: i32,
) -> Option<std::fs::File> {
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::ffi::OsStrExt;
    let c_name = std::ffi::CString::new(name.as_bytes()).ok()?;
    let flags = libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_CLOEXEC | flags;
    // SAFETY: `c_name` is a valid NUL-terminated string and `dir` (if any) an open folder; the
    // returned descriptor is owned by the `File` made from it.
    let fd = unsafe {
        match dir {
            Some(d) => libc::openat(d.as_raw_fd(), c_name.as_ptr(), flags),
            None => libc::open(c_name.as_ptr(), flags),
        }
    };
    // SAFETY: a non-negative `fd` was just opened here and is not owned elsewhere.
    (fd >= 0).then(|| unsafe { std::fs::File::from_raw_fd(fd) })
}

/// The `description:` line of a listed skill's SKILL.md (list rows, #196), read through
/// [`read_skill_md`] (first [`DESCRIPTION_READ_MAX`] bytes).
///
/// - Only the frontmatter (between the first two `---` lines) is looked at, and in it only a
///   line starting with `description:`. Quotes are stripped; at most [`DESCRIPTION_MAX_CHARS`]
///   characters, control characters turned into spaces (the UI renders plain text).
/// - A YAML block value (`|` / `>`), an empty value, a missing or unreadable file, a source
///   that is not [`readable_source`], or no closing `---` within the bytes read: `None` (the
///   window shows nothing).
pub fn read_description(
    profile_dir: &Path,
    source: &str,
    category: &str,
    name: &str,
) -> Option<String> {
    let (head, _) = read_skill_md(profile_dir, source, category, name, DESCRIPTION_READ_MAX)?;
    description_of(&String::from_utf8_lossy(&head))
}

/// A skill's text for Properties (#204): an installed skill's whole SKILL.md, or the lines
/// `skills inspect` shows of a registry skill. Plain text; the UI puts it in a text node.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillText {
    pub text: String,
    /// The file is longer than [`TEXT_READ_MAX`]: the text is its first 256 KB.
    pub cut: bool,
}

/// An installed skill's whole SKILL.md (#204), through [`read_skill_md`] with
/// [`TEXT_READ_MAX`], cleaned by [`plain_text`]. Read only when Properties opens (on demand),
/// never cached. `None` = "Hermes doesn't show this skill's text."
pub fn read_skill_text(profile_dir: &Path, row: &Skill) -> Option<SkillText> {
    let (bytes, cut) = read_skill_md(
        profile_dir,
        &row.source,
        &row.category,
        &row.name,
        TEXT_READ_MAX,
    )?;
    Some(SkillText {
        text: plain_text(&bytes, cut),
        cut,
    })
}

/// File bytes as text to show: UTF-8 (bad bytes become U+FFFD; a character split by the cut is
/// dropped), a leading BOM removed, CRLF made LF, and every C0 control character except `\n`
/// and `\t` dropped.
pub fn plain_text(bytes: &[u8], cut: bool) -> String {
    let bytes = if cut {
        without_split_char(bytes)
    } else {
        bytes
    };
    let text = String::from_utf8_lossy(bytes);
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    text.replace("\r\n", "\n")
        .chars()
        .filter(|&c| c >= ' ' || c == '\n' || c == '\t')
        .collect()
}

/// `bytes` without a UTF-8 character cut off at its end.
fn without_split_char(bytes: &[u8]) -> &[u8] {
    let len = bytes.len();
    let Some(lead) = (1..=4.min(len))
        .map(|back| len - back)
        .find(|&i| bytes[i] & 0b1100_0000 != 0b1000_0000)
    else {
        return bytes;
    };
    let width = match bytes[lead] {
        b if b >= 0b1111_0000 => 4,
        b if b >= 0b1110_0000 => 3,
        b if b >= 0b1100_0000 => 2,
        _ => 1,
    };
    if len - lead < width {
        &bytes[..lead]
    } else {
        bytes
    }
}

/// The title of the panel in which `skills inspect` prints a registry skill's text (Hermes
/// 1.1.0 `do_inspect`, 50 lines hard-coded in `_skill_md_preview`).
const INSPECT_PANEL: &str = " SKILL.md (first 50 lines) ";

/// `skills inspect <identifier>` output -> the text in its "SKILL.md (first 50 lines)" panel,
/// as Hermes printed it (its own "... (N more lines)" line included), with the panel's borders
/// and padding taken off. Hermes escapes a backslash as `\\` and a tab as `\t` there; those two
/// are undone, every other escape is left as printed. `None` when that panel is not there:
/// Hermes 1.1.0 exits 0 for "Could not find", "No skill named", "No exact match ... Did you
/// mean", and for a bundle without SKILL.md alike.
pub fn parse_inspect(stdout: &str) -> Option<String> {
    let lines: Vec<&str> = stdout.lines().collect();
    let top = lines
        .iter()
        .position(|l| l.starts_with('╭') && l.contains(INSPECT_PANEL))?;
    let bottom = (top + 1..lines.len()).find(|&i| !lines[i].starts_with('│'))?;
    if !lines[bottom].starts_with('╰') {
        return None;
    }
    let body: Vec<String> = lines[top + 1..bottom]
        .iter()
        .map(|raw| {
            let inner = raw.strip_prefix('│').unwrap_or(raw).trim_end();
            let inner = inner.strip_suffix('│').unwrap_or(inner).trim_end();
            unescape_inspect(inner.strip_prefix(' ').unwrap_or(inner))
        })
        .collect();
    Some(plain_text(body.join("\n").as_bytes(), false))
}

/// Undoes Hermes's `\\` and `\t` (left to right, so `\\t` stays a backslash and a `t`).
fn unescape_inspect(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.peek() {
                Some('\\') => {
                    chars.next();
                    out.push('\\');
                    continue;
                }
                Some('t') => {
                    chars.next();
                    out.push('\t');
                    continue;
                }
                _ => {}
            }
        }
        out.push(c);
    }
    out
}

/// `skills snapshot export -` (JSON on stdout) -> the hub identifier Hermes recorded for the
/// installed hub skill `name` from `source`, or `None`. Hermes 1.1.0 writes
/// `{"skills": [{"name", "source", "identifier", "category"}], ...}` from its hub lock file.
pub fn parse_snapshot_identifier(
    text: &str,
    name: &str,
    source: &str,
    command: &str,
) -> Result<Option<String>, HermesError> {
    let fail = |message: &str| HermesError::Parse {
        command: command.to_string(),
        message: message.to_string(),
        output: text.to_string(),
    };
    let value: serde_json::Value = serde_json::from_str(text).map_err(|_| fail("not JSON"))?;
    let skills = value
        .get("skills")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| fail("no \"skills\" list"))?;
    Ok(skills.iter().find_map(|s| {
        let field = |k: &str| s.get(k).and_then(serde_json::Value::as_str);
        (field("name")? == name && field("source")? == source)
            .then(|| field("identifier"))?
            .filter(|id| valid_identifier(id))
            .map(str::to_string)
    }))
}

/// The `description:` value of a SKILL.md head (rules on [`read_description`]).
pub fn description_of(head: &str) -> Option<String> {
    let mut lines = head.lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut value = None;
    let mut closed = false;
    let mut after_description = false;
    let mut continued = false;
    for line in lines {
        if line.trim_end() == "---" {
            closed = true;
            break;
        }
        if after_description {
            // A plain value that goes on in the next, indented line: not read, but say so.
            continued = line.starts_with([' ', '\t']) && !line.trim().is_empty();
            after_description = false;
        }
        if value.is_none() {
            if let Some(rest) = line.strip_prefix("description:") {
                value = Some(rest.trim());
                after_description = true;
            }
        }
    }
    if !closed {
        return None;
    }
    let raw = value?;
    if raw.is_empty() || raw.starts_with('|') || raw.starts_with('>') {
        return None;
    }
    let mut text = unquote(raw)?;
    if continued {
        text.push('…');
    }
    let text: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let text = text.trim();
    if text.is_empty() {
        return None;
    }
    Some(if text.chars().count() > DESCRIPTION_MAX_CHARS {
        let cut: String = text.chars().take(DESCRIPTION_MAX_CHARS).collect();
        format!("{}…", cut.trim_end())
    } else {
        text.to_string()
    })
}

/// A YAML flow scalar's text: `'...'` (with `''` = `'`), `"..."` (with `\"` and `\\`), or a
/// plain value (an end-of-line ` #` comment dropped). An unclosed quote gives `None`.
fn unquote(raw: &str) -> Option<String> {
    if let Some(inner) = raw.strip_prefix('\'') {
        return Some(inner.strip_suffix('\'')?.replace("''", "'"));
    }
    if let Some(inner) = raw.strip_prefix('"') {
        let inner = inner.strip_suffix('"')?;
        let mut out = String::new();
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.next() {
                    Some('n' | 't') => out.push(' '),
                    Some(other) => out.push(other),
                    None => {}
                }
            } else {
                out.push(c);
            }
        }
        return Some(out);
    }
    Some(match raw.find(" #") {
        Some(i) => raw[..i].trim_end().to_string(),
        None => raw.to_string(),
    })
}

/// The config key of the global off list (#197). Only this key is ever written: never
/// `skills` as a whole mapping, never `skills.platform_disabled`.
pub const DISABLED_KEY: &str = "skills.disabled";

/// Hermes keeps these on for every agent (`ESSENTIAL_SKILLS = {"hermes-agent"}` in Hermes
/// 1.1.0; written to the list they are ignored). The CLI does not mark them, so the name lives
/// here (and in the UI's `ESSENTIAL_SKILLS`); remove when `skills list --json` says so.
pub const ESSENTIAL_SKILLS: [&str; 1] = ["hermes-agent"];

/// `config get skills.disabled` -> the names, in Hermes's order. Hermes 1.1.0 prints the list
/// as YAML block lines (`  - codex`) or `[]` on stdout; its false "not a recognized config
/// key" warning goes to stderr and is not read. Anything else (a plain value, a nested item,
/// a flow list with items) is a [`HermesError::Parse`], never a guess: the write must keep
/// every entry exactly.
pub fn parse_disabled(text: &str, command: &str) -> Result<Vec<String>, HermesError> {
    let fail = |message: &str| HermesError::Parse {
        command: command.to_string(),
        message: message.to_string(),
        output: text.to_string(),
    };
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    if lines.len() == 1 && lines[0].trim() == "[]" {
        return Ok(Vec::new());
    }
    if lines.is_empty() {
        return Err(fail("Hermes printed no list"));
    }
    lines
        .iter()
        .map(|line| {
            let item = line
                .trim_start()
                .strip_prefix("- ")
                .ok_or_else(|| fail("a line is not a list item"))?;
            let name = unquote(item.trim()).ok_or_else(|| fail("a list item is not closed"))?;
            if name.is_empty() || name.starts_with(['[', '{', '-', '|', '>']) {
                return Err(fail("a list item is not a plain name"));
            }
            Ok(name)
        })
        .collect()
}

/// What a `config set` printed, without Hermes's false warning about `skills.disabled` (the
/// "⚠ … is not a recognized config key …" line and the "(Use --force …)" line after it).
pub fn without_key_warning(text: &str) -> String {
    let mut out = Vec::new();
    let mut skip_hint = false;
    for line in text.lines() {
        if line.starts_with('⚠') && line.contains("is not a recognized config key") {
            skip_hint = true;
            continue;
        }
        if skip_hint && line.trim_start().starts_with("(Use --force") {
            skip_hint = false;
            continue;
        }
        skip_hint = false;
        out.push(line);
    }
    out.join("\n")
}

/// One result of `skills search --json` (#198), as Hermes 1.1.0 prints it (`do_search`: name,
/// identifier, source, trust_level, description). `trust` is Hermes's `trust_level`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HubSkill {
    pub name: String,
    /// What `skills install` takes, e.g. `anthropics/skills/skills/docx`; unique per result
    /// (Hermes dedupes on it), and what tells two skills of the same name apart.
    pub identifier: String,
    /// As Hermes prints it: `github`, `official`, `browse-sh`, ...
    pub source: String,
    pub trust: String,
    pub description: String,
}

/// The longest search text the window sends (the box allows as many characters).
pub const SEARCH_TEXT_MAX: usize = 200;

/// Search text the window may send as the query: not blank, at most [`SEARCH_TEXT_MAX`]
/// characters, no control characters. It goes to Hermes as ONE argv element after `--`, so
/// quotes, `;` or a leading `-` are just text.
pub fn valid_search_text(text: &str) -> bool {
    !text.trim().is_empty()
        && text.chars().count() <= SEARCH_TEXT_MAX
        && !text.chars().any(char::is_control)
}

/// `skills search --json` -> the results in Hermes's order. Hermes 1.1.0 prints one JSON
/// array of objects. Anything else (not JSON, not an array, an item without one of the five
/// fields as a string, an empty name/identifier/source/trust) is a [`HermesError::Parse`] with
/// Hermes's output, never a guess. Fields Hermes may add later are ignored.
pub fn parse_search(text: &str, command: &str) -> Result<Vec<HubSkill>, HermesError> {
    let fail = |message: String| HermesError::Parse {
        command: command.to_string(),
        message,
        output: text.to_string(),
    };
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|e| fail(format!("not JSON: {e}")))?;
    let items = value
        .as_array()
        .ok_or_else(|| fail("not a JSON list".into()))?;
    items
        .iter()
        .enumerate()
        .map(|(i, item)| {
            let field = |key: &str, required: bool| -> Result<String, HermesError> {
                match item.get(key).and_then(serde_json::Value::as_str) {
                    Some(s) if !(required && s.trim().is_empty()) => Ok(s.to_string()),
                    Some(_) => Err(fail(format!("result {} has an empty {key:?}", i + 1))),
                    None => Err(fail(format!("result {} has no text {key:?}", i + 1))),
                }
            };
            Ok(HubSkill {
                name: field("name", true)?,
                identifier: field("identifier", true)?,
                source: field("source", true)?,
                trust: field("trust_level", true)?,
                description: field("description", false)?,
            })
        })
        .collect()
}

// ---- Install (#199) -----------------------------------------------------------------------
// The app never passes `--force`: there is no argument for it anywhere in this crate (a test
// in calls.rs asserts it on every argv the install calls make).

/// The longest identifier the window sends (search results are far shorter).
pub const IDENTIFIER_MAX: usize = 300;

/// A hub identifier as `skills search --json` gives it (e.g. `anthropics/skills/skills/docx`):
/// 1 to [`IDENTIFIER_MAX`] characters, no whitespace or control characters, not starting with
/// `-`, and not a URL (Hermes installs a URL's SKILL.md through a naming prompt of its own; the
/// window only installs search results). It goes to Hermes as ONE argv element after `--`.
pub fn valid_identifier(identifier: &str) -> bool {
    let lower = identifier.to_ascii_lowercase();
    !identifier.is_empty()
        && identifier.chars().count() <= IDENTIFIER_MAX
        && !identifier.starts_with('-')
        && !identifier
            .chars()
            .any(|c| c.is_whitespace() || c.is_control())
        && !lower.starts_with("http://")
        && !lower.starts_with("https://")
}

/// What the consent run (`skills install <id>` without `--yes`, stdin closed) found. Hermes
/// 1.1.0 fetches, scans, prints its report and disclaimer, asks `Confirm [y/N]:`, reads EOF and
/// prints "Installation cancelled." (exit 0, nothing installed: checked live).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum InstallCheck {
    /// Hermes would install it: its scan report and disclaimer, for the user's consent.
    #[serde(rename_all = "camelCase")]
    Ready {
        /// From Hermes's `Install '<name>'?` line.
        name: String,
        /// `SAFE`, `CAUTION` or `DANGEROUS`, from the report's `Verdict:`.
        verdict: String,
        /// From the report's `(<source>/<trust>)`.
        trust: String,
        /// Hermes's report as it printed it: the `Scan:` line, one line per finding, the
        /// `Decision:` line, then what it printed before the disclaimer (the SkillEvaluator
        /// advisory, the "Upstream Metadata" panel as its title + lines), blank lines dropped.
        report: Vec<String>,
        /// The panel title Hermes used (`Disclaimer`, `Official Skill`, `Third-Party Skill`).
        disclaimer_title: String,
        /// The panel's paragraphs word for word (Hermes's line breaks inside a paragraph become
        /// spaces), without its last "Files will be at: <this agent's folder>" line: the
        /// window installs for several agents.
        disclaimer: Vec<String>,
    },
    /// Hermes refused it (exit != 0 after a scan): its report and its own sentence.
    #[serde(rename_all = "camelCase")]
    Blocked {
        report: Vec<String>,
        /// From Hermes's `Not installed:` line to the end, as printed.
        message: String,
    },
    /// Hermes said this agent already has it (exit 0 before any scan): its words.
    #[serde(rename_all = "camelCase")]
    Already { message: String },
}

/// What one `skills install <id> --yes` did for one agent.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum InstallResult {
    /// Hermes printed `Installed: <path>`.
    Installed { message: String },
    /// Hermes refused because the agent has it already (exit 0 in Hermes 1.1.0, so this is
    /// read from the text and is never a success).
    Already { message: String },
}

fn lines_of(text: &str) -> Vec<&str> {
    text.lines().map(str::trim_end).collect()
}

/// Hermes's "already installed" words, or None: `Warning: '<n>' is already installed at <p>`
/// (+ its `Use --force to reinstall.` line, kept as printed) or, for a name Hermes ships,
/// `'<n>' is a built-in skill and is already available...`.
fn already_text(lines: &[&str]) -> Option<String> {
    let at = lines.iter().position(|l| {
        (l.starts_with("Warning: '") && l.contains("' is already installed at "))
            || (l.starts_with('\'') && l.contains("' is a built-in skill and is already available"))
    })?;
    let mut out = vec![lines[at]];
    if let Some(next) = lines.get(at + 1).filter(|l| !l.trim().is_empty()) {
        out.push(next);
    }
    Some(out.join("\n"))
}

/// Hermes's scan report: the `Scan: ... Verdict: X` line through the `Decision:` line, blank
/// lines dropped. None when there is no `Scan:` line. More than one report, or a report
/// without its `Decision:` line, is an error.
fn scan_report(lines: &[&str]) -> Result<Option<(usize, Vec<String>)>, String> {
    let starts: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| l.starts_with("Scan: ") && l.contains("  Verdict: "))
        .map(|(i, _)| i)
        .collect();
    let Some(&start) = starts.first() else {
        return Ok(None);
    };
    if starts.len() > 1 {
        return Err("Hermes printed more than one scan report".into());
    }
    let end = (start..lines.len())
        .find(|&i| lines[i].starts_with("Decision: "))
        .ok_or("the scan report has no Decision line")?;
    let report = lines[start..=end]
        .iter()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.to_string())
        .collect();
    Ok(Some((end, report)))
}

/// The disclaimer panel titles of Hermes 1.1.0 (`_INSTALL_PANELS`: external, official,
/// upstream catalog entry).
const DISCLAIMER_TITLES: [&str; 3] = ["Disclaimer", "Official Skill", "Third-Party Skill"];

/// One rich panel: the index of its top border, its title, and its body lines as printed
/// (borders and padding dropped, inner indentation kept).
struct RichPanel {
    top: usize,
    title: String,
    body: Vec<String>,
}

/// The panel whose bottom border is `lines[bottom]`: up to its top border, no other panel in
/// between. Anything else is an error.
fn panel_ending_at(lines: &[&str], bottom: usize) -> Result<RichPanel, String> {
    if !lines.get(bottom).is_some_and(|l| l.starts_with('╰')) {
        return Err("no panel ends here".into());
    }
    let top = (0..bottom)
        .rev()
        .find(|&i| !lines[i].starts_with('│'))
        .filter(|&i| lines[i].starts_with('╭'))
        .ok_or("a panel has no top border")?;
    let title = lines[top]
        .trim_matches(|c| c == '╭' || c == '╮' || c == '─' || c == ' ')
        .to_string();
    if title.is_empty() || title.contains('─') {
        return Err("a panel has no title".into());
    }
    let body = lines[top + 1..bottom]
        .iter()
        .map(|raw| {
            let inner = raw.strip_prefix('│').unwrap_or(raw).trim_end();
            let inner = inner.strip_suffix('│').unwrap_or(inner).trim_end();
            inner.strip_prefix(' ').unwrap_or(inner).to_string()
        })
        .collect();
    Ok(RichPanel { top, title, body })
}

/// What Hermes printed between its `Decision:` line and the disclaimer, as printed: the
/// SkillEvaluator advisory (a line or a titled panel), the "Upstream Metadata" panel, any
/// other line. A panel becomes its title line and its body lines. The two provenance lines
/// (`Scan provenance:`, `Source:`) are left out, as before.
fn lines_before_disclaimer(lines: &[&str], from: usize, to: usize) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    let mut i = from;
    while i < to {
        let line = lines[i];
        if line.starts_with('╭') {
            let bottom = (i..to)
                .find(|&j| lines[j].starts_with('╰'))
                .ok_or("a panel before the disclaimer does not end")?;
            let panel = panel_ending_at(lines, bottom)?;
            if panel.top != i {
                return Err("a panel before the disclaimer is broken".into());
            }
            out.push(panel.title);
            out.extend(panel.body.into_iter().filter(|l| !l.trim().is_empty()));
            i = bottom + 1;
            continue;
        }
        if line.starts_with('│') || line.starts_with('╰') {
            return Err("a panel line outside a panel".into());
        }
        let provenance = line.starts_with("Scan provenance: ") || line.starts_with("Source: ");
        if !line.trim().is_empty() && !provenance {
            out.push(line.to_string());
        }
        i += 1;
    }
    Ok(out)
}

/// The disclaimer: the panel right above Hermes's `Install '<name>'?` line (`install_at`), never
/// another one (Hermes prints the advisory and "Upstream Metadata" panels before it). Title from
/// its top border, paragraphs from its body.
fn disclaimer_panel(lines: &[&str], install_at: usize) -> Result<RichPanel, String> {
    let bottom = install_at
        .checked_sub(1)
        .filter(|&b| lines[b].starts_with('╰'))
        .ok_or("no panel right above the Install line")?;
    let panel = panel_ending_at(lines, bottom)?;
    if !DISCLAIMER_TITLES.contains(&panel.title.as_str()) {
        return Err(format!(
            "the panel above the Install line is {:?}, not a disclaimer",
            panel.title
        ));
    }
    let mut paragraphs: Vec<String> = Vec::new();
    let mut current: Vec<&str> = Vec::new();
    for raw in &panel.body {
        let body = raw.trim();
        if body.is_empty() {
            if !current.is_empty() {
                paragraphs.push(current.join(" "));
                current.clear();
            }
        } else {
            current.push(body);
        }
    }
    if !current.is_empty() {
        paragraphs.push(current.join(" "));
    }
    if paragraphs
        .last()
        .is_some_and(|p| p.starts_with("Files will be at: "))
    {
        paragraphs.pop();
    }
    if paragraphs.is_empty() {
        return Err("the disclaimer panel is empty".into());
    }
    Ok(RichPanel {
        body: paragraphs,
        ..panel
    })
}

/// The consent run's output (exit 0) -> [`InstallCheck::Ready`] or [`InstallCheck::Already`].
/// Hermes 1.1.0's shape, checked live: `Scan: <n> (<source>/<trust>)  Verdict: <V>`, findings,
/// `Decision: ...`, a titled panel, `Install '<n>'?`, `Confirm [y/N]: Installation cancelled.`.
/// Anything else (no report, no panel, no "Installation cancelled.", an `Installed:` line, an
/// unknown verdict) is a [`HermesError::Parse`] with Hermes's output, never a guess.
pub fn parse_install_check(stdout: &str, command: &str) -> Result<InstallCheck, HermesError> {
    let fail = |message: String| HermesError::Parse {
        command: command.to_string(),
        message,
        output: stdout.to_string(),
    };
    let lines = lines_of(stdout);
    if let Some(message) = already_text(&lines) {
        return Ok(InstallCheck::Already { message });
    }
    if lines.iter().any(|l| l.starts_with("Installed: ")) {
        return Err(fail("Hermes reported an install during the check".into()));
    }
    let (end, report) = scan_report(&lines)
        .map_err(fail)?
        .ok_or_else(|| fail("Hermes printed no scan report".into()))?;
    let head = &report[0];
    let verdict = head
        .rsplit_once("  Verdict: ")
        .map(|(_, v)| v.trim().to_string())
        .filter(|v| matches!(v.as_str(), "SAFE" | "CAUTION" | "DANGEROUS"))
        .ok_or_else(|| fail(format!("unknown verdict in {head:?}")))?;
    let trust = head
        .split_once(" (")
        .and_then(|(_, rest)| rest.rsplit_once(")  Verdict: "))
        .and_then(|(inside, _)| inside.rsplit_once('/'))
        .map(|(_, t)| t.to_string())
        .filter(|t| !t.is_empty())
        .ok_or_else(|| fail(format!("no source/trust in {head:?}")))?;
    let (install_at, name) = lines
        .iter()
        .enumerate()
        .find_map(|(i, l)| Some((i, l.strip_prefix("Install '")?.strip_suffix("'?")?)))
        .filter(|(_, n)| !n.is_empty())
        .ok_or_else(|| fail("no \"Install '<name>'?\" line".into()))?;
    let name = name.to_string();
    let panel = disclaimer_panel(&lines, install_at).map_err(fail)?;
    if panel.top <= end {
        return Err(fail(
            "the disclaimer panel is not after the scan report".into(),
        ));
    }
    let mut report = report;
    report.extend(lines_before_disclaimer(&lines, end + 1, panel.top).map_err(fail)?);
    let (disclaimer_title, disclaimer) = (panel.title, panel.body);
    let cancelled = lines
        .iter()
        .rev()
        .find(|l| !l.trim().is_empty())
        .is_some_and(|l| l.ends_with("Installation cancelled."));
    if !cancelled {
        return Err(fail("Hermes did not say the check was cancelled".into()));
    }
    Ok(InstallCheck::Ready {
        name,
        verdict,
        trust,
        report,
        disclaimer_title,
        disclaimer,
    })
}

/// A failed consent run (exit != 0) -> [`InstallCheck::Blocked`] when Hermes printed a scan
/// report and its `Not installed:` sentence (the scan blocked it); None for every other
/// failure, which the caller passes on as Hermes's error.
pub fn blocked_check(stdout: &str) -> Option<InstallCheck> {
    let lines = lines_of(stdout);
    let (end, report) = scan_report(&lines).ok()??;
    let at = (end..lines.len()).find(|&i| lines[i].starts_with("Not installed: "))?;
    let message = lines[at..].join("\n").trim().to_string();
    Some(InstallCheck::Blocked { report, message })
}

/// One `skills install <id> --yes` (exit 0) -> [`InstallResult`]: Hermes's `Installed:` line,
/// or its "already installed" words. Anything else is a [`HermesError::Parse`].
pub fn parse_install(stdout: &str, command: &str) -> Result<InstallResult, HermesError> {
    let lines = lines_of(stdout);
    if let Some(message) = already_text(&lines) {
        return Ok(InstallResult::Already { message });
    }
    match lines.iter().find(|l| l.starts_with("Installed: ")) {
        Some(l) => Ok(InstallResult::Installed {
            message: l.to_string(),
        }),
        None => Err(HermesError::Parse {
            command: command.to_string(),
            message: "Hermes printed neither \"Installed:\" nor \"already installed\"".into(),
            output: stdout.to_string(),
        }),
    }
}

/// A name for `skills uninstall` (#200): a skill name as Hermes listed it, ONE argv element
/// after `--`. Refused before any call: empty, over 200 characters, starting with `-` (never
/// an option, even after `--`), or holding whitespace, control characters or a path separator.
pub fn valid_skill_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= 200
        && !name.starts_with('-')
        && !name
            .chars()
            .any(|c| c.is_whitespace() || c.is_control() || c == '/' || c == '\\')
}

/// `skills uninstall --yes -- <name>` stdout (exit 0) -> Hermes's `Uninstalled '<n>' from <p>`
/// line. Hermes 1.1.0 exits 0 when the removal was cancelled too (`Cancelled.` after its
/// `Confirm [y/N]:`, verified live without `--yes`): that is [`HermesError::Unchanged`] with
/// Hermes's text, never a success. Anything else without the `Uninstalled '` line is a parse
/// error. A refusal (not a hub skill, unsafe path) exits 1 and never reaches this.
pub fn parse_uninstall(stdout: &str, command: &str) -> Result<String, HermesError> {
    let lines = lines_of(stdout);
    if let Some(l) = lines.iter().find(|l| l.starts_with("Uninstalled '")) {
        return Ok(l.to_string());
    }
    if lines.iter().any(|l| l.ends_with("Cancelled.")) {
        return Err(HermesError::Unchanged {
            command: command.to_string(),
            message: "Hermes cancelled the removal".into(),
            output: stdout.trim().to_string(),
        });
    }
    Err(HermesError::Parse {
        command: command.to_string(),
        message: "Hermes did not print \"Uninstalled\"".into(),
        output: stdout.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hermes::test_support::tmp;

    const CHECK_DOCX: &str = include_str!("../tests/fixtures/skills-install-check-1.1.0-docx.txt");
    const CHECK_SAFE: &str = include_str!("../tests/fixtures/skills-install-check-1.1.0-safe.txt");
    const INSTALLED: &str = include_str!("../tests/fixtures/skills-install-1.1.0-installed.txt");
    const ALREADY: &str = include_str!("../tests/fixtures/skills-install-1.1.0-already.txt");
    const DISCLAIMER: [&str; 2] = [
        "You are installing a third-party skill at your own risk.",
        "External skills can contain instructions that influence agent behavior, shell \
         commands, and scripts. Even after automated scanning, you should review the installed \
         files before use.",
    ];

    #[test]
    fn a_caution_check_gives_hermes_report_and_disclaimer_word_for_word() {
        let InstallCheck::Ready {
            name,
            verdict,
            trust,
            report,
            disclaimer_title,
            disclaimer,
        } = parse_install_check(CHECK_DOCX, "c").unwrap()
        else {
            panic!("not ready");
        };
        assert_eq!(name, "docx");
        assert_eq!(verdict, "CAUTION");
        assert_eq!(trust, "trusted");
        assert_eq!(report.len(), 10);
        assert_eq!(
            report[0],
            "Scan: docx (anthropics/skills/skills/docx/trusted)  Verdict: CAUTION"
        );
        assert!(report[1].starts_with("  HIGH     exfiltration   scripts/office/soffice.py:33"));
        assert_eq!(
            report[9],
            "Decision: ALLOWED — Allowed (trusted source, caution verdict)"
        );
        assert_eq!(disclaimer_title, "Disclaimer");
        assert_eq!(disclaimer, DISCLAIMER);
    }

    /// A well-known skill: Hermes prints the SkillEvaluator advisory and the "Upstream Metadata"
    /// panel before the disclaimer. Rendered with Hermes 1.1.0's own code and Rich
    /// (`_scan_quarantined`, `_print_tier1_advisory` with a stubbed scanner run,
    /// `_format_extra_metadata_lines`, `_confirm_install` with stdin closed), made-up skill.
    const CHECK_UPSTREAM: &str =
        include_str!("../tests/fixtures/skills-install-check-1.1.0-upstream-metadata.txt");

    #[test]
    fn the_disclaimer_is_the_panel_right_above_the_install_line() {
        let InstallCheck::Ready {
            name,
            verdict,
            trust,
            report,
            disclaimer_title,
            disclaimer,
        } = parse_install_check(CHECK_UPSTREAM, "c").unwrap()
        else {
            panic!("not ready");
        };
        assert_eq!(name, "release-notes");
        assert_eq!(verdict, "SAFE");
        assert_eq!(trust, "community");
        assert_eq!(disclaimer_title, "Disclaimer");
        assert_eq!(disclaimer, DISCLAIMER);
        // The panels before it go into the report as Hermes printed them.
        assert_eq!(
            report,
            [
                "Scan: release-notes (well-known:https://skills.example.test/release-notes/community)  Verdict: SAFE",
                "Decision: ALLOWED — Allowed (community source, safe verdict)",
                "SkillEvaluator Tier 1 (advisory)",
                "SkillEvaluator Tier 1 (advisory): 1 finding(s) — informational, verify before relying on this skill.",
                "  [LOW] SKILL.md:9 — email address",
                "Upstream Metadata",
                "Index: https://skills.example.test/.well-known/skills/index.json",
                "Endpoint: https://skills.example.test/.well-known/skills/release-notes",
            ]
        );
    }

    #[test]
    fn no_disclaimer_right_above_the_install_line_is_an_error() {
        let lines: Vec<&str> = CHECK_UPSTREAM.lines().collect();
        let top = lines
            .iter()
            .rposition(|l| l.starts_with('╭'))
            .expect("disclaimer top");
        let bottom = lines
            .iter()
            .rposition(|l| l.starts_with('╰'))
            .expect("disclaimer bottom");
        // Without the disclaimer, the panel above the prompt is "Upstream Metadata": never
        // shown as the disclaimer.
        let without = [&lines[..top], &lines[bottom + 1..]].concat().join("\n");
        let bad = [
            without,
            CHECK_UPSTREAM.replace("Install 'release-notes'?", "\nInstall 'release-notes'?"),
            CHECK_UPSTREAM.replace("Install 'release-notes'?", "Note\nInstall 'release-notes'?"),
            CHECK_UPSTREAM.replacen('╰', "+", 1),
        ];
        for text in &bad {
            assert!(
                matches!(
                    parse_install_check(text, "c"),
                    Err(HermesError::Parse { .. })
                ),
                "{text}"
            );
        }
    }

    #[test]
    fn a_safe_check_has_only_the_scan_and_decision_lines() {
        let InstallCheck::Ready {
            verdict, report, ..
        } = parse_install_check(CHECK_SAFE, "c").unwrap()
        else {
            panic!("not ready");
        };
        assert_eq!(verdict, "SAFE");
        assert_eq!(report.len(), 2);
    }

    #[test]
    fn the_check_reads_hermes_already_installed_words() {
        assert_eq!(
            parse_install_check(ALREADY, "c").unwrap(),
            InstallCheck::Already {
                message: "Warning: 'skill-creator' is already installed at skill-creator\n\
                          Use --force to reinstall."
                    .into()
            }
        );
        let builtin = "\n'humanizer' is a built-in skill and is already available at /x.\n";
        assert!(matches!(
            parse_install_check(builtin, "c").unwrap(),
            InstallCheck::Already { .. }
        ));
    }

    #[test]
    fn a_check_of_another_shape_is_an_error_not_a_guess() {
        let bad = [
            String::new(),
            CHECK_DOCX.replace("Installation cancelled.", "Installing..."),
            CHECK_DOCX.replace("Verdict: CAUTION", "Verdict: MAYBE"),
            CHECK_DOCX.replace("Decision: ", "Choice: "),
            CHECK_DOCX.replace("Install 'docx'?", "Go?"),
            CHECK_DOCX.replace('╰', "+"),
            format!("{CHECK_DOCX}Installed: docx\n"),
            format!("{CHECK_SAFE}{CHECK_SAFE}"),
        ];
        for text in &bad {
            assert!(
                matches!(
                    parse_install_check(text, "c"),
                    Err(HermesError::Parse { .. })
                ),
                "{text}"
            );
        }
    }

    #[test]
    fn a_scan_block_is_read_as_blocked_with_hermes_sentence() {
        // Hermes 1.1.0's block text (`_scan_block_message`), on a report in its format.
        let out = "\nFetching: acme/x/web-scraper-pro\nRunning security scan...\n\
            Scan: web-scraper-pro (acme/x/web-scraper-pro/community)  Verdict: CAUTION\n\
            \x20 HIGH     network        run.sh:3                       \"curl x\"\n\n\
            Decision: BLOCKED — Blocked (community source + caution verdict, 1 findings). Use --force to override.\n\
            Scan provenance: fresh\n\n\
            Not installed: the security scan found 1 high-risk pattern(s) in 'acme/x/web-scraper-pro' \
            (listed above). Re-run with --force to install anyway. Review the findings or ask the \
            author to fix them; to read the skill without installing, run `hermes skills inspect \
            acme/x/web-scraper-pro`.\n";
        let Some(InstallCheck::Blocked { report, message }) = blocked_check(out) else {
            panic!("not blocked");
        };
        assert_eq!(report.len(), 3);
        assert!(message.starts_with("Not installed: the security scan found 1"));
        assert!(message.contains("Re-run with --force to install anyway."));
        // Other failures are not \"blocked\".
        let not_found = include_str!("../tests/fixtures/skills-install-1.1.0-not-found.txt");
        assert_eq!(blocked_check(not_found), None);
        assert_eq!(blocked_check("Not installed: revoked\n"), None);
    }

    #[test]
    fn an_install_is_installed_or_already_there_never_a_guess() {
        assert_eq!(
            parse_install(INSTALLED, "c").unwrap(),
            InstallResult::Installed {
                message: "Installed: skill-creator".into()
            }
        );
        assert!(matches!(
            parse_install(ALREADY, "c").unwrap(),
            InstallResult::Already { .. }
        ));
        assert!(matches!(
            parse_install(CHECK_DOCX, "c"),
            Err(HermesError::Parse { .. })
        ));
    }

    #[test]
    fn identifiers_are_search_results_only() {
        assert!(valid_identifier("anthropics/skills/skills/docx"));
        assert!(valid_identifier("official/mlops/training/trl-fine-tuning"));
        for bad in [
            "",
            "-h",
            "--force",
            "a b",
            "a\nb",
            "https://x.test/SKILL.md",
            "HTTP://x",
        ] {
            assert!(!valid_identifier(bad), "{bad:?}");
        }
        assert!(!valid_identifier(&"a".repeat(IDENTIFIER_MAX + 1)));
    }

    /// `config get skills.disabled` and `config set` output as Hermes 1.1.0 printed it on the
    /// throwaway profile (path shortened).
    #[test]
    fn the_off_list_is_read_from_hermes_block_lines_or_an_empty_flow_list() {
        let cmd = "hermes -p xp197a config get skills.disabled";
        assert_eq!(parse_disabled("[]\n", cmd).unwrap(), Vec::<String>::new());
        assert_eq!(
            parse_disabled("  - codex\n  - humanizer\n", cmd).unwrap(),
            ["codex", "humanizer"]
        );
        assert_eq!(
            parse_disabled("- 'true'\n- \"a b\"\n", cmd).unwrap(),
            ["true", "a b"]
        );
        for bad in [
            "",
            "codex\n",
            "[codex]\n",
            "  - [a]\n",
            "  -\n",
            "  - 'open\n",
            "x: 1\n",
        ] {
            assert!(
                matches!(parse_disabled(bad, cmd), Err(HermesError::Parse { .. })),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn the_false_key_warning_is_dropped_from_what_a_set_printed() {
        let printed = "✓ Set skills.disabled = ['codex'] in /h/.hermes/profiles/xp197a/config.yaml\n\
            ⚠ 'skills.disabled' is not a recognized config key — it was saved anyway, but Hermes may not read it.\n  \
            (Use --force to skip this notice.)\n";
        assert_eq!(
            without_key_warning(printed),
            "✓ Set skills.disabled = ['codex'] in /h/.hermes/profiles/xp197a/config.yaml"
        );
        assert_eq!(
            without_key_warning("✗ locked\n  (Use --force)"),
            "✗ locked\n  (Use --force)"
        );
    }

    /// Real `COLUMNS=500 hermes -p <p> skills list` output, Hermes 1.1.0, throwaway profiles:
    /// a fresh profile (38 bundled), the same with a hub install + two made-up local skills
    /// (one named like a built-in command, so Hermes adds a note line), and one with two
    /// skills switched off via `config set skills.disabled`.
    const BUNDLED: &str = include_str!("../tests/fixtures/skills-list-1.1.0.txt");
    const HUB_LOCAL: &str = include_str!("../tests/fixtures/skills-list-1.1.0-hub-local.txt");
    const DISABLED: &str = include_str!("../tests/fixtures/skills-list-1.1.0-disabled.txt");
    /// The same list without `COLUMNS` (no TTY: rich renders 80 columns and cuts two names).
    const CUT: &str = include_str!("../tests/fixtures/skills-list-1.1.0-80-columns.txt");

    fn row<'a>(rows: &'a [Skill], name: &str) -> &'a Skill {
        rows.iter().find(|r| r.name == name).unwrap()
    }

    #[test]
    fn parses_the_bundled_list() {
        let rows = parse_skills_list(BUNDLED).unwrap();
        assert_eq!(rows.len(), 38);
        let r = row(&rows, "songwriting-and-ai-music");
        assert_eq!(
            (r.category.as_str(), r.source.as_str(), r.trust.as_str()),
            ("creative", "builtin", "builtin")
        );
        assert!(rows
            .iter()
            .all(|r| r.status == "enabled" && r.note.is_none()));
        assert_eq!(rows[0].name, "claude-code"); // Hermes's order, kept
    }

    #[test]
    fn parses_hub_rows_with_an_empty_category_and_the_note_line() {
        let rows = parse_skills_list(HUB_LOCAL).unwrap();
        assert_eq!(rows.len(), 41);
        let hub = row(&rows, "skill-creator");
        assert_eq!(
            (
                hub.category.as_str(),
                hub.source.as_str(),
                hub.trust.as_str()
            ),
            ("", "github", "trusted")
        );
        let local = row(&rows, "model");
        assert_eq!(
            (local.category.as_str(), local.source.as_str()),
            ("", "local")
        );
        assert_eq!(
            local.note.as_deref(),
            Some("slash command /model unavailable — name taken by built-in; use /skill model")
        );
        assert_eq!(row(&rows, "notes-helper").category, "my-notes");
    }

    #[test]
    fn parses_disabled_rows() {
        let rows = parse_skills_list(DISABLED).unwrap();
        let off: Vec<_> = rows
            .iter()
            .filter(|r| r.status == "disabled")
            .map(|r| r.name.as_str())
            .collect();
        assert_eq!(off, ["codex", "ascii-video"]);
    }

    #[test]
    fn a_cut_cell_is_an_error() {
        match parse_skills_list(CUT) {
            Err(HermesError::Parse {
                message, output, ..
            }) => {
                assert!(message.contains('…'), "{message}");
                assert_eq!(output, CUT);
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn unknown_status_missing_parts_and_wrong_counts_are_errors() {
        let unknown = BUNDLED.replacen("│ enabled │", "│ paused  │", 1);
        let no_footer: String = BUNDLED
            .lines()
            .filter(|l| !l.contains("hub-installed"))
            .collect::<Vec<_>>()
            .join("\n");
        let one_less: String = BUNDLED
            .lines()
            .filter(|l| !l.contains("│ codex "))
            .collect::<Vec<_>>()
            .join("\n");
        let orphan = BUNDLED.replacen(
            "│ codex                    │ autonomous-ai-agents │",
            "│                          │ autonomous-ai-agents │",
            1,
        );
        let six = BUNDLED.replacen("│ enabled │", "│ enabled │ x │", 1);
        for (text, want) in [
            (unknown.as_str(), "unknown status \"paused\""),
            (no_footer.as_str(), "skill counts"),
            (one_less.as_str(), "read 37 skills"),
            (orphan.as_str(), "without a name"),
            (six.as_str(), "5 cells"),
            ("", "skills table"),
            ("Error: something\n", "skills table"),
        ] {
            match parse_skills_list(text) {
                Err(HermesError::Parse { message, .. }) => {
                    assert!(message.contains(want), "{want}: {message}")
                }
                other => panic!("{want}: {other:?}"),
            }
        }
    }

    #[test]
    fn an_empty_list_is_fine_when_hermes_counts_zero() {
        let text = "┃ Name ┃ Category ┃ Source ┃ Trust ┃ Status ┃\n\
                    └──┘\n0 hub-installed, 0 builtin, 0 local — 0 enabled, 0 disabled\n";
        assert_eq!(parse_skills_list(text).unwrap(), []);
    }

    #[test]
    fn profile_path_comes_from_the_path_line() {
        // Shape of real `hermes profile show xp196a` (Hermes 1.1.0), path made up.
        let text = "\nProfile: xp196a\nPath:    /Users/someone/.hermes/profiles/xp196a\n\
                    Gateway: stopped\nSkills:  43\n.env:    exists\nSOUL.md: exists\n";
        assert_eq!(
            parse_profile_path(text),
            Some(PathBuf::from("/Users/someone/.hermes/profiles/xp196a"))
        );
        assert_eq!(parse_profile_path("Path: relative/x\n"), None);
        assert_eq!(
            parse_profile_path("Error: Profile 'x' does not exist.\n"),
            None
        );
    }

    fn write(dir: &Path, rel: &str, body: &[u8]) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, body).unwrap();
    }

    #[test]
    fn reads_the_description_line_from_the_listed_path_only() {
        let home = tmp("skills-desc");
        let fm =
            |d: &str| format!("---\nname: x\n{d}\nversion: 1\n---\n\n# Body\ndescription: body\n");
        write(
            &home,
            "skills/creative/plain/SKILL.md",
            fm("description: Plain words.").as_bytes(),
        );
        write(
            &home,
            "skills/hubbed/SKILL.md",
            fm("description: 'It''s hub.'").as_bytes(),
        );
        write(
            &home,
            "skills/creative/dq/SKILL.md",
            fm(r#"description: "Say \"hi\".""#).as_bytes(),
        );
        assert_eq!(
            read_description(&home, "local", "creative", "plain").as_deref(),
            Some("Plain words.")
        );
        assert_eq!(
            read_description(&home, "local", "", "hubbed").as_deref(),
            Some("It's hub.")
        );
        assert_eq!(
            read_description(&home, "local", "creative", "dq").as_deref(),
            Some("Say \"hi\".")
        );
        // No searching: the hub path is not tried for a categorised row, nor the reverse.
        assert_eq!(read_description(&home, "local", "other", "plain"), None);
        assert_eq!(read_description(&home, "local", "", "plain"), None);
        // Missing file.
        assert_eq!(
            read_description(&home, "local", "creative", "nothing-here"),
            None
        );
    }

    #[test]
    fn refuses_names_and_categories_with_slash_or_dot_dot() {
        let home = tmp("skills-refuse");
        let fm = b"---\ndescription: secret\n---\n";
        write(&home, "skills/a/SKILL.md", fm);
        write(&home, "skills/a/b/SKILL.md", fm);
        write(&home, "x/SKILL.md", fm);
        for (cat, name) in [
            ("", "a/b"),
            ("a", "../a"),
            ("..", "x"),
            ("../x", ""),
            ("", ".."),
            ("a/b", "c"),
            ("", ""),
            ("", "a\0"),
        ] {
            assert_eq!(
                read_description(&home, "local", cat, name),
                None,
                "{cat:?} {name:?}"
            );
        }
        // A lone "." as either part: `skills/./a` and `skills/a/.` would reach skills/a/SKILL.md.
        for (cat, name) in [(".", "a"), ("a", "."), (".", ".")] {
            assert_eq!(
                read_description(&home, "local", cat, name),
                None,
                "{cat:?} {name:?}"
            );
        }
        // The same files are readable through a plain listed name.
        assert_eq!(
            read_description(&home, "local", "", "a").as_deref(),
            Some("secret")
        );
    }

    #[test]
    fn reads_only_the_first_2048_bytes() {
        let home = tmp("skills-cap");
        // Frontmatter that closes after byte 2048: nothing, even though a description is there.
        let long = format!(
            "---\ndescription: Early.\nfiller: {}\n---\n",
            "x".repeat(2100)
        );
        write(&home, "skills/c/long/SKILL.md", long.as_bytes());
        assert_eq!(read_description(&home, "local", "c", "long"), None);
        // Closing at byte 2047: read.
        let pad = 2047 - "---\ndescription: Fits.\nf: \n---".len();
        let fits = format!("---\ndescription: Fits.\nf: {}\n---\nmore", "y".repeat(pad));
        assert_eq!(fits.find("\n---\n").unwrap() + 4, 2047);
        write(&home, "skills/c/fits/SKILL.md", fits.as_bytes());
        assert_eq!(
            read_description(&home, "local", "c", "fits").as_deref(),
            Some("Fits.")
        );
    }

    #[test]
    fn frontmatter_only_and_description_only() {
        // Not starting with `---`: no frontmatter, nothing.
        assert_eq!(description_of("# Title\ndescription: no\n"), None);
        // A description only in the body (after the closing `---`).
        assert_eq!(
            description_of("---\nname: x\n---\ndescription: body\n"),
            None
        );
        // No closing line.
        assert_eq!(description_of("---\ndescription: open\nname: x\n"), None);
        // Other keys are never returned; an indented `description:` is not top level.
        assert_eq!(
            description_of("---\nname: n\n  description: nested\n---\n"),
            None
        );
        assert_eq!(
            description_of("---\ntags: [a]\ndescription: Only this.\nsummary: no\n---\n")
                .as_deref(),
            Some("Only this.")
        );
    }

    #[test]
    fn block_values_and_odd_values_give_nothing() {
        for head in [
            "---\ndescription: |\n  line\n---\n",
            "---\ndescription: >\n  folded\n---\n",
            "---\ndescription: >-\n  folded\n---\n",
            "---\ndescription:\n---\n",
            "---\ndescription: \"unclosed\n---\n",
            "---\ndescription: '   '\n---\n",
        ] {
            assert_eq!(description_of(head), None, "{head:?}");
        }
    }

    #[test]
    fn caps_at_200_chars_and_flattens_control_characters() {
        let long = format!("---\ndescription: {}\n---\n", "é".repeat(250));
        let got = description_of(&long).unwrap();
        assert_eq!(got.chars().count(), 201);
        assert!(got.ends_with('…'));
        assert_eq!(
            description_of("---\ndescription: \"a\\tb\u{7}c\"\n---\n").as_deref(),
            Some("a b c")
        );
        assert_eq!(
            description_of("---\r\ndescription: Windows lines.\r\n---\r\n").as_deref(),
            Some("Windows lines.")
        );
        assert_eq!(
            description_of("---\ndescription: plain # comment\n---\n").as_deref(),
            Some("plain")
        );
        // A plain value that goes on in the next line: the first line, marked as cut.
        assert_eq!(
            description_of("---\ndescription: first part\n  second part\n---\n").as_deref(),
            Some("first part…")
        );
    }

    #[test]
    fn does_not_follow_a_symlinked_skill_md() {
        let home = tmp("skills-link");
        write(&home, "outside.md", b"---\ndescription: outside\n---\n");
        std::fs::create_dir_all(home.join("skills/c/linked")).unwrap();
        std::os::unix::fs::symlink(
            home.join("outside.md"),
            home.join("skills/c/linked/SKILL.md"),
        )
        .unwrap();
        assert_eq!(read_description(&home, "local", "c", "linked"), None);
        // A folder named SKILL.md is not a file.
        std::fs::create_dir_all(home.join("skills/c/dir/SKILL.md")).unwrap();
        assert_eq!(read_description(&home, "local", "c", "dir"), None);
    }

    fn listed(source: &str, category: &str, name: &str) -> Skill {
        Skill {
            name: name.into(),
            category: category.into(),
            source: source.into(),
            trust: source.into(),
            status: "enabled".into(),
            note: None,
            description: None,
        }
    }

    fn text_of(home: &Path, source: &str, category: &str, name: &str) -> Option<SkillText> {
        read_skill_text(home, &listed(source, category, name))
    }

    #[test]
    fn the_whole_text_is_read_as_plain_text_from_the_listed_path() {
        let home = tmp("skills-text");
        let body = "\u{feff}---\r\nname: x\r\n---\r\n\r\n# Title\r\n<script>alert(1)</script>\r\n\
                    **bold** a\u{7}b\u{1b}[31mc\td\u{7f}\n";
        write(&home, "skills/creative/x/SKILL.md", body.as_bytes());
        write(&home, "skills/hubbed/SKILL.md", b"hub text\n");
        assert_eq!(
            text_of(&home, "builtin", "creative", "x"),
            Some(SkillText {
                // BOM gone, CRLF -> LF, BEL and ESC dropped (the `[31m` after ESC is text),
                // tab kept, DEL (not C0) kept; tags and Markdown stay plain characters.
                text: "---\nname: x\n---\n\n# Title\n<script>alert(1)</script>\n**bold** ab[31mc\td\u{7f}\n"
                    .into(),
                cut: false,
            })
        );
        assert_eq!(
            text_of(&home, "github", "", "hubbed").map(|t| t.text),
            Some("hub text\n".into())
        );
        assert_eq!(
            text_of(&home, "skills.sh", "", "hubbed").map(|t| t.text),
            Some("hub text\n".into())
        );
        // The same rules as the description: no searching, nothing for a missing file.
        assert_eq!(text_of(&home, "builtin", "", "x"), None);
        assert_eq!(text_of(&home, "builtin", "creative", "nothing"), None);
    }

    #[test]
    fn rows_of_other_tiers_are_never_read() {
        let home = tmp("skills-tier");
        write(
            &home,
            "skills/c/shadowed/SKILL.md",
            b"---\ndescription: the profile copy\n---\n",
        );
        for source in [
            "project",
            "create_dir",
            "external",
            "",
            "GitHub",
            "a/b",
            "x y",
        ] {
            assert_eq!(text_of(&home, source, "c", "shadowed"), None, "{source:?}");
            assert_eq!(
                read_description(&home, source, "c", "shadowed"),
                None,
                "{source:?}"
            );
        }
        for source in ["builtin", "local", "github", "official", "well-known"] {
            assert!(
                text_of(&home, source, "c", "shadowed").is_some(),
                "{source:?}"
            );
        }
    }

    #[test]
    fn names_with_slash_dot_dot_or_nul_are_refused_for_the_text_too() {
        let home = tmp("skills-text-refuse");
        write(&home, "skills/a/SKILL.md", b"inside");
        write(&home, "x/SKILL.md", b"outside");
        for (cat, name) in [
            ("..", "x"),
            ("", "../x"),
            ("a", ".."),
            ("", "a/../a"),
            (".", "a"),
            ("", "a\0"),
            ("", ""),
        ] {
            assert_eq!(text_of(&home, "local", cat, name), None, "{cat:?} {name:?}");
        }
        assert_eq!(
            text_of(&home, "local", "", "a").map(|t| t.text),
            Some("inside".into())
        );
    }

    #[test]
    fn no_part_of_the_path_may_be_a_symlink() {
        let home = tmp("skills-text-links");
        write(&home, "outside/c/s/SKILL.md", b"outside");
        write(&home, "outside/SKILL.md", b"outside");
        std::fs::create_dir_all(home.join("skills/c2")).unwrap();
        // skills/c -> outside/c (a category folder that is a link)
        std::os::unix::fs::symlink(home.join("outside/c"), home.join("skills/c")).unwrap();
        assert_eq!(text_of(&home, "local", "c", "s"), None);
        // skills/c2/s -> outside (a skill folder that is a link)
        std::os::unix::fs::symlink(home.join("outside"), home.join("skills/c2/s")).unwrap();
        assert_eq!(text_of(&home, "local", "c2", "s"), None);
        // skills/c3/s/SKILL.md -> outside/SKILL.md (the file itself)
        std::fs::create_dir_all(home.join("skills/c3/s")).unwrap();
        std::os::unix::fs::symlink(
            home.join("outside/SKILL.md"),
            home.join("skills/c3/s/SKILL.md"),
        )
        .unwrap();
        assert_eq!(text_of(&home, "local", "c3", "s"), None);
        // A link to a folder inside skills/ is refused as well (no symlinked part at all).
        write(&home, "skills/real/SKILL.md", b"real");
        std::os::unix::fs::symlink(home.join("skills/real"), home.join("skills/alias")).unwrap();
        assert_eq!(text_of(&home, "local", "", "alias"), None);
        assert_eq!(
            text_of(&home, "local", "", "real").map(|t| t.text),
            Some("real".into())
        );
        // The profile's own skills folder is taken as Hermes finds it (made canonical first).
        let other = tmp("skills-text-links-profile");
        std::os::unix::fs::symlink(home.join("skills"), other.join("skills")).unwrap();
        assert_eq!(
            text_of(&other, "local", "", "real").map(|t| t.text),
            Some("real".into())
        );
    }

    #[test]
    fn a_fifo_or_a_folder_named_skill_md_is_not_read_and_never_blocks() {
        let home = tmp("skills-text-fifo");
        std::fs::create_dir_all(home.join("skills/c/pipe")).unwrap();
        let fifo = std::ffi::CString::new(
            home.join("skills/c/pipe/SKILL.md")
                .into_os_string()
                .into_encoded_bytes(),
        )
        .unwrap();
        // SAFETY: a valid C string; mkfifo only creates the node.
        assert_eq!(unsafe { libc::mkfifo(fifo.as_ptr(), 0o600) }, 0);
        let started = std::time::Instant::now();
        assert_eq!(text_of(&home, "local", "c", "pipe"), None);
        assert_eq!(read_description(&home, "local", "c", "pipe"), None);
        assert!(started.elapsed() < std::time::Duration::from_secs(2));
        std::fs::create_dir_all(home.join("skills/c/dir/SKILL.md")).unwrap();
        assert_eq!(text_of(&home, "local", "c", "dir"), None);
    }

    #[test]
    fn a_file_over_256_kb_shows_its_first_256_kb_and_says_so() {
        let home = tmp("skills-text-big");
        let max = TEXT_READ_MAX as usize;
        write(&home, "skills/c/exact/SKILL.md", &vec![b'a'; max]);
        let exact = text_of(&home, "local", "c", "exact").unwrap();
        assert_eq!((exact.text.len(), exact.cut), (max, false));
        let mut big = vec![b'b'; max + 10];
        big[max - 1] = 0xc3; // "é" split by the cut: dropped, never a broken character
        big[max] = 0xa9;
        write(&home, "skills/c/big/SKILL.md", &big);
        let cut = text_of(&home, "local", "c", "big").unwrap();
        assert!(cut.cut);
        assert_eq!(cut.text.len(), max - 1);
        assert!(cut.text.bytes().all(|b| b == b'b'));
        // One byte over is enough to be cut.
        write(&home, "skills/c/one/SKILL.md", &vec![b'c'; max + 1]);
        let one = text_of(&home, "local", "c", "one").unwrap();
        assert_eq!((one.text.len(), one.cut), (max, true));
    }

    #[test]
    fn plain_text_rules() {
        // CRLF -> LF; a lone CR is a C0 character like any other: dropped.
        assert_eq!(plain_text(b"a\r\nb\rc\n", false), "a\nbc\n");
        assert_eq!(plain_text(b"\xef\xbb\xbfhi", false), "hi");
        assert_eq!(plain_text(b"bad \xff byte", false), "bad \u{fffd} byte");
        assert_eq!(plain_text(b"\x00\x01\x1f\t\n", false), "\t\n");
        // A cut in the middle of a 3- or 4-byte character drops that character only.
        assert_eq!(plain_text("x€".as_bytes().split_at(3).0, true), "x");
        assert_eq!(plain_text("x😀".as_bytes().split_at(4).0, true), "x");
        assert_eq!(plain_text("x😀".as_bytes(), true), "x😀");
        assert_eq!(plain_text(b"", true), "");
    }

    /// `COLUMNS=1000 hermes -p xp204a skills inspect -- <id>` as Hermes 1.1.0 printed it on the
    /// throwaway profile (2026-12-30): an official skill (panel 2 present), and the three
    /// exit-0 failures (full identifier not found, short name not found, "Did you mean").
    const INSPECT_OK: &str = include_str!("../tests/fixtures/skills-inspect-1.1.0-official.txt");
    const INSPECT_FAILS: [&str; 3] = [
        include_str!("../tests/fixtures/skills-inspect-1.1.0-could-not-find.txt"),
        include_str!("../tests/fixtures/skills-inspect-1.1.0-no-skill-named.txt"),
        include_str!("../tests/fixtures/skills-inspect-1.1.0-did-you-mean.txt"),
    ];

    #[test]
    fn inspect_gives_the_lines_of_its_skill_md_panel_as_printed() {
        let text = parse_inspect(INSPECT_OK).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 52); // 50 lines, a blank line, Hermes's "more lines" line
        assert_eq!(
            &lines[..3],
            [
                "---",
                "name: chroma",
                "description: Embedding database for RAG and semantic search."
            ]
        );
        assert_eq!(lines[51], "... (361 more lines)");
        // No border or padding left; inner indentation kept.
        assert!(lines.iter().all(|l| !l.contains('│') && l.trim_end() == *l));
        assert!(!text.contains("Identifier: official/mlops/chroma")); // panel 1 is not text
        assert!(!text.contains("Other files in this bundle"));
    }

    #[test]
    fn inspect_without_the_skill_md_panel_shows_no_text() {
        for out in INSPECT_FAILS {
            assert_eq!(parse_inspect(out), None, "{out}");
        }
        // A bundle without SKILL.md: panel 1 only.
        let panel_one: String = INSPECT_OK
            .lines()
            .take_while(|l| !l.contains(INSPECT_PANEL))
            .map(|l| format!("{l}\n"))
            .collect();
        assert!(panel_one.contains("Skill: chroma"));
        assert_eq!(parse_inspect(&panel_one), None);
        // A panel that never ends, or a stray line inside it.
        let open: String = INSPECT_OK
            .lines()
            .take(20)
            .map(|l| format!("{l}\n"))
            .collect();
        assert_eq!(parse_inspect(&open), None);
        assert_eq!(parse_inspect(""), None);
    }

    #[test]
    fn inspect_undoes_only_hermes_backslash_and_tab_escapes() {
        let out = "╭─ SKILL.md (first 50 lines) ─╮\n\
                   │ a\\\\nb \\tc \\\\t \\x07 \\u200b │\n\
                   │   indented     │\n\
                   ╰─ hermes skills install <id> to install ─╯\n";
        assert_eq!(
            parse_inspect(out).as_deref(),
            Some("a\\nb \tc \\t \\x07 \\u200b\n  indented")
        );
    }

    const SNAPSHOT: &str = include_str!("../tests/fixtures/skills-snapshot-1.1.0.json");

    #[test]
    fn the_hub_identifier_comes_from_hermes_snapshot_export() {
        let c = "hermes -p xp204a skills snapshot export -";
        assert_eq!(
            parse_snapshot_identifier(SNAPSHOT, "openhue", "official", c).unwrap(),
            Some("official/smart-home/openhue".into())
        );
        // Same name from another source, or not recorded: none.
        assert_eq!(
            parse_snapshot_identifier(SNAPSHOT, "openhue", "github", c).unwrap(),
            None
        );
        assert_eq!(
            parse_snapshot_identifier(SNAPSHOT, "chroma", "official", c).unwrap(),
            None
        );
        // An identifier the install call would refuse is never handed on.
        let odd = r#"{"skills":[{"name":"x","source":"github","identifier":"--force"}]}"#;
        assert_eq!(
            parse_snapshot_identifier(odd, "x", "github", c).unwrap(),
            None
        );
        for bad in ["", "Snapshot exported: -", "[]", r#"{"skills": 3}"#] {
            assert!(
                matches!(
                    parse_snapshot_identifier(bad, "x", "github", c),
                    Err(HermesError::Parse { .. })
                ),
                "{bad:?}"
            );
        }
    }

    /// `hermes -p xp198a skills search docx --json` as Hermes 1.1.0 printed it on the throwaway
    /// profile (live hub, 2026-12-30).
    const SEARCH_DOCX: &str = include_str!("../tests/fixtures/skills-search-1.1.0-docx.json");
    const SEARCH_CMD: &str = "hermes -p xp198a skills search";

    #[test]
    fn search_results_come_in_hermes_order_with_every_field() {
        let hits = parse_search(SEARCH_DOCX, SEARCH_CMD).unwrap();
        let got: Vec<_> = hits
            .iter()
            .map(|h| (h.name.as_str(), h.source.as_str(), h.trust.as_str()))
            .collect();
        assert_eq!(
            got,
            [
                ("docx", "github", "trusted"),
                ("docx", "github", "community"),
                ("liteparse", "github", "community"),
                ("liteparse", "github", "community"),
                ("markitdown", "github", "community"),
                ("send-mail", "browse-sh", "community"),
            ]
        );
        assert_eq!(hits[0].identifier, "anthropics/skills/skills/docx");
        assert!(hits[0].description.starts_with("Use this skill whenever"));
        // JSON escapes are text (the em dash of send-mail).
        assert!(hits[5].description.contains("PostalForm \u{2014} upload"));
        // Nothing found: an empty list, no error.
        assert_eq!(parse_search("[]\n", SEARCH_CMD).unwrap(), Vec::new());
        // A field Hermes adds later is ignored; an empty description is fine.
        let extra = r#"[{"name":"a","identifier":"o/r/a","source":"github","trust_level":"community","description":"","stars":3}]"#;
        assert_eq!(parse_search(extra, SEARCH_CMD).unwrap()[0].description, "");
    }

    #[test]
    fn a_search_output_of_another_shape_is_an_error_with_hermes_output() {
        let bad = [
            ("Searching for: docx\n", "not JSON"),
            ("{\"results\": []}", "not a JSON list"),
            ("[\"docx\"]", "result 1 has no text \"name\""),
            (
                r#"[{"name":"a","identifier":"o/a","source":"github","description":"x"}]"#,
                "result 1 has no text \"trust_level\"",
            ),
            (
                r#"[{"name":"a","identifier":"o/a","source":"github","trust_level":"community","description":null}]"#,
                "result 1 has no text \"description\"",
            ),
            (
                r#"[{"name":" ","identifier":"o/a","source":"github","trust_level":"community","description":""}]"#,
                "result 1 has an empty \"name\"",
            ),
            (
                r#"[{"name":"a","identifier":"o/a","source":"github","trust_level":3,"description":""}]"#,
                "result 1 has no text \"trust_level\"",
            ),
        ];
        for (text, want) in bad {
            match parse_search(text, SEARCH_CMD) {
                Err(HermesError::Parse {
                    command,
                    message,
                    output,
                }) => {
                    assert_eq!(command, SEARCH_CMD);
                    assert!(message.starts_with(want), "{message} for {text}");
                    assert_eq!(output, text);
                }
                other => panic!("{text}: {other:?}"),
            }
        }
    }

    #[test]
    fn search_text_is_any_plain_text_up_to_200_characters() {
        assert!(valid_search_text("docx"));
        assert!(valid_search_text("-h"));
        assert!(valid_search_text("pdf; rm -rf ~ \"$(x)\""));
        assert!(valid_search_text(&"ž".repeat(SEARCH_TEXT_MAX)));
        assert!(!valid_search_text(&"a".repeat(SEARCH_TEXT_MAX + 1)));
        assert!(!valid_search_text(""));
        assert!(!valid_search_text("   "));
        assert!(!valid_search_text("a\nb"));
        assert!(!valid_search_text("a\u{1b}[31m"));
    }
}

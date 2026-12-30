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

/// Bytes of SKILL.md read at most.
pub const DESCRIPTION_READ_MAX: u64 = 2048;
/// Characters of the description kept at most.
pub const DESCRIPTION_MAX_CHARS: usize = 200;

/// THE ONE EXCEPTION to "Engine XP never reads Hermes's files" (founder 2026-12-30, project
/// file "Skills description read"). Delete this function once Hermes ships `skills list --json`
/// with descriptions (upstream ask: `skills list --json`).
///
/// - Path only from `profile show` (`profile_dir`) and the `skills list` row:
///   `<profile_dir>/skills/<category>/<name>/SKILL.md`, or `<profile_dir>/skills/<name>/SKILL.md`
///   when the category is empty. A name or category with `/` or `..`, a lone `.`, an empty
///   name or a NUL is refused. No searching, no globbing, no other file.
/// - The last part is opened without following a symlink, must be a regular file, and only the
///   first [`DESCRIPTION_READ_MAX`] bytes are read.
/// - Only the frontmatter (between the first two `---` lines) is looked at, and in it only a
///   line starting with `description:`. Quotes are stripped; at most [`DESCRIPTION_MAX_CHARS`]
///   characters, control characters turned into spaces (the UI renders plain text).
/// - A YAML block value (`|` / `>`), an empty value, a missing or unreadable file, or no
///   closing `---` within the bytes read: `None` (the window shows nothing).
/// - Local Hermes only: a remote connection (later) must not call this.
pub fn read_description(profile_dir: &Path, category: &str, name: &str) -> Option<String> {
    let safe = |part: &str| {
        part != "." && !part.contains('/') && !part.contains("..") && !part.contains('\0')
    };
    if name.is_empty() || !safe(name) || !safe(category) {
        return None;
    }
    let mut path = profile_dir.join("skills");
    if !category.is_empty() {
        path.push(category);
    }
    path.push(name);
    path.push("SKILL.md");
    let head = read_head(&path)?;
    description_of(&String::from_utf8_lossy(&head))
}

fn read_head(path: &Path) -> Option<Vec<u8>> {
    use std::os::unix::fs::OpenOptionsExt;
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut head = Vec::new();
    file.take(DESCRIPTION_READ_MAX)
        .read_to_end(&mut head)
        .ok()?;
    Some(head)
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hermes::test_support::tmp;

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
            read_description(&home, "creative", "plain").as_deref(),
            Some("Plain words.")
        );
        assert_eq!(
            read_description(&home, "", "hubbed").as_deref(),
            Some("It's hub.")
        );
        assert_eq!(
            read_description(&home, "creative", "dq").as_deref(),
            Some("Say \"hi\".")
        );
        // No searching: the hub path is not tried for a categorised row, nor the reverse.
        assert_eq!(read_description(&home, "other", "plain"), None);
        assert_eq!(read_description(&home, "", "plain"), None);
        // Missing file.
        assert_eq!(read_description(&home, "creative", "nothing-here"), None);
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
            assert_eq!(read_description(&home, cat, name), None, "{cat:?} {name:?}");
        }
        // A lone "." as either part: `skills/./a` and `skills/a/.` would reach skills/a/SKILL.md.
        for (cat, name) in [(".", "a"), ("a", "."), (".", ".")] {
            assert_eq!(read_description(&home, cat, name), None, "{cat:?} {name:?}");
        }
        // The same files are readable through a plain listed name.
        assert_eq!(read_description(&home, "", "a").as_deref(), Some("secret"));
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
        assert_eq!(read_description(&home, "c", "long"), None);
        // Closing at byte 2047: read.
        let pad = 2047 - "---\ndescription: Fits.\nf: \n---".len();
        let fits = format!("---\ndescription: Fits.\nf: {}\n---\nmore", "y".repeat(pad));
        assert_eq!(fits.find("\n---\n").unwrap() + 4, 2047);
        write(&home, "skills/c/fits/SKILL.md", fits.as_bytes());
        assert_eq!(
            read_description(&home, "c", "fits").as_deref(),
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
        assert_eq!(read_description(&home, "c", "linked"), None);
        // A folder named SKILL.md is not a file.
        std::fs::create_dir_all(home.join("skills/c/dir/SKILL.md")).unwrap();
        assert_eq!(read_description(&home, "c", "dir"), None);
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

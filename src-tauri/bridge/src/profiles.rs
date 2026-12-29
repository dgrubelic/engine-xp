//! `hermes profile list` -> profiles.
//!
//! Hermes 1.1.0 has NO machine-readable profile list (no `--json`): this parses the human
//! table, so it breaks when Hermes changes the table's wording or layout. Fragile on purpose
//! ("fix as we go"), but it fails visibly: no table or no rows is a [`HermesError::Parse`]
//! carrying Hermes's output, never a silently empty list. Known weak spots: long names run
//! into the model column (handled by splitting on whitespace) and a display name renders as
//! `Display Name (id)` (handled by taking the `(id)` token).

use crate::hermes::{valid_profile_name, HermesError};
use serde::Serialize;

pub const COMMAND: &str = "hermes profile list";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub name: String,
    /// `—` when the profile has no model set (as Hermes prints it).
    pub model: String,
    pub gateway: String,
    /// The sticky default profile (the `◆` marker).
    pub active: bool,
}

pub fn parse_profile_list(text: &str) -> Result<Vec<Profile>, HermesError> {
    let fail = |message: &str| HermesError::Parse {
        command: COMMAND.into(),
        message: message.into(),
        output: text.into(),
    };
    let mut rows = Vec::new();
    let mut in_table = false;
    for line in text.lines() {
        if !in_table {
            in_table = line.contains('─');
            continue;
        }
        if line.trim().is_empty() {
            break; // warnings / notes follow the table after a blank line
        }
        let active = line.contains('◆');
        let cleaned = line.replace('◆', " ");
        let tokens: Vec<&str> = cleaned.split_whitespace().collect();
        // `Display Name (id)`: the id is the first `(...)` token; the model follows it.
        let (name, rest) = match tokens
            .iter()
            .position(|t| t.starts_with('(') && t.ends_with(')'))
        {
            Some(i) => (
                tokens[i].trim_matches(|c| c == '(' || c == ')'),
                &tokens[i + 1..],
            ),
            None => match tokens.first() {
                Some(first) => (*first, &tokens[1..]),
                None => continue,
            },
        };
        if !valid_profile_name(name) || rest.len() < 2 {
            continue; // e.g. a "delete incomplete" row
        }
        rows.push(Profile {
            name: name.to_string(),
            model: rest[0].to_string(),
            gateway: rest[1].to_string(),
            active,
        });
    }
    if !in_table {
        return Err(fail("could not find the profile table in Hermes's output"));
    }
    if rows.is_empty() {
        return Err(fail("the profile table has no rows we can read"));
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Real `hermes profile list` output, Hermes 1.1.0, from a throwaway Hermes home with
    /// throwaway profiles (no keys, no personal paths).
    const RECORDED: &str = include_str!("../tests/fixtures/profile-list-1.1.0.txt");

    #[test]
    fn parses_recorded_hermes_output() {
        let p = parse_profile_list(RECORDED).unwrap();
        let want = [
            ("default", "—", "stopped", true),
            ("fun-bot-with-a-long-profile-name", "—", "stopped", false),
            ("xptest", "test-model-1", "stopped", false),
        ];
        let got: Vec<_> = p
            .iter()
            .map(|p| {
                (
                    p.name.as_str(),
                    p.model.as_str(),
                    p.gateway.as_str(),
                    p.active,
                )
            })
            .collect();
        assert_eq!(got, want);
    }

    // Shape of `hermes profile list` on Hermes 1.1.0 with the rarer rows (names made up).
    const SAMPLE: &str = "
 Profile          Model                        Gateway      Alias        Distribution
 ───────────────    ───────────────────────────    ───────────    ───────────    ────────────────────
  default         claude-sonnet-5-5            running      —            —
  a-very-long-profile-name claude-opus-5-5[1m]          stopped      —            —
 ◆work            gpt-5                        running      work         —
  Fun Bot (funbot) —                            stopped      —            —
  gone            —                            delete incomplete

Warning: something about credentials
";

    #[test]
    fn parses_display_names_long_names_and_odd_rows() {
        let p = parse_profile_list(SAMPLE).unwrap();
        let names: Vec<_> = p.iter().map(|p| p.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "default",
                "a-very-long-profile-name",
                "work",
                "funbot",
                "gone"
            ]
        );
        assert!(p[2].active && !p[0].active);
        assert_eq!(p[1].model, "claude-opus-5-5[1m]");
        assert_eq!(p[1].gateway, "stopped");
        assert_eq!(p[4].gateway, "delete"); // the fragile part: wording leaks into fields
    }

    #[test]
    fn changed_output_fails_visibly_with_hermes_text() {
        for text in ["", "No profiles.\n", "Profile list:\n default  gpt-5\n"] {
            match parse_profile_list(text) {
                Err(HermesError::Parse { output, .. }) => assert_eq!(output, text),
                other => panic!("{text:?} -> {other:?}"),
            }
        }
        let header_only = " Profile  Model\n ─────  ─────\n\n";
        assert!(matches!(
            parse_profile_list(header_only),
            Err(HermesError::Parse { .. })
        ));
    }
}

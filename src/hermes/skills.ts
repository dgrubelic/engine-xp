/**
 * Installed skills of one agent (#196): `hermes -p <profile> skills list` read by the bridge
 * (Rust `skills.rs`), with each skill's description line where it could be read (the one
 * file-read exception in the project file; empty for a remote Hermes later).
 */
import { call } from './bridge';

export interface Skill {
  name: string;
  /** Empty for hub installs (Hermes prints no category for them). */
  category: string;
  /** As Hermes prints it: `builtin`, `local`, or a hub source such as `github`. */
  source: string;
  trust: string;
  /** The only values Hermes 1.1.0 prints; the bridge refuses anything else. */
  status: 'enabled' | 'disabled' | 'revoked';
  /** Hermes's extra line under the status (e.g. a slash-command clash), as is. */
  note: string | null;
  /** The `description:` line of the skill's SKILL.md, or null (nothing is shown then). */
  description: string | null;
}

/** One agent's installed skills, in Hermes's order. */
export function skillsList(connectionId: string, profile: string): Promise<Skill[]> {
  return call<Skill[]>('skills_list', { connectionId, profile });
}

/** One result of `skills search --json` (#198), as Hermes prints it (`trust` = `trust_level`). */
export interface HubSkill {
  name: string;
  /** What `skills install` takes (e.g. `anthropics/skills/skills/docx`); tells two results of
   * the same name apart. */
  identifier: string;
  /** As Hermes prints it: `github`, `official`, `browse-sh`, ... */
  source: string;
  trust: string;
  /** May be empty. */
  description: string;
}

/** The longest search text the bridge sends (Rust `skills::SEARCH_TEXT_MAX`). */
export const SEARCH_TEXT_MAX = 200;

/**
 * Add New Skills (#198): `hermes -p <profile> skills search --json -- <text>` (the text is ONE
 * argument), results in Hermes's order. Hermes 1.1.0 prints `[]` both for nothing found and
 * when a hub source fails (it reports no error then).
 */
export function skillsSearch(
  connectionId: string,
  profile: string,
  text: string,
): Promise<HubSkill[]> {
  return call<HubSkill[]>('skills_search', { connectionId, profile, text });
}

/** What the install check found (#199), Rust `skills::InstallCheck`. */
export type InstallCheck =
  | {
      outcome: 'ready';
      /** From Hermes's `Install '<name>'?` line. */
      name: string;
      verdict: 'SAFE' | 'CAUTION' | 'DANGEROUS';
      trust: string;
      /** Hermes's report as printed: the `Scan:` line, one line per finding, `Decision:`, then
       * what it printed before the disclaimer (SkillEvaluator advisory, "Upstream Metadata"). */
      report: string[];
      /** The panel title Hermes used: `Disclaimer`, `Official Skill`, `Third-Party Skill`. */
      disclaimerTitle: string;
      /** Hermes's disclaimer paragraphs word for word (without its per-agent folder line). */
      disclaimer: string[];
    }
  | { outcome: 'blocked'; report: string[]; message: string }
  | { outcome: 'already'; message: string };

/** What one install did for one agent (#199), Rust `skills::InstallResult`. Hermes 1.1.0 exits
 * 0 for "already installed": `already` is read from its words, never a success. */
export type InstallResult =
  { outcome: 'installed'; message: string } | { outcome: 'already'; message: string };

/**
 * The install check (#199), only on the user's Add click: ONE consent run of
 * `hermes -p <profile> skills install -- <identifier>` WITHOUT `--yes` and with stdin closed.
 * Hermes fetches and scans, prints its report and disclaimer, and installs nothing.
 */
export function skillsInstallCheck(
  connectionId: string,
  profile: string,
  identifier: string,
): Promise<InstallCheck> {
  return call<InstallCheck>('skills_install_check', { connectionId, profile, identifier });
}

/**
 * Install for ONE agent (#199), only after the user's Install click:
 * `hermes -p <profile> skills install --yes -- <identifier>`. The app never forces an install:
 * there is no way to ask the bridge for `--force`.
 */
export function skillsInstall(
  connectionId: string,
  profile: string,
  identifier: string,
): Promise<InstallResult> {
  return call<InstallResult>('skills_install', { connectionId, profile, identifier });
}

/**
 * Remove for ONE agent (#200), only after the user's Yes: `hermes -p <profile> skills
 * uninstall --yes -- <name>`. Resolves with Hermes's `Uninstalled '<n>' from <p>` line. A
 * cancelled removal rejects (kind `unchanged`, Hermes's text in `output`), a refusal (not a hub
 * skill) rejects with Hermes's exit and text: never a success.
 */
export function skillUninstall(
  connectionId: string,
  profile: string,
  name: string,
): Promise<string> {
  return call<string>('skills_uninstall', { connectionId, profile, name });
}

/**
 * Turn Off / Turn On (#197), only on the user's click: the bridge reads the agent's global
 * `skills.disabled`, changes this one name, writes the list back as one JSON value and reads it
 * again (a write the list does not show rejects with kind `unchanged`). Resolves with the list
 * as read back.
 */
export function setSkillEnabled(
  connectionId: string,
  profile: string,
  name: string,
  enabled: boolean,
): Promise<string[]> {
  return call<string[]>('skills_set_enabled', { connectionId, profile, name, enabled });
}

/** A skill's text for Properties (#204), Rust `skills::SkillText`: plain text (shown in a text
 * node only, never as HTML or Markdown). `cut` = the file is longer than 256 KB and this is its
 * first 256 KB. */
export interface SkillText {
  text: string;
  cut: boolean;
}

/**
 * Properties (#204), installed skill: its whole SKILL.md, read by the bridge only now (on
 * demand, never cached), from the path of Hermes's own `skills list` row with this name and
 * source (read again). null = Hermes doesn't show this skill's text.
 */
export function skillText(
  connectionId: string,
  profile: string,
  name: string,
  source: string,
): Promise<SkillText | null> {
  return call<SkillText | null>('skills_text', { connectionId, profile, name, source });
}

/**
 * Properties (#204), Add New Skills result: `hermes -p <profile> skills inspect -- <identifier>`.
 * Hermes prints the first 50 lines (with its own "... (N more lines)" line); null when it
 * printed no text.
 */
export function skillInspect(
  connectionId: string,
  profile: string,
  identifier: string,
): Promise<SkillText | null> {
  return call<SkillText | null>('skills_inspect', { connectionId, profile, identifier });
}

/**
 * Properties (#204), Agents tab: an installed hub skill's identifier, from `hermes -p <profile>
 * skills snapshot export -` (`skills list` doesn't print it). null = Hermes has no record.
 */
export function skillIdentifier(
  connectionId: string,
  profile: string,
  name: string,
  source: string,
): Promise<string | null> {
  return call<string | null>('skills_identifier', { connectionId, profile, name, source });
}

/**
 * Hermes keeps these on for every agent (`ESSENTIAL_SKILLS = {"hermes-agent"}` in Hermes
 * 1.1.0). The CLI does not mark them, so the name lives here; remove when `skills list --json`
 * carries an essential flag (upstream ask).
 */
export const ESSENTIAL_SKILLS: readonly string[] = ['hermes-agent'];

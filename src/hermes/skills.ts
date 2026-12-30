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

/**
 * Hermes keeps these on for every agent (`ESSENTIAL_SKILLS = {"hermes-agent"}` in Hermes
 * 1.1.0). The CLI does not mark them, so the name lives here; remove when `skills list --json`
 * carries an essential flag (upstream ask).
 */
export const ESSENTIAL_SKILLS: readonly string[] = ['hermes-agent'];

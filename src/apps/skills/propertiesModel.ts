/**
 * Pure rules of a skill's Properties dialog (#204): which agent rows of the Agents tab can be
 * ticked, what a greyed row says, and what OK / Apply would change. The dialog only shows and
 * drives what Hermes does: ticks come from the agents' `skills list` rows the window already
 * holds, and a change is Hermes's own `skills.disabled` write or install.
 */
import type { SkillLists } from './skillLists';
import { isEssential, sourceWord, type SkillRow } from './skillsModel';

/** Hermes's tiers that are not installs in the agent's own skills folder (Hermes 1.1.0). */
const OTHER_TIERS = ['project', 'create_dir', 'external'];

/** Built-in and Local skills can't be installed from the hub; every other listed source is a
 * hub source (`github`, `official`, ...), whose install goes through the #199 check. */
export function isHubSource(source: string): boolean {
  return source !== 'builtin' && source !== 'local' && !OTHER_TIERS.includes(source);
}

/** One agent's row on the Agents tab. */
export type AgentTick =
  /** Has this skill (same name, same source); `on` = Hermes lists it enabled. */
  | { agent: string; state: 'has'; on: boolean }
  /** Hermes lists it revoked for this agent: no tick can change that. */
  | { agent: string; state: 'revoked' }
  /** Doesn't have it, and it is a hub skill: a tick installs it (after the install check). */
  | { agent: string; state: 'missing' }
  /** Doesn't have it, and it is Built-in or Local: nothing the dialog can do. */
  | { agent: string; state: 'notInstalled' }
  /** Has its own skill of this name from another source (Hermes allows one per name). */
  | { agent: string; state: 'clash'; source: string }
  /** Hermes could not list this agent's skills (or is reading them). */
  | { agent: string; state: 'unknown' };

/** The Agents tab rows, A to Z as `agents` comes, from the lists the window holds. */
export function agentTicks(
  row: Pick<SkillRow, 'name' | 'source'>,
  agents: readonly string[],
  listOf: SkillLists['get'],
): AgentTick[] {
  return agents.map((agent): AgentTick => {
    const state = listOf(agent);
    if (state?.status !== 'ready') return { agent, state: 'unknown' };
    const same = state.skills.find((s) => s.name === row.name && s.source === row.source);
    if (same) {
      if (same.status === 'revoked') return { agent, state: 'revoked' };
      return { agent, state: 'has', on: same.status === 'enabled' };
    }
    const other = state.skills.find((s) => s.name === row.name);
    if (other) return { agent, state: 'clash', source: other.source };
    return isHubSource(row.source) ? { agent, state: 'missing' } : { agent, state: 'notInstalled' };
  });
}

export function canTick(tick: AgentTick): boolean {
  return tick.state === 'has' || tick.state === 'missing';
}

/** Ticked as Hermes has it now: the skill is on for that agent. */
export function tickedNow(tick: AgentTick): boolean {
  return tick.state === 'has' && tick.on;
}

/** The grey words after a greyed agent's name (they are part of its label, so read out too). */
export function tickNote(tick: AgentTick): string {
  switch (tick.state) {
    case 'notInstalled':
      return '(not installed)';
    case 'clash':
      return `(own ${sourceWord(tick.source)} copy)`;
    case 'revoked':
      return '(revoked)';
    case 'unknown':
      return '(could not check)';
    default:
      return '';
  }
}

/** What OK / Apply would do, agent by agent, from the ticks the user set (`wanted`: agent ->
 * ticked, only rows the user changed). */
export interface TickChanges {
  turnOn: string[];
  turnOff: string[];
  install: string[];
}

export function tickChanges(
  ticks: readonly AgentTick[],
  wanted: ReadonlyMap<string, boolean>,
): TickChanges {
  const out: TickChanges = { turnOn: [], turnOff: [], install: [] };
  for (const tick of ticks) {
    const want = wanted.get(tick.agent);
    if (want === undefined || !canTick(tick) || want === tickedNow(tick)) continue;
    if (tick.state === 'missing') out.install.push(tick.agent);
    else if (want) out.turnOn.push(tick.agent);
    else out.turnOff.push(tick.agent);
  }
  return out;
}

export function hasChanges(changes: TickChanges): boolean {
  return changes.turnOn.length + changes.turnOff.length + changes.install.length > 0;
}

/** Properties has an Agents tab for an installed skill, except the one Hermes keeps on for
 * every agent (a tab of locked boxes would be controls that do nothing). */
export function hasAgentsTab(row: { name: string }): boolean {
  return !isEssential(row);
}

/** "214 lines" (the text box's line count; a final line break starts no new line). */
export function linesText(text: string): string {
  const n = text === '' ? 0 : text.replace(/\n$/, '').split('\n').length;
  return n === 1 ? '1 line' : `${n} lines`;
}

/** The two honest notices about the text (shown only when they apply). */
export const CUT_NOTE = 'Text cut at 256 KB.';
export const FIRST_50_NOTE = 'Hermes shows the first 50 lines of skills that are not installed.';
export const NO_TEXT = "Hermes doesn't show this skill's text.";

/** The XP error box's one line when Apply could not change every agent. */
export function failedChangeText(name: string): string {
  return `Hermes could not change ${name} for every agent.`;
}

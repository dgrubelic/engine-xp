/**
 * Pure rules of the install check (#199): who may get a skill, what each row of "Install for:"
 * says, and the words of the per-agent result. The window only shows and drives what Hermes
 * does; the pre-check below reads the agents' lists the window already holds (no new reads).
 */
import { HermesError } from '../../hermes/bridge';
import { toErrorText } from '../../hermes/errorText';
import type { HubSkill, InstallCheck } from '../../hermes/skills';
import type { ListState } from './skillLists';
import { sourceWord } from './skillsModel';

/** The one line added under Hermes's block sentence when it offers `--force` (PM call, #194):
 * the window never passes `--force`. */
export const NO_FORCE_LINE = "This window doesn't force installs.";

/** Hermes's own words that offer `--force` in its block sentence (Hermes 1.1.0). */
const FORCE_OFFER = 'Re-run with --force';

export function offersForce(message: string): boolean {
  return message.includes(FORCE_OFFER);
}

/** One agent's row in "Install for:". */
export type AgentRow =
  | { agent: string; state: 'free' }
  /** This skill (same name, same source, e.g. `github` or `official`): greyed and ticked,
   * "(installed)". */
  | { agent: string; state: 'installed' }
  /** A skill of the same name from another source: greyed, refused (a hub install would
   * silently shadow a built-in or local one of that name in Hermes 1.1.0). */
  | { agent: string; state: 'clash'; source: string }
  | { agent: string; state: 'checking' }
  /** Hermes could not list this agent's skills: no install there from this window. */
  | { agent: string; state: 'unknown' };

/** A row the user can tick. */
export function canTick(row: AgentRow): boolean {
  return row.state === 'free';
}

/**
 * "Install for:" rows, A to Z as `agents` comes, from the lists the window already read.
 * Matched by name, the way Hermes keys installed skills: same name from the same hub source =
 * installed; same name from any other source = clash.
 */
export function agentRows(
  hit: HubSkill,
  agents: readonly string[],
  listOf: (profile: string) => ListState | undefined,
): AgentRow[] {
  return agents.map((agent): AgentRow => {
    const state = listOf(agent);
    if (state === undefined || state.status === 'loading') return { agent, state: 'checking' };
    if (state.status === 'error') return { agent, state: 'unknown' };
    const same = state.skills.find((s) => s.name === hit.name);
    if (!same) return { agent, state: 'free' };
    // Hub installs list with no category, official ones under theirs (live, Hermes 1.1.0):
    // the source tells them apart from a built-in or local skill of that name.
    if (same.source === hit.source) return { agent, state: 'installed' };
    return { agent, state: 'clash', source: same.source };
  });
}

/** The grey words after an agent's name in a greyed row (also read out). */
export function rowNote(row: AgentRow, name: string): string {
  switch (row.state) {
    case 'installed':
      return '(installed)';
    case 'clash':
      return `(has its own \u201c${name}\u201d: ${sourceWord(row.source)}. Remove that first.)`;
    case 'checking':
      return '(checking\u2026)';
    case 'unknown':
      return '(could not check)';
    case 'free':
      return '';
  }
}

/** The agent the one consent run is made for: the picked agent when it may get the skill,
 * else the first that may (A to Z); null when none may. */
export function checkAgent(rows: readonly AgentRow[], current: string | null): string | null {
  const free = rows.filter(canTick);
  return (free.find((r) => r.agent === current) ?? free[0])?.agent ?? null;
}

/** Ticked at the start: the picked agent, when it may get the skill. */
export function firstTicks(rows: readonly AgentRow[], current: string | null): Set<string> {
  return new Set(rows.filter((r) => canTick(r) && r.agent === current).map((r) => r.agent));
}

/** One agent's line in the result list. */
export type AgentResult =
  | { agent: string; state: 'waiting' }
  | { agent: string; state: 'installing' }
  | { agent: string; state: 'installed' }
  | { agent: string; state: 'already'; message: string }
  | { agent: string; state: 'failed'; message: string };

export function resultText(r: AgentResult): string {
  switch (r.state) {
    case 'waiting':
      return 'waiting';
    case 'installing':
      return 'installing\u2026';
    case 'installed':
      return 'installed';
    case 'already':
      return 'skipped: already there';
    case 'failed':
      // A block during Install offers --force too (Hermes re-scans per agent): same line.
      return offersForce(r.message)
        ? `failed: ${r.message}\n${NO_FORCE_LINE}`
        : `failed: ${r.message}`;
  }
}

/** The progress line while Install runs: "Installing for 2 of 3 agents..." */
export function progressText(results: readonly AgentResult[]): string {
  const at = results.findIndex((r) => r.state === 'installing');
  const n = results.length;
  return at < 0 ? '' : `Installing for ${at + 1} of ${n} agent${n === 1 ? '' : 's'}...`;
}

const SAID = /^(Error|Not installed|Installation blocked):/;

/** Hermes's `Error:` / `Not installed:` / `Installation blocked:` line in one stream, with the
 * `Hint:` lines right under it (to the next blank line: a hint can run over two lines), as
 * printed. Null when the stream has no such line. */
function saidIn(stream: string): string | null {
  const lines = stream.split('\n').map((l) => l.trim());
  const at = lines.findIndex((l) => SAID.test(l));
  const said = lines[at];
  if (said === undefined) return null;
  if (!lines[at + 1]?.startsWith('Hint:')) return said;
  const end = lines.findIndex((l, i) => i > at && l === '');
  return lines.slice(at, end < 0 ? undefined : end).join('\n');
}

/** Hermes's message for a failed agent: its `Error:` / `Not installed:` sentence and its
 * `Hint:` lines, looked for in stdout first (where Hermes 1.1.0 prints them), then stderr;
 * else the first line Hermes printed; else our summary. */
export function failureMessage(error: unknown): string {
  const failure = error instanceof HermesError ? error.failure : null;
  const streams = failure?.kind === 'exit' ? [failure.stdout, failure.stderr] : [];
  for (const stream of streams) {
    const said = saidIn(stream);
    if (said !== null) return said;
  }
  const text = toErrorText(error);
  const said = saidIn(text.hermes);
  if (said !== null) return said;
  const first = text.hermes
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '' && !/^(Fetching|Quarantined to|Running security scan)/.test(l));
  return first ?? text.summary;
}

/** The verdict word Hermes printed, as the badge shows it. */
export function verdictOf(check: InstallCheck): string | null {
  if (check.outcome === 'ready') return check.verdict;
  if (check.outcome === 'already') return null;
  return /\bVerdict: (\w+)/.exec(check.report[0] ?? '')?.[1] ?? null;
}

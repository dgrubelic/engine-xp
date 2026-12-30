/**
 * Pure rules of the Skills window (#196, one list since #208): merging the agents' lists,
 * wording, sorting and screen-reader names. The window shows Hermes's lists as they are; only
 * the merge by name and source, the words and the order are ours.
 */
import { ESSENTIAL_SKILLS, type HubSkill, type Skill } from '../../hermes/skills';

/** Sort by: XP's Add or Remove Programs had Name / Size / Frequency / Date; ours sort what the
 * list really has. Each choice changes the order. */
export const SORTS = ['name', 'category', 'source'] as const;
export type SortBy = (typeof SORTS)[number];

export const SORT_LABELS: Record<SortBy, string> = {
  name: 'Name',
  category: 'Category',
  source: 'Source',
};

export function isEssential(skill: { name: string }): boolean {
  return ESSENTIAL_SKILLS.includes(skill.name);
}

/** One agent's copy of a skill in a row of the one list. */
export interface AgentCopy {
  agent: string;
  skill: Skill;
}

/**
 * One row of the one list (#208): a skill name from one source, across every agent whose list
 * Hermes gave. The same name from two sources (e.g. a hub copy and an agent's own local one)
 * is two rows, each with its source after the name (`showSource`).
 */
export interface SkillRow {
  /** Unique in the list: name and source. */
  key: string;
  name: string;
  source: string;
  showSource: boolean;
  /** Category, trust and description from the first copy A to Z (the description from the
   * first copy that has one). */
  category: string;
  trust: string;
  description: string | null;
  /** The agents that have it, A to Z, each with Hermes's row as it listed it. */
  copies: AgentCopy[];
  /** Copies Hermes lists as enabled. */
  on: number;
  /** Agents whose list Hermes gave (failed agents are named above the list, never counted). */
  of: number;
}

/**
 * The one list: every read agent's `skills list` merged by name and source. `lists` comes A to
 * Z; the rows come by name, then source.
 */
export function mergeLists(
  lists: readonly { agent: string; skills: readonly Skill[] }[],
): SkillRow[] {
  const rows = new Map<string, SkillRow>();
  for (const { agent, skills } of lists) {
    for (const skill of skills) {
      const key = `${skill.name}\n${skill.source}`;
      let row = rows.get(key);
      if (!row) {
        row = {
          key,
          name: skill.name,
          source: skill.source,
          showSource: false,
          category: skill.category,
          trust: skill.trust,
          description: null,
          copies: [],
          on: 0,
          of: lists.length,
        };
        rows.set(key, row);
      }
      row.copies.push({ agent, skill });
      if (skill.status === 'enabled') row.on += 1;
      if (row.description === null && skill.description) row.description = skill.description;
    }
  }
  const all = [...rows.values()];
  const sources = new Map<string, number>();
  for (const r of all) sources.set(r.name, (sources.get(r.name) ?? 0) + 1);
  for (const r of all) r.showSource = (sources.get(r.name) ?? 0) > 1;
  return sortSkills(all, 'name');
}

/** The right-hand label and value of a row: "On for" + "7 of 12"; "Status" + "Always on" for
 * the skill Hermes keeps on for every agent. */
export function rowStatus(row: SkillRow): { label: string; value: string } {
  if (isEssential(row)) return { label: 'Status', value: 'Always on' };
  return { label: 'On for', value: `${row.on} of ${row.of}` };
}

/** The line above the list naming the agents Hermes could not list (with Try Again). */
export function failedText(agents: readonly string[]): string {
  return `Hermes could not list the skills of: ${agents.join(', ')}.`;
}

/** Off on every agent that has it: greyed icon, the count in bold (never colour alone). */
export function isOffEverywhere(row: SkillRow): boolean {
  return !isEssential(row) && row.on === 0;
}

/** Hermes's own names for its hub sources (Hermes 1.1.0's web Skills hub labels and its
 * "Official" badge), so a source reads the way Hermes shows it, never as the raw id. */
const HUB_SOURCE_WORDS: Record<string, string> = {
  github: 'GitHub',
  official: 'Official',
  'hermes-index': 'Hermes Index',
  'well-known': 'Well-Known',
  url: 'Direct URL',
  lobehub: 'LobeHub',
  'browse-sh': 'browse.sh',
};

/** Hermes's source cell in words: builtin -> Built-in, local -> Local, a hub source by
 * Hermes's own name for it (`github` -> GitHub, `official` -> Official); anything else as
 * Hermes prints it. */
export function sourceWord(source: string): string {
  switch (source) {
    case 'builtin':
      return 'Built-in';
    case 'local':
      return 'Local';
    default:
      return HUB_SOURCE_WORDS[source] ?? source;
  }
}

/** Remove... (#200) is on hub-skill rows only: built-in and local skills (and hermes-agent,
 * which is built-in) are not Hermes hub installs, so `skills uninstall` has nothing to take. */
export function canRemove(row: SkillRow): boolean {
  return !isEssential(row) && row.source !== 'builtin' && row.source !== 'local';
}

/** The question in Confirm Skill Removal (#200; XP ARP asked "Are you sure you want to remove
 * X from your computer?"): the skill by name and where it goes from. */
export function removeQuestion(row: SkillRow): string {
  const agents = row.copies.map((c) => c.agent);
  const from = agents.length === 1 ? agents[0] : `${agents.length} agents`;
  return `Are you sure you want to remove \u201c${row.name}\u201d from ${from}?`;
}

/** Hermes's trust cell in words, capitalised like the Source column: builtin -> Built-in,
 * local -> Local, trusted -> Trusted, community -> Community; anything else as Hermes prints
 * it. */
export function trustWord(trust: string): string {
  switch (trust) {
    case 'builtin':
      return 'Built-in';
    case 'local':
      return 'Local';
    case 'trusted':
      return 'Trusted';
    case 'community':
      return 'Community';
    case 'official':
      return 'Official';
    default:
      return trust;
  }
}

/** Sort key for Sort by Category: hub skills have no category and sort first. The open row
 * leaves the Category line out for them (no "(none)"). */
export function categoryWord(category: string): string {
  return category === '' ? '(none)' : category;
}

type Sortable = { name: string; category: string; source: string };

/** The rows in the chosen order; ties (same category / source) by name, then source. */
export function sortSkills<T extends Sortable>(skills: readonly T[], by: SortBy): T[] {
  const key = (s: T) =>
    by === 'category' ? categoryWord(s.category) : by === 'source' ? sourceWord(s.source) : '';
  return [...skills].sort(
    (a, b) =>
      key(a).localeCompare(key(b)) ||
      a.name.localeCompare(b.name) ||
      sourceWord(a.source).localeCompare(sourceWord(b.source)),
  );
}

/** A row's screen-reader name (v7 notes): "frontend-design, GitHub, on for 7 of 12 agents";
 * "hermes-agent, Built-in, always on". */
export function rowName(row: SkillRow): string {
  const head = `${row.name}, ${sourceWord(row.source)}`;
  if (isEssential(row)) return `${head}, always on`;
  return `${head}, on for ${row.on} of ${row.of} agent${row.of === 1 ? '' : 's'}`;
}

/** Find: (#197): a skill matches when its name or description contains the typed text, any
 * case (XP Help and Support Center's Index narrowed the same way, on every key). */
export function matchesFind(
  skill: { name: string; description: string | null },
  query: string,
): boolean {
  const q = query.trim().toLocaleLowerCase();
  if (q === '') return true;
  return (
    skill.name.toLocaleLowerCase().includes(q) ||
    (skill.description ?? '').toLocaleLowerCase().includes(q)
  );
}

/** The live-region text after Find: "3 skills", "1 skill" or "No skills match" (nothing while
 * the box is empty). */
export function findStatus(count: number, query: string): string {
  if (query.trim() === '') return '';
  if (count === 0) return 'No skills match';
  return count === 1 ? '1 skill' : `${count} skills`;
}

/** What "Installed on" (Add New Skills) knows about a skill name across the agents. */
export type AlsoOn = { state: 'checking' } | { state: 'known'; agents: string[]; failed: string[] };

/**
 * "Installed on" (#198): the agents in `others` that have a skill of this name installed
 * (matched by name only), A to Z as `others` comes. `checking` while any of their lists is
 * still being read; agents whose list Hermes could not give are in `failed`.
 */
export function alsoOn(
  name: string,
  others: readonly string[],
  listOf: (profile: string) => { status: string; skills?: readonly Skill[] } | undefined,
): AlsoOn {
  const agents: string[] = [];
  const failed: string[] = [];
  for (const profile of others) {
    const state = listOf(profile);
    if (state === undefined || state.status === 'loading') return { state: 'checking' };
    if (state.status === 'error') failed.push(profile);
    else if (state.skills?.some((s) => s.name === name)) agents.push(profile);
  }
  return { state: 'known', agents, failed };
}

/** The names after "Also on:": "coder", "coder and writer", "coder, writer and 4 more". */
export function alsoOnText(agents: readonly string[]): string {
  if (agents.length <= 1) return agents.join('');
  if (agents.length === 2) return `${agents[0]} and ${agents[1]}`;
  return `${agents[0]}, ${agents[1]} and ${agents.length - 2} more`;
}

/** A search result's screen-reader name: "docx, Trusted. Use this skill whenever…". */
export function hubRowName(hit: HubSkill): string {
  const head = `${hit.name}, ${trustWord(hit.trust)}`;
  return hit.description ? `${head}. ${hit.description}` : head;
}

/** The grey line over the results: `4 skills found for "docx".` (the text as searched). */
export function foundText(count: number, text: string): string {
  return `${count === 1 ? '1 skill' : `${count} skills`} found for \u201c${text}\u201d.`;
}

/** Where a search stands (#198): nothing asked yet, Hermes searching, or its results. */
export type HubSearch =
  | { state: 'idle' }
  | { state: 'searching'; text: string }
  | { state: 'done'; text: string; hits: HubSkill[] };

/** The live-region text for a search: said once when it starts and once when it ends. */
export function searchStatus(search: HubSearch): string {
  if (search.state === 'searching') return 'Searching the skills hub';
  if (search.state === 'done') {
    const n = search.hits.length;
    return n === 0 ? 'No skills found' : n === 1 ? '1 skill found' : `${n} skills found`;
  }
  return '';
}

/** Hermes's profiles, A to Z (the order of every per-agent list in the window). */
export function agentsAtoZ(names: readonly string[]): string[] {
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** The next row index for a list key (one Tab stop; ↑/↓/Home/End/Page keys move). */
export function nextIndex(
  key: string,
  current: number,
  count: number,
  page: number,
): number | null {
  if (count === 0) return null;
  const last = count - 1;
  const from = current < 0 ? -1 : current;
  switch (key) {
    case 'ArrowDown':
      return Math.min(last, from + 1);
    case 'ArrowUp':
      return from < 0 ? 0 : Math.max(0, from - 1);
    case 'Home':
      return 0;
    case 'End':
      return last;
    case 'PageDown':
      return Math.min(last, Math.max(0, from) + page);
    case 'PageUp':
      return Math.max(0, from - page);
    default:
      return null;
  }
}

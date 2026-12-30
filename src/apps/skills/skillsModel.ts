/**
 * Pure rules of the Skills window (#196): wording, sorting and screen-reader names. The window
 * shows Hermes's list as it is; only the words and the order are ours.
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

export type StatusWord = 'On' | 'Off' | 'Always on' | 'Revoked';

export function isEssential(skill: Skill): boolean {
  return ESSENTIAL_SKILLS.includes(skill.name);
}

/** The word in the Status column. */
export function statusWord(skill: Skill): StatusWord {
  if (skill.status === 'revoked') return 'Revoked';
  if (isEssential(skill)) return 'Always on';
  return skill.status === 'enabled' ? 'On' : 'Off';
}

/** Hermes's source cell in words: builtin -> Built-in, local -> Local, a hub source by name
 * (`github` -> GitHub); anything else as Hermes prints it. */
export function sourceWord(source: string): string {
  switch (source) {
    case 'builtin':
      return 'Built-in';
    case 'local':
      return 'Local';
    case 'github':
      return 'GitHub';
    default:
      return source;
  }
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
    default:
      return trust;
  }
}

/** Sort key for Sort by Category: hub skills have no category and sort first. The open row
 * leaves the Category line out for them (no "(none)"). */
export function categoryWord(category: string): string {
  return category === '' ? '(none)' : category;
}

const byName = (a: Skill, b: Skill) => a.name.localeCompare(b.name);

/** The rows in the chosen order; ties (same category / source) by name. */
export function sortSkills(skills: readonly Skill[], by: SortBy): Skill[] {
  const key = (s: Skill) =>
    by === 'category' ? categoryWord(s.category) : by === 'source' ? sourceWord(s.source) : '';
  return [...skills].sort((a, b) => key(a).localeCompare(key(b)) || byName(a, b));
}

/** A row's screen-reader name: "claude-design, On. Design one-off HTML artifacts…" (notes-v2). */
export function rowName(skill: Skill): string {
  const status = statusWord(skill);
  const head = `${skill.name}, ${status === 'Always on' ? 'always on' : status}`;
  return skill.description ? `${head}. ${skill.description}` : head;
}

/** Find: (#197): a skill matches when its name or description contains the typed text, any
 * case (XP Help and Support Center's Index narrowed the same way, on every key). */
export function matchesFind(skill: Skill, query: string): boolean {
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

/** A Turn Off / Turn On button is shown for a skill Hermes lists as on or off; never for an
 * always-on (essential) skill, and not for a revoked one (`skills.disabled` does not decide it). */
export function canSwitch(skill: Skill): boolean {
  return !isEssential(skill) && (skill.status === 'enabled' || skill.status === 'disabled');
}

/** What "Also on" knows about a skill name across the other agents. */
export type AlsoOn = { state: 'checking' } | { state: 'known'; agents: string[]; failed: string[] };

/**
 * "Also on" (#197): the OTHER agents that have a skill of this name installed (matched by name
 * only; each agent has its own copy and its own On/Off), A to Z as `others` comes. `checking`
 * while any of their lists is still being read; agents whose list Hermes could not give are in
 * `failed`.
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

/** Profiles for "Skills for agent:", A to Z. */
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

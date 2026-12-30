/**
 * Pure rules of the Skills window (#196): wording, sorting and screen-reader names. The window
 * shows Hermes's list as it is; only the words and the order are ours.
 */
import { ESSENTIAL_SKILLS, type Skill } from '../../hermes/skills';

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

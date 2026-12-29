/**
 * New Project (#61): the dialog's rules as plain functions, so they are tested without a
 * screen. The list of agents is Hermes's profiles when the dialog opens, nothing of ours.
 */
import { toErrorText, type ErrorText } from '../../hermes/errorText';

/** The agents list: names A–Z (like the contact list) and the selected one. */
export interface AgentList {
  names: readonly string[];
  /** null = nothing selected (only when the list is empty). */
  selected: string | null;
}

/** A–Z, ignoring case, numbers in number order. */
export function sortNames(names: readonly string[]): string[] {
  return [...new Set(names)].sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }),
  );
}

/** As the dialog opens: every profile, first row selected. */
export function initialList(profiles: readonly string[]): AgentList {
  const names = sortNames(profiles);
  return { names, selected: names[0] ?? null };
}

/** Remove takes the selected agent out; the next row gets selected (the last row's previous). */
export function removeSelected(list: AgentList): AgentList {
  const at = list.selected === null ? -1 : list.names.indexOf(list.selected);
  if (at < 0) return list;
  const names = list.names.filter((_, i) => i !== at);
  return { names, selected: names[Math.min(at, names.length - 1)] ?? null };
}

/** The profiles not in the list (Add Agents offers these), A–Z. */
export function missingAgents(all: readonly string[], list: AgentList): string[] {
  return sortNames(all.filter((n) => !list.names.includes(n)));
}

/** OK in Add Agents: the ticked ones go back in (sorted); the first one added is selected. */
export function addAgents(list: AgentList, ticked: readonly string[]): AgentList {
  const added = sortNames(ticked.filter((n) => !list.names.includes(n)));
  if (added.length === 0) return list;
  return { names: sortNames([...list.names, ...added]), selected: added[0] ?? null };
}

/** Selection moved by the arrow keys / Home / End; stays inside the list. */
export function moveSelection(list: AgentList, to: 'up' | 'down' | 'first' | 'last'): AgentList {
  const { names } = list;
  if (names.length === 0) return list;
  const at = list.selected === null ? -1 : names.indexOf(list.selected);
  const index =
    to === 'first'
      ? 0
      : to === 'last'
        ? names.length - 1
        : Math.max(0, Math.min(names.length - 1, at + (to === 'up' ? -1 : 1)));
  return { names, selected: names[index] ?? null };
}

/** Create is enabled when the name is not blank, a folder is picked and one agent is listed. */
export function canCreate(name: string, folder: string | null, list: AgentList): boolean {
  return name.trim() !== '' && folder !== null && folder !== '' && list.names.length > 0;
}

/** The folder's last part, for the name when the user has not typed one yet. */
export function folderName(path: string): string {
  const parts = path.split('/').filter((p) => p !== '');
  return parts[parts.length - 1] ?? '';
}

export interface CreateResult {
  created: string[];
  failed: { agent: string; error: unknown }[];
}

/**
 * Create for each agent, one after the other in list order. A failure does not stop the rest
 * and nothing is undone: Hermes's projects stay as Hermes made them.
 */
export async function createForAgents(
  agents: readonly string[],
  create: (agent: string) => Promise<unknown>,
): Promise<CreateResult> {
  const result: CreateResult = { created: [], failed: [] };
  for (const agent of agents) {
    try {
      await create(agent);
      result.created.push(agent);
    } catch (error) {
      result.failed.push({ agent, error });
    }
  }
  return result;
}

/**
 * The error dialog's text when an agent failed, or null when all worked: one block per failed
 * agent, "<agent>: <Hermes's text as-is>", and one line "Created for: a, b" (or "nobody").
 */
export function resultText(result: CreateResult): ErrorText | null {
  if (result.failed.length === 0) return null;
  const blocks = result.failed.map(({ agent, error }) => {
    const text = toErrorText(error);
    // Hermes's words unchanged; only its final line break goes, so the blocks sit together.
    const words = (text.hermes !== '' ? text.hermes : text.summary).replace(/\n+$/, '');
    return `${agent}: ${words}`;
  });
  const created = result.created.length > 0 ? result.created.join(', ') : 'nobody';
  return { summary: `Created for: ${created}`, hermes: blocks.join('\n\n') };
}

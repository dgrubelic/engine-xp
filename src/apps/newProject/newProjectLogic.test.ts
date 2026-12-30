import { describe, expect, it, vi } from 'vitest';
import { HermesError } from '../../hermes/bridge';
import {
  addAgents,
  canCreate,
  createForAgents,
  folderName,
  initialList,
  missingAgents,
  moveSelection,
  removeSelected,
  resultText,
} from './newProject';

// Made-up profile names only.
const ALL = ['writer', 'coder', 'default', 'Reviewer', 'researcher'];

describe('the agents list', () => {
  it('opens with every profile A–Z, first row selected', () => {
    expect(initialList(ALL)).toEqual({
      names: ['coder', 'default', 'researcher', 'Reviewer', 'writer'],
      selected: 'coder',
    });
    expect(initialList([])).toEqual({ names: [], selected: null });
  });

  it('Remove takes the selected one out and selects the next row (the previous at the end)', () => {
    let list = initialList(ALL);
    list = removeSelected(list);
    expect(list).toEqual({
      names: ['default', 'researcher', 'Reviewer', 'writer'],
      selected: 'default',
    });
    list = removeSelected({ ...list, selected: 'writer' });
    expect(list.selected).toBe('Reviewer');
    list = removeSelected(removeSelected(removeSelected(list)));
    expect(list).toEqual({ names: [], selected: null });
    expect(removeSelected(list)).toBe(list);
  });

  it('Add offers only the missing profiles; OK adds the ticked ones sorted and selects the first added', () => {
    let list = initialList(ALL);
    expect(missingAgents(ALL, list)).toEqual([]);
    list = removeSelected(removeSelected({ ...list, selected: 'Reviewer' }));
    expect(list.names).toEqual(['coder', 'default', 'researcher']);
    expect(missingAgents(ALL, list)).toEqual(['Reviewer', 'writer']);
    list = addAgents(list, ['writer', 'Reviewer']);
    expect(list).toEqual({
      names: ['coder', 'default', 'researcher', 'Reviewer', 'writer'],
      selected: 'Reviewer',
    });
    // Nothing ticked: no change.
    expect(addAgents(list, [])).toBe(list);
  });

  it('arrow keys, Home and End stay inside the list', () => {
    const list = initialList(ALL);
    expect(moveSelection(list, 'up').selected).toBe('coder');
    expect(moveSelection(list, 'down').selected).toBe('default');
    expect(moveSelection(list, 'last').selected).toBe('writer');
    expect(moveSelection({ ...list, selected: 'writer' }, 'down').selected).toBe('writer');
    expect(moveSelection({ ...list, selected: 'writer' }, 'first').selected).toBe('coder');
  });
});

describe('Create', () => {
  it('is enabled only with a name, a folder and one agent', () => {
    const list = initialList(ALL);
    expect(canCreate('Garden journal', '/Users/a/garden', list)).toBe(true);
    expect(canCreate('   ', '/Users/a/garden', list)).toBe(false);
    expect(canCreate('Garden journal', null, list)).toBe(false);
    expect(canCreate('Garden journal', '/Users/a/garden', { names: [], selected: null })).toBe(
      false,
    );
  });

  it('suggests the folder’s last part as the name', () => {
    expect(folderName('/Users/anna/Projects/garden-journal')).toBe('garden-journal');
    expect(folderName('/Users/anna/Projects/garden journal/')).toBe('garden journal');
    expect(folderName('/')).toBe('');
  });

  it('runs once per agent in list order; one failure does not stop the others', async () => {
    const fail = new HermesError({
      kind: 'exit',
      command: 'hermes project create',
      code: 2,
      stdout: '',
      stderr: "project: folder already belongs to project 'garden' (p_1); switch to it\n",
    });
    const create = vi.fn((agent: string) =>
      agent === 'default' ? Promise.reject(fail) : Promise.resolve('Created project garden'),
    );
    const result = await createForAgents(['coder', 'default', 'writer'], create);
    expect(create.mock.calls.map((c) => c[0])).toEqual(['coder', 'default', 'writer']);
    expect(result.created).toEqual(['coder', 'writer']);
    expect(result.failed).toEqual([{ agent: 'default', error: fail }]);
    expect(resultText(result)).toEqual({
      summary: 'Created for: coder, writer',
      hermes: "default: project: folder already belongs to project 'garden' (p_1); switch to it",
    });
  });

  it('all failed: one block per agent and "Created for: nobody"; all worked: no dialog', async () => {
    const result = await createForAgents(['coder', 'writer'], (agent) =>
      Promise.reject(
        new HermesError({
          kind: 'exit',
          command: 'hermes project create',
          code: 1,
          stdout: `Error: Profile '${agent}' is broken.\n`,
          stderr: '',
        }),
      ),
    );
    expect(resultText(result)).toEqual({
      summary: 'Created for: nobody',
      hermes:
        "coder: Error: Profile 'coder' is broken.\n\nwriter: Error: Profile 'writer' is broken.",
    });
    expect(resultText(await createForAgents(['coder'], () => Promise.resolve('')))).toBeNull();
  });
});

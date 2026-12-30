import { describe, expect, it, vi } from 'vitest';
import { createSkillLists } from './skillLists';
import { SKILLS } from './fixtures/skills';
import {
  agentsAtoZ,
  alsoOn,
  alsoOnText,
  canSwitch,
  categoryWord,
  findStatus,
  foundText,
  hubRowName,
  matchesFind,
  searchStatus,
  nextIndex,
  rowName,
  sortSkills,
  sourceWord,
  statusWord,
  trustWord,
} from './skillsModel';

const skill = (name: string) => SKILLS.find((s) => s.name === name)!;

describe('skillsModel', () => {
  it('status words: On, Off, Always on for hermes-agent, Revoked', () => {
    expect(statusWord(skill('claude-code'))).toBe('On');
    expect(statusWord(skill('codex'))).toBe('Off');
    expect(statusWord(skill('hermes-agent'))).toBe('Always on');
    expect(statusWord({ ...skill('claude-code'), status: 'revoked' })).toBe('Revoked');
  });

  it("source, trust and category in words; Hermes's own value otherwise", () => {
    expect(sourceWord('builtin')).toBe('Built-in');
    expect(sourceWord('local')).toBe('Local');
    expect(sourceWord('github')).toBe('GitHub');
    expect(sourceWord('skills.sh')).toBe('skills.sh');
    expect(trustWord('builtin')).toBe('Built-in');
    expect(trustWord('local')).toBe('Local');
    expect(trustWord('trusted')).toBe('Trusted');
    expect(trustWord('community')).toBe('Community');
    expect(trustWord('made-up')).toBe('made-up');
    expect(categoryWord('')).toBe('(none)');
    expect(categoryWord('creative')).toBe('creative');
  });

  it('sorts by name, category or source, ties by name', () => {
    const names = (by: Parameters<typeof sortSkills>[1]) =>
      sortSkills(SKILLS, by).map((s) => s.name);
    expect(names('name')).toEqual([
      'ascii-video',
      'claude-code',
      'codex',
      'hermes-agent',
      'model',
      'skill-creator',
    ]);
    expect(names('category')).toEqual([
      // "(none)" sorts first, then autonomous-ai-agents, creative
      'model',
      'skill-creator',
      'claude-code',
      'codex',
      'hermes-agent',
      'ascii-video',
    ]);
    expect(names('source')).toEqual([
      'ascii-video',
      'claude-code',
      'codex',
      'hermes-agent',
      'skill-creator',
      'model',
    ]);
    expect(SKILLS[0]!.name).toBe('model'); // the input is left alone
  });

  it('screen-reader names: name, status, then the description', () => {
    expect(rowName(skill('claude-code'))).toBe(
      'claude-code, On. Hand coding work to another agent and follow what it does.',
    );
    expect(rowName(skill('model'))).toBe('model, On');
    expect(rowName(skill('hermes-agent'))).toBe(
      'hermes-agent, always on. Set up, use and extend Hermes itself.',
    );
  });

  it('agents A to Z', () => {
    expect(agentsAtoZ(['writer', 'default', 'coder'])).toEqual(['coder', 'default', 'writer']);
  });

  it('list keys move one row, a page or to the ends', () => {
    expect(nextIndex('ArrowDown', -1, 5, 3)).toBe(0);
    expect(nextIndex('ArrowUp', -1, 5, 3)).toBe(0);
    expect(nextIndex('ArrowDown', 4, 5, 3)).toBe(4);
    expect(nextIndex('ArrowUp', 0, 5, 3)).toBe(0);
    expect(nextIndex('End', 1, 5, 3)).toBe(4);
    expect(nextIndex('Home', 3, 5, 3)).toBe(0);
    expect(nextIndex('PageDown', 1, 5, 3)).toBe(4);
    expect(nextIndex('PageUp', 4, 5, 3)).toBe(1);
    expect(nextIndex('ArrowDown', 0, 0, 3)).toBeNull();
    expect(nextIndex('a', 0, 5, 3)).toBeNull();
  });
});

describe('skillLists', () => {
  it('reads an agent once while the window is open; again on request; keeps a failure', async () => {
    let fail = false;
    const read = vi.fn((_c: string, profile: string) =>
      fail ? Promise.reject(new Error(`no ${profile}`)) : Promise.resolve(SKILLS),
    );
    const lists = createSkillLists('this-mac', read);
    const seen: number[] = [];
    lists.subscribe(() => seen.push(lists.version()));
    const a = lists.load('coder');
    const b = lists.load('coder');
    expect(lists.get('coder')).toEqual({ status: 'loading' });
    await Promise.all([a, b]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(lists.get('coder')).toEqual({ status: 'ready', skills: SKILLS });
    await lists.load('coder');
    expect(read).toHaveBeenCalledTimes(1);
    await lists.load('coder', { again: true });
    expect(read).toHaveBeenCalledTimes(2);
    fail = true;
    await expect(lists.load('writer')).rejects.toThrow('no writer');
    expect(lists.get('writer')?.status).toBe('error');
    expect(lists.get('default')).toBeUndefined();
    // A re-read keeps the list on screen: no loading state in between.
    expect(seen).toEqual([1, 2, 3, 4, 5]);
  });

  it('a re-read asked while a read runs waits for it and then reads once more', async () => {
    const answers: ((v: typeof SKILLS) => void)[] = [];
    const read = vi.fn(() => new Promise<typeof SKILLS>((resolve) => answers.push(resolve)));
    const lists = createSkillLists('this-mac', read);
    const first = lists.load('writer'); // e.g. the background read, begun before a switch
    const again = lists.load('writer', { again: true });
    expect(read).toHaveBeenCalledTimes(1);
    answers[0]!(SKILLS);
    await first;
    await Promise.resolve();
    expect(read).toHaveBeenCalledTimes(2);
    const after = SKILLS.slice(0, 1);
    answers[1]!(after);
    await again;
    expect(lists.get('writer')).toEqual({ status: 'ready', skills: after });
  });
});

describe('Find, switch and Also on rules (#197)', () => {
  it('Find matches name or description, any case; empty matches all', () => {
    expect(matchesFind(skill('claude-code'), 'CLAUDE')).toBe(true);
    expect(matchesFind(skill('codex'), ' coding ')).toBe(true); // in the description
    expect(matchesFind(skill('model'), 'coding')).toBe(false); // no description
    expect(matchesFind(skill('model'), '')).toBe(true);
    expect(matchesFind(skill('model'), '   ')).toBe(true);
  });

  it('live region: "3 skills", "1 skill", "No skills match", nothing while empty', () => {
    expect(findStatus(3, 'co')).toBe('3 skills');
    expect(findStatus(1, 'co')).toBe('1 skill');
    expect(findStatus(0, 'xlsx')).toBe('No skills match');
    expect(findStatus(6, '')).toBe('');
  });

  it('a switch for on/off skills only: never hermes-agent, never a revoked one', () => {
    expect(canSwitch(skill('claude-code'))).toBe(true);
    expect(canSwitch(skill('codex'))).toBe(true);
    expect(canSwitch(skill('hermes-agent'))).toBe(false);
    expect(canSwitch({ ...skill('codex'), status: 'revoked' })).toBe(false);
  });

  it('Also on: other agents by name, checking while any list is read, failures kept apart', () => {
    const lists: Record<string, { status: string; skills?: typeof SKILLS }> = {
      a: { status: 'ready', skills: SKILLS },
      b: { status: 'ready', skills: [] },
      c: { status: 'error' },
    };
    const of = (p: string) => lists[p];
    expect(alsoOn('codex', ['a', 'b', 'c'], of)).toEqual({
      state: 'known',
      agents: ['a'],
      failed: ['c'],
    });
    expect(alsoOn('codex', ['a', 'd'], of)).toEqual({ state: 'checking' });
    lists.d = { status: 'loading' };
    expect(alsoOn('codex', ['a', 'd'], of)).toEqual({ state: 'checking' });
    expect(alsoOn('codex', [], of)).toEqual({ state: 'known', agents: [], failed: [] });
  });

  it('Also on text: one name, two names, then "and N more"', () => {
    expect(alsoOnText(['coder'])).toBe('coder');
    expect(alsoOnText(['coder', 'writer'])).toBe('coder and writer');
    expect(alsoOnText(['a', 'b', 'c'])).toBe('a, b and 1 more');
    expect(alsoOnText(['coder', 'tester', 'c', 'd', 'e', 'f'])).toBe('coder, tester and 4 more');
  });
});

describe('Add New Skills words (#198)', () => {
  const hit = { name: 'docx', identifier: 'o/r/docx', source: 'github', trust: 'trusted' };

  it('a result reads name, trust, then its description (none: no full stop)', () => {
    expect(hubRowName({ ...hit, description: 'Word files.' })).toBe('docx, Trusted. Word files.');
    expect(hubRowName({ ...hit, trust: 'community', description: '' })).toBe('docx, Community');
  });

  it('the count line and the live region', () => {
    expect(foundText(4, 'docx')).toBe('4 skills found for “docx”.');
    expect(foundText(1, 'pdf; x')).toBe('1 skill found for “pdf; x”.');
    expect(searchStatus({ state: 'idle' })).toBe('');
    expect(searchStatus({ state: 'searching', text: 'docx' })).toBe('Searching the skills hub');
    expect(searchStatus({ state: 'done', text: 'x', hits: [] })).toBe('No skills found');
    const one = [{ ...hit, description: '' }];
    expect(searchStatus({ state: 'done', text: 'x', hits: one })).toBe('1 skill found');
    expect(searchStatus({ state: 'done', text: 'x', hits: [...one, ...one] })).toBe(
      '2 skills found',
    );
  });
});

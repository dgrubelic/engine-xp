import { describe, expect, it, vi } from 'vitest';
import { createSkillLists } from './skillLists';
import { SKILLS } from './fixtures/skills';
import {
  agentsAtoZ,
  alsoOn,
  alsoOnText,
  categoryWord,
  findStatus,
  foundText,
  hubRowName,
  isOffEverywhere,
  matchesFind,
  mergeLists,
  searchStatus,
  nextIndex,
  rowName,
  rowStatus,
  sortSkills,
  sourceWord,
  trustWord,
} from './skillsModel';

const skill = (name: string) => SKILLS.find((s) => s.name === name)!;

describe('the one list (#208)', () => {
  // Three made-up agents A to Z: coder has every fixture skill; default has them without
  // `model` and with codex on; writer has a local claude-code of its own and codex off.
  const lists = [
    { agent: 'coder', skills: SKILLS },
    {
      agent: 'default',
      skills: SKILLS.filter((s) => s.name !== 'model').map((s) =>
        s.name === 'codex' ? { ...s, status: 'enabled' as const } : s,
      ),
    },
    {
      agent: 'writer',
      skills: [
        {
          ...skill('claude-code'),
          source: 'local',
          trust: 'local',
          category: '',
          description: 'Writer house rules.',
        },
        skill('codex'),
      ],
    },
  ];

  it('merges by name and source: one row per name, two when the sources differ', () => {
    const rows = mergeLists(lists);
    expect(rows.map((r) => [r.name, r.source, r.showSource])).toEqual([
      ['ascii-video', 'builtin', false],
      ['claude-code', 'builtin', true],
      ['claude-code', 'local', true],
      ['codex', 'builtin', false],
      ['hermes-agent', 'builtin', false],
      ['model', 'local', false],
      ['skill-creator', 'github', false],
    ]);
    const row = (name: string, source = 'builtin') =>
      rows.find((r) => r.name === name && r.source === source)!;
    // "On for N of M": M = every agent read; N = copies Hermes lists as enabled.
    expect([row('codex').on, row('codex').of]).toEqual([1, 3]);
    expect(row('codex').copies.map((c) => [c.agent, c.skill.status])).toEqual([
      ['coder', 'disabled'],
      ['default', 'enabled'],
      ['writer', 'disabled'],
    ]);
    expect([row('claude-code').on, row('claude-code', 'local').on]).toEqual([2, 1]);
    expect(row('claude-code', 'local').description).toBe('Writer house rules.');
    expect([row('model', 'local').on, row('model', 'local').of]).toEqual([1, 3]);
    expect(row('claude-code').key).not.toBe(row('claude-code', 'local').key);
  });

  it('words: "On for N of M", Always on for hermes-agent; off everywhere = 0', () => {
    const rows = mergeLists([{ agent: 'coder', skills: SKILLS }]);
    const row = (name: string) => rows.find((r) => r.name === name)!;
    expect(rowStatus(row('codex'))).toEqual({ label: 'On for', value: '0 of 1' });
    expect(isOffEverywhere(row('codex'))).toBe(true);
    expect(rowStatus(row('claude-code'))).toEqual({ label: 'On for', value: '1 of 1' });
    expect(isOffEverywhere(row('claude-code'))).toBe(false);
    expect(rowStatus(row('hermes-agent'))).toEqual({ label: 'Status', value: 'Always on' });
    expect(isOffEverywhere(row('hermes-agent'))).toBe(false);
    // A revoked copy is not on.
    const revoked = mergeLists([
      { agent: 'a', skills: [{ ...skill('claude-code'), status: 'revoked' }] },
    ]);
    expect(revoked[0]?.on).toBe(0);
  });

  it('screen-reader name: "<name>, <source>, on for N of M agents"', () => {
    const rows = mergeLists(lists);
    expect(rows.map(rowName)).toContain('claude-code, Local, on for 1 of 3 agents');
    expect(rows.map(rowName)).toContain('hermes-agent, Built-in, always on');
    const one = mergeLists([{ agent: 'coder', skills: [skill('codex')] }]);
    expect(rowName(one[0]!)).toBe('codex, Built-in, on for 0 of 1 agent');
  });

  it('no agents read: no rows', () => {
    expect(mergeLists([])).toEqual([]);
  });
});

describe('skillsModel', () => {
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

describe('Find and Installed on rules (#197, #198)', () => {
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

  it('Installed on: agents by name, checking while any list is read, failures kept apart', () => {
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

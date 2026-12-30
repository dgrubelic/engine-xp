import { describe, expect, it } from 'vitest';
import { HermesError } from '../../hermes/bridge';
import { removeMessage, removeResultText } from './removeModel';
import { canRemove, removeQuestion, sourceWord, type SkillRow } from './skillsModel';

const row = (source: string, name = 'openhue', agents = ['xp200a']): SkillRow => ({
  key: `${name}\n${source}`,
  name,
  source,
  showSource: false,
  category: '',
  trust: source,
  description: null,
  copies: agents.map((agent) => ({
    agent,
    skill: {
      name,
      category: '',
      source,
      trust: source,
      status: 'enabled',
      note: null,
      description: null,
    },
  })),
  on: agents.length,
  of: 3,
});

describe('Remove rules (#200)', () => {
  it('only hub rows can be removed', () => {
    expect(canRemove(row('github'))).toBe(true);
    expect(canRemove(row('official'))).toBe(true);
    expect(canRemove(row('builtin'))).toBe(false);
    expect(canRemove(row('local'))).toBe(false);
    expect(canRemove(row('builtin', 'hermes-agent'))).toBe(false);
  });

  it('the question names the skill and the agent, or how many agents', () => {
    expect(removeQuestion(row('official'))).toBe(
      'Are you sure you want to remove “openhue” from xp200a?',
    );
    expect(removeQuestion(row('official', 'openhue', ['a', 'b', 'c']))).toBe(
      'Are you sure you want to remove “openhue” from 3 agents?',
    );
  });

  it("Hermes's own words: cancelled (exit 0), refused (exit 1); removed is never failed", () => {
    // Captured from Hermes 1.1.0 on throwaway profiles (bridge test fixtures).
    const cancelled = new HermesError({
      kind: 'unchanged',
      command: 'hermes -p xp200a skills uninstall',
      message: 'Hermes cancelled the removal',
      output: "Uninstall 'openhue'?\nConfirm [y/N]: Cancelled.",
    });
    expect(removeMessage(cancelled)).toBe('Cancelled.');
    const refused = new HermesError({
      kind: 'exit',
      command: 'hermes -p xp200c skills uninstall',
      code: 1,
      stdout: "Error: 'openhue' is not a hub-installed skill (may be a builtin)\n",
      stderr: '',
    });
    expect(removeMessage(refused)).toBe(
      "Error: 'openhue' is not a hub-installed skill (may be a builtin)",
    );
    expect(removeResultText({ agent: 'a', state: 'removed', message: 'Uninstalled' })).toBe(
      'removed',
    );
    expect(removeResultText({ agent: 'a', state: 'failed', message: 'Cancelled.' })).toBe(
      'failed: Cancelled.',
    );
  });

  it('sources read the way Hermes shows them (its own labels), never as the raw id', () => {
    expect(sourceWord('official')).toBe('Official');
    expect(sourceWord('github')).toBe('GitHub');
    expect(sourceWord('well-known')).toBe('Well-Known');
    expect(sourceWord('browse-sh')).toBe('browse.sh');
    expect(sourceWord('lobehub')).toBe('LobeHub');
    expect(sourceWord('someday-hub')).toBe('someday-hub');
  });
});

import { describe, expect, it } from 'vitest';
import {
  LOG_TASKS,
  agentLabel,
  logTasks,
  logText,
  logWho,
  runEntries,
  sortLog,
  timeLabel,
} from './assistantLog';

const task = (id: string, started: number | null, completed: number | null = null) => ({
  id,
  board: 'default',
  title: id,
  assignee: 'ops',
  status: 'done',
  started_at: started,
  completed_at: completed,
});

describe('Wingy log', () => {
  it('reads runs only for tasks that ran, most recent first, at most LOG_TASKS', () => {
    const board = [
      task('never', null),
      task('old', 100, 200),
      task('running', 900),
      task('new', 300, 1000),
      ...Array.from({ length: LOG_TASKS }, (_, i) => task(`t${i}`, 10 + i)),
    ];
    const picked = logTasks(board).map((t) => t.id);
    expect(picked.slice(0, 3)).toEqual(['new', 'running', 'old']);
    expect(picked).toHaveLength(LOG_TASKS);
    expect(picked).not.toContain('never');
  });

  it('one line per ended run, with the first line of Hermes summary unchanged', () => {
    const lines = runEntries({ id: 't_1', title: 'Scrape', assignee: 'ops' }, [
      {
        profile: 'researcher',
        status: 'gave_up',
        outcome: 'gave_up',
        started_at: 1,
        ended_at: 2,
        summary: '  Site blocks bots (403).  \nmore',
        error: null,
      },
      {
        profile: 'ops',
        status: 'running',
        outcome: null,
        started_at: 3,
        ended_at: null,
        summary: null,
        error: null,
      },
    ]);
    expect(lines).toEqual([
      {
        id: 'run:t_1/0',
        at: 2000,
        profile: 'researcher',
        text: 'board task “Scrape” · gave_up',
        summary: { label: 'Hermes summary', text: '  Site blocks bots (403).  ' },
        taskId: 't_1',
      },
    ]);
  });

  it('newest first, and a later line with the same id replaces the old one', () => {
    const e = (id: string, at: number, text = id) => ({ id, at, profile: 'p', text });
    expect(sortLog([e('a', 1), e('b', 3), e('a', 2, 'a2')]).map((x) => x.text)).toEqual([
      'b',
      'a2',
    ]);
  });

  it('labels today by time, yesterday as Yest., older by date', () => {
    const now = new Date(2026, 11, 29, 10, 44).getTime();
    expect(timeLabel(new Date(2026, 11, 29, 9, 58).getTime(), now)).toMatch(/09.58|9.58/);
    expect(timeLabel(new Date(2026, 11, 28, 23, 0).getTime(), now)).toBe('Yest.');
    expect(timeLabel(new Date(2026, 11, 20, 8, 0).getTime(), now)).not.toBe('Yest.');
  });

  it('names an agent as an agent in its sentences, Hermes lines stay as they are (#168)', () => {
    expect(agentLabel('default')).toBe("Agent 'default'");
    expect(logWho('default')).toBe("Agent 'default'");
    expect(logWho('Hermes')).toBe('Hermes');
    expect(logWho('—')).toBe('—');
    const at = new Date(2026, 11, 29, 10, 44).getTime();
    const line = logText([{ id: 'a', at, profile: 'default', text: 'finished a reply' }], at);
    expect(line).toMatch(/ {2}Agent 'default' finished a reply$/);
  });
});

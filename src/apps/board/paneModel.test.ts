import { describe, expect, it } from 'vitest';
import showFixture from '../../hermes/fixtures/kanban-show.json';
import { elapsedText, fullTime, projectLine, runRows } from './paneModel';

describe('reading pane model', () => {
  it('elapsed: seconds, minutes, hours, days', () => {
    expect(elapsedText(45)).toBe('45 s');
    expect(elapsedText(12 * 60 + 5)).toBe('12 min');
    expect(elapsedText(2 * 3600 + 5 * 60)).toBe('2 h 05 min');
    expect(elapsedText(26 * 3600)).toBe('1 day 2 h');
    expect(elapsedText(-3)).toBe('0 s');
  });

  it('header times as Outlook wrote them', () => {
    const sec = new Date(2026, 11, 29, 10, 2).getTime() / 1000;
    expect(fullTime(sec)).toBe('Tue 29/12/2026 10:02');
    expect(fullTime(null)).toBe('');
  });

  it("runs of the recorded Hermes answer: the reclaimed run's chat, the blocked run without one", () => {
    const rows = runRows(showFixture, 1_798_548_800_000);
    expect(rows.map((r) => [r.id, r.outcome, r.chat, r.elapsed])).toEqual([
      [4, 'reclaimed', 'local-5e55a0d1c0ffee', '1 s'],
      [5, 'blocked', null, '2 s'],
    ]);
    expect(rows[0]?.error).toBe('manual_reclaim: worker lost');
    expect(rows[1]?.summary).toBe('Which prices: flyer or website?');
    expect(rows[1]?.error).toBeNull();
  });

  it('Project line: unplaced = none yet; No project without a note for a dir task', () => {
    const base = { taskId: 't_1', profile: null, projectId: null, path: null };
    expect(projectLine({ workspace_kind: 'dir' }, undefined, [])).toBeNull();
    expect(
      projectLine({ workspace_kind: 'dir' }, { ...base, folder: null, placedBy: null }, []),
    ).toEqual({ name: 'No project', note: null });
  });
});

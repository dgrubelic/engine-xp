/** Wingy's Patience status line "N agents working" (#158). Made-up boards and tasks only. */
import { describe, expect, it } from 'vitest';
import type { BoardTask } from '../chats/contacts';
import type { BoardRead } from '../chats/useBoard';
import { agentsWorkingText } from './agentsWorking';

const task = (id: string, status: string, board = 'default'): BoardTask => ({
  id,
  title: `Task ${id}`,
  assignee: 'coder',
  status,
  board,
});

function read(tasks: BoardTask[], failed = false): BoardRead {
  return {
    tasks,
    archived: false,
    at: 0,
    boardAt: {},
    boards: [],
    current: 'default',
    complete: true,
    failed,
  };
}

describe('agentsWorkingText (#158)', () => {
  it('counts running tasks on every board, nothing else', () => {
    const tasks = [
      task('t_1', 'running'),
      task('t_2', 'running', 'other'),
      task('t_3', 'blocked'),
      task('t_4', 'ready'),
      task('t_5', 'review'),
      task('t_6', 'done'),
      task('t_7', 'running'),
    ];
    expect(agentsWorkingText(read(tasks))).toBe('3 agents working');
  });

  it('says "1 agent working" for one', () => {
    expect(agentsWorkingText(read([task('t_1', 'running'), task('t_2', 'todo')]))).toBe(
      '1 agent working',
    );
  });

  it('is hidden at 0', () => {
    expect(agentsWorkingText(read([]))).toBeNull();
    expect(agentsWorkingText(read([task('t_1', 'blocked')]))).toBeNull();
  });

  it('is hidden before the first answer and while a read has failed', () => {
    expect(agentsWorkingText(null)).toBeNull();
    expect(agentsWorkingText(read([task('t_1', 'running')], true))).toBeNull();
  });
});

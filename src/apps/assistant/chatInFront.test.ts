import { describe, expect, it } from 'vitest';
import type { WindowState, WmState } from '../../wm/windowStore';
import { CHAT_APP } from '../chat/openChatWindow';
import { chatInFront } from './chatInFront';

const KEY = 'this-mac/coder/s1';

function win(id: string, change: Partial<WindowState> = {}): WindowState {
  return {
    id,
    appId: CHAT_APP,
    title: 'Fix it',
    key: KEY,
    params: {},
    label: 'Fix it',
    rect: { x: 0, y: 0, width: 300, height: 200 },
    minSize: { width: 200, height: 120 },
    minimized: false,
    maximized: false,
    z: 1,
    ...change,
  };
}

const wm = (
  windows: WindowState[],
  activeId: string | null,
): Pick<WmState, 'windows' | 'activeId'> => ({
  windows,
  activeId,
});

describe('chatInFront (#58)', () => {
  it('is true only when the app is in front and the chat window is active and not minimised', () => {
    expect(chatInFront(KEY, wm([win('w1')], 'w1'), true)).toBe(true);
  });

  it('is false with the app in the background', () => {
    expect(chatInFront(KEY, wm([win('w1')], 'w1'), false)).toBe(false);
  });

  it('is false when another window is active', () => {
    const other = win('w2', { appId: 'notepad', key: undefined });
    expect(chatInFront(KEY, wm([win('w1'), other], 'w2'), true)).toBe(false);
    expect(chatInFront(KEY, wm([win('w1')], null), true)).toBe(false);
  });

  it('is false when the chat window is minimised', () => {
    expect(chatInFront(KEY, wm([win('w1', { minimized: true })], 'w1'), true)).toBe(false);
  });

  it('is false when the chat window is closed, or the active chat is another chat', () => {
    expect(chatInFront(KEY, wm([], null), true)).toBe(false);
    const otherChat = win('w2', { key: 'this-mac/coder/s2' });
    expect(chatInFront(KEY, wm([otherChat], 'w2'), true)).toBe(false);
  });

  it('is false for events without a chat (board tasks), and for a non-chat window with the key', () => {
    expect(chatInFront(undefined, wm([win('w1')], 'w1'), true)).toBe(false);
    const notChat = win('w1', { appId: 'notepad' });
    expect(chatInFront(KEY, wm([notChat], 'w1'), true)).toBe(false);
  });
});

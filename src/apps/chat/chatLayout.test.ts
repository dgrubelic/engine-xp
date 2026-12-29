import { describe, expect, test } from 'vitest';

/**
 * Guard (#110): the history pane scrolls (`overflow: auto`) but an absolutely placed child,
 * like the hidden "Thinking:" label of a thought, is only clipped by it when the pane is its
 * containing block. Without that, the labels' boxes stretch the window body, which then shows
 * its own scrollbar and empty space below the status bar (seen in WebKit). jsdom does no
 * layout, so this pins the style contract the fix relies on.
 */
// Vitest hands CSS imports back empty (even `?raw`), so read the file with Node itself. The
// repo has no Node types, hence the narrow local type. Tests run from the repo root.
type Fs = { readFileSync(path: string, encoding: 'utf8'): string };
const node = (
  globalThis as unknown as {
    process: { getBuiltinModule(id: string): unknown; cwd(): string };
  }
).process;
const fs = node.getBuiltinModule('node:fs') as Fs;
const css = fs.readFileSync(`${node.cwd()}/src/index.css`, 'utf8');

/** Body of the first rule whose selector list is exactly `selector`. */
function rule(selector: string): string {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.]/g, '\\.')}\\s*\\{`));
  if (at < 0) return '';
  const open = css.indexOf('{', at);
  return css.slice(open + 1, css.indexOf('}', open));
}

const decl = (body: string, prop: string) =>
  body.match(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+);`))?.[1]?.trim();

describe('chat window layout contract (#110)', () => {
  test('the visually hidden label is absolutely placed (what makes the contract needed)', () => {
    expect(decl(rule('.visually-hidden'), 'position')).toBe('absolute');
  });

  test('the history pane scrolls and is the containing block of its content', () => {
    const body = rule('.chat-window__transcript');
    expect(decl(body, 'overflow')).toBe('auto');
    expect(decl(body, 'position')).toMatch(/^(relative|absolute|sticky)$/);
  });

  test('the chat window fills the window body', () => {
    expect(decl(rule('.chat-window'), 'height')).toBe('100%');
  });
});

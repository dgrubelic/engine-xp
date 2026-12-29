import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToolbarButton, Toolbar } from '../apps/explorer/Toolbar';
import {
  TIP_BELOW_PX,
  TIP_DELAY_MS,
  TIP_HIDE_MS,
  TIP_RESHOW_MS,
  TooltipLayer,
} from './TooltipLayer';

/** The one XP tooltip layer (#140). */

const code = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/*.test.tsx'], {
  eager: true,
  query: '?raw',
  import: 'default',
});

/** `title=` attributes on plain HTML/SVG elements (lower-case JSX tags), with their file. */
function nativeTitles(file: string, src: string): string[] {
  const found: string[] = [];
  for (const m of src.matchAll(/<([a-z][a-z0-9]*)[\s>]/g)) {
    // Walk the tag up to its closing `>` outside braces and strings.
    let depth = 0;
    let quote = '';
    let attrs = '';
    for (let i = (m.index ?? 0) + m[0].length - 1; i < src.length; i += 1) {
      const c = src[i] as string;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'" || c === '`') quote = depth === 0 ? c : '';
      else if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
      else if (c === '>' && depth === 0) break;
      if (depth === 0 && !quote) attrs += c;
    }
    if (/\stitle=/.test(attrs)) found.push(`${file}: <${m[1]}>`);
  }
  return found;
}

describe('no native tooltips', () => {
  it('no element in the app sets title= (WebKit would draw its own tooltip over ours)', () => {
    const files = Object.entries(code);
    expect(files.length).toBeGreaterThan(20);
    expect(files.flatMap(([file, src]) => nativeTitles(file, src))).toEqual([]);
    // The scanner itself finds one.
    expect(nativeTitles('x', '<p\n  className="a"\n  title={x}\n>')).toEqual(['x: <p>']);
    expect(nativeTitles('x', '<TaskBox title="Details">')).toEqual([]);
  });

  it('the layer is mounted once, in App', () => {
    const mounts = Object.entries(code).filter(([, src]) => src.includes('<TooltipLayer'));
    expect(mounts.map(([file]) => file)).toEqual(['/src/App.tsx']);
  });
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const mouse = { pointerType: 'mouse', clientX: 40, clientY: 30 };

function setup() {
  return render(
    <>
      <button type="button" data-tip="Refresh this window">
        Refresh
      </button>
      <button type="button" data-tip="Up one level">
        Up
      </button>
      <span>no tip</span>
      <TooltipLayer />
    </>,
  );
}

const tip = () => document.querySelector<HTMLElement>('.xp-tooltip');
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const over = (el: Element, at = mouse) => fireEvent.pointerOver(el, at);

describe('TooltipLayer', () => {
  it('shows the XP tooltip after the hover delay, just below the pointer', async () => {
    setup();
    over(screen.getByText('Refresh'));
    await wait(TIP_DELAY_MS - 1);
    expect(tip()).toBeNull();
    await wait(1);
    const box = tip() as HTMLElement;
    expect(box.textContent).toBe('Refresh this window');
    expect(box.getAttribute('aria-hidden')).toBe('true');
    expect(box.style.left).toBe('40px');
    expect(box.style.top).toBe(`${30 + TIP_BELOW_PX}px`);
    expect(box.style.visibility).toBe('visible');
  });

  it('at the right edge it keeps its own width and moves left (no squeezed column)', async () => {
    // jsdom has no layout: the box reports a 172 x 20 one-line size when measured.
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        return { width: this.classList.contains('xp-tooltip') ? 172 : 0, height: 20 } as DOMRect;
      });
    setup();
    const edge = { ...mouse, clientX: window.innerWidth - 10 };
    over(screen.getByText('Refresh'), edge);
    await wait(TIP_DELAY_MS);
    const box = tip() as HTMLElement;
    expect(box.style.left).toBe(`${window.innerWidth - 172}px`);
    expect(box.style.visibility).toBe('visible');
    rect.mockRestore();
    // The CSS gives it its text width wherever it is laid out (not shrink-to-fit).
    // Vitest hands CSS imports back empty (even `?raw`): read the file with Node (no Node types).
    const node = (
      globalThis as unknown as {
        process: { getBuiltinModule(id: string): unknown; cwd(): string };
      }
    ).process;
    const fs = node.getBuiltinModule('node:fs') as {
      readFileSync(path: string, encoding: 'utf8'): string;
    };
    const css = fs.readFileSync(`${node.cwd()}/src/shell/shell.css`, 'utf8');
    const rule = /\.xp-tooltip \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toMatch(/\swidth: max-content;/);
    expect(rule).toMatch(/max-width:/);
  });

  it('hides on leave, press, key and after a few seconds; then not again until left', async () => {
    setup();
    const refresh = screen.getByText('Refresh');
    over(refresh);
    await wait(TIP_DELAY_MS);
    fireEvent.pointerDown(refresh, mouse);
    expect(tip()).toBeNull();
    // Still over the same button: no tip comes back.
    fireEvent.pointerMove(refresh, mouse);
    await wait(TIP_DELAY_MS * 2);
    expect(tip()).toBeNull();
    // Leave and come back: it shows again; it times out by itself.
    over(screen.getByText('no tip'));
    over(refresh);
    await wait(TIP_DELAY_MS);
    expect(tip()).not.toBeNull();
    await wait(TIP_HIDE_MS);
    expect(tip()).toBeNull();
    over(screen.getByText('no tip'));
    over(refresh);
    await wait(TIP_DELAY_MS);
    fireEvent.keyDown(document.body, { key: 'a' });
    expect(tip()).toBeNull();
    over(screen.getByText('no tip'));
    expect(tip()).toBeNull();
  });

  it('moving on to the next tipped element swaps quickly', async () => {
    setup();
    over(screen.getByText('Refresh'));
    await wait(TIP_DELAY_MS);
    over(screen.getByText('Up'));
    expect(tip()).toBeNull();
    await wait(TIP_RESHOW_MS);
    expect(tip()?.textContent).toBe('Up one level');
  });

  it('ignores touch and does nothing on keyboard focus (XP: mouse only)', async () => {
    setup();
    fireEvent.pointerOver(screen.getByText('Refresh'), { ...mouse, pointerType: 'touch' });
    screen.getByText('Up').focus();
    await wait(TIP_DELAY_MS * 2);
    expect(tip()).toBeNull();
  });

  it('removes its listeners when unmounted', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const view = setup();
    view.unmount();
    const added = add.mock.calls.map((c) => c[0]).sort();
    const removed = remove.mock.calls.map((c) => c[0]).sort();
    expect(added.length).toBeGreaterThan(0);
    expect(removed).toEqual(expect.arrayContaining(added));
    add.mockRestore();
    remove.mockRestore();
  });

  it('toolbar buttons keep their names; the tooltip is a description, not a title', async () => {
    render(
      <>
        <Toolbar label="Standard Buttons">
          <ToolbarButton icon="nav-back" label="Back" showLabel tooltip="Back to bakery-site" />
          <ToolbarButton icon="nav-up" label="Up" tooltip="Up one level" />
          <ToolbarButton icon="nav-refresh" label="Refresh" tooltip="Refresh" />
        </Toolbar>
        <TooltipLayer />
      </>,
    );
    const back = screen.getByRole('button', { name: 'Back' });
    const up = screen.getByRole('button', { name: 'Up' });
    const refresh = screen.getByRole('button', { name: 'Refresh' });
    expect(back.getAttribute('aria-description')).toBe('Back to bakery-site');
    expect(up.getAttribute('aria-description')).toBe('Up one level');
    expect(refresh.hasAttribute('aria-description')).toBe(false);
    expect(document.querySelectorAll('[title]')).toHaveLength(0);
    over(up);
    await wait(TIP_DELAY_MS);
    expect(tip()?.textContent).toBe('Up one level');
  });
});

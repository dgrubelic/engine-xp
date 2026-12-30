import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ErrorDialogProvider } from '../../hermes/ErrorDialog';
import type { InstallCheck, Skill } from '../../hermes/skills';
import { useWindowManager, type WindowManagerApi } from '../../wm/context';
import { forgetSizes } from '../../wm/ownedDialogOwner';
import { WindowManager } from '../../wm/WindowManager';
import { clampPosition, type Rect } from '../../wm/windowStore';
import type { AppDefinition } from '../types';
import { Skills, SKILLS_APP } from './Skills';

// Properties and its boxes as owned dialogs on the desktop layer (#214), with the real window
// manager around the Skills window.

const desktop = globalThis as { isTauri?: boolean };
const tick = () => act(() => new Promise((r) => setTimeout(r, 0)));

// Made-up throwaway profiles only. A to Z: coder, default, tester.
const PROFILES = ['default', 'coder', 'tester'].map((name) => ({
  name,
  model: '—',
  gateway: 'stopped',
  active: name === 'default',
}));

const skill = (name: string, source: string, status: Skill['status'] = 'enabled'): Skill => ({
  name,
  category: '',
  source,
  trust: source === 'github' ? 'trusted' : source,
  status,
  note: null,
  description: `${name} made-up description.`,
});

const READY: InstallCheck = {
  outcome: 'ready',
  name: 'frontend-design',
  verdict: 'SAFE',
  trust: 'trusted',
  report: ['Scan: frontend-design  Verdict: SAFE'],
  disclaimerTitle: 'Disclaimer',
  disclaimer: ['You are installing a third-party skill at your own risk.'],
};

let lists: Record<string, Skill[]>;
let calls: { cmd: string; args: Record<string, unknown> }[];

const OTHER: AppDefinition = {
  id: 'other',
  name: 'Other',
  icon: 'skills',
  component: () => <p>Other window</p>,
  defaultSize: { width: 300, height: 200 },
  launcher: false,
};

let wm: WindowManagerApi;
function Grab({ open }: { open: string[] }) {
  const api = useWindowManager();
  useEffect(() => {
    wm = api;
  });
  const { openApp } = api;
  useEffect(() => {
    for (const id of open) openApp(id);
  }, [openApp, open]);
  return null;
}

beforeEach(() => {
  forgetSizes();
  calls = [];
  lists = {
    coder: [skill('frontend-design', 'github'), skill('hermes-agent', 'builtin')],
    default: [skill('frontend-design', 'github', 'disabled'), skill('hermes-agent', 'builtin')],
    tester: [skill('hermes-agent', 'builtin')],
  };
  desktop.isTauri = true;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args });
    switch (cmd) {
      case 'profile_list':
        return PROFILES;
      case 'skills_list':
        return lists[args.profile as string] ?? [];
      case 'skills_text':
        return { text: '# made-up skill text', cut: false };
      case 'skills_set_enabled': {
        const profile = args.profile as string;
        lists[profile] = (lists[profile] ?? []).map((s) =>
          s.name === args.name ? { ...s, status: args.enabled ? 'enabled' : 'disabled' } : s,
        );
        return [];
      }
      case 'skills_identifier':
        return 'anthropics/skills/skills/frontend-design';
      case 'skills_install_check':
        return READY;
      default:
        return null;
    }
  });
});

afterEach(async () => {
  await tick();
  cleanup();
  clearMocks();
  delete desktop.isTauri;
});

const SKILLS_DEF: AppDefinition = {
  id: SKILLS_APP,
  name: 'Skills',
  icon: 'skills',
  component: Skills,
  defaultSize: { width: 700, height: 500 },
  singleInstance: true,
  launcher: false,
};

async function desktopWithSkills(open = [SKILLS_APP]) {
  render(
    <ErrorDialogProvider>
      <WindowManager apps={[SKILLS_DEF, OTHER]}>
        <Grab open={open} />
      </WindowManager>
    </ErrorDialogProvider>,
  );
  for (let i = 0; i < 4; i++) await tick();
}

const skillsWin = () => screen.getByRole('region', { name: 'Skills' });
const skillsState = () => wm.state.windows.find((w) => w.appId === SKILLS_APP)!;
const props = () => screen.getByRole('dialog', { name: 'frontend-design Properties' });
const at = (el: HTMLElement): Rect => ({
  x: parseFloat(el.style.left),
  y: parseFloat(el.style.top),
  width: parseFloat(el.style.width),
  height: parseFloat(el.style.height),
});
const row = (name: string) =>
  within(screen.getByRole('list', { name: 'Skills' }))
    .getAllByRole('listitem')
    .find((r) => r.querySelector('.skills__name')?.textContent === name) as HTMLElement;

async function openProperties(name = 'frontend-design') {
  fireEvent.click(row(name));
  const button = within(row(name)).getByRole('button', { name: 'Properties' });
  button.focus();
  await act(async () => {
    fireEvent.click(button);
    await Promise.resolve();
  });
  await tick();
  return button;
}

/** A mouse drag from `el` by (dx, dy): press, one move, release. */
function drag(el: Element, dx: number, dy: number) {
  const start = { clientX: 200, clientY: 200, pointerId: 1, button: 0 };
  fireEvent.pointerDown(el, start);
  fireEvent.pointerMove(el, { ...start, clientX: 200 + dx, clientY: 200 + dy });
  fireEvent.pointerUp(el, { ...start, clientX: 200 + dx, clientY: 200 + dy });
}

const titleBar = (d: HTMLElement) => d.querySelector('.title-bar') as HTMLElement;
const edge = (d: HTMLElement, e: string) =>
  d.querySelector(`[data-owned-edge="${e}"].wm-resize`) as HTMLElement;

function centred(owner: Rect, w: number, h: number) {
  return {
    x: Math.round(owner.x + (owner.width - w) / 2),
    y: Math.round(owner.y + (owner.height - h) / 2),
  };
}

describe('Properties as an owned dialog (#214)', () => {
  it('is drawn on the desktop layer, centred over Skills, just above it, with no window of its own', async () => {
    await desktopWithSkills();
    await openProperties();
    const d = props();
    // Not inside the Skills window: on the WM layer, in its own layer at Skills' z-index.
    expect(skillsWin().contains(d)).toBe(false);
    const layer = d.closest('.wm-owned-layer') as HTMLElement;
    expect(layer.parentElement?.classList.contains('wm-layer')).toBe(true);
    expect(layer.style.zIndex).toBe(String(skillsState().z));
    expect(layer.classList.contains('skills-dialogs')).toBe(true);
    // Later in the DOM than the Skills window, so it paints above it at the same z-index.
    expect(skillsWin().compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Skills keeps its grey backdrop; no new WM window (no taskbar button, never saved).
    expect(skillsWin().querySelector('.wm-owned-backdrop')).toBeTruthy();
    expect(wm.state.windows.map((w) => w.appId)).toEqual([SKILLS_APP]);
    // First open: today's size, centred over the Skills window.
    const r = at(d);
    expect([r.width, r.height]).toEqual([420, 440]);
    expect({ x: r.x, y: r.y }).toEqual(centred(skillsState().rect, 420, 440));
    // Still a dialog with ? and ✕ only (no minimise/maximise).
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(
      [...titleBar(d).querySelectorAll('button')].map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Close']);
  });

  it('moves by its title bar, also out of the Skills window, and its title bar never goes off-screen', async () => {
    await desktopWithSkills();
    await openProperties();
    const d = props();
    const start = at(d);
    drag(titleBar(d), -150, 60);
    expect(at(d)).toEqual({ ...start, x: start.x - 150, y: start.y + 60 });
    // Out past the Skills window's left edge: fine.
    expect(at(d).x).toBeLessThan(skillsState().rect.x);
    // Far up and right: clamped like a window (title bar stays reachable).
    const before = at(d);
    drag(titleBar(d), 5000, -5000);
    expect(at(d)).toEqual(
      clampPosition({ ...before, x: before.x + 5000, y: before.y - 5000 }, wm.state.viewport),
    );
    expect(at(d).y).toBe(0);
    // A press on the ✕ is no drag.
    const here = at(d);
    drag(titleBar(d).querySelector('button') as HTMLElement, 40, 40);
    expect(at(d)).toEqual(here);
  });

  it('resizes from the edges and the size grip, between 420 x 440 and the work area', async () => {
    await desktopWithSkills();
    await openProperties();
    const d = props();
    const start = at(d);
    drag(edge(d, 'e'), 100, 0);
    expect(at(d)).toEqual({ ...start, width: 520 });
    drag(edge(d, 's'), 0, 60);
    expect(at(d)).toEqual({ ...start, width: 520, height: 500 });
    // The grip is a south-east handle (and only a drawing, no text).
    const grip = d.querySelector('.wm-owned__grip') as HTMLElement;
    expect(grip.getAttribute('aria-hidden')).toBe('true');
    expect(grip.textContent).toBe('');
    drag(grip, 30, 20);
    expect(at(d)).toEqual({ ...start, width: 550, height: 520 });
    // Never below today's size.
    drag(edge(d, 'nw'), 400, 400);
    expect([at(d).width, at(d).height]).toEqual([420, 440]);
    // Never above the work area.
    drag(edge(d, 'se'), 5000, 5000);
    const vp = wm.state.viewport;
    expect(at(d).width).toBeLessThanOrEqual(vp.width);
    expect(at(d).height).toBeLessThanOrEqual(vp.height);
    expect(at(d).height).toBe(vp.height);
  });

  it('opens at the last size until the app quits, always centred over Skills', async () => {
    await desktopWithSkills();
    const button = await openProperties();
    drag(edge(props(), 'se'), 80, 40);
    drag(titleBar(props()), -100, -10);
    fireEvent.keyDown(props(), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    await openProperties();
    const r = at(props());
    expect([r.width, r.height]).toEqual([500, 480]);
    expect({ x: r.x, y: r.y }).toEqual(centred(skillsState().rect, 500, 480));
  });

  it('hides with the Skills window when it is minimised and comes back in place on restore', async () => {
    await desktopWithSkills();
    await openProperties();
    drag(titleBar(props()), 30, 20);
    const place = at(props());
    const id = skillsState().id;
    act(() => wm.dispatch({ type: 'minimize', id }));
    const frame = document.querySelector('.skill-props') as HTMLElement;
    expect(frame.hidden).toBe(true);
    act(() => wm.dispatch({ type: 'taskbarClick', id }));
    await tick();
    expect(props().hidden).toBe(false);
    expect(at(props())).toEqual(place);
    // Focus is back in the dialog, not on the Skills window behind it.
    expect(props().contains(document.activeElement)).toBe(true);
  });

  it('sits just above Skills: below a window brought forward later, back in front with Skills', async () => {
    await desktopWithSkills([SKILLS_APP, OTHER.id]);
    act(() => wm.dispatch({ type: 'focus', id: skillsState().id }));
    await openProperties();
    const layer = () => props().closest('.wm-owned-layer') as HTMLElement;
    const other = wm.state.windows.find((w) => w.appId === OTHER.id)!;
    act(() => wm.dispatch({ type: 'focus', id: other.id }));
    const otherZ = wm.state.windows.find((w) => w.id === other.id)!.z;
    expect(Number(layer().style.zIndex)).toBeLessThan(otherZ);
    // Inactive look while another window is the active one.
    expect(props().classList.contains('wm-owned--inactive')).toBe(true);
    // A press on the dialog brings Skills (and so the dialog) forward again.
    fireEvent.pointerDown(props().querySelector('.skill-props__body') as HTMLElement);
    expect(wm.state.activeId).toBe(skillsState().id);
    expect(Number(layer().style.zIndex)).toBeGreaterThan(otherZ);
    expect(props().classList.contains('wm-owned--inactive')).toBe(false);
  });

  it('stays modal: focus moved to the Skills window goes back to the dialog', async () => {
    await desktopWithSkills();
    await openProperties();
    const general = screen.getByRole('tab', { name: 'General' });
    expect(document.activeElement).toBe(general);
    act(() => skillsWin().focus());
    expect(document.activeElement).toBe(general);
    // A press on the backdrop keeps the focus where it was.
    const backdrop = skillsWin().querySelector('.wm-owned-backdrop') as HTMLElement;
    const press = fireEvent.mouseDown(backdrop);
    expect(press).toBe(false); // default prevented
    expect(document.activeElement).toBe(general);
  });

  it('keeps its keys: Tab goes round inside, Enter = OK, Esc = Cancel (focus back to the button)', async () => {
    await desktopWithSkills();
    const button = await openProperties();
    const d = props();
    const cancel = within(d).getByRole('button', { name: 'Cancel' });
    // Shift+Tab from the first stop goes round to the last one (Cancel; Apply is greyed).
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(cancel, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'General' }));
    // Esc = Cancel, focus back through the portal to the Properties button.
    fireEvent.keyDown(d, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    // Enter = OK.
    await openProperties();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'General' }), { key: 'Enter' });
    await tick();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Apply still writes and reads the changed agent again', async () => {
    await desktopWithSkills();
    await openProperties();
    fireEvent.click(screen.getByRole('tab', { name: 'Agents' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^default\b/ }));
    const before = calls.filter((c) => c.cmd === 'skills_list').length;
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await Promise.resolve();
    });
    await tick();
    await tick();
    expect(calls.filter((c) => c.cmd === 'skills_set_enabled').map((c) => c.args)).toEqual([
      { connectionId: 'this-mac', profile: 'default', name: 'frontend-design', enabled: true },
    ]);
    const reads = calls.filter((c) => c.cmd === 'skills_list').slice(before);
    expect(reads.map((c) => c.args.profile)).toEqual(['default']);
    expect(lists.default?.[0]?.status).toBe('enabled');
    expect(props()).toBeTruthy();
  });

  it('the install check opened from Agents is centred over a moved Properties and owned by it', async () => {
    await desktopWithSkills();
    await openProperties();
    drag(titleBar(props()), -120, 40);
    const p = at(props());
    fireEvent.click(screen.getByRole('tab', { name: 'Agents' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^tester\b/ }));
    // WebKit doesn't focus a clicked button: nothing in Properties has the focus when the
    // check opens, so its own focus return has nowhere to go.
    (document.activeElement as HTMLElement).blur();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
      await Promise.resolve();
    });
    for (let i = 0; i < 4; i++) await tick();
    const check = screen.getByRole('dialog', { name: 'Add New Skills - Security Warning' });
    // On the desktop layer too, above Properties (same z-index, later in the DOM).
    const layer = check.closest('.wm-owned-layer') as HTMLElement;
    expect(layer.parentElement?.classList.contains('wm-layer')).toBe(true);
    expect(layer.style.zIndex).toBe(String(skillsState().z));
    expect(props().compareDocumentPosition(check) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // jsdom has no layout (size 0 x 0): centred = at Properties' centre.
    expect({ x: parseFloat(check.style.left), y: parseFloat(check.style.top) }).toEqual({
      x: Math.round(p.x + p.width / 2),
      y: Math.round(p.y + p.height / 2),
    });
    // Move-only: no resize edges, no grip. Properties is greyed under its backdrop.
    expect(check.querySelector('[data-owned-edge]')).toBeNull();
    expect(props().querySelector(':scope > .wm-owned-backdrop')).toBeTruthy();
    // A drag on Properties' title bar does nothing while the check is open.
    drag(titleBar(props()), 50, 50);
    expect(at(props())).toEqual(p);
    // The check moves by its own title bar.
    drag(titleBar(check), 10, 10);
    expect(parseFloat(check.style.left)).toBe(Math.round(p.x + p.width / 2) + 10);
    // Cancel: back to Properties, focus in it.
    fireEvent.click(within(check).getByRole('button', { name: 'Cancel' }));
    await tick();
    await tick();
    expect(screen.queryByRole('dialog', { name: /Security Warning/ })).toBeNull();
    expect(props().contains(document.activeElement)).toBe(true);
  });
});

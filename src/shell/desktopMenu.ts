import type { WindowState, WmAction } from '../wm/windowStore';
import type { ContextMenuItem } from './ContextMenu';

/** The agents for New ▸: `null` while Hermes is asked, `'failed'` when it could not answer. */
export type NewAgents = readonly string[] | null | 'failed';

export interface NewMenuSources {
  agents: NewAgents;
  /** Starts a chat with that agent (Hermes's "No project", home folder). */
  chatWith: (profile: string) => void;
  /** Opens New Project (#61); left out when null (no New Project provider). */
  project?: (() => void) | null;
}

/**
 * The desktop's New ▸ fly-out: "Project" first (#61) with a separator after it (XP's
 * Folder-then-files order), then one "Chat with …" per agent.
 */
export function newMenuItems({ agents, chatWith, project }: NewMenuSources): ContextMenuItem[] {
  const first: ContextMenuItem[] = project
    ? [{ label: 'Project', icon: 'folder', onSelect: project }]
    : [];
  const chats: ContextMenuItem[] =
    agents === null
      ? [{ label: 'Asking Hermes…', disabled: true, onSelect: noop }]
      : agents === 'failed' || agents.length === 0
        ? [{ label: 'No agents', disabled: true, onSelect: noop }]
        : agents.map((profile) => ({
            label: `Chat with ${profile}`,
            icon: 'chat' as const,
            onSelect: () => chatWith(profile),
          }));
  if (first.length > 0 && chats[0]) chats[0] = { ...chats[0], separatorBefore: true };
  return [...first, ...chats];
}

export interface DesktopMenuActions {
  /** XP's Name is a one-off sort (no tick), like Size/Type/Modified there. */
  arrangeByName: () => void;
  refresh: () => void;
  newItems: ContextMenuItem[];
  /** The direct "New Project..." entry (#61); left out when null (no New Project provider). */
  newProject?: (() => void) | null;
  /** Display Properties (#69); left out when null. */
  properties?: (() => void) | null;
}

/**
 * XP desktop right-click: Arrange Icons By ▸, Refresh, —, New ▸, New Project..., —,
 * Properties (#69, XP's last entry).
 */
export function desktopMenuItems(a: DesktopMenuActions): ContextMenuItem[] {
  return [
    {
      label: 'Arrange Icons By',
      onSelect: noop,
      submenu: [{ label: 'Name', onSelect: a.arrangeByName }],
    },
    { label: 'Refresh', onSelect: a.refresh },
    { label: 'New', separatorBefore: true, onSelect: noop, submenu: a.newItems },
    ...(a.newProject ? [{ label: 'New Project...', onSelect: a.newProject }] : []),
    ...(a.properties
      ? [{ label: 'Properties', separatorBefore: true, onSelect: a.properties }]
      : []),
  ];
}

/** Icons in name order (XP Arrange Icons By ▸ Name); `keepFirst` (My Computer) stays on top. */
export function byName<T extends { id: string; label: string }>(
  icons: T[],
  keepFirst?: string,
): T[] {
  const first = icons.filter((i) => i.id === keepFirst);
  const rest = icons
    .filter((i) => i.id !== keepFirst)
    .sort((a, b) =>
      a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true }),
    );
  return [...first, ...rest];
}

/**
 * XP's taskbar button menu (#66, B-3): Restore / Minimize / Maximize / — / Close, each one a
 * window manager action. `done` closes the menu first.
 */
export function windowMenuItems(
  win: WindowState,
  dispatch: (action: WmAction) => void,
  done: () => void,
): ContextMenuItem[] {
  const run = (action: WmAction) => () => {
    done();
    dispatch(action);
  };
  const id = win.id;
  // XP: Close is the default (bold) item, with its accelerator; Window.tsx wires Alt+F4.
  const close: ContextMenuItem = {
    label: 'Close',
    shortcut: 'Alt+F4',
    isDefault: true,
    separatorBefore: true,
    onSelect: run({ type: 'close', id }),
  };
  // An XP dialog's system menu (Display Properties, #138): Move and Close only. Move lets the
  // arrow keys move the window (Window.tsx); a minimised dialog comes back first.
  if (win.dialog) {
    return [
      {
        label: 'Move',
        onSelect: () => {
          done();
          if (win.minimized) dispatch({ type: 'focus', id });
          dispatch({ type: 'keyMoveStart', id });
        },
      },
      close,
    ];
  }
  return [
    {
      label: 'Restore',
      disabled: !win.minimized && !win.maximized,
      // From the taskbar a minimised window comes back as it was (maximised or not).
      onSelect: run(win.minimized ? { type: 'focus', id } : { type: 'toggleMaximize', id }),
    },
    { label: 'Minimize', disabled: win.minimized, onSelect: run({ type: 'minimize', id }) },
    {
      label: 'Maximize',
      disabled: win.maximized && !win.minimized,
      onSelect: run(win.maximized ? { type: 'focus', id } : { type: 'toggleMaximize', id }),
    },
    close,
  ];
}

function noop() {}

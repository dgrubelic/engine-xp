/**
 * The Explorer View menu in XP's order (#64, spec "Where our own actions go"), shared by the
 * project folder and My Computer, plus the Views ▾ button's radio group.
 */
import type { ContextMenuItem } from '../../shell/ContextMenu';
import type { DetailsGroup, DetailsRow, ViewMode } from './Explorer';

export type ArrangeBy = 'name' | 'agent' | 'active' | 'started';

const VIEWS: { mode: ViewMode; label: string }[] = [
  { mode: 'icons', label: 'Icons' },
  { mode: 'list', label: 'List' },
  { mode: 'details', label: 'Details' },
];

const ARRANGE: { by: ArrangeBy; label: string }[] = [
  { by: 'name', label: 'Name' },
  { by: 'agent', label: 'Agent' },
  { by: 'active', label: 'Last active' },
  { by: 'started', label: 'Started in' },
];

/** Icons / List / Details, the dot on the current one. */
export function viewItems(view: ViewMode, setView: (v: ViewMode) => void): ContextMenuItem[] {
  return VIEWS.map((v) => ({
    label: v.label,
    radio: true,
    checked: view === v.mode,
    onSelect: () => setView(v.mode),
  }));
}

export interface ViewMenuOptions {
  view: ViewMode;
  setView: (v: ViewMode) => void;
  arrange: ArrangeBy;
  setArrange: (by: ArrangeBy) => void;
  /** Show in Groups (null: nothing to group, e.g. a real-files listing). */
  grouped: boolean | null;
  setGrouped: (on: boolean) => void;
  back: (() => void) | null;
  forward: (() => void) | null;
  up: (() => void) | null;
  refresh: () => void;
}

/** Arrange Icons by ▸: Name, Agent, Last active, Started in, then Show in Groups. */
export function arrangeItems(o: ViewMenuOptions): ContextMenuItem[] {
  return [
    ...ARRANGE.map((a) => ({
      label: a.label,
      radio: true,
      checked: o.arrange === a.by,
      onSelect: () => o.setArrange(a.by),
    })),
    ...(o.grouped === null
      ? []
      : [
          {
            label: 'Show in Groups',
            checked: o.grouped,
            separatorBefore: true,
            onSelect: () => o.setGrouped(!o.grouped),
          },
        ]),
  ];
}

/** View: Views radio, Arrange Icons by ▸, Go To ▸, Refresh F5. */
export function viewMenu(o: ViewMenuOptions): ContextMenuItem[] {
  return [
    ...viewItems(o.view, o.setView),
    { label: 'Arrange Icons by', separatorBefore: true, submenu: arrangeItems(o) },
    {
      label: 'Go To',
      separatorBefore: true,
      submenu: [
        { label: 'Back', shortcut: 'Option+←', disabled: !o.back, onSelect: () => o.back?.() },
        {
          label: 'Forward',
          shortcut: 'Option+→',
          disabled: !o.forward,
          onSelect: () => o.forward?.(),
        },
        {
          label: 'Up One Level',
          shortcut: 'Backspace',
          disabled: !o.up,
          onSelect: () => o.up?.(),
        },
      ],
    },
    { label: 'Refresh', shortcut: 'F5', onSelect: o.refresh },
  ];
}

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

/** Rows of each group in the chosen order. Last active: newest first, rows without a time
 * (folders) after them in their own order. */
export function arrangeRows(groups: DetailsGroup[], by: ArrangeBy): DetailsGroup[] {
  const sorters: Record<ArrangeBy, (a: DetailsRow, b: DetailsRow) => number> = {
    name: (a, b) => compareText(a.name, b.name),
    agent: (a, b) => compareText(a.cells[0] ?? '', b.cells[0] ?? ''),
    started: (a, b) => compareText(a.cells[2] ?? '', b.cells[2] ?? ''),
    active: (a, b) =>
      a.order == null || b.order == null
        ? Number(a.order == null) - Number(b.order == null)
        : b.order - a.order,
  };
  // Folders first, whatever the arrangement (XP).
  const sort = (a: DetailsRow, b: DetailsRow) =>
    Number(!a.folder) - Number(!b.folder) || sorters[by](a, b);
  return groups.map((g) => ({ ...g, rows: [...g.rows].sort(sort) }));
}

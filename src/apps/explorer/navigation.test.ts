import { describe, expect, it } from 'vitest';
import { emptyHistory, navKey, resolveAddress, step, visit } from './navigation';
import { arrangeRows } from './viewMenu';

describe('history', () => {
  it('Back pushes the current place onto Forward; a new place clears Forward', () => {
    let h = emptyHistory<string>();
    h = visit(h, 'a'); // now at b
    h = visit(h, 'b'); // now at c
    const back = step(h, 'c', -1);
    expect(back).toEqual({ place: 'b', history: { back: ['a'], forward: ['c'] } });
    expect(visit(back!.history, 'b')).toEqual({ back: ['a', 'b'], forward: [] });
  });

  it('jumps several steps; the places jumped over move to the other stack, nearest last', () => {
    const h = { back: ['a', 'b', 'c'], forward: [] };
    const back = step(h, 'd', -3)!;
    expect(back).toEqual({ place: 'a', history: { back: [], forward: ['d', 'c', 'b'] } });
    expect(step(back.history, 'a', 2)).toEqual({
      place: 'c',
      history: { back: ['a', 'b'], forward: ['d'] },
    });
    expect(step(h, 'd', 1)).toBeNull();
    expect(step(h, 'd', -4)).toBeNull();
  });
});

describe('navKey', () => {
  const key = (
    k: string,
    mods: Partial<Record<'altKey' | 'shiftKey' | 'metaKey', boolean>> = {},
  ) => ({
    key: k,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    target: null,
    ...mods,
  });

  it('Option+←/→, Backspace and F5', () => {
    expect(navKey(key('ArrowLeft', { altKey: true }))).toBe('back');
    expect(navKey(key('ArrowRight', { altKey: true }))).toBe('forward');
    expect(navKey(key('Backspace'))).toBe('up');
    expect(navKey(key('F5'))).toBe('refresh');
    expect(navKey(key('ArrowLeft'))).toBeNull();
    expect(navKey(key('Backspace', { metaKey: true }))).toBeNull();
  });

  it('never while typing in a field or inside an open menu', () => {
    const input = document.createElement('input');
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const item = document.createElement('button');
    menu.append(item);
    expect(navKey({ ...key('Backspace'), target: input })).toBeNull();
    expect(navKey({ ...key('F5'), target: item })).toBeNull();
  });

  it('F5 refreshes from the Address box; Backspace and Option+arrows stay in it (#67)', () => {
    const address = document.createElement('input');
    expect(navKey({ ...key('F5'), target: address })).toBe('refresh');
    expect(navKey({ ...key('F5', { shiftKey: true }), target: address })).toBeNull();
    expect(navKey({ ...key('Backspace'), target: address })).toBeNull();
    expect(navKey({ ...key('ArrowLeft', { altKey: true }), target: address })).toBeNull();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    const field = document.createElement('input');
    dialog.append(field);
    expect(navKey({ ...key('F5'), target: field })).toBeNull();
  });
});

describe('resolveAddress', () => {
  const projects = [
    { key: '/w/bakery', name: 'bakery-site' },
    { key: '/w/lab', name: 'home-lab' },
  ];
  const roots = ['/w/bakery', '/w/photos'];

  it('a full path inside one of the project folders', () => {
    expect(resolveAddress(' /w/bakery//src/ ', projects, roots)).toEqual({
      kind: 'path',
      root: '/w/bakery',
      path: '/w/bakery/src',
    });
    expect(resolveAddress('/w/photos', projects, roots)).toEqual({
      kind: 'path',
      root: '/w/photos',
      path: '/w/photos',
    });
  });

  it('refuses paths outside, look-alike prefixes and dot segments', () => {
    expect(resolveAddress('/w/bakery-old', projects, roots)).toBeNull();
    expect(resolveAddress('/w/bakery/../lab', projects, roots)).toBeNull();
    expect(resolveAddress('/w/bakery/./src', projects, roots)).toBeNull();
    expect(resolveAddress('/', projects, roots)).toBeNull();
    expect(resolveAddress('', projects, roots)).toBeNull();
  });

  it('desktop project names (any case) and our own places', () => {
    expect(resolveAddress('Home-Lab', projects, roots)).toEqual({ kind: 'project', key: '/w/lab' });
    expect(resolveAddress('my computer', projects, roots)).toEqual({ kind: 'my-computer' });
    expect(resolveAddress('Desktop', projects, roots)).toEqual({ kind: 'desktop' });
    expect(resolveAddress('home', projects, roots)).toBeNull();
  });
});

describe('arrangeRows', () => {
  const row = (name: string, agent: string, order: number | null) => ({
    key: name,
    icon: 'chat' as const,
    name,
    cells: [agent, '', name.length > 3 ? 'cli' : 'telegram'],
    order,
    open: () => {},
  });
  const groups = [
    {
      key: 'g',
      rows: [row('beta', 'writer', 1), row('Alpha', 'coder', 3), row('dir', 'admin', null)],
    },
  ];
  const names = (by: Parameters<typeof arrangeRows>[1]) =>
    arrangeRows(groups, by)[0]?.rows.map((r) => r.name);

  it('by name, agent, last active (rows without a time last) and started in', () => {
    expect(names('name')).toEqual(['Alpha', 'beta', 'dir']);
    expect(names('agent')).toEqual(['dir', 'Alpha', 'beta']);
    expect(names('active')).toEqual(['Alpha', 'beta', 'dir']);
    // Equal values keep their order (stable).
    expect(names('started')).toEqual(['beta', 'Alpha', 'dir']);
  });
});

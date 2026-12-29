import { describe, expect, it } from 'vitest';
import type { Profile } from '../../hermes/bridge';
import { contactsOf, sectionsOf, type StatusOf } from './contacts';

function profile(name: string, model = 'claude-sonnet'): Profile {
  return { name, model, gateway: 'stopped', active: false };
}

const PROFILES = [profile('default'), profile('coder'), profile('ops', '—'), profile('writer')];

describe('contact list data', () => {
  it('lists every profile, all Online until something says otherwise', () => {
    const sections = sectionsOf(contactsOf(PROFILES));
    expect(sections.map((s) => s.title)).toEqual(['Needs you', 'Working', 'Online']);
    expect(sections.map((s) => s.contacts.length)).toEqual([0, 0, 4]);
    expect(sections[2]?.contacts.map((c) => c.profile.name)).toEqual([
      'default',
      'coder',
      'ops',
      'writer',
    ]);
  });

  it('puts each profile in its section, keeping Hermes order inside a section', () => {
    const statusOf: StatusOf = (p) =>
      p.name === 'writer'
        ? { status: 'needs_you', detail: 'Hermes error' }
        : p.name === 'coder' || p.name === 'ops'
          ? { status: 'working', detail: `busy: ${p.name}` }
          : { status: 'online' };
    const sections = sectionsOf(contactsOf(PROFILES, statusOf));
    expect(sections.map((s) => s.contacts.map((c) => c.profile.name))).toEqual([
      ['writer'],
      ['coder', 'ops'],
      ['default'],
    ]);
    expect(sections[1]?.contacts.map((c) => c.detail)).toEqual(['busy: coder', 'busy: ops']);
  });

  it('shows the model under the name, nothing when Hermes has none', () => {
    const contacts = contactsOf(PROFILES);
    expect(contacts.map((c) => c.detail)).toEqual([
      'claude-sonnet',
      'claude-sonnet',
      '',
      'claude-sonnet',
    ]);
  });
});

/**
 * The contact list as plain data: every Hermes profile is a contact, placed in one of three
 * sections. No main agent, no filter. Which section a profile is in comes from a `StatusOf`
 * function; until the live status (#24) and the board (#25) feed it, everyone is Online.
 */
import type { Profile } from '../../hermes/bridge';
import type { IconName } from '../../icons';

export type ContactStatus = 'needs_you' | 'working' | 'online';

/** Section order, top to bottom. */
export const SECTIONS: readonly { status: ContactStatus; title: string; icon: IconName }[] = [
  { status: 'needs_you', title: 'Needs you', icon: 'agent-needs-you' },
  { status: 'working', title: 'Working', icon: 'agent-working' },
  { status: 'online', title: 'Online', icon: 'agent-online' },
];

export interface ContactState {
  status: ContactStatus;
  /** One line under the name (e.g. what the agent is busy with); the model if left out. */
  detail?: string;
}

/** Where a profile belongs right now. */
export type StatusOf = (profile: Profile) => ContactState;

/** v1 before #24/#25: Hermes has told us nothing about work yet, so everyone is Online. */
export const everyoneOnline: StatusOf = () => ({ status: 'online' });

export interface Contact {
  profile: Profile;
  status: ContactStatus;
  detail: string;
}

/** One item waiting for the user in the Needs-you box (approval, question, blocked task,
 * Hermes error). Filled by #24/#25; empty in this ticket. */
export interface NeedsYouItem {
  id: string;
  /** Profile name. */
  profile: string;
  /** e.g. "wants to run a command". */
  title: string;
  /** e.g. the command, or Hermes's error text. */
  detail: string;
}

export interface Section {
  status: ContactStatus;
  title: string;
  icon: IconName;
  contacts: Contact[];
}

/** `—` is how Hermes shows "no model". */
function modelLine(profile: Profile): string {
  return profile.model === '—' ? '' : profile.model;
}

export function contactsOf(profiles: readonly Profile[], statusOf: StatusOf = everyoneOnline) {
  return profiles.map((profile): Contact => {
    const state = statusOf(profile);
    return { profile, status: state.status, detail: state.detail ?? modelLine(profile) };
  });
}

/** Every section, in order, each with its contacts in Hermes's own profile order. */
export function sectionsOf(contacts: readonly Contact[]): Section[] {
  return SECTIONS.map((section) => ({
    ...section,
    contacts: contacts.filter((c) => c.status === section.status),
  }));
}

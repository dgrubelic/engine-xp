import type { Skill } from '../../../hermes/skills';

/**
 * Rows in the shape the bridge returns for real Hermes 1.1.0 `skills list` output (#196,
 * recorded on throwaway profiles: bundled rows, a hub row with no category, a local row with
 * Hermes's slash-command note, a disabled row). Descriptions are made up.
 */
const row = (name: string, category: string, rest: Partial<Skill> = {}): Skill => ({
  name,
  category,
  source: 'builtin',
  trust: 'builtin',
  status: 'enabled',
  note: null,
  description: null,
  ...rest,
});

export const SKILLS: Skill[] = [
  row('model', '', {
    source: 'local',
    trust: 'local',
    note: 'slash command /model unavailable — name taken by built-in; use /skill model',
  }),
  row('skill-creator', '', {
    source: 'github',
    trust: 'trusted',
    description: 'Guide for making new skills, step by step, with a template to start from.',
  }),
  row('claude-code', 'autonomous-ai-agents', {
    description: 'Hand coding work to another agent and follow what it does.',
  }),
  row('codex', 'autonomous-ai-agents', {
    status: 'disabled',
    description: 'A second coding agent for features and fixes.',
  }),
  row('hermes-agent', 'autonomous-ai-agents', {
    description: 'Set up, use and extend Hermes itself.',
  }),
  row('ascii-video', 'creative', {
    description:
      'Turn a video into coloured text characters, frame by frame, and save the result as a ' +
      'new video file or an animated picture, with the sound kept where there is one.',
  }),
];

/** A second agent's list (made up). */
export const OTHER_SKILLS: Skill[] = [
  row('arxiv', 'research', { description: 'Search papers by keyword.' }),
];

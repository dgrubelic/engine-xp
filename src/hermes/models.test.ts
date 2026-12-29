import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { afterEach, describe, expect, it } from 'vitest';
import { THIS_MAC } from './bridge';
import { modelChoices, readModelChoices, setDefaultModel, splitModelId } from './models';

const desktop = globalThis as { isTauri?: boolean };

afterEach(() => {
  clearMocks();
  delete desktop.isTauri;
});

/** `models` of a Hermes 1.1.0 `session/new` answer (live on a throwaway profile, #62), plus a
 * built-in provider row in the shape `acp_adapter/model_catalog.py` writes. */
const LIVE = {
  availableModels: [
    {
      modelId: 'custom:mock-a1',
      name: 'Custom endpoint · mock-a1',
      description: 'Provider: Custom endpoint • current',
    },
    { modelId: 'custom:mockb:mock-b1', name: 'mock-b1', description: 'Provider: Mock B' },
    {
      modelId: 'openrouter:anthropic/claude-sonnet-4.5:beta',
      name: 'OpenRouter · anthropic/claude-sonnet-4.5:beta',
      description: 'Provider: OpenRouter',
    },
  ],
  currentModelId: 'custom:mock-a1',
};

describe('splitModelId', () => {
  it('splits a plain provider:model at the first colon', () => {
    expect(splitModelId('anthropic:claude-opus-4', 'Anthropic · claude-opus-4')).toEqual({
      provider: 'anthropic',
      model: 'claude-opus-4',
    });
    expect(splitModelId('openrouter:anthropic/claude:beta')).toEqual({
      provider: 'openrouter',
      model: 'anthropic/claude:beta',
    });
    expect(splitModelId('custom:mock-a1', 'Custom endpoint · mock-a1')).toEqual({
      provider: 'custom',
      model: 'mock-a1',
    });
  });

  it('a bare custom endpoint whose model has a colon: provider custom (inventory row name)', () => {
    expect(splitModelId('custom:llama3:8b', 'Custom endpoint · llama3:8b')).toEqual({
      provider: 'custom',
      model: 'llama3:8b',
    });
    // Native Ollama is an inventory row too: `custom:ollama` + the tag.
    expect(splitModelId('custom:ollama:llama3:8b', 'Ollama · llama3:8b')).toEqual({
      provider: 'custom:ollama',
      model: 'llama3:8b',
    });
  });

  it('a named endpoint: provider custom:<name> (row name is just the model)', () => {
    expect(splitModelId('custom:mockb:mock-b1', 'mock-b1')).toEqual({
      provider: 'custom:mockb',
      model: 'mock-b1',
    });
    expect(splitModelId('custom:lab:qwen:9b', 'qwen:9b')).toEqual({
      provider: 'custom:lab',
      model: 'qwen:9b',
    });
  });

  it('leaves a custom:a:b id out when its name fits neither reading', () => {
    for (const name of ['', 'Something else', 'llama3:8b (local)', 'Custom · 8b:llama3']) {
      expect(splitModelId('custom:llama3:8b', name)).toBeNull();
    }
    expect(splitModelId('custom:llama3:8b')).toBeNull();
  });

  it('refuses ids without a provider or a model', () => {
    for (const id of ['', 'gpt-5', ':x', 'anthropic:']) expect(splitModelId(id)).toBeNull();
  });
});

describe('readModelChoices', () => {
  it('keeps Hermes rows and its current id', () => {
    const read = readModelChoices(LIVE);
    expect(read.current).toBe('custom:mock-a1');
    expect(read.models.map((m) => [m.id, m.provider, m.model])).toEqual([
      ['custom:mock-a1', 'custom', 'mock-a1'],
      ['custom:mockb:mock-b1', 'custom:mockb', 'mock-b1'],
      [
        'openrouter:anthropic/claude-sonnet-4.5:beta',
        'openrouter',
        'anthropic/claude-sonnet-4.5:beta',
      ],
    ]);
    expect(read.models[1]).toMatchObject({ name: 'mock-b1', description: 'Provider: Mock B' });
  });

  it('is empty when Hermes sends no models (null, or the empty-catalog answer)', () => {
    expect(readModelChoices(null)).toEqual({ current: null, models: [] });
    expect(readModelChoices({ availableModels: [], currentModelId: '' })).toEqual({
      current: null,
      models: [],
    });
  });

  it('leaves out rows it cannot apply', () => {
    const read = readModelChoices({ availableModels: [{ modelId: 'bare' }, 7, { name: 'x' }] });
    expect(read.models).toEqual([]);
  });

  it('reads a bare custom Ollama tag right and leaves an ambiguous row out', () => {
    const read = readModelChoices({
      availableModels: [
        {
          modelId: 'custom:llama3:8b',
          name: 'Custom endpoint · llama3:8b',
          description: 'Provider: Custom endpoint • current',
        },
        { modelId: 'custom:qwen:9b', description: 'Provider: Lab box' },
      ],
      currentModelId: 'custom:llama3:8b',
    });
    expect(read.models.map((m) => [m.id, m.provider, m.model])).toEqual([
      ['custom:llama3:8b', 'custom', 'llama3:8b'],
    ]);
  });
});

describe('bridge calls', () => {
  it('asks the agent for its models, then sets model.default and model.provider apart', async () => {
    const calls: [string, unknown][] = [];
    desktop.isTauri = true;
    mockIPC((cmd, args) => {
      calls.push([cmd, args]);
      return cmd === 'acp_model_choices' ? LIVE : '✓ Set';
    });
    const read = await modelChoices(THIS_MAC, 'xptest', '/Users/someone');
    await setDefaultModel(THIS_MAC, 'xptest', read.models[1]!);
    expect(calls).toEqual([
      ['acp_model_choices', { connectionId: 'this-mac', profile: 'xptest', cwd: '/Users/someone' }],
      [
        'set_default_model',
        { connectionId: 'this-mac', profile: 'xptest', model: 'mock-b1', provider: 'custom:mockb' },
      ],
    ]);
  });
});

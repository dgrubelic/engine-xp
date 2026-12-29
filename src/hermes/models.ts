/**
 * An agent's model (#62). Two separate steps, so a per-chat switch (ACP `session/set_model`)
 * can reuse the list later:
 * - `modelChoices`: what Hermes offers, read from the ACP `session/new` answer's `models`
 *   (only providers Hermes is already signed in to). Read-only.
 * - `setDefaultModel`: the agent's default for NEW chats, Hermes's own non-interactive way
 *   (`hermes -p <agent> config set model.default …` + `model.provider …`). Only from the
 *   user's OK. Chats already open keep the model they started with (Hermes 1.1.0, checked live).
 */
import { call } from './bridge';

/** One model Hermes lists, as it sent it. `id` is Hermes's `provider:model` picker id. */
export interface ModelChoice {
  id: string;
  name: string;
  /** e.g. "Provider: Anthropic • current". */
  description: string;
  provider: string;
  model: string;
}

export interface ModelChoices {
  /** Hermes's `currentModelId`; null when it names none. */
  current: string | null;
  models: ModelChoice[];
}

/**
 * Splits a picker id the way Hermes builds it (`acp_adapter/model_catalog.py`
 * `encode_model_choice`): `<provider>:<model>`. Null when it can't be told apart.
 *
 * `custom:a:b` is either the bare endpoint (`custom`, model `a:b`, e.g. an Ollama tag) or a
 * named one (`custom:a`, model `b`); the id alone doesn't say which. Hermes's row `name` does:
 * inventory rows are `<label> · <model>`, named-endpoint rows just `<model>`. Exactly one
 * reading must fit the name, else the row is left out: we don't guess (cto review, PR #70).
 */
export function splitModelId(id: string, name = ''): { provider: string; model: string } | null {
  const cut = id.indexOf(':');
  const provider = id.slice(0, cut);
  const model = id.slice(cut + 1);
  if (cut <= 0 || model === '') return null;
  const inner = model.indexOf(':');
  if (provider !== 'custom' || inner < 0) return { provider, model };
  const readings = [{ provider, model }];
  if (inner > 0) {
    readings.push({ provider: `custom:${model.slice(0, inner)}`, model: model.slice(inner + 1) });
  }
  const fits = readings.filter(
    (r) => r.model !== '' && (name === r.model || name.endsWith(` · ${r.model}`)),
  );
  return fits.length === 1 ? (fits[0] ?? null) : null;
}

/** Hermes's `models` JSON (or null) as choices; rows without a usable or unambiguous id are
 * left out. */
export function readModelChoices(models: unknown): ModelChoices {
  if (typeof models !== 'object' || models === null) return { current: null, models: [] };
  const raw = models as { availableModels?: unknown; currentModelId?: unknown };
  const rows = Array.isArray(raw.availableModels) ? (raw.availableModels as unknown[]) : [];
  const list: ModelChoice[] = [];
  for (const row of rows) {
    if (typeof row !== 'object' || row === null) continue;
    const { modelId, name, description } = row as Record<string, unknown>;
    if (typeof modelId !== 'string') continue;
    const parts = splitModelId(modelId, typeof name === 'string' ? name : '');
    if (!parts) continue;
    list.push({
      id: modelId,
      name: typeof name === 'string' && name !== '' ? name : parts.model,
      description: typeof description === 'string' ? description : '',
      ...parts,
    });
  }
  const current =
    typeof raw.currentModelId === 'string' && raw.currentModelId !== '' ? raw.currentModelId : null;
  return { current, models: list };
}

/** The models Hermes offers `profile` (a throwaway `session/new` in `cwd`, closed at once). */
export async function modelChoices(
  connectionId: string,
  profile: string,
  cwd: string,
): Promise<ModelChoices> {
  const models = await call<unknown>('acp_model_choices', { connectionId, profile, cwd });
  return readModelChoices(models);
}

/** Only on the user's OK: the agent's default model for new chats. Resolves with what Hermes
 * printed; a failed provider write sets the model back (the error says what happened). */
export function setDefaultModel(connectionId: string, profile: string, choice: ModelChoice) {
  return call<string>('set_default_model', {
    connectionId,
    profile,
    model: choice.model,
    provider: choice.provider,
  });
}

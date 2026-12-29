/**
 * The agent-name check of Add agent: Hermes's own rule for a new profile, copied from Hermes
 * 1.1.0 (`hermes_cli/profiles.py`: `normalize_profile_name`, then `validate_profile_name` with
 * `PROFILE_ID_RE` from `hermes_constants.py` and `_RESERVED_NAMES`). The messages follow
 * Hermes's wording, without its "(for example: …)" suggestions.
 * A name that fails here never reaches Hermes; anything else Hermes refuses (e.g. "already
 * exists") comes back as its own error.
 */

const PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const RESERVED = new Set(['hermes', 'default', 'test', 'tmp', 'root', 'sudo']);
export const NAME_RULE =
  "Use lowercase letters, numbers, '-' or '_', starting with a letter or number, up to 64 characters";

export type NameCheck = { ok: true; name: string } | { ok: false; message: string };

/** Like Hermes: trim and lowercase first, then check. `name` is what Hermes would create. */
export function checkAgentName(input: string): NameCheck {
  const name = input.trim().toLowerCase();
  if (name === '') return { ok: false, message: 'profile name cannot be empty' };
  if (!PROFILE_ID.test(name)) {
    return { ok: false, message: `'${name}' is not a valid profile name. ${NAME_RULE}.` };
  }
  if (RESERVED.has(name)) {
    return {
      ok: false,
      message: `Profile name '${name}' is reserved — it collides with either the Hermes installation itself or a common system binary. Pick a different name.`,
    };
  }
  return { ok: true, name };
}

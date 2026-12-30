/**
 * Pure rules of Remove (#200): the per-agent result of `skills uninstall` and its words. The
 * window shows Hermes's own text; only "removed" / "failed:" are ours, as in #199's result list.
 */
import { HermesError } from '../../hermes/bridge';
import { failureMessage } from './installModel';

/** One agent's line in the result list. */
export type RemoveResult =
  | { agent: string; state: 'removed'; message: string }
  | { agent: string; state: 'failed'; message: string };

export function removeResultText(r: RemoveResult): string {
  return r.state === 'removed' ? 'removed' : `failed: ${r.message}`;
}

/** The bold line over the result list when any agent failed. */
export function removeFailedText(name: string): string {
  return `Hermes did not remove \u201c${name}\u201d from every agent.`;
}

/**
 * Hermes's words for a failed removal: a cancelled one (exit 0, kind `unchanged`) gives its
 * last line without the `Confirm [y/N]:` prompt in front ("Cancelled."); a refusal gives its
 * `Error:` line (#199's `failureMessage`).
 */
export function removeMessage(error: unknown): string {
  const failure = error instanceof HermesError ? error.failure : null;
  if (failure?.kind === 'unchanged') {
    const last = failure.output
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '')
      .pop();
    if (last) return last.replace(/^Confirm \[y\/N\]:\s*/, '');
  }
  return failureMessage(error);
}

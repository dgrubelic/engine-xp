import { useEffect, useState } from 'react';
import { hermes } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';

export type VersionState =
  { status: 'asking' } | { status: 'known'; version: string } | { status: 'failed' };

/**
 * The connection's `hermes --version` (first line, #15), for Explorer status bars. Uses the
 * text the connection already holds, else asks Hermes once. A failure goes to the error
 * dialog as Hermes wrote it.
 */
export function useHermesVersion(connectionId: string): VersionState {
  const showError = useShowError();
  const [state, setState] = useState<VersionState>({ status: 'asking' });

  useEffect(() => {
    let live = true;
    async function ask(): Promise<string> {
      const known = (await hermes.connections()).find((c) => c.id === connectionId)?.version;
      return known ?? (await hermes.version(connectionId));
    }
    ask().then(
      (version) => {
        if (live) setState({ status: 'known', version });
      },
      (error: unknown) => {
        if (!live) return;
        setState({ status: 'failed' });
        showError(error);
      },
    );
    return () => {
      live = false;
    };
  }, [connectionId, showError]);

  return state;
}

import { useCallback, useEffect, useState } from 'react';
import { hermes, type Connection } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';

export type VersionState =
  { status: 'asking' } | { status: 'known'; version: string } | { status: 'failed' };

/** One connection as the connection list (#15) has it, plus its `hermes --version`. */
export interface ConnectionInfo {
  status: 'asking' | 'done';
  /** Null when the list failed or has no such connection. */
  connection: Connection | null;
  /** First line of `hermes --version`; null when not known. */
  version: string | null;
}

const ASKING: ConnectionInfo = { status: 'asking', connection: null, version: null };

/**
 * ONE `connections()` call per ask (#50 item 6): a window's status-bar version, the My Computer
 * address and its Properties dialog all read this one result, so a failing Hermes gives one
 * error dialog per ask, not one per reader. Uses the version the connection already holds,
 * else asks Hermes once. A failure goes to the error dialog as Hermes wrote it. `retry()`
 * asks again (Properties opened after a failure).
 */
export function useConnectionInfo(connectionId: string): {
  info: ConnectionInfo;
  retry: () => void;
} {
  const showError = useShowError();
  const [info, setInfo] = useState<ConnectionInfo>(ASKING);
  const [round, setRound] = useState(0);

  useEffect(() => {
    let live = true;
    let connection: Connection | null = null;
    async function ask(): Promise<string> {
      connection = (await hermes.connections()).find((c) => c.id === connectionId) ?? null;
      return connection?.version ?? (await hermes.version(connectionId));
    }
    ask().then(
      (version) => {
        if (live) setInfo({ status: 'done', connection, version });
      },
      (error: unknown) => {
        if (!live) return;
        setInfo({ status: 'done', connection, version: null });
        showError(error);
      },
    );
    return () => {
      live = false;
    };
  }, [connectionId, showError, round]);

  const retry = useCallback(() => {
    setInfo(ASKING);
    setRound((n) => n + 1);
  }, []);

  return { info, retry };
}

/** The version part of `ConnectionInfo`, for status bars. */
export function versionState(info: ConnectionInfo): VersionState {
  if (info.status === 'asking') return { status: 'asking' };
  return info.version === null ? { status: 'failed' } : { status: 'known', version: info.version };
}

/** Just the connection's `hermes --version` (first line, #15), for an Explorer status bar. */
export function useHermesVersion(connectionId: string): VersionState {
  return versionState(useConnectionInfo(connectionId).info);
}

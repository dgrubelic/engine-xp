import { useCallback, useEffect, useRef, useState } from 'react';
import { hermes } from '../../hermes/bridge';
import type { ShowError } from '../../hermes/errorContext';

export interface PauseState {
  /** Hermes's pause line from `hermes status` while Hermes is paused, else null. */
  paused: string | null;
  /** A pause, resume or status read is running. */
  busy: boolean;
  /** Only from the user's click, after the confirm: `hermes pause`. */
  pause: () => void;
  /** Only from the user's click: `hermes resume`. */
  resume: () => void;
  /** Reads Hermes's state again (Refresh). */
  reread: () => void;
}

/**
 * Pause all (#26). Whether Hermes is paused always comes from Hermes (`hermes status`), when
 * the list opens, on Refresh and after each pause/resume, so a pause made outside Chats shows
 * too. Hermes's errors go to the error dialog as Hermes wrote them.
 */
export function usePause(connectionId: string, showError: ShowError): PauseState {
  const [paused, setPaused] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const live = useRef(true);
  const report = useRef(showError);
  useEffect(() => {
    report.current = showError;
  }, [showError]);

  const run = useCallback(
    async (action?: () => Promise<unknown>) => {
      setBusy(true);
      try {
        if (action) await action();
        const state = await hermes.pauseState(connectionId);
        if (live.current) setPaused(state);
      } catch (error) {
        if (live.current) report.current(error);
      }
      if (live.current) setBusy(false);
    },
    [connectionId],
  );

  useEffect(() => {
    live.current = true;
    let current = true;
    hermes.pauseState(connectionId).then(
      (state) => {
        if (current) {
          setPaused(state);
          setBusy(false);
        }
      },
      (error: unknown) => {
        if (current) {
          report.current(error);
          setBusy(false);
        }
      },
    );
    return () => {
      current = false;
      live.current = false;
    };
  }, [connectionId]);

  return {
    paused,
    busy,
    pause: () => void run(() => hermes.pause(connectionId)),
    resume: () => void run(() => hermes.resume(connectionId)),
    reread: () => void run(),
  };
}

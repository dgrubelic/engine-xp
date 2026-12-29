import { useEffect, useRef, useState } from 'react';
import { hermes } from '../../hermes/bridge';
import type { ShowError } from '../../hermes/errorContext';
import { boardTasks, type BoardTask } from './contacts';

/** How often the contact list reads the board. */
export const BOARD_POLL_MS = 10_000;

/** What the list says about its status source (help line). */
export const BOARD_SOURCE_TEXT =
  'Status reads the Hermes board (hermes kanban list) every 10 s while Chats is open.';

/**
 * Reads the current Hermes board (`hermes kanban list --json`) now and then every
 * `BOARD_POLL_MS` after the last answer, only while the calling component is mounted (the
 * Chats window is open): closing the window stops it. A failed read keeps the last tasks and
 * shows Hermes's error once; the next failure shows again only after a read worked in between.
 * Returns null until the first answer.
 */
export function useBoard(connectionId: string, showError: ShowError): BoardTask[] | null {
  const [tasks, setTasks] = useState<BoardTask[] | null>(null);
  const shown = useRef(false);
  const report = useRef(showError);
  useEffect(() => {
    report.current = showError;
  }, [showError]);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      try {
        const next = boardTasks(await hermes.kanbanList(connectionId));
        if (!live) return;
        shown.current = false;
        setTasks(next);
      } catch (error) {
        if (!live) return;
        if (!shown.current) {
          shown.current = true;
          report.current(error);
        }
      }
      if (live) timer = setTimeout(() => void poll(), BOARD_POLL_MS);
    }

    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [connectionId]);

  return tasks;
}

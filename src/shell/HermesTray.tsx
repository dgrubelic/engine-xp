import { useCallback, useEffect, useState } from 'react';
import { hermes, HermesError, THIS_MAC } from '../hermes/bridge';
import { useWindowManager } from '../wm/context';
import { trayText, type TrayState } from './trayText';

/**
 * Asks quietly (no error dialog: Chats' first-run gate and the windows report failures):
 * the version the connection list already holds, else `hermes --version` once.
 */
async function check(): Promise<TrayState> {
  try {
    const list = await hermes.connections();
    const known = Array.isArray(list) ? list.find((c) => c.id === THIS_MAC)?.version : null;
    return { status: 'found', version: known ?? (await hermes.version(THIS_MAC)) };
  } catch (e) {
    if (
      e instanceof HermesError &&
      (e.failure.kind === 'not_found' || e.failure.kind === 'spawn')
    ) {
      return { status: 'missing' };
    }
    // Hermes is there but answered with an error: still found, version not known.
    return { status: 'found', version: null };
  }
}

/**
 * The one tray icon (#66, audit B-1): Hermes on this Mac, green when found, red when not.
 * Tooltip "Hermes <version> on this Mac"; click opens Chats. Checked on start and again on
 * hover/focus while not found (the user may have set the path in Chats since).
 */
export function HermesTray() {
  const { openApp } = useWindowManager();
  const [state, setState] = useState<TrayState>({ status: 'checking' });

  const recheck = useCallback(() => {
    void check().then(setState);
  }, []);

  useEffect(() => {
    let live = true;
    void check().then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, []);

  const text = trayText(state);
  const again = state.status === 'missing' ? recheck : undefined;
  return (
    <button
      type="button"
      className={`xp-plain tray-icon tray-icon--${state.status}`}
      data-tip={text}
      aria-label={text}
      onPointerEnter={again}
      onFocus={again}
      onClick={() => openApp('chats')}
    >
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        {/* Our own little monitor with a status light. */}
        <rect x="1.5" y="2.5" width="11" height="8" rx="1" fill="#dfe9f7" stroke="#1c3f94" />
        <rect x="3" y="4" width="8" height="5" fill="#3a6fd8" />
        <path d="M5 13.5h4M7 10.5v3" stroke="#1c3f94" />
        <circle className="tray-icon__light" cx="12" cy="12" r="3.25" stroke="#fff" />
      </svg>
    </button>
  );
}

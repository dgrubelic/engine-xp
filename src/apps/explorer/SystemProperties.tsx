import { useEffect, useId, useRef, useState } from 'react';
import { hermes, type Connection } from '../../hermes/bridge';
import { useShowError } from '../../hermes/errorContext';
import { iconUrl } from '../../icons';
import { useHermesVersion } from './useHermesVersion';

interface Props {
  connectionId: string;
  onClose: () => void;
}

const NOT_KNOWN = 'not known';

/**
 * My Computer > Properties (#30): an XP System Properties-style dialog for one connection,
 * all from the connection list (#15): `hermes --version` as Hermes printed it (the first line,
 * the part the bridge keeps), the hermes path in use and the connection's name. A failed call
 * goes to the XP error dialog as Hermes wrote it; the field then says "not known".
 * Window-owned modal (like Add agent): OK, Esc or the close button closes it.
 */
export function SystemProperties({ connectionId, onClose }: Props) {
  const showError = useShowError();
  const version = useHermesVersion(connectionId);
  const [connection, setConnection] = useState<Connection | null | 'failed'>(null);
  const ref = useRef<HTMLDivElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  useEffect(() => {
    let live = true;
    hermes.connections().then(
      (list) => {
        if (live) setConnection(list.find((c) => c.id === connectionId) ?? 'failed');
      },
      (error: unknown) => {
        if (!live) return;
        setConnection('failed');
        showError(error);
      },
    );
    return () => {
      live = false;
    };
  }, [connectionId, showError]);

  // Focus OK on open, back to the opener on close.
  useEffect(() => {
    const back = document.activeElement;
    okRef.current?.focus();
    return () => {
      if (back instanceof HTMLElement && back.isConnected) back.focus();
    };
  }, []);

  // Native listener: the dialog box itself is not an interactive element for jsx-a11y.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      } else if (e.key === 'Tab') {
        // Modal with one stop: focus stays on OK.
        e.preventDefault();
        okRef.current?.focus();
      }
    }
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const known = connection !== null && connection !== 'failed' ? connection : null;
  const versionText =
    version.status === 'known'
      ? version.version
      : version.status === 'asking'
        ? 'asking Hermes…'
        : NOT_KNOWN;
  const pending = connection === null ? 'asking…' : NOT_KNOWN;

  return (
    <div className="system-props__backdrop">
      <div
        ref={ref}
        className="window system-props"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            System Properties
          </div>
          <div className="title-bar-controls">
            <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} />
          </div>
        </div>
        <div className="window-body system-props__body">
          <div className="system-props__tab" aria-hidden="true">
            General
          </div>
          <div className="system-props__panel">
            <img src={iconUrl('my-computer', 32)} alt="" width={32} height={32} />
            <dl className="system-props__list">
              <dt>System:</dt>
              <dd className="system-props__version">{versionText}</dd>
              <dt>Hermes:</dt>
              <dd className="system-props__path">{known?.hermesPath ?? pending}</dd>
              <dt>Connected to:</dt>
              <dd>{known?.name ?? pending}</dd>
            </dl>
          </div>
          <div className="system-props__buttons">
            <button type="button" ref={okRef} onClick={onClose}>
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

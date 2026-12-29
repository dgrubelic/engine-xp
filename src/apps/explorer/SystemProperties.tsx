import { useEffect, useId, useRef } from 'react';
import { iconUrl } from '../../icons';
import type { ConnectionInfo } from './useHermesVersion';

interface Props {
  /** The window's one connection read (`useConnectionInfo`), shared with its status bar. */
  info: ConnectionInfo;
  onClose: () => void;
}

const NOT_KNOWN = 'not known';

/**
 * My Computer > Properties (#30): an XP System Properties-style dialog for one connection,
 * all from the connection list (#15): `hermes --version` as Hermes printed it (the first line,
 * the part the bridge keeps), the hermes path in use and the connection's name. The read is
 * the window's (#50 item 6: one `connections()` call, so a failure shows ONE error dialog,
 * from that read); a field it could not fill says "not known".
 * Window-owned modal (like Add agent): OK, Esc or the close button closes it.
 */
export function SystemProperties({ info, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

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

  const asking = info.status === 'asking';
  const known = info.connection;
  const versionText = info.version ?? (asking ? 'asking Hermes…' : NOT_KNOWN);
  const pending = asking ? 'asking…' : NOT_KNOWN;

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

import { useId, useRef } from 'react';
import { iconUrl } from '../../icons';
import { useModal } from '../newProject/useModal';
import { removeFailedText, removeResultText, type RemoveResult } from './removeModel';

/**
 * Remove (#200) when Hermes did not remove the skill from every agent: the XP error box of
 * #199's blocked dialog (red X, our bold line, OK only) with #199's result list, one line per
 * agent: "removed" or "failed:" and Hermes's own text. Only shown when something failed; a
 * removal that worked everywhere just closes.
 */
export function RemoveFailedDialog({
  name,
  results,
  onClose,
}: {
  name: string;
  results: readonly RemoveResult[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();
  useModal(ref, okRef, onClose, false);
  return (
    <div className="skills__modal">
      <div
        ref={ref}
        className="window skill-blocked skill-remove"
        role="alertdialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby={titleId}
        aria-describedby={textId}
      >
        <div className="title-bar">
          <div className="title-bar-text" id={titleId}>
            Skills
          </div>
          <div className="title-bar-controls">
            <button type="button" aria-label="Close" tabIndex={-1} onClick={onClose} />
          </div>
        </div>
        <div className="window-body skill-blocked__body">
          <img src={iconUrl('error', 32)} alt="" width={32} height={32} />
          <div id={textId} className="skill-blocked__text">
            <p className="skill-blocked__lead">{removeFailedText(name)}</p>
            <ul className="skill-remove__results">
              {results.map((r) => (
                <li key={r.agent}>
                  {r.agent}:{' '}
                  <span
                    className={`skill-install__note${r.state === 'failed' ? ' skill-install__note--failed' : ''}`}
                  >
                    {removeResultText(r)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <div className="skill-blocked__buttons">
            <button ref={okRef} type="button" onClick={onClose}>
              OK
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

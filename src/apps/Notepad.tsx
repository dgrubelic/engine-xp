import type { AppProps } from './types';

/** Plain text box. Nothing is saved: closing the window throws the text away. */
export function Notepad({ windowId }: AppProps) {
  return (
    <div className="notepad">
      <textarea
        className="notepad__text"
        id={`${windowId}-text`}
        aria-label="Text"
        spellCheck={false}
      />
      <div className="status-bar">
        <p className="status-bar-field">Nothing you type here is saved.</p>
      </div>
    </div>
  );
}

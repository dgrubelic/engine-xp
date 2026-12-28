import { useEffect, useRef } from 'react';
import { APP_TITLE } from '../config';

/** After "Turn off": a quiet screen with a way to start again. */
export function Goodbye({ onStartAgain }: { onStartAgain: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => button.current?.focus(), []);

  return (
    <div className="goodbye">
      <p className="goodbye__text">{APP_TITLE} is turned off. You can close this window.</p>
      <button ref={button} type="button" onClick={onStartAgain}>
        Start again
      </button>
    </div>
  );
}

import { useEffect } from 'react';
import { Logo } from './Logo';

/** How long the boot screen stays up unless skipped. */
export const BOOT_MS = 3000;

/** Black boot screen with a running bar; any click, tap or key skips it. */
export function Boot({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const timer = window.setTimeout(onDone, BOOT_MS);
    const skip = () => onDone();
    // Skip on the keyup of a key pressed during boot: an Enter that skips must not also
    // press the welcome tile (it takes focus as soon as it appears), and the keyup of
    // the Enter that pressed "Start again" must not skip the new boot.
    let keyDown = false;
    const onKeyDown = () => {
      keyDown = true;
    };
    const onKeyUp = () => {
      if (keyDown) onDone();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('pointerdown', skip);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('pointerdown', skip);
    };
  }, [onDone]);

  return (
    <div className="boot" role="status" aria-label="Starting up">
      <div className="boot__center">
        <Logo className="logo--boot" />
        <div className="boot__bar" aria-hidden="true">
          <span className="boot__blocks" />
        </div>
      </div>
      <p className="boot__hint">Click or press any key to skip</p>
    </div>
  );
}

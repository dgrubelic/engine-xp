import { useEffect, useRef } from 'react';
import { iconUrl } from '../icons';
import { Logo } from './Logo';

/** Name on the welcome screen and in the Start menu. No accounts: anyone is the guest. */
export const USER_NAME = 'Guest';

interface Props {
  onLogIn: () => void;
  onTurnOff: () => void;
}

/** "Log in" by clicking the user tile. No password, nothing stored. */
export function Welcome({ onLogIn, onTurnOff }: Props) {
  const tile = useRef<HTMLButtonElement>(null);
  useEffect(() => tile.current?.focus(), []);

  return (
    <div className="welcome">
      <div className="welcome__band welcome__band--top" />
      <div className="welcome__main">
        <div className="welcome__intro">
          <Logo className="logo--welcome" />
          <p className="welcome__prompt">To begin, click your user name</p>
        </div>
        <div className="welcome__divider" aria-hidden="true" />
        <div className="welcome__users">
          <button ref={tile} type="button" className="xp-plain welcome__user" onClick={onLogIn}>
            <img
              className="welcome__picture"
              src={iconUrl('user-picture')}
              alt=""
              width={48}
              height={48}
            />
            <span className="welcome__name">{USER_NAME}</span>
          </button>
        </div>
      </div>
      <div className="welcome__band welcome__band--bottom">
        <button type="button" className="xp-plain welcome__off" onClick={onTurnOff}>
          <img src={iconUrl('power')} alt="" width={22} height={22} />
          Turn off computer
        </button>
        <p className="welcome__note">No password and nothing is saved.</p>
      </div>
    </div>
  );
}

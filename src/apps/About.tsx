import { APP_TITLE } from '../config';
import aboutIcon from './icons/about.svg';
import type { AppProps } from './types';

/** What this is, the trademark notice, and credits/licences for everything we ship. */
export function About({ windowId }: AppProps) {
  const credits = `${windowId}-credits`;
  return (
    <div className="about">
      <div className="about__head">
        <img src={aboutIcon} alt="" width={32} height={32} />
        <p className="about__name">{APP_TITLE}</p>
      </div>
      <p>
        {APP_TITLE} is a Windows XP style desktop in your browser, made for fun. Small apps open as
        windows here; later some of them will be able to use an AI provider that you set up
        yourself. Your key will stay in your own browser.
      </p>
      <p>
        {APP_TITLE} is not affiliated with, endorsed or sponsored by Microsoft. Windows and Windows
        XP are trademarks of Microsoft Corporation. No original Microsoft artwork, icons, sounds or
        font files are used.
      </p>

      <h2 className="about__heading" id={credits}>
        Credits and licences
      </h2>
      <ul className="about__credits" aria-labelledby={credits}>
        <li>
          <a href="https://github.com/botoxparty/XP.css" target="_blank" rel="noreferrer">
            XP.css
          </a>{' '}
          by Adam Hammad, built on{' '}
          <a href="https://github.com/jdan/98.css" target="_blank" rel="noreferrer">
            98.css
          </a>{' '}
          by Jordan Scales. MIT licence. Window, title bar and control styles.
        </li>
        <li>
          Pixel fonts bundled with XP.css: &ldquo;Pixelated MS Sans Serif&rdquo; and &ldquo;Perfect
          DOS VGA 437&rdquo;. XP.css does not state their licences; we are checking them before the
          project goes public.
        </li>
        <li>
          Title bars use the Trebuchet MS font if your system has it; no file for it is shipped.
        </li>
        <li>App icons: drawn for {APP_TITLE}.</li>
      </ul>
    </div>
  );
}

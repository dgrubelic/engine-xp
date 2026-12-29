import type { MouseEvent } from 'react';
import { APP_TITLE } from '../config';
import { useShowError } from '../hermes/errorContext';
import { LICENCE_TEXTS_PLACE, openLicenceTexts } from '../hermes/files';
import { APP_MARK } from './appMark';
import type { AppProps } from './types';

/** What this is, the trademark notice, and credits/licences for everything we ship. */
export function About({ windowId }: AppProps) {
  const credits = `${windowId}-credits`;
  const showError = useShowError();
  const open = (e: MouseEvent<HTMLButtonElement>) => {
    const button = e.currentTarget;
    openLicenceTexts().catch((error: unknown) =>
      showError(error, { title: 'THIRD-PARTY-LICENSES.txt', returnTo: button }),
    );
  };
  return (
    <div className="about">
      <div className="about__head">
        <img src={APP_MARK[32].src} srcSet={APP_MARK[32].srcSet} alt="" width={32} height={32} />
        <p className="about__name">{APP_TITLE}</p>
      </div>
      <p>
        {APP_TITLE} is a Windows XP style desktop for your Mac, made for fun. Small apps open as
        windows here; later some of them will be able to use an AI provider that you set up
        yourself.
      </p>
      <p>
        {APP_TITLE} is not affiliated with, endorsed or sponsored by Microsoft. Windows and Windows
        XP are trademarks of Microsoft Corporation. The project ships none of Microsoft's assets: no
        original Microsoft artwork, icons, sounds or font files are used.
      </p>

      <p>
        Copyright &copy; 2026 Davor Grubelić. {APP_TITLE} is licensed under the MIT License (the
        LICENSE file that comes with it). The items below that name another licence are not covered
        by it; the NOTICE file lists them.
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
          Pixel fonts bundled with XP.css: &ldquo;Pixelated MS Sans Serif&rdquo; (regular and bold),
          from the FontStructions &ldquo;MS Sans Serif&rdquo; and &ldquo;MS Sans Serif Bold&rdquo;
          by lou, Creative Commons Attribution-ShareAlike 3.0; &ldquo;Perfect DOS VGA 437&rdquo; by
          Zeh Fernando; the author wrote &ldquo;this font is free to use in whatever you want&rdquo;
          (
          <a
            href="https://www.dafont.com/font-comment.php?file=perfect_dos_vga_437"
            target="_blank"
            rel="noreferrer"
          >
            dafont.com font page comments
          </a>
          , checked 2026-12-29).
        </li>
        <li>
          Title bars use the Trebuchet MS font if your system has it; no file for it is shipped.
        </li>
        <li>
          Icons: our own XP-style colour set, drawn for {APP_TITLE} after the generic system icons
          of the XP era (no Microsoft files). Shell icons, boot and welcome screens: also drawn for{' '}
          {APP_TITLE} (our own SVG and CSS). The app icon, a wing after the messenger god Hermes, is
          drawn for {APP_TITLE} too, and so is Wingy, the assistant on the desktop: the same wing,
          not Microsoft&rsquo;s Office Assistant art.
        </li>
        <li>
          Default wallpaper: &lsquo;Rolling green hills under a bright blue sky&rsquo; by Shibin
          Joseph on Unsplash (
          <a href="https://unsplash.com/@shibinjoseph" target="_blank" rel="noreferrer">
            https://unsplash.com/@shibinjoseph
          </a>
          ), Unsplash License. Resized, compressed and colour-adjusted. This one image is under the
          Unsplash License, not the repository&rsquo;s licence.
        </li>
        <li>
          If you choose your own icon folder in Control Panel, icons from that folder on your Mac
          are shown instead. {APP_TITLE} only reads them there; it never ships, downloads or copies
          them.
        </li>
        <li>
          Desktop text uses Tahoma, Segoe UI or Verdana if your system has one of them; no font file
          is shipped.
        </li>
      </ul>

      <p>
        Full licence texts: the app carries LICENSE, NOTICE and THIRD-PARTY-LICENSES.txt (the
        licence texts of the fonts, the wallpaper and every code package built into the app) in{' '}
        {LICENCE_TEXTS_PLACE}.
      </p>
      <p>
        <button type="button" onClick={open}>
          Open Licence Texts
        </button>
      </p>
    </div>
  );
}

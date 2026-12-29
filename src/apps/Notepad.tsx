import { useRef, useState } from 'react';
import { useWindowManager } from '../wm/context';
import { MenuBar } from './explorer/Explorer';
import type { AppProps } from './types';

/** Plain text box. Nothing is saved: closing the window throws the text away. XP's menu bar
 * (H-5, #65) with only the entries that do something here (no Open or Save). */
export function Notepad({ windowId }: AppProps) {
  const { dispatch, openApp } = useWindowManager();
  const text = useRef<HTMLTextAreaElement>(null);
  const [wrap, setWrap] = useState(true);
  const [statusBar, setStatusBar] = useState(true);
  return (
    <div className="notepad">
      <MenuBar
        menus={[
          {
            label: 'File',
            items: [{ label: 'Exit', onSelect: () => dispatch({ type: 'close', id: windowId }) }],
          },
          {
            label: 'Edit',
            items: [
              {
                label: 'Select All',
                onSelect: () => {
                  text.current?.focus();
                  text.current?.select();
                },
              },
            ],
          },
          {
            label: 'Format',
            items: [{ label: 'Word Wrap', checked: wrap, onSelect: () => setWrap((w) => !w) }],
          },
          {
            label: 'View',
            items: [
              { label: 'Status Bar', checked: statusBar, onSelect: () => setStatusBar((s) => !s) },
            ],
          },
          {
            label: 'Help',
            items: [{ label: 'About Engine XP', onSelect: () => openApp('about') }],
          },
        ]}
      />
      <textarea
        ref={text}
        className="notepad__text"
        id={`${windowId}-text`}
        aria-label="Text"
        spellCheck={false}
        wrap={wrap ? 'soft' : 'off'}
      />
      {statusBar && (
        <div className="status-bar">
          <p className="status-bar-field">Nothing you type here is saved.</p>
        </div>
      )}
    </div>
  );
}

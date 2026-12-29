import { useState, useSyncExternalStore } from 'react';
import { useShowError } from '../../hermes/errorContext';
import { NoticeError } from '../../hermes/errorText';
import { iconUrl } from '../../icons';
import { ownIcons as appOwnIcons, type OwnIcons } from '../../icons/ownIcons';
import { AddressBar } from '../explorer/AddressBar';
import { Explorer, SizeGrip, TaskBox } from '../explorer/Explorer';
import { notFoundText } from '../explorer/navigation';
import { OtherPlaces } from '../explorer/OtherPlaces';
import { Toolbar, ToolbarButton } from '../explorer/Toolbar';
import type { AppProps } from '../types';
import { IconsSetting } from './IconsSetting';
import './controlPanel.css';

/** App id; the Start menu's Places entry (and later My Computer's Other Places) opens it. */
export const CONTROL_PANEL_APP = 'control-panel';

type Page = 'home' | 'appearance';
const PAGES: Page[] = ['home', 'appearance'];

const TITLES: Record<Page, string> = {
  home: 'Control Panel',
  appearance: 'Appearance and Themes',
};

/**
 * Control Panel (#68): XP's Category View with its task pane. One category so far,
 * Appearance and Themes, holding the Icons setting (own icon folder); wallpaper and fonts join
 * it in #69. `store` is for tests; the app uses the one shared own-icons store.
 */
export function ControlPanel({ windowId, store = appOwnIcons }: AppProps & { store?: OwnIcons }) {
  const [page, setPage] = useState<Page>('home');
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const showError = useShowError();

  async function run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      showError(e, { title: 'Control Panel' });
    }
  }
  const pick = () => void run(store.pick);
  const reset = () => void run(store.reset);
  const refresh = () => void run(store.refresh);
  function goTo(typed: string) {
    const target = PAGES.find((p) => TITLES[p].toLowerCase() === typed.trim().toLowerCase());
    if (target) setPage(target);
    else showError(new NoticeError(notFoundText(typed)), { title: 'Engine XP' });
  }
  const off = state.status === 'off';
  const busy = state.status === 'loading';

  return (
    <div className="control-panel">
      <Explorer
        toolbar={
          <Toolbar label="Standard Buttons">
            <ToolbarButton
              icon="nav-back"
              label="Back"
              showLabel
              tooltip="Back"
              disabled={page === 'home'}
              onClick={() => setPage('home')}
            />
            <ToolbarButton icon="nav-forward" label="Forward" tooltip="Forward" disabled />
            <ToolbarButton
              icon="nav-up"
              label="Up"
              tooltip="Up one level"
              disabled={page === 'home'}
              onClick={() => setPage('home')}
            />
          </Toolbar>
        }
        address={
          <AddressBar
            icon="control-panel"
            text={TITLES[page]}
            entries={PAGES.map((p, depth) => ({
              key: p,
              label: TITLES[p],
              icon: 'control-panel',
              depth,
              current: p === page,
              pick: () => setPage(p),
            }))}
            onGo={goTo}
          />
        }
        tasks={
          <>
            <TaskBox title="Control Panel">
              {page === 'home' ? (
                <p className="explorer__task-hint">Category View</p>
              ) : (
                <button
                  type="button"
                  className="xp-plain explorer__task"
                  onClick={() => setPage('home')}
                >
                  Control Panel home
                </button>
              )}
            </TaskBox>
            {page === 'appearance' && (
              <TaskBox title="Icon tasks">
                <button
                  type="button"
                  className="xp-plain explorer__task"
                  disabled={busy}
                  onClick={pick}
                >
                  Choose folder…
                </button>
                <button
                  type="button"
                  className="xp-plain explorer__task"
                  disabled={off || busy}
                  onClick={refresh}
                >
                  Read the folder again
                </button>
                <button
                  type="button"
                  className="xp-plain explorer__task"
                  disabled={off}
                  onClick={reset}
                >
                  Reset
                </button>
              </TaskBox>
            )}
            <OtherPlaces from="control-panel" />
          </>
        }
        status={
          <div className="explorer__status xp-statusbar">
            <p className="explorer__status-main" role="status">
              {statusText(state)}
            </p>
            <SizeGrip />
          </div>
        }
      >
        {page === 'home' ? (
          <div className="cpanel">
            <h2 className="cpanel__title">Pick a category</h2>
            <ul className="cpanel__categories">
              <li>
                <button
                  type="button"
                  className="xp-plain cpanel__category"
                  onClick={() => setPage('appearance')}
                >
                  <img src={iconUrl('control-panel', 32)} alt="" width={32} height={32} />
                  <span>Appearance and Themes</span>
                </button>
              </li>
            </ul>
          </div>
        ) : (
          <div className="cpanel">
            <h2 className="cpanel__title">{TITLES.appearance}</h2>
            <IconsSetting id={`${windowId}-icons`} state={state} onPick={pick} onReset={reset} />
          </div>
        )}
      </Explorer>
    </div>
  );
}

function statusText(state: ReturnType<OwnIcons['getState']>): string {
  switch (state.status) {
    case 'off':
      return 'Icons: Engine XP';
    case 'loading':
      return 'Reading your icon folder…';
    case 'error':
      return 'Icons: Engine XP (your folder could not be read)';
    case 'ready': {
      const found = state.slots.filter((s) => Object.values(s.used).some(Boolean)).length;
      return `Icons: ${found} of ${state.slots.length} from your folder`;
    }
  }
}

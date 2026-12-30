import { useState, useSyncExternalStore } from 'react';
import { useWindowManager } from '../../wm/context';
import { useShowError } from '../../hermes/errorContext';
import { NoticeError } from '../../hermes/errorText';
import type { OwnSource } from '../../hermes/ownFolder';
import { iconUrl } from '../../icons';
import { ownIcons as appOwnIcons, type OwnIcons } from '../../icons/ownIcons';
import { AddressBar } from '../explorer/AddressBar';
import { Explorer, MenuBar, SizeGrip, TaskBox } from '../explorer/Explorer';
import { emptyHistory, notFoundText, step, visit, type History } from '../explorer/navigation';
import { OtherPlaces } from '../explorer/OtherPlaces';
import { Toolbar, ToolbarButton } from '../explorer/Toolbar';
import type { AppProps } from '../types';
import { shellFont } from '../../shell/shellFont';
import { wallpaper as appWallpaper, type Wallpaper } from '../../shell/wallpaper';
import { DISPLAY_PROPERTIES_APP } from '../displayProperties/displayPropertiesApp';
import { SKILLS_APP } from '../skills/Skills';
import { FontSetting } from './FontSetting';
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
 * Control Panel (#68): XP's Category View with its task pane. Two categories: Appearance and
 * Themes, holding the own folder setting (icons and, since #69, the desktop background) and
 * the Font line; and Skills (#196), which opens the Skills window straight away.
 * `store`/`paper` are for tests; the app uses the shared stores.
 */
export function ControlPanel({
  windowId,
  store = appOwnIcons,
  paper = appWallpaper,
}: AppProps & { store?: OwnIcons; paper?: Wallpaper }) {
  // Back/Forward like XP's Explorer (#69 carry-over from #68: Forward after Back).
  const [nav, setNav] = useState<{ page: Page; history: History<Page> }>({
    page: 'home',
    history: emptyHistory(),
  });
  const page = nav.page;
  const setPage = (to: Page) =>
    setNav((n) => (n.page === to ? n : { page: to, history: visit(n.history, n.page) }));
  const stepBy = (steps: number) =>
    setNav((n) => {
      const to = step(n.history, n.page, steps);
      return to ? { page: to.place, history: to.history } : n;
    });
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const paperState = useSyncExternalStore(paper.subscribe, paper.getState);
  const [font] = useState(() => shellFont());
  const { openApp, dispatch } = useWindowManager();
  const showError = useShowError();

  async function run(action: () => Promise<void>) {
    try {
      await action();
    } catch (e) {
      showError(e, { title: 'Control Panel' });
    }
  }
  // A newly chosen folder shows its Bliss (the founder's "Bliss preselected"); Reset is back to
  // our own look, wallpaper included.
  const pick = () =>
    void run(async () => {
      const before = store.getState();
      await store.pick();
      if (store.getState() !== before) await paper.forget();
    });
  // Remove forgets one folder: its slots fall back per slot to the other folders or ours; the
  // wallpaper store follows the icons and falls back the same way if its picture went with it.
  const remove = (source: OwnSource) => void run(() => store.remove(source));
  const reset = () =>
    void run(async () => {
      await store.reset();
      await paper.forget({ reset: true });
    });
  const changeBackground = () => openApp(DISPLAY_PROPERTIES_APP);
  const refresh = () => void run(store.refresh);
  function goTo(typed: string) {
    const target = PAGES.find((p) => TITLES[p].toLowerCase() === typed.trim().toLowerCase());
    if (target) setPage(target);
    else showError(new NoticeError(notFoundText(typed)), { title: 'Engine XP' });
  }
  const off = state.status === 'off';
  const busy = state.status === 'loading';
  const canBack = nav.history.back.length > 0;
  const canForward = nav.history.forward.length > 0;

  return (
    <div className="control-panel">
      <Explorer
        // XP Control Panel's menu bar (#138), working items only: no Edit, Favorites or Tools.
        menuBar={
          <MenuBar
            menus={[
              {
                label: 'File',
                items: [
                  { label: 'Close', onSelect: () => dispatch({ type: 'close', id: windowId }) },
                ],
              },
              {
                label: 'View',
                items: [
                  {
                    label: 'Go To',
                    submenu: [
                      {
                        label: 'Back',
                        shortcut: 'Option+←',
                        disabled: !canBack,
                        onSelect: () => stepBy(-1),
                      },
                      {
                        label: 'Forward',
                        shortcut: 'Option+→',
                        disabled: !canForward,
                        onSelect: () => stepBy(1),
                      },
                    ],
                  },
                ],
              },
              {
                label: 'Help',
                items: [{ label: 'About Engine XP', onSelect: () => openApp('about') }],
              },
            ]}
          />
        }
        // Keeps focus in the window when a navigation removes the focused element (the
        // category, a menu item, a now-disabled toolbar button), so Option+←/→ keep working.
        place={page}
        // Option+←/→ = the Back and Forward buttons (#138); the Explorer leaves fields alone.
        onNavKey={(key) => {
          if (key === 'back') stepBy(-1);
          else if (key === 'forward') stepBy(1);
        }}
        toolbar={
          <Toolbar label="Standard Buttons">
            <ToolbarButton
              icon="nav-back"
              label="Back"
              showLabel
              tooltip="Back"
              disabled={!canBack}
              onClick={() => stepBy(-1)}
            />
            <ToolbarButton
              icon="nav-forward"
              label="Forward"
              tooltip="Forward"
              disabled={!canForward}
              onClick={() => stepBy(1)}
            />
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
            key={page}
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
              <TaskBox title="Appearance tasks">
                <button
                  type="button"
                  className="xp-plain explorer__task"
                  onClick={changeBackground}
                >
                  Change the desktop background
                </button>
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
              <li>
                {/* XP's Add or Remove Programs was a category that opened its window at once
                    (#196); Skills does the same. */}
                <button
                  type="button"
                  className="xp-plain cpanel__category"
                  onClick={() => openApp(SKILLS_APP)}
                >
                  <img src={iconUrl('skills', 32)} alt="" width={32} height={32} />
                  <span>Skills</span>
                </button>
              </li>
            </ul>
          </div>
        ) : (
          <div className="cpanel">
            <h2 className="cpanel__title">{TITLES.appearance}</h2>
            <IconsSetting
              id={`${windowId}-icons`}
              state={state}
              wallpaper={paperState}
              onPick={pick}
              onRemove={remove}
              onReset={reset}
              onChangeBackground={changeBackground}
            />
            <FontSetting id={`${windowId}-font`} font={font} />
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
      const folders = state.folders.length === 1 ? 'your folder' : 'your folders';
      return `Icons: ${found} of ${state.slots.length} from ${folders}`;
    }
  }
}

import { useCallback, useEffect, useReducer, useSyncExternalStore } from 'react';
import { APP_TITLE } from './config';
import { ownIcons } from './icons/ownIcons';
import { Boot } from './shell/Boot';
import { Desktop } from './shell/Desktop';
import { Goodbye } from './shell/Goodbye';
import { initialShell, shellReducer } from './shell/shellStore';
import { TooltipLayer } from './shell/TooltipLayer';
import { wallpaper } from './shell/wallpaper';
import { Welcome } from './shell/Welcome';

/** Boot, welcome, desktop and goodbye screens. The desktop puts its saved windows back (#82). */
export function App() {
  const [shell, dispatch] = useReducer(shellReducer, initialShell);
  const bootDone = useCallback(() => dispatch({ type: 'bootDone' }), []);
  const logIn = useCallback(() => dispatch({ type: 'logIn' }), []);
  const logOff = useCallback(() => dispatch({ type: 'logOff' }), []);
  const turnOff = useCallback(() => dispatch({ type: 'turnOff' }), []);
  const startAgain = useCallback(() => dispatch({ type: 'startAgain' }), []);
  const toggleStart = useCallback(() => dispatch({ type: 'toggleStart' }), []);
  const closeStart = useCallback(() => dispatch({ type: 'closeStart' }), []);

  // Own icon folder (#68): read the saved choice once. Subscribing here re-renders the whole
  // screen on a change, so every `iconUrl` call picks the new images up.
  useEffect(() => {
    void ownIcons.load();
  }, []);
  // Desktop background (#69): follows the own folder's wallpapers.
  useEffect(() => wallpaper.start(), []);
  const icons = useSyncExternalStore(ownIcons.subscribe, ownIcons.getState);

  return (
    <main className="desktop" data-icons={icons.status}>
      <h1 className="visually-hidden">{APP_TITLE}</h1>
      {shell.phase === 'boot' && <Boot onDone={bootDone} />}
      {shell.phase === 'welcome' && <Welcome onLogIn={logIn} onTurnOff={turnOff} />}
      {shell.phase === 'desktop' && (
        <Desktop
          startOpen={shell.startOpen}
          onToggleStart={toggleStart}
          onCloseStart={closeStart}
          onLogOff={logOff}
          onTurnOff={turnOff}
        />
      )}
      {shell.phase === 'goodbye' && <Goodbye onStartAgain={startAgain} />}
      {/* The one XP tooltip for every screen (#140). */}
      <TooltipLayer />
    </main>
  );
}

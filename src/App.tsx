import { useCallback, useReducer } from 'react';
import { APP_TITLE } from './config';
import { Boot } from './shell/Boot';
import { Desktop } from './shell/Desktop';
import { Goodbye } from './shell/Goodbye';
import { initialShell, shellReducer } from './shell/shellStore';
import { Welcome } from './shell/Welcome';

/** Boot, welcome, desktop and goodbye screens. Nothing is stored between visits. */
export function App() {
  const [shell, dispatch] = useReducer(shellReducer, initialShell);
  const bootDone = useCallback(() => dispatch({ type: 'bootDone' }), []);
  const logIn = useCallback(() => dispatch({ type: 'logIn' }), []);
  const logOff = useCallback(() => dispatch({ type: 'logOff' }), []);
  const turnOff = useCallback(() => dispatch({ type: 'turnOff' }), []);
  const startAgain = useCallback(() => dispatch({ type: 'startAgain' }), []);
  const toggleStart = useCallback(() => dispatch({ type: 'toggleStart' }), []);
  const closeStart = useCallback(() => dispatch({ type: 'closeStart' }), []);

  return (
    <main className="desktop">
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
    </main>
  );
}

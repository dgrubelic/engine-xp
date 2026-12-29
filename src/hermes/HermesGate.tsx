import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { hermes, HermesError, THIS_MAC } from './bridge';
import { useShowError } from './errorContext';

type State =
  | { phase: 'checking' }
  | { phase: 'ready' }
  /** `message` = the bridge's own text: where it looked, or the saved path that is gone. */
  | { phase: 'not_found'; message: string };

interface Probe {
  state: State;
  /** A Hermes failure other than not-found, for the error dialog. */
  error?: unknown;
}

/** Asks Hermes for its version; the bridge finds `hermes` first if it has no path yet. */
async function probe(connectionId: string): Promise<Probe> {
  try {
    await hermes.version(connectionId);
    return { state: { phase: 'ready' } };
  } catch (e) {
    if (e instanceof HermesError && e.failure.kind === 'not_found') {
      return { state: { phase: 'not_found', message: e.failure.message } };
    }
    // Hermes is there but answered with an error: show it as Hermes wrote it.
    return { state: { phase: 'ready' }, error: e };
  }
}

interface Props {
  children: ReactNode;
  /** v1 has one connection, "This Mac". */
  connectionId?: string;
}

/**
 * Shows its children once Hermes answers `hermes --version` on the connection, else the
 * "Hermes not found" first-run state: what Chats looks for, a path field and Try again.
 * The path goes to the connection list (saved as data, `set_hermes_path`); an empty field
 * means "find it again". Nothing in the user's Hermes is touched or repaired.
 */
export function HermesGate({ children, connectionId = THIS_MAC }: Props) {
  const showError = useShowError();
  const [state, setState] = useState<State>({ phase: 'checking' });
  const [path, setPath] = useState('');
  const [pathError, setPathError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fieldId = useId();
  const errorId = useId();

  const apply = useCallback(
    ({ state, error }: Probe) => {
      setState(state);
      if (error !== undefined) showError(error);
    },
    [showError],
  );

  useEffect(() => {
    let live = true;
    void probe(connectionId).then((result) => {
      if (live) apply(result);
    });
    return () => {
      live = false;
    };
  }, [connectionId, apply]);

  async function tryAgain(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setPathError(null);
    try {
      const entered = path.trim();
      await hermes.setHermesPath(connectionId, entered === '' ? null : entered);
    } catch (err) {
      setPathError(err instanceof Error ? err.message : String(err));
      setBusy(false);
      return;
    }
    apply(await probe(connectionId));
    setBusy(false);
  }

  if (state.phase === 'ready') return children;
  if (state.phase === 'checking') {
    return (
      <p className="hermes-gate__checking" role="status">
        Looking for Hermes…
      </p>
    );
  }
  return (
    <section className="hermes-gate" aria-labelledby={`${fieldId}-title`}>
      <h2 className="hermes-gate__title" id={`${fieldId}-title`}>
        Hermes not found
      </h2>
      <p>
        Chats is a window onto the Hermes Agent on this Mac and needs its <code>hermes</code>{' '}
        command.
      </p>
      <p className="hermes-gate__message">{state.message}</p>
      <form className="hermes-gate__form" onSubmit={(e) => void tryAgain(e)}>
        <label htmlFor={fieldId}>Path to hermes (leave empty to look again):</label>
        <input
          id={fieldId}
          type="text"
          value={path}
          placeholder="/Users/you/.local/bin/hermes"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          aria-invalid={pathError !== null}
          aria-describedby={pathError === null ? undefined : errorId}
          onChange={(e) => setPath(e.target.value)}
        />
        {pathError !== null && (
          <p className="hermes-gate__error" id={errorId} role="alert">
            {pathError}
          </p>
        )}
        <button type="submit" disabled={busy}>
          Try again
        </button>
      </form>
    </section>
  );
}

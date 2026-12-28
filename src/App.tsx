import { APP_TITLE } from './config';

/** Placeholder screen until the desktop shell lands (#3, #4). */
export function App() {
  return (
    <main className="placeholder">
      <section className="window placeholder__window" aria-labelledby="placeholder-title">
        <div className="title-bar">
          <h1 className="title-bar-text" id="placeholder-title">
            {APP_TITLE}
          </h1>
        </div>
        <div className="window-body">
          <p>The desktop is on its way.</p>
        </div>
      </section>
    </main>
  );
}

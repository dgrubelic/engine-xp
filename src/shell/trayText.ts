export type TrayState =
  | { status: 'checking' }
  /** `version` = first line of `hermes --version`, null when Hermes did not say. */
  | { status: 'found'; version: string | null }
  | { status: 'missing' };

/** "Hermes Agent v1.1.0 (…)" → "1.1.0"; any other first line as Hermes wrote it. */
export function shortVersion(line: string): string {
  return /\bv?(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)/.exec(line)?.[1] ?? line.trim();
}

/** Tray tooltip and accessible name: "Hermes 1.1.0 on this Mac". */
export function trayText(state: TrayState): string {
  switch (state.status) {
    case 'checking':
      return 'Looking for Hermes on this Mac…';
    case 'missing':
      return 'Hermes not found on this Mac';
    case 'found':
      return state.version
        ? `Hermes ${shortVersion(state.version)} on this Mac`
        : 'Hermes on this Mac';
  }
}

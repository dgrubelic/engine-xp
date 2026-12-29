import { createContext, useContext } from 'react';

export interface ShowErrorOptions {
  /** Dialog title; default "Hermes". A file error (macOS text, not Hermes's) passes a neutral
   * one: the file name or "Chats". */
  title?: string;
}

/** Shows a Hermes failure (any `HermesError`, or any other thrown value) in the XP error dialog. */
export type ShowError = (error: unknown, options?: ShowErrorOptions) => void;

export const ErrorDialogContext = createContext<ShowError | null>(null);

/**
 * The one way an app reports a failed Hermes call: `showError(e)` in the call's `catch`.
 * Needs `<ErrorDialogProvider>` above (the desktop has one).
 */
export function useShowError(): ShowError {
  const show = useContext(ErrorDialogContext);
  if (!show) throw new Error('useShowError must be used inside <ErrorDialogProvider>');
  return show;
}

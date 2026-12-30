import { HermesError, type HermesFailure } from './bridge';

/** What the error dialog shows for one failure. */
export interface ErrorText {
  /** One line of ours: which call failed and how. */
  summary: string;
  /** Hermes's own text, unchanged (stderr, raw output, its message). May be empty. */
  hermes: string;
}

/**
 * Turns a bridge failure into dialog text. Hermes's words are passed through verbatim: no
 * trimming, rewording or "helpful" hints of our own (we are a shell, not fixing Hermes).
 */
export function errorText(failure: HermesFailure): ErrorText {
  switch (failure.kind) {
    case 'exit':
      return {
        summary:
          failure.code === null
            ? `${failure.command} stopped before it finished.`
            : `${failure.command} failed (exit code ${failure.code}).`,
        // Hermes prints some errors on stdout, so fall back to it when stderr is empty.
        hermes: failure.stderr !== '' ? failure.stderr : failure.stdout,
      };
    case 'timeout':
      return {
        summary: `${failure.command} did not answer within ${failure.seconds} seconds.`,
        hermes: failure.stderr,
      };
    case 'parse':
      return {
        summary: "Chats could not read Hermes's answer.",
        hermes: [`${failure.command}: ${failure.message}`, '', failure.output].join('\n'),
      };
    case 'acp':
      return {
        summary: `${failure.command}: ${failure.message}`,
        hermes: failure.output,
      };
    case 'file':
      return { summary: `${failure.command} failed.`, hermes: failure.message };
    case 'unchanged':
      return { summary: `${failure.command}: ${failure.message}.`, hermes: failure.output };
    case 'spawn':
      return { summary: `${failure.command} could not be started.`, hermes: failure.message };
    case 'not_found':
    case 'no_desktop':
      return { summary: failure.message, hermes: '' };
  }
}

/** A message of ours for the XP error dialog that is not a failure of Hermes or a bug, e.g.
 * "Engine XP cannot find 'x'" for a typed address (#64). Shown as is. */
export class NoticeError extends Error {}

/** A report that is already dialog text, e.g. New Project's per-agent result (#61): Hermes's
 * words in `text.hermes`, our one line in `text.summary`. Shown as is. */
export class ReportError extends Error {
  readonly text: ErrorText;

  constructor(text: ErrorText) {
    super(text.summary);
    this.name = 'ReportError';
    this.text = text;
  }
}

/** Any thrown value as dialog text; errors that are not `HermesError`s (bugs of ours) are
 * shown too, never swallowed. */
export function toErrorText(error: unknown): ErrorText {
  if (error instanceof HermesError) return errorText(error.failure);
  if (error instanceof NoticeError) return { summary: error.message, hermes: '' };
  if (error instanceof ReportError) return error.text;
  return { summary: 'Something went wrong in Chats.', hermes: String(error) };
}

/** What "Copy text" puts on the clipboard: our line, then Hermes's text unchanged. */
export function copyText({ summary, hermes }: ErrorText): string {
  return hermes === '' ? summary : `${summary}\n\n${hermes}`;
}

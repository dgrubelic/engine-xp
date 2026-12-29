import { iconUrl } from '../icons';
import type { AppProps } from './types';

/** Placeholder chat window, one per chat (keyed by session id), opened from an agent window.
 * #23 builds the live chat here. */
export function ChatWindow({ params }: AppProps) {
  return (
    <div className="chat-window">
      <div className="agent-window__head">
        <img src={iconUrl('chat', 32)} alt="" width={32} height={32} />
        <p className="agent-window__name">{params.profile}</p>
      </div>
      <p className="chat-window__session">Chat {params.sessionId}</p>
      <p>The live chat comes here next.</p>
    </div>
  );
}

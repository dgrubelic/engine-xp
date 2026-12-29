import { iconUrl } from '../icons';
import type { AppProps } from './types';

/** Placeholder agent window, opened from a Chats contact. #22 fills it with the agent's chats. */
export function AgentWindow({ params }: AppProps) {
  return (
    <div className="agent-window">
      <div className="agent-window__head">
        <img src={iconUrl('agent', 32)} alt="" width={32} height={32} />
        <p className="agent-window__name">{params.profile}</p>
      </div>
      <p>This agent&rsquo;s chats will be listed here.</p>
    </div>
  );
}

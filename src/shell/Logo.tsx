import { APP_TITLE } from '../config';

/** Text logo in our own style ("Engine" + "XP"); no Microsoft logo or flag. */
export function Logo({ className = '' }: { className?: string }) {
  const [first, ...rest] = APP_TITLE.split(' ');
  return (
    <p className={`logo ${className}`}>
      <span className="logo__name">{first}</span>
      {rest.length > 0 && <span className="logo__mark"> {rest.join(' ')}</span>}
    </p>
  );
}

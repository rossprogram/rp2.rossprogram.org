import { useState } from 'react';
import { Link } from '@tanstack/react-router';

/**
 * One marketing-consent box.
 *
 * Someone already subscribed when the page loaded sees "You're subscribed"
 * and an Unsubscribe button instead of a box: a fresh, unticked box would
 * look like a question they had not answered, and leaving it unticked must
 * never silently cancel consent they gave before. Anyone else sees the box,
 * never preticked; ticking records consent at once, and unticking a box
 * they ticked on this page takes it back.
 */
export function ConsentToggle({
  text,
  subscribed,
  pending,
  disabled,
  onOptIn,
  onWithdraw,
  subscribedLabel,
  children,
}: {
  text: string;
  subscribed: boolean;
  pending: boolean;
  disabled?: boolean | undefined;
  onOptIn: () => void;
  onWithdraw: () => void;
  subscribedLabel?: string | undefined;
  /** Shown under the box, e.g. the under-16 note. */
  children?: React.ReactNode;
}) {
  // Fixed at first render: whether this visit started out subscribed.
  const [startedSubscribed] = useState(subscribed);

  if (startedSubscribed) {
    return (
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-ink">{subscribed
            ? (subscribedLabel ?? 'You’re subscribed to RP2 updates.')
            : 'You’ve unsubscribed from RP2 updates.'}</span>
        {subscribed ? (
          <button
            type="button"
            className="text-accent hover:underline text-sm"
            disabled={disabled || pending}
            onClick={onWithdraw}
          >
            Unsubscribe
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div>
      <label className="flex items-baseline gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={subscribed}
          disabled={disabled || pending}
          onChange={(e) => (e.target.checked ? onOptIn() : onWithdraw())}
          className="accent-accent shrink-0 translate-y-[2px]"
        />
        <span className="text-ink">
          {text}{' '}
          <Link to="/privacy" className="text-sm">
            Privacy policy
          </Link>
        </span>
      </label>
      {children}
    </div>
  );
}

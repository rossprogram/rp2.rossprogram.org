import { useNavigate } from '@tanstack/react-router';
import { formatLongDate, termByKey, type TermKey } from '@rp2/shared';
import { TermSummary } from './TermSummary';
import { useStartApplication } from './useApplication';


/**
 * Shown to anyone looking at an earlier term's application while a new round
 * is open: a fall student, a past applicant, or someone whose fall draft was
 * never finished. Starting is explicit — the server never makes a new-term
 * application just because a page was viewed.
 */
export function StartApplicationCard({ term }: { term: TermKey }) {
  const t = termByKey(term);
  const start = useStartApplication();
  const navigate = useNavigate();

  return (
    <div className="rule-t rule-b py-6 mb-10">
      <p className="smallcaps text-accent mb-2">{t.label} applications are open</p>
      <TermSummary term={term} compact />
      {t.applicationsClose ? (
        <p className="text-muted mb-5">Applications close {formatLongDate(t.applicationsClose)}.</p>
      ) : null}
      <button
        type="button"
        className="btn btn-primary"
        disabled={start.isPending}
        onClick={() =>
          start.mutate(undefined, { onSuccess: () => void navigate({ to: '/apply' }) })
        }
      >
        {start.isPending ? 'Starting…' : `Start your ${t.label} application →`}
      </button>
      {start.isError ? (
        <p className="text-sm text-error mt-3">
          Something went wrong starting your application. Please try again.
        </p>
      ) : null}
    </div>
  );
}

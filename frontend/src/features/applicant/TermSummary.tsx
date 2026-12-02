import {
  formatCents,
  formatTermDates,
  termByKey,
  termFormatSentence,
  termWeeks,
  type TermKey,
} from '@rp2/shared';

/**
 * The commitment and the cost, stated before anyone applies: dates, the
 * weekly format, and tuition. The spec asks for it on the application's
 * first page and again above Submit.
 */
export function TermSummary({ term, compact = false }: { term: TermKey; compact?: boolean }) {
  const t = termByKey(term);
  return (
    <div className={`border border-rule bg-white px-4 py-3 ${compact ? 'mb-4' : 'mb-8'}`}>
      <p className="smallcaps text-accent mb-2">{t.label} at a glance</p>
      <dl className="grid grid-cols-[6rem_1fr] gap-x-4 gap-y-1 text-sm m-0">
        <dt className="text-muted">Dates</dt>
        <dd className="m-0 text-ink">
          {formatTermDates(term)} ({termWeeks(term)} weeks)
        </dd>
        <dt className="text-muted">Each week</dt>
        <dd className="m-0 text-ink">{termFormatSentence(term).replace(/^Each week has /, '')}</dd>
        <dt className="text-muted">Tuition</dt>
        <dd className="m-0 text-ink">
          {formatCents(t.tuitionCents)}, with need-based aid up to a full scholarship
        </dd>
      </dl>
    </div>
  );
}

import type { Question } from '@rp2/shared';

type Props = {
  question: Question & { type: 'ranked' };
  value: unknown;
  disabled?: boolean | undefined;
  onSave: (value: unknown) => void;
  /** Course keys the applicant has already taken: shown, never rankable. */
  completed: readonly string[];
};

function parseValue(v: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((k): k is string => typeof k === 'string' && allowed.includes(k))
    .filter((k, i, arr) => arr.indexOf(k) === i);
}

const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

/**
 * Give each course you'd take a rank; leave out any you wouldn't.
 *
 * The stored value is still the ordered list it always was (first choice
 * first), so nothing downstream changes. Picking a rank moves the course to
 * that place and shifts the others, which is what makes "no two courses share
 * a rank" impossible to get wrong rather than something to validate.
 */
export function RankedList({ question, value, disabled, onSave, completed }: Props) {
  const rankable = question.options.filter((o) => !completed.includes(o.value));
  const ranked = parseValue(
    value,
    rankable.map((o) => o.value),
  );

  function setRank(key: string, rank: number | null) {
    const next = ranked.filter((k) => k !== key);
    if (rank !== null) next.splice(Math.min(rank - 1, next.length), 0, key);
    onSave(next);
  }

  return (
    <div className="mb-8">
      <div className="block text-ink leading-snug">
        {question.prompt}
        {question.required && <RequiredMark />}
      </div>
      {question.help && (
        <div className="block text-muted text-sm italic mt-1">{question.help}</div>
      )}

      <ul className="mt-4 space-y-2">
        {question.options.map((opt) => {
          const done = completed.includes(opt.value);
          const i = ranked.indexOf(opt.value);
          const rank = i === -1 ? null : i + 1;
          return (
            <li
              key={opt.value}
              className={
                'flex items-center gap-3 border px-3 py-2 ' +
                (done
                  ? 'border-dashed border-rule text-muted bg-transparent'
                  : rank !== null
                    ? 'border-accent bg-white'
                    : 'border-rule bg-white')
              }
            >
              <span className={'flex-1 ' + (done ? 'text-muted' : 'text-ink')}>{opt.label}</span>
              {done ? (
                <span className="text-sm italic">Already completed</span>
              ) : (
                <select
                  aria-label={`Rank for ${opt.label}`}
                  className="field-input w-auto py-1"
                  value={rank ?? ''}
                  disabled={disabled}
                  onChange={(e) => setRank(opt.value, e.target.value === '' ? null : Number(e.target.value))}
                >
                  <option value="">Not ranked</option>
                  {rankable.map((_, n) => (
                    <option key={n} value={n + 1}>
                      {ORDINALS[n] ?? `${n + 1}th`} choice
                    </option>
                  ))}
                </select>
              )}
            </li>
          );
        })}
      </ul>

      {ranked.length > 0 && (
        <p className="text-sm text-muted mt-3">
          Your order:{' '}
          {ranked
            .map((k) => question.options.find((o) => o.value === k)?.label ?? k)
            .join(' → ')}
        </p>
      )}
    </div>
  );
}

function RequiredMark() {
  return (
    <sup
      aria-hidden
      title="required"
      className="text-accent font-sans font-normal text-[0.7em] ml-1 tracking-normal cursor-help"
    >
      ∗
    </sup>
  );
}

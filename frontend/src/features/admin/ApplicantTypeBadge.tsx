import type { ApplicantType } from '@rp2/shared';

const LABELS: Record<ApplicantType, string> = {
  new: 'New applicant',
  returning_applicant: 'Returning applicant',
  returning_student: 'Returning student',
};

/** Which form this applicant saw. Set by the system, never by the applicant. */
export function ApplicantTypeBadge({ type }: { type: ApplicantType | null }) {
  if (!type) return null; // Fall 2026 rows predate classification.
  return (
    <span
      className={
        'inline-block smallcaps text-[0.7rem] px-2 py-0.5 border ' +
        (type === 'new'
          ? 'border-rule text-muted'
          : 'border-accent text-accent bg-accent-soft')
      }
    >
      {LABELS[type]}
    </span>
  );
}

export const APPLICANT_TYPE_LABELS = LABELS;

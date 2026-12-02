import {
  APPLICATION_TERM_KEY,
  applicationWindow,
  formatLongDate,
  termByKey,
  TERMS,
} from '@rp2/shared';

/**
 * One sentence for "why can't I apply right now?", shared by every page that
 * says it, so the reason never disagrees between pages.
 */
export function roundClosedSentence(): string {
  const t = termByKey(APPLICATION_TERM_KEY);
  if (applicationWindow() === 'closed') {
    return t.applicationsClose
      ? `Applications for ${t.label} closed on ${formatLongDate(t.applicationsClose)}.`
      : `Applications for ${t.label} have closed.`;
  }
  return `Applications for ${t.label} open soon.`;
}

/** "January 3": the day a term's classes begin, without the year. */
export function termStartDay(term: string): string {
  const t = TERMS.find((x) => x.key === term) ?? TERMS[0]!;
  return formatLongDate(t.start).replace(/, \d{4}$/, '');
}

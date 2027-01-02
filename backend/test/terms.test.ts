import { describe, it, expect } from 'vitest';
import {
  TERMS,
  TERM_KEYS,
  applicationWindow,
  formatTermDates,
  termFormatSentence,
  termWeeks,
  todayInProgramTimeZone,
  tuitionCentsFor,
} from '@rp2/shared';

describe('the term registry', () => {
  it('has a definition for every key, in order', () => {
    expect(TERMS.map((t) => t.key)).toEqual([...TERM_KEYS]);
  });

  it('charges $1,500 for fall and $2,250 for winter', () => {
    expect(tuitionCentsFor('fall-2026')).toBe(150_000);
    expect(tuitionCentsFor('winter-2027')).toBe(225_000);
  });

  it('runs ten weeks each, not counting the Thanksgiving break', () => {
    expect(termWeeks('fall-2026')).toBe(10);
    expect(termWeeks('winter-2027')).toBe(10);
  });
});

describe('the application window', () => {
  // 23:59 on Dec 27 in New York is already Dec 28 in UTC.
  const lastMinute = new Date('2026-12-28T04:59:00Z');
  const afterMidnight = new Date('2026-12-28T05:30:00Z');

  it('reads the deadline day in New York, not UTC', () => {
    expect(todayInProgramTimeZone(lastMinute)).toBe('2026-12-27');
    expect(todayInProgramTimeZone(afterMidnight)).toBe('2026-12-28');
  });

  it('closes itself after the deadline day, launched or not', () => {
    expect(applicationWindow(lastMinute)).not.toBe('closed');
    expect(applicationWindow(afterMidnight)).toBe('closed');
  });

  it('is open again on December 24, after the original Dec 14 deadline', () => {
    expect(applicationWindow(new Date('2026-12-24T17:00:00Z'))).toBe('open');
  });
});

describe('copy helpers', () => {
  it('formats term dates', () => {
    expect(formatTermDates('winter-2027')).toBe('January 3 – March 13, 2027');
    expect(formatTermDates('fall-2026')).toBe('September 27 – December 12, 2026');
  });

  it("describes each term's weekly format", () => {
    expect(termFormatSentence('winter-2027')).toBe(
      'Each week has one 2-hour problem session and one 2-hour office hours session. Every other week there’s also a 30-minute group oral quiz (5 in total).',
    );
    expect(termFormatSentence('fall-2026')).toBe(
      'Each week has one 90-minute problem session and one 90-minute office hours session.',
    );
  });
});

describe('term-aware emails', async () => {
  const { renderEnrolledEmail, renderSignatureReminderEmail } = await import(
    '../src/integrations/email/templates.js'
  );
  const enrolled = (term: string) =>
    renderEnrolledEmail({
      term,
      studentName: 'Ada',
      courseLabel: 'Point-Set Topology',
      section: null,
      cohort: null,
      problemSession: null,
      officeHours: null,
      portalUrl: 'https://example.test/status',
    }).text;

  it("states each term's own dates, and the break only where there is one", () => {
    expect(enrolled('fall-2026')).toContain(
      'ℝℙ² Fall 2026, September 27 through December 12, 2026, with a break for US Thanksgiving.',
    );
    expect(enrolled('winter-2027')).toContain('ℝℙ² Winter 2027, January 3 through March 13, 2027.');
    expect(enrolled('winter-2027')).not.toContain('Thanksgiving');
  });

  it('tells the family when their classes begin', () => {
    const mail = renderSignatureReminderEmail({
      term: 'winter-2027',
      studentName: 'Ada',
      recipientKind: 'guardian',
      ownOutstanding: ['Code of Conduct'],
      otherOutstanding: [],
      portalUrl: 'https://example.test/parent',
    });
    expect(mail.text.split('\n')[0]).toBe('Classes begin January 3 for Ada.');
  });
});

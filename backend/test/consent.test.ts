import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  MARKETING_WORDING,
  ageAt,
  guardianMarketingSubscribed,
  studentMarketingState,
  type ConsentEventLite,
} from '@rp2/shared';

/*
 * A consent record says "they agreed to student-v1". If student-v1's words
 * change, every existing record silently claims agreement to text nobody saw.
 * Changing wording means a NEW version, never an edited one.
 */
describe('marketing wording', () => {
  it('has not changed under an existing version', () => {
    const actual = Object.fromEntries(
      Object.entries(MARKETING_WORDING).map(([k, w]) => [
        k,
        [w.version, createHash('sha256').update(w.text).digest('hex').slice(0, 16)],
      ]),
    );
    expect(actual).toEqual({
      student: ['student-v1', '069a4c304983bd0b'],
      guardian: ['guardian-v1', 'f8c133111c114319'],
      guardianAuthorizesStudent: ['guardian-authorizes-student-v1', 'dc0a6065ea89dd6b'],
    });
  });
});

const T = (iso: string) => Math.floor(Date.parse(`${iso}T12:00:00Z`) / 1000);
const ev = (kind: ConsentEventLite['kind'], iso: string): ConsentEventLite => ({ kind, at: T(iso) });

describe('ageAt', () => {
  it('counts a birthday on the day', () => {
    expect(ageAt('2010-12-02', T('2026-12-01'))).toBe(15);
    expect(ageAt('2010-12-02', T('2026-12-02'))).toBe(16);
  });
});

describe('studentMarketingState', () => {
  const OVER_16 = '2009-01-01';
  const UNDER_16 = '2012-01-01';

  it('is not subscribed with no events, or after a withdrawal', () => {
    expect(studentMarketingState([], OVER_16)).toBe('not_subscribed');
    expect(
      studentMarketingState([ev('opt_in', '2026-12-01'), ev('withdraw', '2026-12-02')], OVER_16),
    ).toBe('not_subscribed');
  });

  it('takes a 16-year-old at their word', () => {
    expect(studentMarketingState([ev('opt_in', '2026-12-01')], OVER_16)).toBe('subscribed');
  });

  it("waits for a guardian when the student is under 16", () => {
    expect(studentMarketingState([ev('opt_in', '2026-12-01')], UNDER_16)).toBe('awaiting_guardian');
    expect(
      studentMarketingState(
        [ev('opt_in', '2026-12-01'), ev('guardian_authorized', '2026-12-03')],
        UNDER_16,
      ),
    ).toBe('subscribed');
  });

  it('treats an unknown date of birth as under 16', () => {
    expect(studentMarketingState([ev('opt_in', '2026-12-01')], null)).toBe('awaiting_guardian');
  });

  it('does not let an authorization carry over to a later opt-in', () => {
    const events = [
      ev('opt_in', '2026-12-01'),
      ev('guardian_authorized', '2026-12-02'),
      ev('withdraw', '2026-12-03'),
      ev('opt_in', '2026-12-04'),
    ];
    expect(studentMarketingState(events, UNDER_16)).toBe('awaiting_guardian');
  });

  it('judges age when the consent was given, not now', () => {
    // Opted in at 15 without a guardian; turning 16 does not validate it.
    // Born mid-2010: 15 when they ticked in Dec 2025, 16 by now.
    expect(studentMarketingState([ev('opt_in', '2025-12-01')], '2010-06-01')).toBe('awaiting_guardian');
  });
});

describe('guardianMarketingSubscribed', () => {
  it('follows the latest opt-in or withdrawal', () => {
    expect(guardianMarketingSubscribed([])).toBe(false);
    expect(guardianMarketingSubscribed([ev('opt_in', '2026-12-01')])).toBe(true);
    expect(
      guardianMarketingSubscribed([ev('opt_in', '2026-12-01'), ev('withdraw', '2026-12-02')]),
    ).toBe(false);
  });
});

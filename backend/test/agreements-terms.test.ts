import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { agreementCanonicalText, agreementFor, agreementsFor, type AgreementDocument } from '@rp2/shared';

const hash = (d: AgreementDocument) =>
  createHash('sha256').update(agreementCanonicalText(d), 'utf8').digest('hex');

/*
 * Fall 2026 signatures stored these digests. If fall's documents hashed any
 * differently, every fall signature would show as signed against text that
 * has since changed.
 */
const FALL_2026 = {
  code_of_conduct: ['2026-09-21', 'b1e88e33126202dba6f3cce850b37e213cdabe701e1a66bed9e70dde61c1de9a'],
  participation_agreement: ['2026-09-04', '2808753d4e2f4753e6c9ab243ee58032bcd5081780ca81e96f328cc48e58c919'],
};

describe('agreements per term', () => {
  it('leaves the Fall 2026 documents exactly as they were signed', () => {
    for (const d of agreementsFor('fall-2026')) {
      expect([d.version, hash(d)]).toEqual(FALL_2026[d.key]);
    }
  });

  it('gives Winter 2027 the same Code of Conduct', () => {
    expect(agreementFor('winter-2027', 'code_of_conduct')).toBe(agreementFor('fall-2026', 'code_of_conduct'));
  });

  it("gives Winter 2027 a new participation agreement that differs only in the term's dates", () => {
    const fall = agreementFor('fall-2026', 'participation_agreement')!;
    const winter = agreementFor('winter-2027', 'participation_agreement')!;
    expect(winter.version).not.toBe(fall.version);
    expect(hash(winter)).not.toBe(hash(fall));
    expect(agreementCanonicalText(winter)).toBe(
      agreementCanonicalText(fall).replace(
        'running September 27 through December 12, 2026.',
        'running January 3 through March 13, 2027.',
      ),
    );
  });
});

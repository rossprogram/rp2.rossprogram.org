import { describe, it, expect } from 'vitest';
import type { ApplicationStatus } from '@rp2/shared';
import { classifyApplicant, type PriorApplication } from '../src/services/applicant-type.js';

function prior(status: ApplicationStatus, over: Partial<PriorApplication> = {}): PriorApplication {
  return { id: `app-${status}`, term: 'fall-2026', status, courseKey: null, ...over };
}

describe('classifyApplicant', () => {
  it('treats someone with no history as new', () => {
    expect(classifyApplicant([])).toEqual({
      applicantType: 'new',
      previousApplicationIds: [],
      previousCoursesCompleted: [],
    });
  });

  it.each<ApplicationStatus>(['draft', 'awaiting_guardian'])(
    'treats an unfinished (%s) application as never having applied',
    (status) => {
      const h = classifyApplicant([prior(status)]);
      expect(h.applicantType).toBe('new');
      expect(h.previousApplicationIds).toEqual([]);
    },
  );

  it.each<ApplicationStatus>([
    'submitted',
    'under_review',
    'waitlisted',
    'rejected',
    'declined',
    'withdrawn',
    'accepted',
    'awaiting_payment',
  ])('treats a submitted application that did not enroll (%s) as a returning applicant', (status) => {
    const h = classifyApplicant([prior(status)]);
    expect(h.applicantType).toBe('returning_applicant');
    expect(h.previousApplicationIds).toEqual([`app-${status}`]);
    expect(h.previousCoursesCompleted).toEqual([]);
  });

  it('treats anyone who enrolled, including in a course still running, as a returning student', () => {
    const h = classifyApplicant([prior('enrolled', { courseKey: 'cgt' })]);
    expect(h.applicantType).toBe('returning_student');
    expect(h.previousCoursesCompleted).toEqual([{ courseKey: 'cgt', term: 'fall-2026' }]);
  });

  it('lets an enrollment in any earlier term win over a later rejection', () => {
    const h = classifyApplicant([
      prior('rejected', { id: 'w', term: 'winter-2027' }),
      prior('enrolled', { id: 'f', term: 'fall-2026', courseKey: 'topology' }),
    ]);
    expect(h.applicantType).toBe('returning_student');
    // Oldest term first, whatever order they arrived in.
    expect(h.previousApplicationIds).toEqual(['f', 'w']);
  });

  it('records course keys, not section labels', () => {
    const h = classifyApplicant([prior('enrolled', { courseKey: 'quadratic' })]);
    expect(h.previousCoursesCompleted[0]!.courseKey).toBe('quadratic');
  });
});

import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  ESSAY_CHOICES_KEY,
  QUESTIONS,
  availabilityHours,
  hasContinuousBlock,
  isAnswered,
  missingRequired,
  questionByKey,
  questionsFor,
  type FormContext,
} from '@rp2/shared';

/*
 * "Keep my previous answer" is offered only for an answer given to the same
 * prompt version, so a prompt edited without bumping its version would let
 * someone keep an answer to a question they were never asked.
 *
 * If this fails because you changed a prompt: bump that question's
 * `reusable.promptVersion` in shared/src/questions.ts and update the line
 * here. Every earlier answer then stops being keepable, which is the point.
 */
const PINNED: Record<string, [number, string]> = {
  about_yourself: [1, '475e0090fc9d17a0'],
  math_stuck_story: [1, '073cdc940e198154'],
  idea_shift: [1, 'e3ed51a07417724e'],
  when_lost: [1, '66c971f67470ab4a'],
  collaboration: [1, 'b9dd794ba0e99261'],
  participation_style_explanation: [1, '392e47a91d8ce801'],
};

describe('reusable essay prompts', () => {
  it('match their pinned version', () => {
    const actual = Object.fromEntries(
      QUESTIONS.filter((q) => q.reusable).map((q) => [
        q.key,
        [q.reusable!.promptVersion, createHash('sha256').update(q.prompt).digest('hex').slice(0, 16)],
      ]),
    );
    expect(actual).toEqual(PINNED);
  });

  it('never include "why this course", which depends on choices made fresh each term', () => {
    expect(questionByKey('first_choice_reason')!.reusable).toBeUndefined();
  });
});

describe('questionsFor', () => {
  const keys = (t: Parameters<typeof questionsFor>[0]) => questionsFor(t).map((q) => q.key);

  it('gives new applicants and Fall 2026 rows the standard form', () => {
    for (const t of ['new', null] as const) {
      expect(keys(t)).not.toContain('reflection_1');
      expect(keys(t)).not.toContain('whats_changed');
      expect(keys(t)).not.toContain('confirm_details');
    }
  });

  it('adds reflections for returning students, on top of every standard question', () => {
    const k = keys('returning_student');
    expect(k).toEqual(expect.arrayContaining(['reflection_1', 'reflection_2', 'program_feedback']));
    expect(k).toEqual(expect.arrayContaining(keys('new')));
    expect(k).not.toContain('whats_changed');
  });

  it("adds 'what has changed' for returning applicants", () => {
    const k = keys('returning_applicant');
    expect(k).toContain('whats_changed');
    expect(k).not.toContain('reflection_1');
  });
});

function ctx(over: Partial<FormContext> = {}): FormContext {
  return {
    applicantType: 'returning_student',
    completedCourses: [],
    previousAnswers: {},
    fileKinds: new Set(),
    ...over,
  };
}

describe('isAnswered', () => {
  const essay = questionByKey('math_stuck_story')!;
  const offered = ctx({
    previousAnswers: { math_stuck_story: { text: 'old', applicationId: 'F', term: 'fall-2026' } },
  });

  it('requires a choice when a keepable answer exists, even if text is present', () => {
    expect(isAnswered(essay, { math_stuck_story: 'text' }, offered)).toBe(false);
  });

  it('accepts "keep" without further writing', () => {
    const r = {
      math_stuck_story: 'old',
      [ESSAY_CHOICES_KEY]: { math_stuck_story: { mode: 'keep', sourceApplicationId: 'F', promptVersion: 1 } },
    };
    expect(isAnswered(essay, r, offered)).toBe(true);
  });

  it('does not accept "write a new answer" with nothing written', () => {
    const r = {
      math_stuck_story: '  ',
      [ESSAY_CHOICES_KEY]: { math_stuck_story: { mode: 'new', sourceApplicationId: null, promptVersion: 1 } },
    };
    expect(isAnswered(essay, r, offered)).toBe(false);
  });

  it('treats an essay with nothing to keep like any other text box', () => {
    expect(isAnswered(essay, { math_stuck_story: 'text' }, ctx())).toBe(true);
  });

  it('needs the confirmation box actually ticked', () => {
    const q = questionByKey('confirm_details')!;
    expect(isAnswered(q, { confirm_details: false }, ctx())).toBe(false);
    expect(isAnswered(q, { confirm_details: true }, ctx())).toBe(true);
  });

  it('does not count a completed course as a ranking', () => {
    const q = questionByKey('course_preferences')!;
    expect(isAnswered(q, { course_preferences: ['cgt'] }, ctx({ completedCourses: ['cgt'] }))).toBe(false);
    expect(isAnswered(q, { course_preferences: ['cgt', 'ggt'] }, ctx({ completedCourses: ['cgt'] }))).toBe(true);
  });

  it('needs a transcript on this application', () => {
    const q = questionByKey('transcript')!;
    expect(isAnswered(q, {}, ctx())).toBe(false);
    expect(isAnswered(q, {}, ctx({ fileKinds: new Set(['transcript']) }))).toBe(true);
  });
});

describe('missingRequired', () => {
  it('lists the returning-student-only requirements', () => {
    const missing = missingRequired({}, ctx()).map((q) => q.key);
    expect(missing).toEqual(
      expect.arrayContaining(['confirm_details', 'confirm_guardian', 'reflection_1', 'reflection_2']),
    );
    expect(missing).not.toContain('program_feedback');
  });
});

describe('availability', () => {
  const slot = (weekday: number, from: number, to: number) => ({
    weekday,
    startMin: from * 60,
    endMin: to * 60,
  });

  it('counts hours per week, overlapping ranges once', () => {
    expect(availabilityHours([slot(0, 9, 11), slot(0, 10, 12), slot(3, 18, 19.5)])).toBe(4.5);
    expect(availabilityHours([])).toBe(0);
  });

  it('finds a continuous two-hour block, including one split across adjacent ranges', () => {
    expect(hasContinuousBlock([slot(0, 9, 10.5), slot(1, 9, 10.5)], 120)).toBe(false);
    expect(hasContinuousBlock([slot(0, 9, 10), slot(0, 10, 11)], 120)).toBe(true);
    expect(hasContinuousBlock([slot(2, 18, 20)], 120)).toBe(true);
  });

  it('ignores garbage', () => {
    expect(availabilityHours('nope')).toBe(0);
    expect(availabilityHours([{ weekday: 0, startMin: 600, endMin: 500 }])).toBe(0);
  });
});

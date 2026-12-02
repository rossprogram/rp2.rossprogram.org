/*
 * When is an application complete?
 *
 * One answer, shared by the form (section progress, the Submit button) and the
 * server (which refuses an incomplete submit). Before Winter 2027 only the
 * browser decided, which was fine while every applicant saw the same form;
 * with three paths, keep-or-rewrite essays and locked courses, the rules are
 * too easy to get subtly different in two places.
 */

import type { ApplicantType } from './application.js';
import { questionsFor, type Question } from './questions.js';

/**
 * Response key holding, per reusable essay, what the applicant chose.
 * Written only by the server: a PATCH to an essay records 'new', and the keep
 * endpoint records 'keep' after copying the old text across itself.
 */
export const ESSAY_CHOICES_KEY = 'essay_choices';

export type EssayChoice = {
  mode: 'keep' | 'new';
  /** The earlier application a kept answer was copied from. */
  sourceApplicationId: string | null;
  /** The question's promptVersion when the choice was made. */
  promptVersion: number;
};

export type EssayChoices = Record<string, EssayChoice>;

/** An earlier answer the applicant may keep. */
export type PreviousAnswer = {
  text: string;
  applicationId: string;
  term: string;
};

export type FormContext = {
  applicantType: ApplicantType | null;
  /** Course keys the applicant has already taken; they cannot be ranked. */
  completedCourses: readonly string[];
  /** Essays with a keepable earlier answer, keyed by question. */
  previousAnswers: Readonly<Record<string, PreviousAnswer>>;
  /** File kinds uploaded to THIS application. */
  fileKinds: ReadonlySet<string>;
};

export function hasValue(v: unknown): boolean {
  if (v === undefined || v === null) return false;
  if (typeof v === 'string') return v.trim().length > 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return true;
}

export function readEssayChoices(responses: Record<string, unknown>): EssayChoices {
  const raw = responses[ESSAY_CHOICES_KEY];
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as EssayChoices) : {};
}

/** Whether `q` counts as answered. Optional questions are judged the same way. */
export function isAnswered(
  q: Question,
  responses: Record<string, unknown>,
  ctx: FormContext,
): boolean {
  const v = responses[q.key];
  switch (q.type) {
    case 'file_upload':
      return ctx.fileKinds.has(q.kind);
    case 'confirm':
      return v === true;
    case 'ranked': {
      // A completed course left over in the list (it should never get there)
      // does not count towards having ranked something.
      if (!Array.isArray(v)) return false;
      return v.some((k) => typeof k === 'string' && !ctx.completedCourses.includes(k));
    }
    default:
      break;
  }
  if (q.reusable && ctx.previousAnswers[q.key]) {
    // Offered a choice: it must be made. Neither option is preselected, and
    // "write a new answer" with nothing written is not an answer.
    const choice = readEssayChoices(responses)[q.key];
    if (!choice) return false;
    if (choice.mode === 'keep') return true;
  }
  return hasValue(v);
}

/** Required questions on this path that are not yet answered, in form order. */
export function missingRequired(
  responses: Record<string, unknown>,
  ctx: FormContext,
): Question[] {
  return questionsFor(ctx.applicantType).filter((q) => q.required && !isAnswered(q, responses, ctx));
}

/* -------- availability -------- */

export type AvailabilitySlot = { weekday: number; startMin: number; endMin: number };

export function parseAvailability(v: unknown): AvailabilitySlot[] {
  if (!Array.isArray(v)) return [];
  return v.filter(
    (r): r is AvailabilitySlot =>
      !!r &&
      typeof r === 'object' &&
      Number.isInteger((r as AvailabilitySlot).weekday) &&
      Number.isInteger((r as AvailabilitySlot).startMin) &&
      Number.isInteger((r as AvailabilitySlot).endMin) &&
      (r as AvailabilitySlot).startMin < (r as AvailabilitySlot).endMin,
  );
}

/** Total weekly hours, counting overlapping ranges once. */
export function availabilityHours(v: unknown): number {
  const byDay = new Map<number, Set<number>>();
  for (const r of parseAvailability(v)) {
    const day = byDay.get(r.weekday) ?? new Set<number>();
    // Minute-resolution set is plenty: at most 7 x 1440 entries.
    for (let m = r.startMin; m < r.endMin; m++) day.add(m);
    byDay.set(r.weekday, day);
  }
  let minutes = 0;
  for (const day of byDay.values()) minutes += day.size;
  return minutes / 60;
}

/** Whether any selected time is a continuous block of at least `minutes`. */
export function hasContinuousBlock(v: unknown, minutes: number): boolean {
  const byDay = new Map<number, AvailabilitySlot[]>();
  for (const r of parseAvailability(v)) {
    byDay.set(r.weekday, [...(byDay.get(r.weekday) ?? []), r]);
  }
  for (const ranges of byDay.values()) {
    ranges.sort((a, b) => a.startMin - b.startMin);
    let start = ranges[0]!.startMin;
    let end = ranges[0]!.endMin;
    for (const r of ranges.slice(1)) {
      if (r.startMin <= end) {
        end = Math.max(end, r.endMin);
      } else {
        if (end - start >= minutes) return true;
        start = r.startMin;
        end = r.endMin;
      }
    }
    if (end - start >= minutes) return true;
  }
  return false;
}

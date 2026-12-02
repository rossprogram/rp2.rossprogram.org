/*
 * Keep-or-rewrite essays for returning applicants and students.
 *
 * Each reusable essay (questions.ts, `reusable`) can be kept from the
 * applicant's most recent earlier answer, but only an answer given to the
 * same prompt version: if a prompt has changed, the essay is written fresh.
 *
 * Keeping is done here, not by the browser: the server copies the old text
 * itself and records where it came from, so "Reused" on the review screen is
 * a fact about our records, not a claim the client made.
 */

import { and, eq, inArray } from 'drizzle-orm';
import {
  ESSAY_CHOICES_KEY,
  questionByKey,
  questionsFor,
  readEssayChoices,
  type EssayChoice,
  type EssayChoices,
  type PreviousAnswer,
} from '@rp2/shared';
import { db } from '../db/client.js';
import { application, applicationResponse } from '../db/schema.js';
import type { ApplicationRow } from '../db/queries/applications.js';

function parse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function previousIds(app: Pick<ApplicationRow, 'previousApplicationIds'>): string[] {
  if (!app.previousApplicationIds) return [];
  const v = parse(app.previousApplicationIds);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * For each reusable essay on this applicant's path, the most recent earlier
 * answer given to the current prompt version — the answers "Keep" may offer.
 */
export function keepableAnswers(
  app: Pick<ApplicationRow, 'applicantType' | 'previousApplicationIds'>,
): Record<string, PreviousAnswer> {
  if (app.applicantType === null || app.applicantType === 'new') return {};
  const ids = previousIds(app);
  if (ids.length === 0) return {};
  const reusable = questionsFor(app.applicantType).filter((q) => q.reusable);
  if (reusable.length === 0) return {};

  const terms = new Map(
    db
      .select({ id: application.id, term: application.term })
      .from(application)
      .where(inArray(application.id, ids))
      .all()
      .map((r) => [r.id, r.term]),
  );
  const rows = db
    .select({
      applicationId: applicationResponse.applicationId,
      questionKey: applicationResponse.questionKey,
      value: applicationResponse.value,
    })
    .from(applicationResponse)
    .where(
      and(
        inArray(applicationResponse.applicationId, ids),
        inArray(applicationResponse.questionKey, [...reusable.map((q) => q.key), ESSAY_CHOICES_KEY]),
      ),
    )
    .all();
  const byApp = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const m = byApp.get(r.applicationId) ?? {};
    m[r.questionKey] = parse(r.value);
    byApp.set(r.applicationId, m);
  }

  const out: Record<string, PreviousAnswer> = {};
  for (const q of reusable) {
    // Newest earlier application first.
    for (const id of [...ids].reverse()) {
      const answers = byApp.get(id) ?? {};
      const text = answers[q.key];
      if (typeof text !== 'string' || text.trim() === '') continue;
      // Answers predating essay_choices (all of Fall 2026) were given to
      // version 1 of every prompt.
      const version = readEssayChoices(answers)[q.key]?.promptVersion ?? 1;
      if (version !== q.reusable!.promptVersion) continue;
      out[q.key] = { text, applicationId: id, term: terms.get(id) ?? '' };
      break;
    }
  }
  return out;
}

function readChoices(applicationId: string): EssayChoices {
  const row = db
    .select({ value: applicationResponse.value })
    .from(applicationResponse)
    .where(
      and(
        eq(applicationResponse.applicationId, applicationId),
        eq(applicationResponse.questionKey, ESSAY_CHOICES_KEY),
      ),
    )
    .get();
  return row ? readEssayChoices({ [ESSAY_CHOICES_KEY]: parse(row.value) }) : {};
}

function writeResponse(applicationId: string, key: string, value: unknown, now: number): void {
  const serialized = JSON.stringify(value ?? null);
  db.insert(applicationResponse)
    .values({ applicationId, questionKey: key, value: serialized, updatedAt: now })
    .onConflictDoUpdate({
      target: [applicationResponse.applicationId, applicationResponse.questionKey],
      set: { value: serialized, updatedAt: now },
    })
    .run();
}

/**
 * Record choices for essays written in this save. Call inside the save's
 * transaction with the keys being written: any reusable essay among them is
 * now the applicant's own words, whatever was there before.
 */
export function recordWrittenEssays(applicationId: string, keys: readonly string[], now: number): void {
  const written = keys.filter((k) => questionByKey(k)?.reusable);
  if (written.length === 0) return;
  const choices = readChoices(applicationId);
  for (const k of written) {
    choices[k] = {
      mode: 'new',
      sourceApplicationId: null,
      promptVersion: questionByKey(k)!.reusable!.promptVersion,
    };
  }
  writeResponse(applicationId, ESSAY_CHOICES_KEY, choices, now);
}

export class EssayNotKeepable extends Error {
  constructor(public key: string) {
    super(`no keepable earlier answer for ${key}`);
  }
}

/** Keep the earlier answer to `key`: copy its text and record its source. */
export function keepEssay(app: ApplicationRow, key: string, now: number): EssayChoice {
  const previous = keepableAnswers(app)[key];
  if (!previous) throw new EssayNotKeepable(key);
  const choice: EssayChoice = {
    mode: 'keep',
    sourceApplicationId: previous.applicationId,
    promptVersion: questionByKey(key)!.reusable!.promptVersion,
  };
  db.transaction(() => {
    writeResponse(app.id, key, previous.text, now);
    const choices = readChoices(app.id);
    choices[key] = choice;
    writeResponse(app.id, ESSAY_CHOICES_KEY, choices, now);
    db.update(application).set({ updatedAt: now }).where(eq(application.id, app.id)).run();
  });
  return choice;
}

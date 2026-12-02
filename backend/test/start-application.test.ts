/*
 * Starting a Winter 2027 application, with applications open.
 *
 * applicationsOpen() is false until the round is launched, so it is
 * mocked here: what is under test is what happens once it is true.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { eq } from 'drizzle-orm';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';
process.env.PAYMENTS_ENABLED = 'false';

const sentEmails: { to: string; subject: string }[] = [];
vi.mock('../src/integrations/email/ses.js', () => ({
  sendEmail: vi.fn(async (p: { to: string; subject: string }) => {
    sentEmails.push({ to: p.to, subject: p.subject });
  }),
}));
const deletedObjects: string[] = [];
vi.mock('../src/integrations/storage/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/integrations/storage/index.js')>()),
  deleteObject: vi.fn(async (key: string) => {
    deletedObjects.push(key);
  }),
}));
vi.mock('@rp2/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@rp2/shared')>()),
  applicationsOpen: () => true,
}));

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { build } = await import('../src/server.js');
const { authorizeOfferActor } = await import('../src/services/offers.js');
const { inviteApplicant } = await import('../src/services/guardian.js');
const { startApplication } = await import('../src/services/applications.js');
const { deleteFile } = await import('../src/services/uploads.js');

type App = Awaited<ReturnType<typeof build>>;
let app: App;
const now = () => Math.floor(Date.now() / 1000);

function login(userId: string): string {
  const sid = nanoid();
  db.insert(schema.session).values({ id: sid, userId, createdAt: now(), expiresAt: now() + 3600 }).run();
  return app.signCookie(sid);
}

function call(userId: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  return app.inject({
    method,
    url,
    headers: { cookie: `rp2_sid=${login(userId)}` },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

function answer(applicationId: string, key: string, value: unknown) {
  db.insert(schema.applicationResponse)
    .values({ applicationId, questionKey: key, value: JSON.stringify(value), updatedAt: now() })
    .run();
}

/** A student with a fall application in `status`, a fully answered form, and a linked guardian. */
function seed(status: 'enrolled' | 'rejected' | 'draft' | 'awaiting_guardian') {
  const studentId = nanoid();
  const guardianId = nanoid();
  const fallId = nanoid();
  db.insert(schema.user)
    .values([
      { id: studentId, email: 'student@example.com', dob: '2010-05-01', createdAt: now() },
      { id: guardianId, email: 'parent@example.com', createdAt: now() },
    ])
    .run();
  db.insert(schema.userRole)
    .values([
      { userId: studentId, role: 'applicant', grantedAt: now() },
      { userId: guardianId, role: 'guardian', grantedAt: now() },
    ])
    .run();
  db.insert(schema.guardianLink)
    .values({
      id: nanoid(),
      applicantUserId: studentId,
      guardianUserId: guardianId,
      relationship: 'parent',
      createdAt: now(),
      acceptedAt: now(),
    })
    .run();
  db.insert(schema.application)
    .values({
      id: fallId,
      applicantUserId: studentId, guardianUserId: guardianId,
      status,
      submittedAt: status === 'draft' ? null : now(),
    })
    .run();
  if (status === 'enrolled') {
    db.insert(schema.offer)
      .values({ id: nanoid(), applicationId: fallId, courseKey: 'cgt', section: 'CGT-2', response: 'accepted', notifiedAt: now() })
      .run();
  }
  answer(fallId, 'student_legal_name', 'Ada Lovelace');
  answer(fallId, 'student_grade_level', '10');
  answer(fallId, 'student_school', 'Analytical High');
  answer(fallId, 'student_timezone', 'Europe/London');
  answer(fallId, 'guardian_name', 'Anne Byron');
  answer(fallId, 'guardian_email', 'parent@example.com');
  answer(fallId, 'past_math_experiences', 'Notes on the Engine');
  answer(fallId, 'math_stuck_story', 'An essay');
  answer(fallId, 'course_preferences', ['cgt', 'topology']);
  answer(fallId, 'availability', [{ weekday: 0, startMin: 600, endMin: 720 }]);
  answer(fallId, 'aid_level', 'partial');
  return { studentId, guardianId, fallId };
}

beforeAll(async () => {
  runMigrations();
  app = await build();
  await app.ready();
});

beforeEach(() => {
  sentEmails.length = 0;
  // First: consent events deliberately block deleting the user who gave them.
  db.delete(schema.marketingConsentEvent).run();
  db.delete(schema.offer).run();
  db.delete(schema.applicationResponse).run();
  db.delete(schema.application).run();
  db.delete(schema.applicantProfile).run();
  db.delete(schema.guardianLink).run();
  db.delete(schema.magicLinkToken).run();
  db.delete(schema.session).run();
  db.delete(schema.userRole).run();
  db.delete(schema.user).run();
});

describe('a fall student viewing their portal', () => {
  it('is offered a winter application rather than given one', async () => {
    const s = seed('enrolled');
    const res = await call(s.studentId, 'GET', '/api/application/me');
    expect(res.json()).toMatchObject({
      id: s.fallId,
      canStartApplication: true,
      applicationTerm: 'winter-2027',
    });
  });
});

describe('starting a winter application', () => {
  it('classifies a fall student as returning_student, with their course', async () => {
    const s = seed('enrolled');
    const res = await call(s.studentId, 'POST', '/api/application/me/start');
    expect(res.statusCode).toBe(200);
    const view = res.json();
    expect(view).toMatchObject({
      term: 'winter-2027',
      status: 'draft',
      applicantType: 'returning_student',
      previousCoursesCompleted: [{ courseKey: 'cgt', term: 'fall-2026' }],
      canStartApplication: false,
    });
    const row = db.select().from(schema.application).where(eq(schema.application.id, view.id)).get()!;
    expect(JSON.parse(row.previousApplicationIds!)).toEqual([s.fallId]);
  });

  it('classifies a rejected fall applicant as returning_applicant', async () => {
    const s = seed('rejected');
    const res = await call(s.studentId, 'POST', '/api/application/me/start');
    expect(res.json()).toMatchObject({ applicantType: 'returning_applicant', previousCoursesCompleted: [] });
  });

  it.each(['draft', 'awaiting_guardian'] as const)(
    'treats a fall applicant who never finished (%s) as new, with nothing prefilled',
    async (status) => {
      const s = seed(status);
      const res = await call(s.studentId, 'POST', '/api/application/me/start');
      expect(res.json().applicantType).toBe('new');
      // Not even the guardian: they name one afresh, like any new applicant.
      expect(res.json().responses).toEqual({});
      expect(res.json().guardian.hasLink).toBe(false);
    },
  );

  it('prefills details and activities, but not courses, availability, essays or aid', async () => {
    const s = seed('rejected');
    const { responses } = (await call(s.studentId, 'POST', '/api/application/me/start')).json();
    expect(responses).toMatchObject({
      student_legal_name: 'Ada Lovelace',
      student_grade_level: '10', // same school year: not bumped
      student_school: 'Analytical High',
      student_timezone: 'Europe/London',
      guardian_name: 'Anne Byron',
      guardian_email: 'parent@example.com',
      past_math_experiences: 'Notes on the Engine',
    });
    for (const key of ['course_preferences', 'availability', 'math_stuck_story', 'aid_level']) {
      expect(responses).not.toHaveProperty(key);
    }
  });

  it('does not touch the fall application', async () => {
    const s = seed('enrolled');
    await call(s.studentId, 'POST', '/api/application/me/start');
    const fall = db.select().from(schema.application).where(eq(schema.application.id, s.fallId)).get()!;
    expect(fall.status).toBe('enrolled');
    expect(fall.term).toBe('fall-2026');
  });

  it('emails the already-linked guardian, since saving their email again would not', async () => {
    const s = seed('enrolled');
    await call(s.studentId, 'POST', '/api/application/me/start');
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]).toMatchObject({ to: 'parent@example.com' });
    expect(sentEmails[0]!.subject).toContain('Ada Lovelace');
  });

  it('is idempotent: a second start returns the same application and sends nothing more', async () => {
    const s = seed('enrolled');
    const a = (await call(s.studentId, 'POST', '/api/application/me/start')).json();
    const b = (await call(s.studentId, 'POST', '/api/application/me/start')).json();
    expect(b.id).toBe(a.id);
    expect(sentEmails).toHaveLength(1);
    expect(db.select().from(schema.application).all()).toHaveLength(2);
  });

  it('lets the winter draft be edited while the fall application stays locked', async () => {
    const s = seed('enrolled');
    await call(s.studentId, 'POST', '/api/application/me/start');
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { student_school: 'New School' },
    });
    expect(res.statusCode).toBe(200);
    const fallSchool = db
      .select()
      .from(schema.applicationResponse)
      .where(eq(schema.applicationResponse.applicationId, s.fallId))
      .all()
      .find((r) => r.questionKey === 'student_school');
    expect(JSON.parse(fallSchool!.value)).toBe('Analytical High');
  });
});

describe('naming a different guardian for the new term', () => {
  /** A fall student whose winter application has been started (guardian A carried over). */
  async function started() {
    const s = seed('enrolled');
    // The service, not the route: the route's rate limit is shared across
    // this whole file's requests.
    const winter = await startApplication(s.studentId);
    sentEmails.length = 0;
    return { ...s, winterId: winter.id };
  }

  function guardianOf(appId: string) {
    return db.select().from(schema.application).where(eq(schema.application.id, appId)).get()!
      .guardianUserId;
  }

  function userByEmail(email: string) {
    return db.select().from(schema.user).where(eq(schema.user.email, email)).get()!;
  }

  it('carries the fall guardian onto the winter application', async () => {
    const s = await started();
    expect(guardianOf(s.winterId)).toBe(s.guardianId);
  });

  it('lets the student switch, for the winter application only', async () => {
    const s = await started();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com', guardian_name: 'Other Parent' },
    });
    expect(res.statusCode).toBe(200);

    const other = userByEmail('other@example.com');
    expect(guardianOf(s.winterId)).toBe(other.id);
    expect(guardianOf(s.fallId)).toBe(s.guardianId);
    expect(sentEmails.map((e) => e.to)).toEqual(['other@example.com']);
  });

  it("shows each guardian only their own term's application", async () => {
    const s = await started();
    await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com' },
    });
    const other = userByEmail('other@example.com');
    db.insert(schema.userRole).values({ userId: other.id, role: 'guardian', grantedAt: now() }).run();

    const ids = async (userId: string) =>
      (await call(userId, 'GET', '/api/parent/me')).json().applicants.map(
        (a: { applicationId: string }) => a.applicationId,
      );
    expect(await ids(s.guardianId)).toEqual([s.fallId]);
    expect(await ids(other.id)).toEqual([s.winterId]);

    // And neither can open, or act on an offer for, the other's.
    expect((await call(s.guardianId, 'GET', `/api/parent/applicant/${s.winterId}`)).statusCode).toBe(404);
    expect((await call(other.id, 'GET', `/api/parent/applicant/${s.fallId}`)).statusCode).toBe(404);
    expect(authorizeOfferActor(other.id, s.fallId)).toBeNull();
    expect(authorizeOfferActor(s.guardianId, s.fallId)?.kind).toBe('guardian');
  });

  it('does not re-invite the same, already-accepted guardian on every save', async () => {
    const s = await started();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'parent@example.com', guardian_name: 'Anne Byron' },
    });
    expect(res.statusCode).toBe(200);
    expect(sentEmails).toEqual([]);
  });

  it('locks the email once the named guardian has started on this application', async () => {
    const s = await started();
    let me = (await call(s.studentId, 'GET', '/api/application/me')).json();
    expect(me.guardian.emailLocked).toBe(false);

    answer(s.winterId, 'guardian_signature', 'Anne Byron');
    me = (await call(s.studentId, 'GET', '/api/application/me')).json();
    expect(me.guardian.emailLocked).toBe(true);

    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'guardian_email_locked', reason: 'guardian_started' });
    expect(guardianOf(s.winterId)).toBe(s.guardianId);
  });

  it('does not count having accepted an earlier invite as starting', async () => {
    const s = await started();
    // Guardian A accepted (in fall) and completed the fall application...
    db.update(schema.application)
      .set({ guardianSubmittedAt: now() })
      .where(eq(schema.application.id, s.fallId))
      .run();
    // ...which says nothing about winter.
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('still refuses the student’s own address', async () => {
    const s = await started();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'student@example.com' },
    });
    expect(res.json()).toEqual({ error: 'guardian_email_locked', reason: 'same_as_applicant' });
  });

  it('will not let a different parent account claim a student another guardian is named for', async () => {
    const s = await started();
    const strangerId = nanoid();
    db.insert(schema.user).values({ id: strangerId, email: 'stranger@example.com', createdAt: now() }).run();
    db.insert(schema.userRole).values({ userId: strangerId, role: 'guardian', grantedAt: now() }).run();
    const result = await inviteApplicant({
      guardianUserId: strangerId,
      applicantEmail: 'student@example.com',
      relationship: 'parent',
    });
    expect(result).toEqual({ ok: false, reason: 'applicant_linked_elsewhere' });
    expect(guardianOf(s.winterId)).toBe(s.guardianId);
  });
});

describe('the winter form', () => {
  async function started(status: 'enrolled' | 'rejected' = 'enrolled') {
    const s = seed(status);
    const winter = await startApplication(s.studentId);
    return { ...s, winterId: winter.id };
  }

  function responsesOf(appId: string): Record<string, unknown> {
    return Object.fromEntries(
      db
        .select()
        .from(schema.applicationResponse)
        .where(eq(schema.applicationResponse.applicationId, appId))
        .all()
        .map((r) => [r.questionKey, JSON.parse(r.value)]),
    );
  }

  /** Everything a returning student must answer, except the keepable essay. */
  const COMPLETE = {
    student_email: 'student@example.com',
    student_location: 'London, UK',
    confirm_details: true,
    prior_ross_applied: 'no',
    prior_ross_attended: 'no',
    about_yourself: 'I like engines.',
    availability: [{ weekday: 0, startMin: 600, endMin: 780 }],
    guardian_relationship: 'parent',
    confirm_guardian: true,
    course_preferences: ['topology', 'ggt'],
    first_choice_reason: 'Open sets.',
    proof_experience: 'some',
    reflection_1: 'The game of Nim.',
    reflection_2: 'More proofs.',
    idea_shift: 'Compactness.',
    when_lost: 'Draw a picture.',
    collaboration: 'Listen first.',
    participation_style: 'speaks_up',
    aid_level: 'none',
    student_signature: { typed: 'Ada Lovelace', at: 1 },
  };

  it('offers the earlier essay to keep, but never "why this course"', async () => {
    const s = await started();
    const view = (await call(s.studentId, 'GET', '/api/application/me')).json();
    expect(view.previousAnswers.math_stuck_story).toEqual({
      text: 'An essay',
      applicationId: s.fallId,
      term: 'fall-2026',
    });
    expect(view.previousAnswers).not.toHaveProperty('first_choice_reason');
    // Offered, not copied: the essay starts empty until they choose.
    expect(view.responses).not.toHaveProperty('math_stuck_story');
  });

  it('keeps an essay by copying it server-side and recording where it came from', async () => {
    const s = await started();
    const res = await call(s.studentId, 'POST', '/api/application/me/essays/math_stuck_story/keep');
    expect(res.statusCode).toBe(200);
    const r = responsesOf(s.winterId);
    expect(r.math_stuck_story).toBe('An essay');
    expect(r.essay_choices).toEqual({
      math_stuck_story: { mode: 'keep', sourceApplicationId: s.fallId, promptVersion: 1 },
    });
  });

  it('records a written essay as new, replacing an earlier keep', async () => {
    const s = await started();
    await call(s.studentId, 'POST', '/api/application/me/essays/math_stuck_story/keep');
    await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { math_stuck_story: 'An essay, revised' },
    });
    expect(responsesOf(s.winterId).essay_choices).toEqual({
      math_stuck_story: { mode: 'new', sourceApplicationId: null, promptVersion: 1 },
    });
  });

  it('refuses to keep an essay with no earlier answer, or one that is not reusable', async () => {
    const s = await started();
    for (const key of ['idea_shift', 'first_choice_reason', 'nonsense']) {
      const res = await call(s.studentId, 'POST', `/api/application/me/essays/${key}/keep`);
      expect(res.statusCode).toBe(404);
    }
  });

  it('does not offer an answer given to an older version of the prompt', async () => {
    const s = seed('rejected');
    answer(s.fallId, 'essay_choices', {
      math_stuck_story: { mode: 'new', sourceApplicationId: null, promptVersion: 0 },
    });
    await startApplication(s.studentId);
    const view = (await call(s.studentId, 'GET', '/api/application/me')).json();
    expect(view.previousAnswers).not.toHaveProperty('math_stuck_story');
  });

  it('will not let the client write the record of choices itself', async () => {
    const s = await started();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { essay_choices: { math_stuck_story: { mode: 'keep', sourceApplicationId: 'x', promptVersion: 1 } } },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'invalid_response', reason: 'reserved' });
  });

  it('refuses a course the student has already taken', async () => {
    const s = await started();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { course_preferences: ['topology', 'cgt'] },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ key: 'course_preferences', reason: 'course_completed' });
  });

  it("lets a returning applicant rank any course, since they haven't taken one", async () => {
    const s = await started('rejected');
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { course_preferences: ['cgt'] },
    });
    expect(res.statusCode).toBe(200);
  });

  it('refuses an incomplete submit, naming what is missing', async () => {
    const s = await started();
    await call(s.studentId, 'PATCH', '/api/application/me/responses', { responses: COMPLETE });
    const res = await call(s.studentId, 'POST', '/api/application/me/submit');
    expect(res.statusCode).toBe(409);
    // No choice made on the keepable essay, and no transcript uploaded.
    expect(res.json()).toEqual({ error: 'incomplete', missing: ['transcript', 'math_stuck_story'] });
  });

  it('accepts a complete returning-student application', async () => {
    const s = await started();
    await call(s.studentId, 'PATCH', '/api/application/me/responses', { responses: COMPLETE });
    await call(s.studentId, 'POST', '/api/application/me/essays/math_stuck_story/keep');
    db.insert(schema.applicationFile)
      .values({
        id: nanoid(),
        applicationId: s.winterId,
        kind: 'transcript',
        storageKey: 'k',
        filename: 't.pdf',
        contentType: 'application/pdf',
        size: 1,
        uploadedByUserId: s.studentId,
      })
      .run();
    const res = await call(s.studentId, 'POST', '/api/application/me/submit');
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('awaiting_guardian');
  });
});

describe('reusing financial-aid documents', () => {
  function aidDoc(applicationId: string, uploadedByUserId: string, storageKey: string) {
    const id = nanoid();
    db.insert(schema.applicationFile)
      .values({
        id,
        applicationId,
        kind: 'aid_doc',
        storageKey,
        filename: '1040.pdf',
        contentType: 'application/pdf',
        size: 10,
        uploadedByUserId,
      })
      .run();
    return id;
  }

  function aidDocsOn(applicationId: string) {
    return db
      .select()
      .from(schema.applicationFile)
      .where(eq(schema.applicationFile.applicationId, applicationId))
      .all();
  }

  async function started() {
    const s = seed('enrolled');
    const fallDocId = aidDoc(s.fallId, s.guardianId, 'uploads/tax-2025.pdf');
    const winter = await startApplication(s.studentId);
    return { ...s, winterId: winter.id, fallDocId };
  }

  beforeEach(() => {
    deletedObjects.length = 0;
  });

  it("offers the guardian their fall documents on the winter application", async () => {
    const s = await started();
    const res = await call(s.guardianId, 'GET', `/api/parent/applicant/${s.winterId}`);
    expect(res.json().reusableAidDocs).toEqual([
      { sourceApplicationId: s.fallId, term: 'fall-2026', files: [{ id: s.fallDocId, filename: '1040.pdf' }] },
    ]);
  });

  it('attaches them without uploading, recording where each came from, once', async () => {
    const s = await started();
    const res = await call(s.guardianId, 'POST', `/api/parent/applicant/${s.winterId}/aid-docs/reuse`, {
      sourceApplicationId: s.fallId,
    });
    expect(res.json()).toEqual({ attached: 1 });
    const [copy] = aidDocsOn(s.winterId);
    expect(copy).toMatchObject({
      kind: 'aid_doc',
      storageKey: 'uploads/tax-2025.pdf',
      reusedFromFileId: s.fallDocId,
      uploadedByUserId: s.guardianId,
    });

    // Already attached: nothing left to offer, and a repeat does nothing.
    const again = await call(s.guardianId, 'POST', `/api/parent/applicant/${s.winterId}/aid-docs/reuse`, {
      sourceApplicationId: s.fallId,
    });
    expect(again.statusCode).toBe(404);
    expect(aidDocsOn(s.winterId)).toHaveLength(1);
  });

  it('counts reused documents towards the guardian completing their part', async () => {
    const s = await started();
    answer(s.winterId, 'aid_level', 'partial');
    answer(s.winterId, 'guardian_signature', 'Anne Byron');
    let view = (await call(s.guardianId, 'GET', `/api/parent/applicant/${s.winterId}`)).json();
    expect(view.applicant.taskComplete).toBe(false);
    await call(s.guardianId, 'POST', `/api/parent/applicant/${s.winterId}/aid-docs/reuse`, {
      sourceApplicationId: s.fallId,
    });
    view = (await call(s.guardianId, 'GET', `/api/parent/applicant/${s.winterId}`)).json();
    expect(view.applicant.taskComplete).toBe(true);
  });

  it("never offers another guardian's documents", async () => {
    const s = await started();
    await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com' },
    });
    const other = db.select().from(schema.user).where(eq(schema.user.email, 'other@example.com')).get()!;
    db.insert(schema.userRole).values({ userId: other.id, role: 'guardian', grantedAt: now() }).run();
    const res = await call(other.id, 'GET', `/api/parent/applicant/${s.winterId}`);
    expect(res.json().reusableAidDocs).toEqual([]);
    const steal = await call(other.id, 'POST', `/api/parent/applicant/${s.winterId}/aid-docs/reuse`, {
      sourceApplicationId: s.fallId,
    });
    expect(steal.statusCode).toBe(404);
  });

  it('keeps the shared file when the reused copy is removed, and deletes it with the last copy', async () => {
    const s = await started();
    await call(s.guardianId, 'POST', `/api/parent/applicant/${s.winterId}/aid-docs/reuse`, {
      sourceApplicationId: s.fallId,
    });
    const [copy] = aidDocsOn(s.winterId);
    expect(await deleteFile(s.winterId, copy!.id)).toBe(true);
    expect(deletedObjects).toEqual([]);
    expect(aidDocsOn(s.fallId)).toHaveLength(1);

    expect(await deleteFile(s.fallId, s.fallDocId)).toBe(true);
    expect(deletedObjects).toEqual(['uploads/tax-2025.pdf']);
  });
});

describe('after the student submits', () => {
  async function submitted() {
    const s = seed('enrolled');
    const winter = await startApplication(s.studentId);
    db.update(schema.application)
      .set({ status: 'awaiting_guardian', submittedAt: now() })
      .where(eq(schema.application.id, winter.id))
      .run();
    sentEmails.length = 0;
    return { ...s, winterId: winter.id };
  }

  it('locks every answer', async () => {
    const s = await submitted();
    for (const responses of [{ student_school: 'Elsewhere' }, { student_school: 'X', guardian_email: 'other@example.com' }]) {
      const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', { responses });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toMatchObject({ error: 'application_locked' });
    }
  });

  it("still lets the student correct who their guardian is, until the guardian starts", async () => {
    const s = await submitted();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com', guardian_name: 'Other Parent' },
    });
    expect(res.statusCode).toBe(200);
    expect(sentEmails.map((e) => e.to)).toEqual(['other@example.com']);
  });
});

describe('the guardian invite', () => {
  it("names the student, not the guardian", async () => {
    const s = seed('rejected');
    await startApplication(s.studentId);
    sentEmails.length = 0;
    await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com', guardian_name: 'Other Parent' },
    });
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]!.subject).toContain('Ada Lovelace');
    expect(sentEmails[0]!.subject).not.toContain('Other Parent');
  });
});

describe('date of birth', () => {
  it('comes with the view, for the student to check', async () => {
    const s = seed('rejected');
    await startApplication(s.studentId);
    expect((await call(s.studentId, 'GET', '/api/application/me')).json().dob).toBe('2010-05-01');
  });
});

/*
 * Moved from agreements.test.ts, which reached an editable application by
 * using one awaiting its guardian. Submitting now locks answers, so these
 * save onto an open winter draft instead.
 */
describe('timezone normalisation on save', () => {
  async function draft() {
    const s = seed('rejected');
    const winter = await startApplication(s.studentId);
    return { ...s, winterId: winter.id };
  }

  function stored(appId: string, key: string): unknown {
    const row = db
      .select()
      .from(schema.applicationResponse)
      .all()
      .find((r) => r.applicationId === appId && r.questionKey === key);
    return row ? JSON.parse(row.value) : null;
  }

  const save = (userId: string, responses: Record<string, unknown>) =>
    call(userId, 'PATCH', '/api/application/me/responses', { responses });

  it('canonicalises a repairable answer', async () => {
    const s = await draft();
    for (const [typed, expected] of [
      ['America/Vancouver ', 'America/Vancouver'],
      ['America/Los Angeles', 'America/Los_Angeles'],
      ['Asia/SingaporeSingapore', 'Asia/Singapore'],
      ['Shanghai', 'Asia/Shanghai'],
      ['america/new_york', 'America/New_York'],
    ] as const) {
      const res = await save(s.studentId, { student_timezone: typed });
      expect(res.statusCode).toBe(200);
      expect(stored(s.winterId, 'student_timezone')).toBe(expected);
    }
  });

  /*
   * The field promises applicants "we'll follow up if we can't find a match",
   * so an answer we cannot repair is kept rather than refused.
   */
  it('keeps an unrepairable answer instead of rejecting it', async () => {
    const s = await draft();
    expect((await save(s.studentId, { student_timezone: 'Asia/Beijing' })).statusCode).toBe(200);
    expect(stored(s.winterId, 'student_timezone')).toBe('Asia/Beijing');
  });

  it('leaves other answers alone', async () => {
    const s = await draft();
    await save(s.studentId, { student_school: '  Some School  ' });
    expect(stored(s.winterId, 'student_school')).toBe('  Some School  ');
  });
});

describe('marketing consent', () => {
  const STUDENT = 'student-v1';
  const GUARDIAN = 'guardian-v1';
  const AUTHORIZE = 'guardian-authorizes-student-v1';

  /** A returning applicant with a winter draft; `dob` decides the under-16 rule. */
  async function family(dob: string) {
    const s = seed('rejected');
    db.update(schema.user).set({ dob }).where(eq(schema.user.id, s.studentId)).run();
    const winter = await startApplication(s.studentId);
    return { ...s, winterId: winter.id };
  }

  function events() {
    return db.select().from(schema.marketingConsentEvent).all();
  }

  const studentState = async (s: { studentId: string }) =>
    (await call(s.studentId, 'GET', '/api/application/me')).json().marketing;
  const guardianView = async (s: { guardianId: string; winterId: string }) =>
    (await call(s.guardianId, 'GET', `/api/parent/applicant/${s.winterId}`)).json().marketing;

  it('starts unsubscribed: nothing is ever preticked', async () => {
    const s = await family('2009-01-01');
    expect(await studentState(s)).toBe('not_subscribed');
    expect(await guardianView(s)).toEqual({ guardianSubscribed: false, student: 'not_subscribed' });
  });

  it("records a 16-year-old's opt-in with its wording, application, and who gave it", async () => {
    const s = await family('2009-01-01');
    const res = await call(s.studentId, 'POST', '/api/marketing/me/opt-in', { wordingVersion: STUDENT });
    expect(res.json()).toEqual({ state: 'subscribed' });
    expect(events()).toMatchObject([
      {
        subjectUserId: s.studentId,
        subjectKind: 'student',
        kind: 'opt_in',
        wordingVersion: STUDENT,
        givenByUserId: s.studentId,
        applicationId: s.winterId,
      },
    ]);
  });

  it('refuses consent to wording the page did not show', async () => {
    const s = await family('2009-01-01');
    const res = await call(s.studentId, 'POST', '/api/marketing/me/opt-in', { wordingVersion: 'student-v0' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'stale_wording', expected: STUDENT });
    expect(events()).toEqual([]);
  });

  it("holds an under-16's opt-in until their guardian authorizes it", async () => {
    const s = await family('2012-01-01');
    await call(s.studentId, 'POST', '/api/marketing/me/opt-in', { wordingVersion: STUDENT });
    expect(await studentState(s)).toBe('awaiting_guardian');
    expect((await guardianView(s)).student).toBe('awaiting_guardian');

    const res = await call(s.guardianId, 'POST', `/api/parent/applicant/${s.winterId}/marketing/authorize-student`, {
      wordingVersion: AUTHORIZE,
    });
    expect(res.json()).toEqual({ guardianSubscribed: false, student: 'subscribed' });
    expect(events().at(-1)).toMatchObject({
      subjectUserId: s.studentId,
      kind: 'guardian_authorized',
      givenByUserId: s.guardianId,
    });
    // Authorizing the child is not the guardian subscribing themselves.
    expect(await studentState(s)).toBe('subscribed');
  });

  it('records nothing when a guardian "authorizes" a student who never opted in', async () => {
    const s = await family('2012-01-01');
    await call(s.guardianId, 'POST', `/api/parent/applicant/${s.winterId}/marketing/authorize-student`, {
      wordingVersion: AUTHORIZE,
    });
    expect(events()).toEqual([]);
  });

  it("keeps the guardian's own consent separate and optional", async () => {
    const s = await family('2009-01-01');
    const on = await call(s.guardianId, 'POST', `/api/parent/applicant/${s.winterId}/marketing/opt-in`, {
      wordingVersion: GUARDIAN,
    });
    expect(on.json()).toEqual({ guardianSubscribed: true, student: 'not_subscribed' });
    const off = await call(s.guardianId, 'POST', `/api/parent/applicant/${s.winterId}/marketing/withdraw`);
    expect(off.json().guardianSubscribed).toBe(false);
    expect(events().map((e) => e.kind)).toEqual(['opt_in', 'withdraw']);
  });

  it('records decisions, not clicks: repeating an act changes nothing', async () => {
    const s = await family('2009-01-01');
    for (let i = 0; i < 3; i++) {
      await call(s.studentId, 'POST', '/api/marketing/me/opt-in', { wordingVersion: STUDENT });
    }
    await call(s.studentId, 'POST', '/api/marketing/me/withdraw');
    await call(s.studentId, 'POST', '/api/marketing/me/withdraw');
    expect(events().map((e) => e.kind)).toEqual(['opt_in', 'withdraw']);
  });

  it('carries a subscription into a later term, since it belongs to the person', async () => {
    const s = seed('rejected');
    db.update(schema.user).set({ dob: '2009-01-01' }).where(eq(schema.user.id, s.studentId)).run();
    await call(s.studentId, 'POST', '/api/marketing/me/opt-in', { wordingVersion: STUDENT });
    await startApplication(s.studentId);
    expect(await studentState(s)).toBe('subscribed');
  });

  it("will not let a guardian act on another family's application", async () => {
    const s = await family('2012-01-01');
    const strangerId = nanoid();
    db.insert(schema.user).values({ id: strangerId, email: 'stranger@example.com', createdAt: now() }).run();
    db.insert(schema.userRole).values({ userId: strangerId, role: 'guardian', grantedAt: now() }).run();
    await call(s.studentId, 'POST', '/api/marketing/me/opt-in', { wordingVersion: STUDENT });
    const res = await call(strangerId, 'POST', `/api/parent/applicant/${s.winterId}/marketing/authorize-student`, {
      wordingVersion: AUTHORIZE,
    });
    expect(res.statusCode).toBe(404);
    expect(await studentState(s)).toBe('awaiting_guardian');
  });
});

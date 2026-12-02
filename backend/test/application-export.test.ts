import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { nanoid } from 'nanoid';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';
process.env.PAYMENTS_ENABLED = 'false';

vi.mock('../src/integrations/email/ses.js', () => ({ sendEmail: vi.fn(async () => {}) }));

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { build } = await import('../src/server.js');
const {
  FALL_2026_COLUMNS,
  EXPORT_COLUMNS,
  applicationExportRows,
  availabilityUtc,
  marketingListRows,
} = await import('../src/services/application-export.js');

type App = Awaited<ReturnType<typeof build>>;
let app: App;
const now = () => Math.floor(Date.now() / 1000);

function user(email: string, dob: string | null = '2009-01-01') {
  const id = nanoid();
  db.insert(schema.user).values({ id, email, dob, createdAt: now() }).run();
  return id;
}

function appFor(userId: string, status: (typeof schema.application.$inferInsert)['status'], over: Partial<typeof schema.application.$inferInsert> = {}) {
  const id = nanoid();
  db.insert(schema.application).values({ id, applicantUserId: userId, status, ...over }).run();
  return id;
}

function answer(applicationId: string, key: string, value: unknown) {
  db.insert(schema.applicationResponse)
    .values({ applicationId, questionKey: key, value: JSON.stringify(value), updatedAt: now() })
    .run();
}

function consent(subject: string, kind: 'student' | 'guardian', event: 'opt_in' | 'guardian_authorized' | 'withdraw', by = subject) {
  db.insert(schema.marketingConsentEvent)
    .values({ id: nanoid(), subjectUserId: subject, subjectKind: kind, kind: event, givenByUserId: by, wordingVersion: 'v' })
    .run();
}

beforeAll(async () => {
  runMigrations();
  app = await build();
  await app.ready();
});

beforeEach(() => {
  db.delete(schema.marketingConsentEvent).run();
  db.delete(schema.applicationAvailability).run();
  db.delete(schema.applicationResponse).run();
  db.delete(schema.application).run();
  db.delete(schema.session).run();
  db.delete(schema.userRole).run();
  db.delete(schema.user).run();
});

describe('the applications export', () => {
  it('keeps the Fall 2026 columns exactly, in order, and only appends after them', () => {
    // The header the Fall 2026 export-applications script produced. The
    // review and placement spreadsheets are built on this layout.
    expect(FALL_2026_COLUMNS).toEqual([
      'app_id', 'status', 'submitted_at_utc', 'guardian_submitted_at_utc', 'updated_at_utc',
      'applicant_email', 'guardian_link_email', 'guardian_link_accepted',
      'student_legal_name', 'student_preferred_name', 'student_email', 'student_grade_level',
      'student_school', 'student_location', 'student_timezone', 'prior_ross_applied',
      'prior_ross_attended', 'about_yourself', 'transcript', 'availability', 'guardian_name',
      'guardian_email', 'guardian_relationship', 'course_preferences', 'first_choice_reason',
      'proof_experience', 'past_math_experiences', 'math_stuck_story', 'idea_shift', 'when_lost',
      'collaboration', 'participation_style', 'participation_style_explanation', 'aid_level',
      'student_signature', 'availability_pretty', 'course_preferences_pretty', 'files',
      'file_storage_keys',
    ]);
    expect(EXPORT_COLUMNS.slice(0, FALL_2026_COLUMNS.length)).toEqual(FALL_2026_COLUMNS);
    // Step 1 appended `term` first; it stays first among the additions.
    expect(EXPORT_COLUMNS[FALL_2026_COLUMNS.length]).toBe('term');
    expect(new Set(EXPORT_COLUMNS).size).toBe(EXPORT_COLUMNS.length);
  });

  it('includes every status, awaiting_guardian and drafts too', () => {
    const statuses = ['draft', 'awaiting_guardian', 'submitted', 'rejected', 'enrolled'] as const;
    for (const st of statuses) appFor(user(`${st}@example.com`), st, { submittedAt: st === 'draft' ? null : now() });
    expect(applicationExportRows().map((r) => r.status).sort()).toEqual([...statuses].sort());
  });

  it('filters to one term when asked', () => {
    const u = user('a@example.com');
    appFor(u, 'enrolled');
    appFor(u, 'draft', { term: 'winter-2027' });
    expect(applicationExportRows({ term: 'winter-2027' }).map((r) => r.term)).toEqual(['winter-2027']);
  });

  it('defuses anything a spreadsheet would run as a formula', () => {
    const id = appFor(user('x@example.com'), 'submitted');
    answer(id, 'student_legal_name', '=HYPERLINK("http://evil/"&A1,"click")');
    const [row] = applicationExportRows();
    expect(row!.student_legal_name).toBe('\'=HYPERLINK("http://evil/"&A1,"click")');
  });

  it('says which essays were kept, and from which application', () => {
    const u = user('r@example.com');
    const fall = appFor(u, 'rejected');
    const winter = appFor(u, 'submitted', { term: 'winter-2027', applicantType: 'returning_applicant' });
    answer(winter, 'essay_choices', {
      math_stuck_story: { mode: 'keep', sourceApplicationId: fall, promptVersion: 1 },
      idea_shift: { mode: 'new', sourceApplicationId: null, promptVersion: 1 },
    });
    const row = applicationExportRows({ term: 'winter-2027' })[0]!;
    expect(row.applicant_type).toBe('returning_applicant');
    expect([row.math_stuck_story_reused, row.math_stuck_story_source_application_id]).toEqual(['yes', fall]);
    expect([row.idea_shift_reused, row.idea_shift_source_application_id]).toEqual(['no', '']);
    expect(row.when_lost_reused).toBe('');
  });

  it('adds total hours and UTC times beside the local ones', () => {
    const id = appFor(user('t@example.com'), 'submitted', { term: 'winter-2027' });
    answer(id, 'student_timezone', 'America/New_York');
    db.insert(schema.applicationAvailability)
      .values({ applicationId: id, weekday: 1, startMin: 18 * 60, endMin: 20 * 60 })
      .run();
    const row = applicationExportRows()[0]!;
    expect(row.availability_pretty).toBe('Mon 18:00-20:00');
    expect(row.availability_utc).toBe('Mon 23:00-Tue 01:00');
    expect(row.availability_hours_total).toBe('2');
  });
});

describe('availabilityUtc', () => {
  const slot = (weekday: number, from: number, to: number) => ({ weekday, startMin: from * 60, endMin: to * 60 });

  it('crosses back over the date line', () => {
    expect(availabilityUtc([slot(0, 8, 10)], 'Asia/Tokyo', 'winter-2027')).toBe('Sat 23:00-Sun 01:00');
  });

  it('ends at midnight as 24:00', () => {
    expect(availabilityUtc([slot(0, 22, 24)], 'Europe/London', 'winter-2027')).toBe('Sun 22:00-24:00');
  });

  it('says so when the time zone is unusable', () => {
    expect(availabilityUtc([slot(0, 8, 10)], 'Asia/Beijing', 'winter-2027')).toBe('unknown time zone');
  });
});

describe('the marketing list', () => {
  it('lists only active consent, saying who is a student and who a guardian', () => {
    const adult = user('adult@example.com', '2009-01-01');
    consent(adult, 'student', 'opt_in');
    const minorOk = user('minor-ok@example.com', '2012-01-01');
    const parent = user('parent@example.com', null);
    consent(minorOk, 'student', 'opt_in');
    consent(minorOk, 'student', 'guardian_authorized', parent);
    const minorWaiting = user('minor-waiting@example.com', '2012-01-01');
    consent(minorWaiting, 'student', 'opt_in');
    const quitter = user('quitter@example.com', '2009-01-01');
    consent(quitter, 'student', 'opt_in');
    consent(quitter, 'student', 'withdraw');
    consent(parent, 'guardian', 'opt_in');

    expect(marketingListRows().map((r) => [r.kind, r.email, r.guardian_authorized])).toEqual([
      ['guardian', 'parent@example.com', ''],
      ['student', 'adult@example.com', 'not needed'],
      ['student', 'minor-ok@example.com', 'yes'],
    ]);
  });
});

describe('the export routes', () => {
  function login(userId: string): string {
    const sid = nanoid();
    db.insert(schema.session).values({ id: sid, userId, createdAt: now(), expiresAt: now() + 3600 }).run();
    return `rp2_sid=${app.signCookie(sid)}`;
  }

  it('are for admins only', async () => {
    const someone = user('someone@example.com');
    for (const url of ['/api/admin/export/applications', '/api/admin/export/marketing']) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie: login(someone) } });
      expect(res.statusCode).toBe(403);
    }
  });

  it('download as a spreadsheet', async () => {
    const admin = user('admin@example.com');
    db.insert(schema.userRole).values({ userId: admin, role: 'admin', grantedAt: now() }).run();
    appFor(user('s@example.com'), 'awaiting_guardian');
    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/export/applications?format=csv&term=fall-2026',
      headers: { cookie: login(admin) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/rp2-applications-fall-2026-.*\.csv/);
    // The writer leads with a UTF-8 byte-order mark, which Excel needs for accented names.
    expect(res.body.replace(/^\uFEFF/, '').startsWith('app_id,status,submitted_at_utc')).toBe(true);
    expect(res.body).toContain('awaiting_guardian');
  });
});

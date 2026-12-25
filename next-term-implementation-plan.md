# Implementation plan: reopening applications for Winter 2027

Companion to `plans-for-next-term.md` (the spec). Written Dec 1, 2026.

## The constraint that shapes everything

Applications close **Dec 14** and open "as soon as the build is live." Today is
Dec 1. Every day of build is a day of the application window gone. So the plan
is split into what must ship to open (Phase 1) and what can ship while
applications are open (Phase 2). Nothing in Phase 2 changes what a family
types or sees on the form, so it can land later without anyone re-doing
anything.

## The structural change: applications become per-term

Today the system has exactly one application per user, enforced by the unique
index `application_applicant_idx`, and assumed in about a dozen lookups that
end in `.get()` on `applicantUserId`:

- `services/applications.ts:71` (`getOrCreateApplication`, used by every applicant route)
- `services/guardian.ts:48,62,352,401` (parent portal lists/joins by applicant user)
- `services/agreements.ts:374,384`
- `services/discord-sync.ts:403,422`
- `routes/application.ts:69`, `routes/parent.ts:54`
- plus `offers.ts`, `payments.ts`, `surveys.ts`, `mentor.ts`, `auth/magic-link.ts`

**This is the riskiest part of the build, and it bites on day one.** Fall
students are still in class until Dec 12 and are explicitly allowed to apply.
The moment one of them starts a Winter draft, they have two application rows,
and every `.get()` above returns whichever SQLite hands back first: Discord
sync could strip their fall section role, the agreements and survey pages
could point at an empty draft, and the parent portal could show the wrong
child-application.

Plan:

1. **Migration 0012** (additive):
   - `application.term TEXT NOT NULL DEFAULT 'fall-2026'` (backfills all existing rows).
   - Drop `application_applicant_idx`; create unique `(applicant_user_id, term)`.
   - New columns: `applicant_type`, `previous_application_ids` (JSON),
     `previous_courses_completed` (JSON), `availability_hours_total`,
     `aid_documents_reused_from` (application id, nullable), `duplicate_of_user_id`
     (nullable, for the merge flag).
   - `application_file.reused_from_file_id` (nullable).
   - New tables for consent (see Phase 1 §6).
2. **A term registry in `shared/src/terms.ts`** replacing `TERM_KEY`,
   `TERM_START/END`, `TUITION_CENTS` and `APPLICATIONS_OPEN`:
   `{ key, label, start, end, breaks, tuitionCents, applicationsClose, format }`
   for `fall-2026` and `winter-2027`, plus `CURRENT_TERM` (the one in class)
   and `APPLICATION_TERM` (the one taking applications). They differ until
   Dec 12. `APPLICATIONS_OPEN` becomes "today in `PROGRAM_TIMEZONE` ≤
   `applicationsClose`", so applications close themselves at midnight Dec 14
   instead of needing a deploy.
3. **Every lookup above takes an explicit term.** Applicant routes use
   `APPLICATION_TERM`; Discord, mentor, agreements, surveys, Zoom and
   attendance use `CURRENT_TERM` (or the section's own `term`). Add a test that
   a user with a fall enrolled app and a winter draft resolves correctly in
   each service; it is the regression we most need guarded.
4. **Tuition is per-term.** `TUITION_CENTS` is checked by the offer import
   (`offer-import.ts:340`: aid + due must equal tuition). Changing it globally
   to $2,250 would make every fall row fail re-import. Read tuition from the
   application's term instead. `roundtrip.test.ts` must still pass.

## Phase 1 — must ship before opening

### 1. Term copy and pricing
- Landing (`routes/index.tsx`: "90 min · live session"), `courses.tsx`,
  `parents.tsx` ($1,500), `faq.tsx`, `parent-applicant.tsx`, `auth.tsx`:
  Jan 3 – Mar 13, 2027; 2-hour problem session + office hours; oral quiz
  every other week (5); $2,250; deadline Dec 14. No decision date anywhere.
- Landing copy: one Apply button + "Applied before or taken an RP2 course? Log
  in with your existing account. Please don't create a new one."
- Application: a term summary card (dates, format, price) on the first
  section and again above Submit, rendered from the term registry.
- Leave the fall-specific copy that describes the *fall* term
  (`OfferTerms.tsx`, email templates, agreements) term-aware rather than
  rewritten, since fall families still see it until Dec 12. Agreements text
  for winter needs a version bump (the hash would catch an unbumped edit
  anyway); that's needed before winter offers go out, not before opening.

### 2. Routing: decide the applicant type
`services/applicant-type.ts`, pure and unit-tested:
- **returning_student**: any prior-term application with `status = 'enrolled'`
  (that covers the in-progress fall term). `previous_courses_completed` =
  those offers' `course_key`s.
- **returning_applicant**: else any prior-term application with
  `submitted_at` set *and* a status past `awaiting_guardian` (submitted,
  under_review, accepted, awaiting_payment, declined, waitlisted, rejected,
  withdrawn).
- **new**: everything else, including fall drafts and fall `awaiting_guardian`.

Computed once when the Winter application row is created and stored on it;
never chosen by the applicant. Fall drafts stay frozen as fall-2026 rows and
are not carried over (the spec says only account details are prefilled for
`new`).

### 3. Eligibility
Decided: 13 or older, which sign-in already enforces. Nothing to build
beyond showing DOB for returning people to confirm.

### 4. Prefill + reconfirm
- Grade prefilled unchanged (decided). Prefill legal/preferred name, DOB, school, location, timezone, guardian
  name/email/relationship from the most recent prior application. Each
  section gets a "Confirm these details" step that must be ticked/edited
  before the rest unlocks.
- Guardian link already persists across terms (`guardian_link` is per
  applicant user), so the guardian is re-invited for the new application
  rather than recreated. Guardian sign-off is per application already
  (`guardian_submitted_at`, `guardian_signature` response), so "required
  again every term" falls out of per-term applications.

### 5. The three form variants
Extend `questions.ts` with a per-question `paths` (which applicant types see
it) and a `reuse` policy, rather than forking the form:
- **Essay keep/rewrite** (returning applicant): `about_yourself`,
  `math_stuck_story`, `idea_shift`, `when_lost`, `collaboration`,
  `participation_style_explanation`. Each stores
  `{ mode: 'keep' | 'new', text, sourceApplicationId }`. Keep is offered only
  when the prompt is identical: give each essay a `promptVersion` (or hash
  the prompt text) and record it alongside each answer; fall answers are
  stamped with the fall prompt version in the migration.
- `past_math_experiences` → prefilled, editable (the spec's "activities").
- New `whats_changed` (optional, returning applicants).
- **Returning students**: `reflection_1`, `reflection_2` (required),
  `program_feedback` (optional, labelled "not used in admission decisions").
  Past courses + term shown read-only from `previous_courses_completed`.
- **Course ranking** (all): new heading/help text; UI changes from
  drag-to-reorder to rank pickers (1st–4th, leave blank to skip, no shared
  ranks); completed courses disabled with "Already completed". Storage is
  unchanged (ordered list), so `syncCoursePreferences` and admin sorts keep
  working. Server rejects a completed course.
- **Availability** (all): highlighted help text, live "N hours per week"
  counter, 2-hour continuous-block warning (4 consecutive 30-min slots in
  `AvailabilityGrid.tsx`), zero slots blocks submit. Store
  `availability_hours_total`. See the open question on UTC.
- **Financial aid**: aid level asked fresh. If the guardian has `aid_doc`
  files on an earlier application, copy those `application_file` rows onto
  the new application (same storage key, `reused_from_file_id` set) and skip
  the upload step on the guardian page.
- **Submit**: show "You won't be able to change your application after
  submitting." and lock the application at the student's submit (today it
  stays editable through `awaiting_guardian` — `upsertResponses` allows it).

### 6. Marketing consent (capture only)
Consent has to be captured on the form from day one, because it's given at
submit. Sending marketing email is not part of this build, so the
unsubscribe link and the marketing export can follow in Phase 2.
- `marketing_consent_event` table, append-only: `user_id`, `subject_kind`
  (student|guardian), `kind` (opt_in | guardian_authorized_student | withdraw),
  `wording_version`, `given_by_user_id`, `application_id`, `at`. Current
  state is derived from the latest event per user, so the record is its own
  audit trail (same reasoning as `agreement_signature_void`).
- Wording lives in `shared/src/consent.ts` with explicit versions.
- Student box on the final page, unticked, separate from signatures. Guardian
  box on the guardian sign-off page, unticked, optional. If the student is
  under 16 (age on the day they tick) and ticked, the guardian page also shows
  the authorization box; the student's consent is active only once it's
  ticked.
- Already-subscribed people see "You're subscribed to RP2 updates" +
  Unsubscribe; an unticked box never writes a withdraw event.
- Privacy policy (`privacy.tsx`) updated to describe marketing email and
  separate it from application email. Spec suggests whoever owns the policy
  reviews it.

### 7. Admin review and export
- `getApplicationDetail` / `admin-application.tsx`: applicant-type badge,
  "Reused" tag per essay, `program_feedback` collapsed by default, term shown.
  Nothing from prior applications.
- Admin list: term + applicant-type filters (default: winter-2027).
- **Export moves from the CLI into the admin panel** ("Export all
  applications"), sharing one service with the CLI.
  - All statuses, including `awaiting_guardian` (the current default list in
    `export-applications.ts` drops it — that's last term's 8 missing rows).
  - Column order: today the question columns come from `QUESTIONS`
    declaration order, so adding questions would shift them. Freeze the
    current column list as a constant (`FALL_2026_EXPORT_COLUMNS`) and append
    every new column after it, with a test that pins the prefix.

## Phase 2 — can ship while applications are open
- Duplicate-account check: email is already unique, and name isn't known at
  sign-up, so the check runs when §1's name is saved: match on normalized
  legal name + `user.dob` against other users, show "It looks like you may
  already have an account. Log in instead?" once, and if they continue set
  `duplicate_of_user_id` and surface it in the admin list. (Could slip to
  Phase 1 if you'd rather catch duplicates from the first sign-up.)
- "Export marketing list" (students with active consent, guardian-confirmed
  if under 16, plus opted-in guardians; a column saying which).
- One-click unsubscribe: signed token link → withdraw event. Needed before the
  first marketing email, not before then.
- Playwright: one test per path (new / returning applicant / returning
  student), plus the guardian sign-off with consent boxes.

## Out of scope (spec says so, or CLAUDE.md does)
Oral-quiz scheduling and groups; showing prior applications/reviews to
reviewers; instructor notes; Winter sections/Zoom/Discord provisioning (that
comes after offers, and section rows are already term-keyed).

## Decisions (Dec 1)

1. **Grade:** prefill the same grade as last time, editable. (Fall and
   winter are the same school year; the spec's "+1" was wrong.)
2. **Follow-on courses:** there aren't any yet, so no "Recommended next
   step" tag. Returning students rank only courses they have not completed;
   completed ones are shown locked. `previous_courses_completed` stores
   course keys (`cgt`), not section labels.
3. **Eligibility:** anyone 13 or older. That gate already exists at first
   sign-in (`MINIMUM_AGE_YEARS` in `auth/magic-link.ts`), so the spec's
   high-school / 18-or-under check and its refusal message are **dropped**.
4. **Transcript:** everyone re-uploads one.
5. **Availability:** keep storing local wall-clock time + timezone; add UTC
   columns to the export.
6. **Window:** no change to Dec 14; finish Phase 1 fast.
7. **Fall students applying for winter:** critical. Done first (step 1).
8. **Tuition:** per term. $1,500 for fall-2026, $2,250 from winter-2027 on.

10. **`first_choice_reason` is always answered fresh**, never "keep".
11. **Guardians are per application** (built; see below).
9. **Returning students get the full form**, with the same per-essay
   "Keep my previous answer / Write a new answer" choice as returning
   applicants, *plus* the three reflection prompts (R1, R2 required; R3
   optional program feedback). So the only differences between the two
   returning paths are the reflections and the locked completed courses.

### Still open

- Privacy policy: the page promises that material changes are emailed to
  people before they take effect. Is adding an optional marketing opt-in
  material? (Step 4 updated the text and the effective date; whoever owns
  the policy should review it, as the spec suggests.)

## Launch log

- Dec 2, 2026: production DB backed up to /var/lib/rp2/db.pre-winter-2027.sqlite;
  fe50d48 deployed (migrations 0012-0016 applied); verified live.
- Dec 2, 2026: APPLICATIONS_LAUNCHED = true committed. Applications close
  automatically at the end of Dec 14 (New York).
- Dec 24, 2026: applications reopened until Dec 27 (only the deadline moved).
- Dec 24, 2026: CURRENT_TERM_KEY = 'winter-2027'. Winter's Discord is held
  until 2027-01-01 (`discordOpens` in terms.ts), enforced inside syncMember,
  so offers and payments can go out without anyone being roled early.
  **Before Jan 1, must build:** per-term section/group roles (winter labels
  repeat fall's, so today a winter TOPOLOGY-1 student would get fall's role
  and channel) and the Alum role for past students. The gate opens on its
  own that day.
- Still to do:
  Phase 2 (duplicate-account check, unsubscribe link before any marketing
  email, Playwright tests).

## Step 6 status: done (admin + export). Phase 1 complete.

- `services/application-export.ts` backs both the admin panel's "Export
  all applications" button and the CLI. Every status (drafts and
  awaiting_guardian included). Columns: the Fall 2026 layout frozen in its
  original order (pinned by test), then everything new appended: term,
  applicant_type, previous_application_ids, previous_courses_completed,
  the new questions (reflections, program_feedback, whats_changed,
  confirmations), `<essay>_reused` + `<essay>_source_application_id` per
  reusable essay, availability_hours_total, availability_utc, the
  marketing-consent columns, and financial_aid_documents_reused(_from).
  Every cell is formula-defused; the old CLI export did not do this.
- "Export marketing list": only active consent (students whose consent is
  valid, guardian-authorized if under 16; opted-in guardians), with a
  `kind` column.
- Applicant list: term filter (defaults to the open round) and
  applicant-type filter; type badge per row.
- Review screen: type badge and term; only the questions on that
  applicant's path; "Reused" tag on kept essays; program feedback
  collapsed by default; confirmations shown as Confirmed / Not confirmed.
- Checked in a browser as an admin.

The aid question's help text said the answer "is not shared with
reviewers", which the admin review screen contradicted. Decided Dec 2: it
now says "is not used when making admission decisions".

## Step 5 status: done (term copy)

- `applicationWindow()` replaces the `APPLICATIONS_OPEN` constant:
  'not_yet_open' until `APPLICATIONS_LAUNCHED` is flipped by hand, 'open'
  after, and 'closed' automatically once Dec 14 has ended in New York. A
  function, so a long-running server closes on time. **Launching = set
  `APPLICATIONS_LAUNCHED = true` in shared/src/terms.ts and deploy.**
- Landing page rewritten around the open round, all from the term registry:
  three states, one Apply button, the spec's "Applied before…" line, the
  2-hour + office hours + oral quiz format, Jan 3 – Mar 13, $2,250, the
  Dec 14 deadline. No decision date anywhere (also removed the old
  "September" decisions entry).
- Courses, parents, FAQ, sign-in, frozen-draft and parent-portal copy
  follow the open round. The application shows a "Winter 2027 at a glance"
  box (dates, weekly format, tuition) on its first page and above Submit.
- Things a family sees about THEIR application use its own term: parent
  portal summary, offer terms, enrollment and signature-reminder emails,
  agreement pages. A fall family still sees fall.
- Agreements are per term. Winter's participation agreement is a new
  version (2026-12-02) built from the fall text, differing only in its
  dates sentence; fall's documents hash exactly as before (pinned by test),
  so no fall signature goes stale.

Policy text (decided Dec 2):
- Code of Conduct: no change for the oral quizzes.
- Terms of Use: "the ten-week pilot term" is now "the term", and the Terms
  now say we record enrolled students' participation in program spaces
  (Zoom sessions joined; Discord message counts per channel per day and
  voice time, never message contents), linking to the privacy policy's
  "Attendance and participation" section, which already described it.
  Effective date now Dec 2, 2026.
- Note: that participation tracking is described but NOT built yet (no
  Zoom attendance rows, no Discord activity tables). When it is built it
  must match the description: counts only, and a Discord bot without the
  message-content permission.

## Step 4 status: done (marketing consent capture)

- `marketing_consent_event` (migration 0016), append-only: opt_in,
  guardian_authorized, withdraw; with subject, who gave it, wording version,
  application, server time, IP, user agent. State is derived, never stored
  (`shared/consent.ts`). Repeats that change nothing record nothing.
- Wording versions in `shared/consent.ts`, pinned by `consent.test.ts`;
  the server refuses consent to any version but the current one.
- Under 16 (at the time of opting in; unknown DOB counts as under): the
  student's opt-in is held until the guardian authorizes it; an
  authorization never carries over to a later opt-in.
- Student box above Submit on the application; guardian's own box and,
  when needed, the authorization box on the sign-off page. Already
  subscribed people see "You're subscribed to RP2 updates" + Unsubscribe.
- Consent belongs to the person, so it carries across terms.
- Privacy policy: new "Email about future programs" section; effective date
  now Dec 2, 2026.
- Checked in a browser: a 14-year-old ticking their box, then their parent
  authorizing it; events recorded as expected.

Before the first marketing email (Phase 2): a one-click unsubscribe link in
every marketing email, and the "Export marketing list". The privacy policy
now says unsubscribing works "from any such email", so the link must exist
before any is sent.

## Step 1 status: done (per-term applications)

- Migration `0012_application_term`: `application.term` (existing rows
  backfill to `fall-2026`); unique index is now (applicant, term).
- `shared/src/terms.ts`: `TERMS`, `CURRENT_TERM_KEY` (in class, still
  `fall-2026`), `APPLICATION_TERM_KEY` (`winter-2027`), `tuitionCentsFor`.
  `TUITION_CENTS` is gone; `schedule.ts`'s `TERM_*` now derive from the
  current term.
- `backend/src/db/queries/applications.ts`: `applicationForTerm`,
  `latestApplication`, `offerApplication` replace every lookup by user alone.
- The student's own pages show their winter application if they have
  started one, otherwise their latest earlier one (fall students keep
  seeing their fall status). Viewing never creates a new-term application.
  A draft from any term but the application term is frozen for good.
- Agreements and Discord linking follow the most recent live offer; the
  survey follows `SURVEY_TERM_KEY`; Discord sync, `/whois`, mentor rosters,
  agreement/survey chase lists and country roles use `CURRENT_TERM_KEY`.
- Offer spreadsheet: template/preview/publish are per term (admin picks the
  term; defaults to the application term); tuition is checked per row
  against its own term.
- Admin list/detail and the CLI export carry `term` (export column appended
  last; `--term=` filter).
- `backend/test/two-terms.test.ts`: 20 tests, mutation-checked.

## Step 2 status: done (routing + prefill)

- Migration `0013_applicant_type`: `applicant_type`,
  `previous_application_ids`, `previous_courses_completed` (course keys +
  term) on `application`, set once when the row is created.
- `services/applicant-type.ts`: pure `classifyApplicant()` (14 unit tests).
  Enrolled in any earlier term → returning_student; submitted (past
  awaiting_guardian) → returning_applicant; else new.
- `POST /api/application/me/start` (idempotent) creates the winter
  application. Returning applicants and students get their details,
  guardian and `past_math_experiences` prefilled from their latest
  submitted application; nothing else carries over. New applicants get
  nothing prefilled.
- Starting emails an already-linked guardian. Without this, a returning
  family's guardian would never hear about the new sign-off: their link is
  already accepted, so re-saving the same guardian email sends nothing.
- `/status` shows a "Start your Winter 2027 application" card to anyone
  looking at an earlier term's application while the round is open; an
  earlier term's draft redirects there instead of opening the frozen form.
- Removed "First-round decisions begin going out the week of August 28"
  from the status page (spec: no decision dates anywhere).
- Not yet visually checked in a browser (applications are closed, so the
  card never renders); that's part of the end-of-Phase-1 walkthrough.

## Step 3 status: form done, aid-doc reuse and submit lock remaining

Done (server + UI, checked in a browser as a returning student):
- Paths per question; returning students get R1/R2/program feedback plus the
  full form, returning applicants get "What has changed".
- "I have checked these details" boxes under prefilled details and guardian.
- Keep-or-rewrite on six essays: earlier answer shown read-only, neither
  option preselected, "Start from my old answer", server-side keep with the
  source application recorded (`essay_choices`). Prompt versions pinned by
  test; "why this course" never reusable.
- Course ranking by rank pickers; completed courses shown "Already
  completed" and refused by the server.
- Availability: highlighted guidance (term-aware, mentions the oral quiz),
  time zone shown, live hours counter, 2-hour warning; required.
- Completion rules shared (`shared/form.ts`) and enforced at submit.
- "You won't be able to change your application after submitting." above
  Submit (the lock itself is still the open question below).
- Added the missing `error` colour to the Tailwind theme: `text-error` was
  used in admin pages but never defined, so errors rendered in plain ink.

- Financial-aid documents: the guardian is offered the aid documents they
  uploaded for an earlier application (or a sibling's) and can attach them
  with one click instead of re-uploading (`application_file.reused_from_file_id`,
  migration 0015). Only documents that guardian uploaded are offered.
  Deleting a file now removes its storage object only when no other
  application still references it — before, deleting a reused copy would
  have destroyed the fall original. (Banner not yet checked in a browser.)

- Locked at submit (decided Dec 2): once the student submits, every answer
  is locked except who the guardian is (email, with name and relationship
  travelling with it), until that guardian starts on the application.
- Date of birth (decided Dec 2): shown read-only in the details
  confirmation, "If this is wrong, write to us at ross@rossprogram.org".
- Fixed a July bug: the guardian invite passed the guardian's own name
  where the template expects the student's, so invites read "Anne Byron is
  applying" or, usually, "A student is applying".

Step 3 is complete.

## Per-application guardians: done

- Migration `0014_guardian_per_application`: `application.guardian_user_id`,
  backfilled from each student's single link; `guardian_link` is now one
  row per (student, guardian) pair, holding only invite/acceptance state.
- `backend/src/db/queries/guardians.ts` is the only way to ask "who is the
  guardian for this application?". Parent portal, offers, payments,
  agreements, surveys, mentor roster, admin, export and Discord /whois all
  use it. A guardian sees and acts on exactly the applications naming them.
- A returning student's winter application starts with their last
  guardian; the student can name someone else until that guardian has
  *started on this application* (signed, uploaded aid docs, completed their
  part, or signed an agreement). Having accepted an earlier term's invite
  doesn't count. The fall guardian keeps the fall application.
- New applicants (including unfinished fall drafts) start with no guardian.
- A parent account can't claim a student another guardian is named for
  (`applicant_linked_elsewhere`); the student switches from their side.

### Found along the way
- **Switching `CURRENT_TERM_KEY` to winter is a manual, deliberate step**
  (after fall ends Dec 12, before Discord/mentor/Zoom work for winter). It
  is the moment Discord sync starts treating fall-only students as former
  students.
- **Section labels repeat across terms** (`TOPOLOGY-1` in fall and winter),
  and `discord_role` is unique on (kind, key). Winter Discord/Zoom
  provisioning will need term-qualified keys. Not needed to open
  applications.
- Fall-specific copy (offer emails, agreements text, `OfferTerms.tsx`) still
  says Sep 27 – Dec 12; it becomes term-aware in step 5, before winter
  offers go out.

## Rough order of work
1. Migration 0012 + term registry + per-term lookups + regression tests
   (the fall term keeps running untouched — verify Discord/agreements/surveys
   for a fall student who has a winter draft).
2. Applicant-type routing + eligibility gate + prefill/confirm.
3. Form variants (essays keep/rewrite, reflections, ranking, availability,
   aid-doc reuse, submit lock).
4. Consent capture (student + guardian).
5. Copy/price/date updates across landing, courses, parents, FAQ, privacy.
6. Admin badge/tags/filters + in-panel export.
7. Deploy, smoke-test each path with seeded accounts on staging, open.
8. Phase 2 items.

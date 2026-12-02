# RP2 Next Term: Reopening Applications — Spec for Returning Applicants & Students

Nov 21, 2026

## Summary

The ask: reopen applications for the next RP2 term (January 3 – March 13, 2027), with the form branching into three paths depending on who is applying. Everyone redoes course choices and availability; what differs is the essays.

| Path | Who | Essays | Courses + availability | Extra |
| --- | --- | --- | --- | --- |
| New applicant | Never submitted an application (unfinished applications count as new) | Write all essays | Fill in from scratch | none |
| Returning applicant | Submitted an application for an earlier term but did not attend (rejected, waitlisted, declined, withdrew) | For each essay, choose: keep previous answer or write a new one | Must reselect, nothing prefilled | Optional "what's changed since last time" box |
| Returning student | Attended at least one RP2 course, including students in a course right now | Replaced by a short reflection (2 required prompts + 1 optional) | Must reselect, nothing prefilled | Can't reselect a course they already completed |

All three paths also get the new GDPR-compliant marketing opt-in (unticked, optional), and every guardian gets their own opt-in at sign-off. Applications close **December 14, 2026**. The last section is a numbered brief you can hand straight to your coding agent.

## What's changing this term

The course format, price and dates change from last term, and the site needs to reflect all three.

| | This term |
| --- | --- |
| Dates | January 3 – March 13, 2027 (10 weeks) |
| Courses | Same 4 courses as last term |
| Weekly format | 1 problem session (2 hours) + 1 office hours session per week |
| New | Group oral quiz (30 minutes) every other week, 5 in total |
| Price | $2,250 |
| Application deadline | December 14, 2026 |

What this means for the site:

- **Landing page and course pages:** update the format, dates, price and deadline.
- **Application:** show the format, dates and price on the first page and again above Submit, so families know the commitment and the cost before they apply.
- **Availability:** the grid only collects scheduling data. How oral quiz groups are formed is worked out separately and is not part of this build.
- **Daylight saving:** no major clock change falls inside the term. The US switches on March 14, the day after the term ends, and Europe on March 28. So the form doesn't need a daylight-saving warning.

## Eligibility

RP2 takes high school students only, aged 18 or under. The first page of the application checks this before anything else.

- Ask for current grade (high school or the equivalent in their country) and date of birth.
- Eligible: currently in high school, and 18 or under on January 3, 2027 (the first day of the term).
- If not eligible, stop with: *"RP2 is for high school students aged 18 or under, so we can't accept an application from you this term."*
- Returning people who have since graduated or turned 19 get the same message. Their prefilled grade (last year's + 1) must be checked against this too.

## How the site recognizes returning people

Everyone who has applied before already has an account on the RP2 portal. They log in, and the application page shows a different view depending on their history. The system decides which path someone is on, not the applicant.

1. **Log in.** Returning people log in with their existing portal account. New applicants create an account as they do now. The landing page has one Apply button and says: *"Applied before or taken an RP2 course? Log in with your existing account. Please don't create a new one."*
2. **The application view depends on their record:**
   - Accepted and attended a course (including a course in progress now) → **returning student** view
   - Submitted an application but didn't attend → **returning applicant** view
   - No submitted application (never applied, or never finished an application, including ones left at awaiting guardian) → **new applicant** view, the standard form. Their account details are prefilled, but they fill in everything else.
3. **Catch duplicate accounts.** When someone creates a new account, check the email, and also name + date of birth, against existing accounts. On a likely match, show: *"It looks like you may already have an account. Log in instead?"* If they continue anyway, flag the account for an admin to merge by hand.
4. **Prefill, then reconfirm.** Returning people get name, date of birth, school, country, timezone and guardian details prefilled, but each must be confirmed or edited before continuing. Grade level is prefilled as last year's grade + 1 and stays editable.

## Returning applicants

Returning applicants choose essay by essay whether to keep or rewrite their answers. Course choices and availability always start blank.

**Essays:** keep or rewrite, per essay

- Each essay question shows the applicant's previous answer, read-only, under two radio buttons: **Keep my previous answer** / **Write a new answer**. Neither is preselected, so they must actively choose.
- "Write a new answer" opens an empty text box. Add a small "Start from my old answer" button that copies the old text in for editing, so they don't have to start from a blank page.
- Keep is only offered when the question is *word-for-word identical* to the one they answered. If we change or add a prompt this term, that essay must be written fresh.
- Hint text above the essays: *"If anything has changed since you last applied (new courses, competitions, projects, things you've been reading), we recommend updating your answers. Reviewers can see whether an answer was reused."*
- Store with each essay whether it was reused and which old application it came from (see Admin section).

**New optional box:** "What has changed since you last applied?" This gives the reviewer the update in one place, even for applicants who keep all their essays.

**Activities, competitions and coursework:** prefilled from the last application, fully editable.

**Course choices and availability:** blank, required. Nothing carries over from the old application, not even as a default.

**Not in this build:** old applications, ratings and reviewer notes on the review screen. The reviewer handles those separately.

## Returning students

Returning students write a short reflection instead of the full essays, then redo course choices and availability like everyone else. Students currently in a course can apply too.

**Reflection prompts.** Two are required, one is optional. No word limits.

| # | Prompt | Required |
| --- | --- | --- |
| 1 | Describe one idea, problem or moment from your time at RP2 that stuck with you, and why. | Yes |
| 2 | What do you want to get out of your next term at RP2? | Yes |
| 3 | Is there anything about your RP2 experience you'd like us to know, such as what worked well or what could be better? | No |

Prompt 3 is really program feedback, so label it on the form: *"This answer is not used in admission decisions."* Store it in its own field, and hide it from the review screen by default.

**What carries over:**

- The course(s) they took and the term are shown at the top of the form, read-only (pulled from our records, not typed by the student).
- Their old essays are not shown to them or required again.
- Contact, school and guardian details are prefilled and must be reconfirmed, as in the "How the site recognizes returning people" section.

**Course selection rules** (these matter more this term, since we're running the same 4 courses):

- A course they already completed is shown greyed out with "Already completed" and can't be selected.
- Follow-on courses (for example CGT-2 after CGT-1) are highlighted as "Recommended next step".

**Nothing about priority.** The form says nothing about priority or guaranteed places for returning students.

**Not in this build:** instructor notes. The reviewer collects those separately.

## Course choices and availability (all applicants)

Availability is what lets us place someone in a course, so the form should push for as many hours as possible. These fields are required for everyone and never prefilled.

**Course choices**

- Heading: **Rank the courses you'd like to take**
- Help text: *"Rank every course you'd be happy to take, starting with your top choice. Ranking more than one gives us more ways to place you."*
- Ranked preferences: the student gives each course they'd take a rank (1st, 2nd, 3rd, 4th) and leaves out any they wouldn't take. At least 1 ranked; no two courses can share a rank.
- Returning students can't rank a course they already completed.

**Availability**

- Heading: **When are you available each week?**
- Help text, shown above the grid in a highlighted box:

> *Please select every time you could realistically attend, not just the times you'd prefer. We build our course sections around applicants' availability, so **the more times you give us, the more likely we can place you in a course.***
>
> *Each week has one 2-hour problem session and one office hours session. Every other week there's also a 30-minute group oral quiz (5 in total).*

- Times are shown in the applicant's own timezone (confirmed just above the grid) and stored in UTC.
- A live counter under the grid: "You've selected **N hours** per week."
- **2-hour check:** if none of their selected times add up to a continuous 2-hour block, show: *"None of your times fit a 2-hour problem session. Please add some longer blocks."*
- Block submission if zero slots are selected.
- No low-availability warning.

## Marketing email consent (GDPR)

We add a separate, unticked, optional checkbox for future-program emails. Every guardian also gets their own box, whatever the student's age, so we can market to parents too. For students under 16, a guardian also has to confirm the student's opt-in. This is my reading of the rules, not legal advice; worth a quick check by whoever owns our privacy policy.

**The student checkbox, on the final page above Submit:**

> ☐ Yes, I'd like RP2 to email me about future programs, courses and events. I can unsubscribe at any time. (Privacy policy link)

**Rules for building it:**

1. **Unticked by default.** Never pre-ticked, not even for returning people who opted in before.
2. **Optional.** Submitting the application must work with it unticked. Don't bundle it into the "I agree to the terms" box.
3. **Specific.** The wording says what they'll get (future programs, courses, events) and who sends it (RP2).
4. **Every guardian gets their own box, whatever the student's age.** On the guardian sign-off page:

   > ☐ Yes, I'd like RP2 to email me about future programs, courses and events for my child. I can unsubscribe at any time.

   It must stay **optional**: guardians can finish sign-off without ticking it. Under GDPR we can't make marketing consent a condition of applying, so we can present it to every guardian but can't require it.
5. **Required for under-16s.** Under GDPR Article 8, consent from a child under 16 needs a parent's authorization. Some EU countries set the age lower, down to 13, but Germany keeps 16, so using 16 for everyone is the simplest safe rule. If the student is under 16 and ticked their box, the guardian page also shows: *"☐ I also agree to RP2 emailing my child about future programs."* The student's consent only becomes active once the guardian ticks this. For students 16 and over, the student's own tick is enough.
6. **Record proof.** Store, separately for the student and the guardian: consent yes/no, timestamp, the exact wording shown (as a version ID), who gave it, and which application it came from.
7. **Easy to withdraw.** Every marketing email has a one-click unsubscribe link that updates the record. Withdrawing must be as easy as opting in.
8. **Returning people who already opted in:** instead of the checkbox, show "You're subscribed to RP2 updates" with an "Unsubscribe" option. Leaving a fresh checkbox unticked shouldn't silently cancel consent they gave before. This applies to guardians too.
9. **Separate from application emails.** Decision emails, reminders and guardian requests aren't marketing and don't need this box. Say so in the privacy policy.
Sources: [GDPR Art. 8 text](https://gdpr.algolia.com/gdpr-article-8) · [Linklaters: Data Protected – Germany](https://www.linklaters.com/en/insights/data-protected/data-protected---germany) · [GDPR Local: digital age of consent by country](https://gdprlocal.com/digital-age-of-consent-under-the-gdpr/)

## Other rules

| Topic | Rule |
| --- | --- |
| Dates | Applications open as soon as the build is live and close December 14, 2026 (one deadline) |
| Decision date | Not announced: don't show a date for decisions anywhere on the site or in emails |
| Landing page | One Apply button; logging in routes people to the right view |
| Guardian sign-off | Required again every term; guardian details prefilled |
| Current students | Students in a course right now can apply for next term |
| One application | One application per account per term; trying again opens their existing application |
| After submitting | Not editable. Before Submit, show: "You won't be able to change your application after submitting." |
| Financial aid | Families fill out the (short) aid form again, not prefilled. Guardians who already uploaded aid documents don't upload them again: skip the document step and link their existing documents to the new application |

## Admin side and data

The admin panel and export need a few new fields so reviewing and placement work the same way as last term.

**New fields per application:**

| Field | Type | Notes |
| --- | --- | --- |
| `term_id` | text | Which term this application is for |
| `applicant_type` | new / returning_applicant / returning_student | Set by the system, not the applicant |
| `previous_application_ids` | list | Earlier applications by this student; used for routing and essay reuse, not shown on the review screen |
| `previous_courses_completed` | list | e.g. CGT-1; drives the "Already completed" lock |
| `essay_N_reused` | yes/no, per essay | Plus `essay_N_source_application_id` |
| `whats_changed` | text | Optional box for returning applicants |
| `reflection_1`, `reflection_2` | text | Returning students |
| `program_feedback` | text | Reflection prompt 3; hidden from the review screen by default |
| `course_preferences` | ordered list | Ranked course choices, 1st choice first |
| `availability_hours_total` | number | From the grid; alongside the existing availability and timezone fields |
| `marketing_consent` | yes/no | Plus `_at` (timestamp), `_wording_version`, `_given_by` |
| `guardian_authorized_student_consent` | yes/no | Under-16s only; the student's consent is active only when this is yes |
| `guardian_marketing_consent` | yes/no | The guardian's own opt-in, shown to every guardian; plus `_at`, `_wording_version` |
| `financial_aid_documents_reused` | yes/no | Plus a link to the earlier documents |

**Review screen:**

- A badge at the top showing the applicant type.
- A "Reused" tag on any reused essay.
- Shows only what they submitted for this term. No previous applications, old ratings, reviewer notes or instructor notes.
- Filters in the applicant list by applicant type and term.

**Export:**

- Keep the existing export columns in the same order and **add the new columns at the end**, because our review and placement spreadsheets are built on the current layout.
- The export must include **every status**, including awaiting guardian. Last term these were filtered out and we had to reconcile 8 missing rows by hand.
- A one-click "Export all applications" button in the admin panel, so we don't have to scrape the site again.
- A separate "Export marketing list" that only includes people with active consent: students (guardian-confirmed if under 16) and guardians who opted in, with a column saying which is which.

## Brief for the coding agent

Copy the block below into your agent. Everything in it is decided.

```
Goal: reopen the RP2 application form for the next term, with three applicant paths
(new, returning applicant, returning student). Keep the existing form for new applicants.

0. TERM DETAILS (update landing page, course pages, application)
   - Term: January 3 - March 13, 2027. Same 4 courses as last term.
   - Weekly format: 1 problem session (2 hours) + 1 office hours session, plus a
     30-minute group oral quiz every other week (5 in total).
   - Price: $2,250. Show format, dates and price on the application's first page
     and again above Submit.
   - Applications open as soon as this is live and close December 14, 2026.
     Do NOT show a decision date anywhere.

1. ROUTING (existing portal accounts)
   - One Apply button on the landing page. Returning people log in with their
     existing portal account; new applicants create one as now. Landing page copy:
     "Applied before or taken an RP2 course? Log in with your existing account.
     Please don't create a new one."
   - The application page shows a different view based on the account's history:
     accepted + attended (incl. a course in progress now) -> returning_student;
     any past SUBMITTED application that didn't lead to attending ->
     returning_applicant; otherwise (never applied, or only unfinished
     applications, incl. awaiting_guardian) -> new. Store as applicant_type.
   - On sign-up, check email and name + date of birth against existing accounts.
     Likely match -> "It looks like you may already have an account. Log in
     instead?"; if they continue, flag for manual admin merge.
   - Prefill name, date of birth, school, country, timezone, guardian details;
     each must be confirmed or edited. Grade prefilled as previous grade + 1, editable.
   - Eligibility check on the first page: ask current grade + date of birth.
     Eligible = currently in high school (or the equivalent in their country) AND
     18 or under on January 3, 2027. Otherwise stop with: "RP2 is for high school
     students aged 18 or under, so we can't accept an application from you this
     term." Applies to returning people too (check the prefilled grade).

2. RETURNING APPLICANT
   - Each essay: show previous answer read-only + radios "Keep my previous answer" /
     "Write a new answer" (none preselected, required). "Start from my old answer"
     button copies old text into the editor.
   - Offer Keep only if the prompt text is identical to the one answered before.
   - Hint text: "If anything has changed since you last applied (new courses,
     competitions, projects, things you've been reading), we recommend updating
     your answers. Reviewers can see whether an answer was reused."
   - Optional field "What has changed since you last applied?" (no word limit).
   - Activities/competitions prefilled, editable.
   - Store essay_N_reused + essay_N_source_application_id.

3. RETURNING STUDENT
   - Show past course(s) and term read-only from our records.
   - No standard essays. Instead, only these reflection prompts:
     R1 (required): "Describe one idea, problem or moment from your time at RP2
        that stuck with you, and why."
     R2 (required): "What do you want to get out of your next term at RP2?"
     R3 (optional): "Is there anything about your RP2 experience you'd like us
        to know, such as what worked well or what could be better?"
     No word limits on any of them.
        Label: "This answer is not used in admission decisions." Store as
        program_feedback, hidden from the review screen by default.
   - Completed courses: greyed out, "Already completed", not selectable.
     Follow-on courses tagged "Recommended next step".
   - Say nothing about priority or guaranteed places.

4. COURSES + AVAILABILITY (ALL PATHS, NEVER PREFILLED)
   - Courses: ranked preferences. Heading "Rank the courses you'd like to take",
     help text "Rank every course you'd be happy to take, starting with your top
     choice. Ranking more than one gives us more ways to place you." Student
     ranks each course they'd take (1st-4th) and leaves out any they wouldn't.
     Min 1 ranked, no shared ranks; completed courses can't be ranked.
     Store as course_preferences (ordered list).
   - Availability grid in the applicant's confirmed timezone, stored in UTC.
     Highlighted help text above the grid:
     "Please select every time you could realistically attend, not just the times
     you'd prefer. We build our course sections around applicants' availability,
     so the more times you give us, the more likely we can place you in a course."
     (bold the second sentence) Then: "Each week has one 2-hour problem session
     and one office hours session. Every other week there's also a 30-minute
     group oral quiz (5 in total)."
   - Live counter "You've selected N hours per week." Store availability_hours_total.
   - If no selected times form a continuous 2-hour block: warning "None of your
     times fit a 2-hour problem session. Please add some longer blocks."
   - Block submission at 0 slots. No low-availability warning.
   - No daylight-saving warning needed.

5. MARKETING CONSENT (GDPR)
   - Final page, separate from the terms checkbox, optional, UNTICKED by default:
     "Yes, I'd like RP2 to email me about future programs, courses and events.
     I can unsubscribe at any time." + privacy policy link.
   - EVERY guardian, whatever the student's age, sees on the sign-off page an
     optional, unticked box for their own email: "Yes, I'd like RP2 to email me
     about future programs, courses and events for my child. I can unsubscribe at
     any time." Sign-off must be completable without ticking it.
   - Student under 16 who ticked their box: the guardian page also shows "I also
     agree to RP2 emailing my child about future programs." The student's consent
     is active only once the guardian ticks this. 16+: the student's tick is enough.
   - Store for the student: marketing_consent, _at, _wording_version, _given_by,
     guardian_authorized_student_consent, source application id. Store for the
     guardian: guardian_marketing_consent, _at, _wording_version.
   - Already-consented returning users (students and guardians) see "You're
     subscribed to RP2 updates" + Unsubscribe instead of the box; an unticked box
     never revokes consent.
   - One-click unsubscribe link in every marketing email, updating the record.

6. ADMIN + EXPORT
   - Review screen: applicant_type badge, "Reused" tag per essay. Show only what
     was submitted for this term: no previous applications, old ratings,
     reviewer notes or instructor notes.
   - Applicant list filters: applicant_type, term_id.
   - "Export all applications" button: ALL statuses incl. awaiting_guardian;
     existing columns unchanged and in the same order, new columns appended at the end.
   - "Export marketing list": active consent only: students (guardian-confirmed if
     under 16) and opted-in guardians, with a column saying which.

7. OTHER RULES
   - Guardian sign-off required again every term.
   - One application per account per term; a second attempt opens the existing one.
   - Applications are NOT editable after submitting. Before Submit, show: "You won't
     be able to change your application after submitting."
   - Financial aid: returning families fill out the aid form again (no prefill).
     If the guardian already uploaded aid documents, skip the upload step and
     link the existing documents to the new application
     (financial_aid_documents_reused).
```

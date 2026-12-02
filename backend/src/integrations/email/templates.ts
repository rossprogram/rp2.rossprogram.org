/*
 * Email templates. Plain HTML + text strings, deliberately simple — the
 * transactional email volume for the pilot is low, and MJML/handlebars are
 * overkill.
 *
 * The sign-in link email lives on magic-link.ts because the phrasing is tied
 * to auth policy (single-use, 15 min TTL). Program-flow emails live here.
 */

import { TERMS, formatLongDate, formatTermDates } from '@rp2/shared';

export type RenderedEmail = {
  subject: string;
  text: string;
  html: string;
};

export function renderGuardianInviteEmail(params: {
  applicantName: string;
  magicLinkUrl: string;
}): RenderedEmail {
  const { applicantName, magicLinkUrl } = params;
  const displayName = applicantName.trim() || 'A student';
  return {
    subject: `${displayName} is applying to ℝℙ² — please review and sign`,
    text: [
      'Hello,',
      '',
      `${displayName} has listed you as their parent or guardian on their application to ℝℙ², the online program of the Ross Mathematics Foundation.`,
      '',
      'Please open your ℝℙ² parent portal to review the application, sign consent, and (if you are requesting financial aid) upload supporting documentation:',
      magicLinkUrl,
      '',
      'This link expires in 15 minutes. If it expires, ask your student to resend it from their application.',
      '',
      'If you did not expect this email, you can ignore it.',
      '',
      '— Ross Mathematics Foundation',
    ].join('\n'),
    html: `
      <p>Hello,</p>
      <p><b>${escapeHtml(displayName)}</b> has listed you as their parent or guardian on their application to ℝℙ², the online program of the Ross Mathematics Foundation.</p>
      <p>Please open your ℝℙ² parent portal to review the application, sign consent, and (if you are requesting financial aid) upload supporting documentation:</p>
      <p><a href="${escapeHtml(magicLinkUrl)}">${escapeHtml(magicLinkUrl)}</a></p>
      <p>This link expires in 15 minutes. If it expires, ask your student to resend it from their application.</p>
      <p>If you did not expect this email, you can ignore it.</p>
      <p>— Ross Mathematics Foundation</p>
    `,
  };
}

export function renderGuardianCompletedEmail(params: {
  applicantName: string;
}): RenderedEmail {
  const displayName = params.applicantName.trim() || 'the applicant';
  return {
    subject: `${displayName}'s ℝℙ² application has been submitted`,
    text: [
      'Hello,',
      '',
      `The parent portal tasks for ${displayName}'s application to ℝℙ² are now complete. The application has been submitted for review.`,
      '',
      'You will hear from us with an admissions decision.',
      '',
      '— Ross Mathematics Foundation',
    ].join('\n'),
    html: `
      <p>Hello,</p>
      <p>The parent portal tasks for <b>${escapeHtml(displayName)}</b>'s application to ℝℙ² are now complete. The application has been submitted for review.</p>
      <p>You will hear from us with an admissions decision.</p>
      <p>— Ross Mathematics Foundation</p>
    `,
  };
}

export function renderApplicantInviteEmail(params: {
  guardianName: string;
  magicLinkUrl: string;
}): RenderedEmail {
  const inviter = params.guardianName.trim() || 'A parent or guardian';
  return {
    subject: `${inviter} invited you to apply to ℝℙ²`,
    text: [
      'Hello,',
      '',
      `${inviter} has invited you to apply to ℝℙ², the online program of the Ross Mathematics Foundation.`,
      '',
      'Follow this link to start your application:',
      params.magicLinkUrl,
      '',
      'This link expires in 15 minutes. If it expires, ask your parent or guardian to resend it from their portal.',
      '',
      'If you were not expecting this email, you can ignore it.',
      '',
      '— Ross Mathematics Foundation',
    ].join('\n'),
    html: `
      <p>Hello,</p>
      <p><b>${escapeHtml(inviter)}</b> has invited you to apply to ℝℙ², the online program of the Ross Mathematics Foundation.</p>
      <p>Follow this link to start your application:</p>
      <p><a href="${escapeHtml(params.magicLinkUrl)}">${escapeHtml(params.magicLinkUrl)}</a></p>
      <p>This link expires in 15 minutes. If it expires, ask your parent or guardian to resend it from their portal.</p>
      <p>If you were not expecting this email, you can ignore it.</p>
      <p>— Ross Mathematics Foundation</p>
    `,
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * "Something changed on your application" — deliberately says nothing about
 * the decision itself. The portal is the authority, so one template covers
 * accept, waitlist, and reject, and nothing sensitive lands in an inbox that
 * may be shared or forwarded.
 */
export function renderOfferPublishedEmail(params: {
  studentName: string | null;
  portalUrl: string;
}): RenderedEmail {
  const who = params.studentName?.trim() || 'your student';
  return {
    subject: `An update on ${who}'s ℝℙ² application`,
    text: [
      'Hello,',
      '',
      `There is an update on ${who}'s application to ℝℙ², the online program of the Ross Mathematics Foundation.`,
      '',
      'Please sign in to your portal to see it:',
      params.portalUrl,
      '',
      'If an offer of admission is waiting for you there, the portal is also where you accept or decline it.',
      '',
      '— Ross Mathematics Foundation',
    ].join('\n'),
    html: `
      <p>Hello,</p>
      <p>There is an update on <b>${escapeHtml(who)}</b>'s application to ℝℙ², the online program of the Ross Mathematics Foundation.</p>
      <p>Please sign in to your portal to see it:</p>
      <p><a href="${escapeHtml(params.portalUrl)}">${escapeHtml(params.portalUrl)}</a></p>
      <p>If an offer of admission is waiting for you there, the portal is also where you accept or decline it.</p>
      <p>— Ross Mathematics Foundation</p>
    `,
  };
}

/** "ℝℙ² Winter 2027, January 3 through March 13, 2027" plus any break. */
function termPhrase(term: string): string {
  const t = TERMS.find((x) => x.key === term) ?? TERMS[0]!;
  const dates = formatTermDates(t.key).replace(' – ', ' through ');
  const breaks = t.breaks.map((b) => `, with a break for ${b.reason}`).join('');
  return `ℝℙ² ${t.label}, ${dates}${breaks}`;
}

function classesBegin(term: string): string {
  const t = TERMS.find((x) => x.key === term) ?? TERMS[0]!;
  return formatLongDate(t.start).replace(/, \d{4}$/, '');
}

export function renderEnrolledEmail(params: {
  /** The application's term: the email states its dates. */
  term: string;
  studentName: string | null;
  courseLabel: string | null;
  section: string | null;
  cohort: string | null;
  problemSession: string | null;
  officeHours: string | null;
  portalUrl: string;
}): RenderedEmail {
  const who = params.studentName?.trim() || 'your student';
  const course = params.courseLabel ?? 'your course';

  const facts: string[] = [];
  if (params.courseLabel) facts.push(`Course: ${params.courseLabel}`);
  if (params.section) facts.push(`Section: ${params.section}`);
  if (params.cohort) facts.push(`Group: ${params.cohort}`);
  if (params.problemSession) {
    facts.push(`Problem session: ${params.problemSession} (your local time)`);
  }
  if (params.officeHours) {
    facts.push(`Office hours: ${params.officeHours} (your local time)`);
  }

  return {
    subject: `${who} is enrolled in ℝℙ²`,
    text: [
      'Thank you — enrollment is complete.',
      '',
      `${who} has a confirmed seat in ${course} for ${termPhrase(params.term)}.`,
      '',
      ...(facts.length > 0 ? [...facts, ''] : []),
      'Before classes begin we will send details about Zoom, Discord, and Gradescope, along with the first problem set.',
      '',
      'You can review these details any time in your portal:',
      params.portalUrl,
      '',
      'We are glad to have you with us.',
      '',
      '— Ross Mathematics Foundation',
    ].join('\n'),
    html: `
      <p>Thank you — enrollment is complete.</p>
      <p><b>${escapeHtml(who)}</b> has a confirmed seat in ${escapeHtml(course)} for ${escapeHtml(termPhrase(params.term))}.</p>
      ${facts.length > 0 ? `<ul>${facts.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul>` : ''}
      <p>Before classes begin we will send details about Zoom, Discord, and Gradescope, along with the first problem set.</p>
      <p>You can review these details any time in your portal:</p>
      <p><a href="${escapeHtml(params.portalUrl)}">${escapeHtml(params.portalUrl)}</a></p>
      <p>We are glad to have you with us.</p>
      <p>— Ross Mathematics Foundation</p>
    `,
  };
}

/*
 * The nudge, sent to whichever party still owes a signature.
 *
 * Deliberately names the other party's state: the common failure is not that
 * someone refuses to sign, it is that each side assumes the other has. The
 * student is usually the engaged one, so telling them their guardian is
 * outstanding is the message most likely to actually move.
 */
export function renderSignatureReminderEmail(params: {
  /** The application's term: the email says when its classes begin. */
  term: string;
  studentName: string | null;
  /** Who is being written to. */
  recipientKind: 'student' | 'guardian';
  /** What THEY still owe. */
  ownOutstanding: string[];
  /** What the OTHER party still owes. */
  otherOutstanding: string[];
  portalUrl: string;
}): RenderedEmail {
  const who = params.studentName ?? 'your student';
  const other = params.recipientKind === 'student' ? 'your parent or guardian' : who;
  const begins = classesBegin(params.term);

  const lines: string[] = [];
  if (params.ownOutstanding.length > 0) {
    lines.push('Still to sign:', ...params.ownOutstanding.map((d) => `  • ${d}`), '');
  }
  if (params.otherOutstanding.length > 0) {
    lines.push(
      `Still waiting on ${other}:`,
      ...params.otherOutstanding.map((d) => `  • ${d}`),
      '',
    );
  }

  const subject =
    params.ownOutstanding.length > 0
      ? 'Please sign before ℝℙ² classes begin'
      : `Waiting on ${other} before ℝℙ² classes begin`;

  return {
    subject,
    text: [
      params.recipientKind === 'student'
        ? `Classes begin ${begins}.`
        : `Classes begin ${begins} for ${who}.`,
      '',
      'Before then, both the participant and their parent or guardian need to sign the Code of Conduct and the Program Participation Agreement.',
      '',
      ...lines,
      'You can do this in the portal:',
      params.portalUrl,
      '',
      '— Ross Mathematics Foundation',
    ].join('\n'),
    html: `
      <p>${escapeHtml(
        params.recipientKind === 'student'
          ? `Classes begin ${begins}.`
          : `Classes begin ${begins} for ${who}.`,
      )}</p>
      <p>Before then, both the participant and their parent or guardian need to sign the Code of Conduct and the Program Participation Agreement.</p>
      ${
        params.ownOutstanding.length > 0
          ? `<p>Still to sign:</p><ul>${params.ownOutstanding
              .map((d) => `<li>${escapeHtml(d)}</li>`)
              .join('')}</ul>`
          : ''
      }
      ${
        params.otherOutstanding.length > 0
          ? `<p>Still waiting on ${escapeHtml(other)}:</p><ul>${params.otherOutstanding
              .map((d) => `<li>${escapeHtml(d)}</li>`)
              .join('')}</ul>`
          : ''
      }
      <p>You can do this in the portal:</p>
      <p><a href="${escapeHtml(params.portalUrl)}">${escapeHtml(params.portalUrl)}</a></p>
      <p>— Ross Mathematics Foundation</p>
    `,
  };
}

/**
 * Asking a family to fill in the term survey. One email per address: a
 * guardian with two enrolled students gets one email naming both.
 */
export function renderSurveyRequestEmail(params: {
  recipientKind: 'student' | 'guardian';
  /** The students this recipient is being asked about. */
  studentNames: string[];
  portalUrl: string;
}): RenderedEmail {
  const named = params.studentNames.filter((n) => n.trim() !== '');
  const about =
    named.length === 0
      ? 'your student'
      : named.length === 1
        ? named[0]!
        : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;

  const ask =
    params.recipientKind === 'student'
      ? 'We want to know how ℝℙ² is going for you so far. Please take a couple of minutes to fill out a short survey.'
      : `We would like to hear how the start of ℝℙ² has gone for ${about}, from your side. Please take a couple of minutes to fill out a short survey${named.length > 1 ? ' for each student' : ''}.`;

  const how =
    params.recipientKind === 'student'
      ? 'Sign in to the portal and open the survey here:'
      : 'Sign in to the parent portal and open the survey from your student’s page:';

  return {
    subject:
      params.recipientKind === 'student'
        ? 'How is ℝℙ² going? A short survey'
        : `How is ℝℙ² going for ${about}? A short survey`,
    text: [
      'Hello,',
      '',
      ask,
      '',
      how,
      params.portalUrl,
      '',
      'Thank you,',
      '— Ross Mathematics Foundation',
    ].join('\n'),
    html: `
      <p>Hello,</p>
      <p>${escapeHtml(ask)}</p>
      <p>${escapeHtml(how)}</p>
      <p><a href="${escapeHtml(params.portalUrl)}">${escapeHtml(params.portalUrl)}</a></p>
      <p>Thank you,<br>— Ross Mathematics Foundation</p>
    `,
  };
}

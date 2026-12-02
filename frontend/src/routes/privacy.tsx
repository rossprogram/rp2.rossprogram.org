import { createRoute, Link } from '@tanstack/react-router';
import { rootRoute } from './root';

function PrivacyPage() {
  return (
    <main className="max-w-3xl mx-auto px-6 py-12">
      <p className="smallcaps text-accent mb-6">Privacy policy</p>
      <h1 className="font-serif text-4xl font-semibold leading-tight mb-4">
        Privacy at ℝℙ².
      </h1>
      <p className="text-muted italic mb-10">
        Effective December&nbsp;2, 2026.
      </p>

      <div className="prose-mm">
        <p>
          This policy describes what personal information ℝℙ² collects, how we
          use it, and the choices you have. ℝℙ² is operated by the{' '}
          <b>Ross Mathematics Foundation</b> (referred to below as
          &ldquo;we&rdquo; or &ldquo;the program&rdquo;).
        </p>
        <p>
          If any of this is unclear, please write to{' '}
          <a href="mailto:ross@rossprogram.org" className="font-mono">
            ross@rossprogram.org
          </a>{' '}
          — we would rather you ask than guess.
        </p>

        <H2>Information we collect</H2>

        <p>
          <b>Account information.</b> When you request a sign-in link we
          record your email address, the date and time of the request, and
          the IP address that made it. On your first sign-in we ask for
          your date of birth so we can confirm you are at least thirteen.
          We store the date of birth on your account; we do not share it
          with reviewers.
        </p>
        <p>
          <b>Application information.</b> The application collects the
          responses you provide: your name, school, city / state / country,
          time zone, weekly availability, prior program history, course
          preferences, parent or guardian contact information, an
          uploaded school transcript, optional financial-aid documentation,
          and short written reflections on your mathematical experience.
        </p>
        <p>
          <b>Uploaded documents.</b> Transcripts and financial-aid
          documents you attach are stored as files in private Amazon S3
          buckets. Only staff involved in application review, admissions,
          or financial aid can access them.
        </p>
        <p>
          <b>Session information.</b> When you sign in, we place a signed,
          HTTP-only session cookie on your browser so you stay signed in.
          We do not use advertising cookies or build advertising profiles.
        </p>
        <p>
          <b>Website analytics.</b> We use Google Analytics to understand,
          in aggregate, how visitors find and move through this website
          &mdash; for example, which pages people read before they start an
          application. Google Analytics sets cookies in your browser and
          receives your IP address and general information about your
          device and browser. We do not link this website-analytics data to
          your account or application, and we do not use it for
          advertising. Participation records for enrolled students are a
          separate thing, described under{' '}
          <i>Attendance and participation</i> below.
          You can opt out with the{' '}
          <a
            href="https://tools.google.com/dlpage/gaoptout"
            target="_blank"
            rel="noreferrer noopener"
          >
            Google Analytics Opt-out Browser Add-on
          </a>
          .
        </p>

        <H2>Attendance and participation</H2>

        <p>
          Once a student is <b>enrolled</b>, we keep a record of their
          participation in the program. We do this because taking part is
          what the program is: the participation agreement asks students to
          attend their weekly problem session and office hours, and we
          cannot support a student who is drifting if we cannot tell that
          they are. This applies only to enrolled students, and only during
          the term.
        </p>
        <p>What we record:</p>
        <ul>
          <li>
            <b>Zoom</b> &mdash; which scheduled sessions a student joined,
            when they joined and left, and how long they were connected.
          </li>
          <li>
            <b>Discord</b> &mdash; how many messages a student posted in
            each program channel each day, and how long they spent in voice
            channels. <b>We do not receive the contents of messages.</b> The
            program&rsquo;s Discord bot is configured without the permission
            that would let Discord send us message text, so we cannot read
            what a student wrote even if we wanted to.
          </li>
        </ul>
        <p>
          We do not track anything outside program spaces, we do not record
          which websites a student visits, and we do not combine this with
          the website analytics described above.
        </p>
        <p>
          Program staff can see these records for the students they teach.
          We use them to notice when someone has gone quiet and to reach
          out, and in aggregate to understand whether the format worked. We
          do not publish them, rank students by them, or share them outside
          the program.
        </p>
        <p>
          Participation records are deleted <b>twelve months</b> after the
          end of the term they belong to. Students and guardians may ask to
          see them, or ask us to correct them, at any time &mdash; see{' '}
          <i>Your rights</i> below.
        </p>

        <H2>How we use it</H2>

        <p>
          We use the information you provide to:
        </p>
        <ul className="mt-3 space-y-2 list-disc pl-6">
          <li>review your application and communicate our decision;</li>
          <li>
            schedule courses and cohorts around admitted students&rsquo;
            availability;
          </li>
          <li>
            send you the small number of transactional emails the program
            requires — a sign-in link when you request one, an application
            receipt, an offer letter, class reminders, and program
            announcements;
          </li>
          <li>
            operate the program day to day, including grading, feedback,
            and moderation of the community space.
          </li>
        </ul>
        <p className="mt-4">
          We do not sell your information. We do not send you marketing
          from other organizations. We do not build advertising profiles.
        </p>

        <H2>Email about future programs</H2>

        <p>
          Separately, you can choose to hear from ℝℙ² about future programs,
          courses and events. This is optional, off unless you tick the box,
          and never a condition of applying or taking part. Applicants are
          asked on the last page of the application; every parent or
          guardian is asked, for themselves, when they sign off.
        </p>
        <p>
          For a student under sixteen, their own &ldquo;yes&rdquo; only takes
          effect once a parent or guardian also agrees. When anyone agrees we
          record what they were shown, when, and who agreed, so we can show
          that consent was given.
        </p>
        <p>
          You can unsubscribe at any time, from your account or from any such
          email, and it is as easy as subscribing was. Unsubscribing does not
          affect your application.
        </p>
        <p>
          Emails about your application itself &mdash; sign-in links,
          receipts, requests to a parent or guardian, decisions, offers and
          class reminders &mdash; are not marketing. You receive those whether
          or not you subscribe.
        </p>

        <H2>Where it lives</H2>

        <p>
          The program&rsquo;s database and file storage are hosted in
          Amazon Web Services facilities in the United States (regions
          <span className="font-mono"> us-east-1</span> and{' '}
          <span className="font-mono">us-east-2</span>). Backups of the
          database and uploaded files are retained in the same region for
          disaster recovery.
        </p>

        <H2>Service providers</H2>

        <p>
          We use a small number of trusted service providers to operate the
          program:
        </p>
        <ul className="mt-3 space-y-2 list-disc pl-6">
          <li>
            <b>Amazon Web Services</b> — email delivery (SES), database
            hosting, and file storage (S3);
          </li>
          <li>
            <b>Google Analytics</b> — aggregate site-usage analytics;
          </li>
          <li>
            <b>Zoom</b> — live class sessions and office hours, for
            enrolled students only;
          </li>
          <li>
            <b>Gradescope</b> — problem-set submission and feedback, for
            enrolled students only;
          </li>
          <li>
            <b>Discord</b> — moderated program community, for enrolled
            students only;
          </li>
          <li>
            <b>Stripe</b> — tuition payment, for enrolled students only.
          </li>
        </ul>
        <p className="mt-4">
          Each of these providers has its own privacy practices. Where an
          enrolled student needs an account with one of these services,
          we&rsquo;ll walk families through what that entails before term
          begins.
        </p>

        <H2>How long we keep it</H2>

        <p>
          Application data — the responses, uploaded transcript, and any
          aid documents — is retained for <b>three years</b> after your
          final interaction with the program, so we can respond to
          transcript-verification requests, honor re-application, and
          maintain program records. After three years we permanently
          delete uploaded documents and pseudonymize the remaining
          application responses.
        </p>
        <p>
          You may request earlier deletion by writing to{' '}
          <a href="mailto:ross@rossprogram.org" className="font-mono">
            ross@rossprogram.org
          </a>
          . We will honor the request within thirty days, except where a
          legal or accounting obligation requires us to keep specific
          records longer.
        </p>

        <H2>Your rights</H2>

        <p>
          You can, at any time and free of charge:
        </p>
        <ul className="mt-3 space-y-2 list-disc pl-6">
          <li>ask for a copy of the personal information we hold about you;</li>
          <li>ask us to correct information that is inaccurate or incomplete;</li>
          <li>ask us to delete your information, subject to the retention note above;</li>
          <li>withdraw your application before an admission decision is issued.</li>
        </ul>
        <p className="mt-4">
          To exercise any of these rights, write to{' '}
          <a href="mailto:ross@rossprogram.org" className="font-mono">
            ross@rossprogram.org
          </a>{' '}
          from the email address associated with your account.
        </p>

        <H2>Security</H2>

        <p>
          All traffic between your browser and our servers is encrypted in
          transit with TLS. Files and the database are stored in AWS with
          server-side encryption at rest. Access to production systems is
          restricted to authorized program staff on hardened accounts.
          Sign-in uses one-time email links, not passwords, which
          eliminates password-reuse risk.
        </p>
        <p>
          No online system is perfectly secure. If you notice a security
          issue, please write to{' '}
          <a href="mailto:ross@rossprogram.org" className="font-mono">
            ross@rossprogram.org
          </a>{' '}
          and we&rsquo;ll look into it promptly.
        </p>

        <H2>Applicants under 18</H2>

        <p>
          ℝℙ² is designed for high-school students. Accounts are limited to
          people aged <b>thirteen or older</b>. We collect a date of birth
          at sign-in and reject accounts below that threshold.
        </p>
        <p>
          For students under eighteen, the application also collects
          parent or guardian contact information. A parent or guardian
          signature is required to submit an application. Parents and
          guardians may write to us at{' '}
          <a href="mailto:ross@rossprogram.org" className="font-mono">
            ross@rossprogram.org
          </a>{' '}
          to review, correct, or delete their student&rsquo;s information
          at any time.
        </p>

        <H2>Changes to this policy</H2>

        <p>
          If we make material changes, we will update the effective date
          at the top of this page and, where reasonable, notify you by
          email before the change takes effect.
        </p>

        <H2>Contact</H2>

        <p>
          Questions about this policy or how we handle your information:
        </p>
        <p className="mt-2">
          Ross Mathematics Foundation
          <br />
          <a href="mailto:ross@rossprogram.org" className="font-mono">
            ross@rossprogram.org
          </a>
        </p>

        <div className="mt-12 flex flex-wrap items-center gap-4">
          <Link to="/" className="btn btn-ghost no-underline">
            ← Back to the program page
          </Link>
          <Link to="/terms" className="btn btn-ghost no-underline">
            Terms of use →
          </Link>
        </div>
      </div>
    </main>
  );
}

function H2({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="font-serif text-2xl font-semibold mt-10 mb-3">{children}</h2>
  );
}

export const privacyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/privacy',
  component: PrivacyPage,
});

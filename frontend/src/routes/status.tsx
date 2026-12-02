import { createRoute, Link, redirect } from '@tanstack/react-router';
import { rootRoute } from './root';
import { Prose } from '../components/Layout';
import { fetchMe, fetchApplication } from '../api/client';
import { useApplication } from '../features/applicant/useApplication';
import { OfferPanel } from '../features/offer/OfferPanel';
import { ApplicationsClosed } from '../features/applicant/ApplicationsClosed';
import { StartApplicationCard } from '../features/applicant/StartApplicationCard';
import { APPLICATIONS_OPEN } from '@rp2/shared';

async function ensureAuth({
  context,
}: {
  context: { queryClient: import('@tanstack/react-query').QueryClient };
}) {
  const me = await fetchMe();
  if (!me) throw redirect({ to: '/auth/request' });
  await context.queryClient.ensureQueryData({
    queryKey: ['application'],
    queryFn: fetchApplication,
  });
}

function StatusPage() {
  const q = useApplication();
  const app = q.data;
  const status = app?.status ?? 'draft';
  // Looking at an earlier term's application while a new round is open.
  const startCard = app?.canStartApplication ? (
    <StartApplicationCard term={app.applicationTerm} />
  ) : null;

  if (status === 'draft') {
    // An unfinished draft from an earlier term cannot be finished; the new
    // round's application is the way in.
    if (startCard) return <Prose>{startCard}</Prose>;
    if (!APPLICATIONS_OPEN) return <ApplicationsClosed />;
    return (
      <Prose>
        <p className="smallcaps text-accent mb-6">Application status</p>
        <h1 className="mb-4">Your application is still a draft.</h1>
        <p className="text-muted mb-8">
          Nothing has been submitted yet. Return to your application to keep
          working — everything is autosaved.
        </p>
        <Link to="/apply" className="btn btn-primary no-underline">
          Continue your application →
        </Link>
      </Prose>
    );
  }

  if (status === 'awaiting_guardian') {
    const guardianEmail = app?.guardian?.guardianEmail ?? null;
    return (
      <Prose>
        {startCard}
        <p className="smallcaps text-accent mb-6">Application status</p>
        <h1 className="mb-4">Your part is in.</h1>
        <p className="text-lg text-ink/90 mb-6">
          We&rsquo;ve emailed{' '}
          {guardianEmail ? (
            <em>{guardianEmail}</em>
          ) : (
            <em>your parent or guardian</em>
          )}{' '}
          to sign consent and (if you requested aid) upload supporting
          documentation. Once they complete their part, your application will
          move into review.
        </p>
        <p className="text-muted italic mb-10">
          You will receive an email when there is any update.
        </p>
        <Link to="/apply" className="btn btn-ghost no-underline">
          Review my responses
        </Link>
      </Prose>
    );
  }

  // Once there is an offer, it IS the status page — the panel carries the
  // headline, the terms, and the accept/decline controls.
  const offerLed =
    status === 'accepted' ||
    status === 'awaiting_payment' ||
    status === 'enrolled' ||
    status === 'declined';

  return (
    <Prose>
      {startCard}
      <p className="smallcaps text-accent mb-6">Application status</p>

      {offerLed ? (
        <OfferPanel appId={app?.id} />
      ) : (
        <>
          <h1 className="mb-4">
            {status === 'submitted' || status === 'under_review'
              ? 'Your application is in.'
              : status === 'waitlisted'
                ? 'You are on the waitlist.'
                : status === 'rejected'
                  ? 'A decision has been made.'
                  : 'Your application has been withdrawn.'}
          </h1>

          <p className="text-lg text-ink/90 mb-6">
            <StatusLine status={status} submittedAt={app?.submittedAt ?? null} />
          </p>
        </>
      )}

      <p className="text-muted mb-10 italic">
        You will receive an email at{' '}
        <em>the address associated with your account</em> when there is any
        update to your application.
      </p>

      <div className="flex items-center gap-4">
        {/* Once there is an offer, the agreements are the next thing to do —
            and the thing that gates taking part at all. */}
        {offerLed && status !== 'declined' ? (
          <Link to="/agreements" className="btn btn-primary no-underline">
            Program agreements →
          </Link>
        ) : null}
        {status === 'enrolled' ? (
          <Link to="/survey" className="btn btn-primary no-underline">
            Student survey →
          </Link>
        ) : null}
        <Link to="/apply" className="btn btn-ghost no-underline">
          Review my responses
        </Link>
      </div>
    </Prose>
  );
}

function StatusLine({
  status,
  submittedAt,
}: {
  status: string;
  submittedAt: number | null;
}) {
  const submitted = submittedAt
    ? new Date(submittedAt * 1000).toLocaleString(undefined, {
        dateStyle: 'long',
        timeStyle: 'short',
      })
    : null;
  switch (status) {
    case 'submitted':
    case 'under_review':
      return (
        <>
          We received your application
          {submitted ? (
            <>
              {' '}
              on <em>{submitted}</em>
            </>
          ) : null}{' '}
          and it is now with the review team.
        </>
      );
    case 'accepted':
      // Only reached when a decision is recorded but the offer has not been
      // published to the family yet.
      return (
        <>Welcome to the program. Your offer letter and next steps are on the way.</>
      );
    case 'waitlisted':
      return <>You are on the waitlist. If space opens, we will be in touch.</>;
    case 'rejected':
      return (
        <>
          Thank you for applying. We were not able to offer you a spot this term.
        </>
      );
    case 'withdrawn':
      return <>Your application has been withdrawn at your request.</>;
    default:
      return null;
  }
}

export const statusRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/status',
  beforeLoad: ensureAuth,
  component: StatusPage,
});

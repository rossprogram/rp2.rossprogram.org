import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createRoute, Link, useParams, redirect } from '@tanstack/react-router';
import { rootRoute } from './root';
import { fetchMe, fetchApplication, listFiles } from '../api/client';
import { SectionHeading } from '../components/Layout';
import { SavedIndicator } from '../features/applicant/SavedIndicator';
import { SectionNav, nextSectionSlug } from '../features/applicant/SectionNav';
import { Field, RequiredMark } from '../features/applicant/Field';
import {
  useApplication,
  useKeepEssay,
  useSaveResponses,
} from '../features/applicant/useApplication';
import {
  APPLICATIONS_OPEN,
  readEssayChoices,
  sectionBySlug,
  questionsInSection,
} from '@rp2/shared';
import { buildFormContext } from '../features/applicant/formContext';

async function ensureAuthAndSection({
  context,
  params,
}: {
  context: { queryClient: import('@tanstack/react-query').QueryClient };
  params: { section: string };
}) {
  const me = await fetchMe();
  if (!me) throw redirect({ to: '/auth/request' });
  if (me.roles.includes('guardian') && !me.roles.includes('applicant')) {
    throw redirect({ to: '/parent' });
  }
  const section = sectionBySlug(params.section);
  if (!section) throw redirect({ to: '/apply' });
  const app = await context.queryClient.ensureQueryData({
    queryKey: ['application'],
    queryFn: fetchApplication,
  });
  if (app.status !== 'draft' && app.status !== 'awaiting_guardian') {
    throw redirect({ to: '/status' });
  }
  // An earlier term's unfinished draft is frozen; /status offers the new one.
  if (app.canStartApplication && app.status === 'draft') throw redirect({ to: '/status' });
  // /apply explains that applications are closed.
  if (!APPLICATIONS_OPEN && app.status === 'draft') throw redirect({ to: '/apply' });
}

function SectionPage() {
  const { section: slug } = useParams({ from: applySectionRoute.id });
  const q = useApplication();
  const filesQuery = useQuery({
    queryKey: ['files'],
    queryFn: async () => (await listFiles()).files,
  });
  const save = useSaveResponses();
  const keep = useKeepEssay();

  const section = useMemo(() => sectionBySlug(slug)!, [slug]);
  const applicantType = q.data?.applicantType ?? null;
  const questions = useMemo(
    () => questionsInSection(section.key, applicantType),
    [section.key, applicantType],
  );

  const responses = q.data?.responses ?? {};
  const files = filesQuery.data ?? [];
  const ctx = buildFormContext(q.data, files);
  const choices = readEssayChoices(responses);
  const offersKeep = questions.some((x) => ctx.previousAnswers[x.key]);
  // Submitting locks everything except who the guardian is, which stays
  // editable while the application waits on them (see GUARDIAN_IDENTITY_KEYS
  // on the server).
  const status = q.data?.status;
  const awaitingGuardian = status === 'awaiting_guardian';
  const locked = status !== undefined && status !== 'draft' && !awaitingGuardian;
  const guardianIdentity = ['guardian_email', 'guardian_name', 'guardian_relationship'];
  // Once the guardian named on THIS application has started on it (signed,
  // uploaded aid documents, or finished their part), the applicant can no
  // longer name someone else. Accepting an earlier term's invite does not
  // count, so a returning student can name a different guardian. The server
  // decides; this only mirrors it.
  const guardianEmailLocked = q.data?.guardian?.emailLocked === true;
  const next = nextSectionSlug(section.key);

  return (
    <div className="max-w-6xl mx-auto px-6 py-10 grid grid-cols-1 md:grid-cols-[220px_1fr] gap-10">
      <aside className="md:sticky md:top-6 md:self-start">
        <div className="mb-6">
          <p className="smallcaps text-accent mb-2">Application</p>
          <SavedIndicator
            updatedAt={q.data?.updatedAt ?? null}
            saving={save.isPending}
          />
        </div>
        <SectionNav
          responses={responses}
          ctx={ctx}
          currentSection={section.key}
        />
      </aside>

      <main>
        <SectionHeading number={section.index}>{section.title}</SectionHeading>
        <p className="text-muted italic text-sm mt-3">
          Fields marked <RequiredMark /> are required.
        </p>

        <div className="mt-8 prose-mm">
          {offersKeep && (
            <p className="mb-8 border-l-4 border-accent bg-accent-soft/50 px-4 py-3 text-ink">
              If anything has changed since you last applied (new courses,
              competitions, projects, things you&rsquo;ve been reading), we
              recommend updating your answers. Reviewers can see whether an answer
              was reused.
            </p>
          )}
          {questions.map((question) => {
            const perFieldLocked =
              question.key === 'guardian_email' && guardianEmailLocked;
            return (
              <div key={question.key}>
                <Field
                  question={question}
                  value={responses[question.key]}
                  disabled={
                    locked ||
                    (awaitingGuardian && !guardianIdentity.includes(question.key)) ||
                    save.isPending ||
                    perFieldLocked
                  }
                  onSave={(value) => save.mutate({ [question.key]: value })}
                  extras={{
                    completedCourses: ctx.completedCourses,
                    timezone:
                      typeof responses['student_timezone'] === 'string'
                        ? (responses['student_timezone'] as string)
                        : undefined,
                    term: q.data?.applicationTerm,
                    dob: q.data?.dob,
                    essay: ctx.previousAnswers[question.key]
                      ? {
                          previous: ctx.previousAnswers[question.key]!,
                          choice: choices[question.key],
                          onKeep: () => keep.mutate(question.key),
                          keeping: keep.isPending,
                        }
                      : undefined,
                  }}
                />
                {perFieldLocked && (
                  <p className="text-muted italic text-sm -mt-6 mb-8">
                    Locked — your parent or guardian has already started
                    their part of this application. Write to us if this
                    looks wrong.
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <hr />

        <div className="flex items-center justify-between">
          <Link to="/apply" className="btn btn-ghost no-underline">
            Save and exit
          </Link>
          {next ? (
            <Link
              to="/apply/$section"
              params={{ section: next }}
              className="btn btn-primary no-underline"
              onClick={() => {
                // ensure current field focus commits a blur-based save
                (document.activeElement as HTMLElement | null)?.blur?.();
              }}
            >
              Save and continue →
            </Link>
          ) : (
            <Link to="/apply" className="btn btn-primary no-underline">
              Review before submitting
            </Link>
          )}
        </div>
      </main>
    </div>
  );
}

export const applySectionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/apply/$section',
  beforeLoad: ensureAuthAndSection,
  component: SectionPage,
});

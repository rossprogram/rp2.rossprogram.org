import type { FormContext } from '@rp2/shared';
import type { ApplicationFile, ApplicationView } from '../../api/client';

/**
 * The shared FormContext (shared/src/form.ts) for this applicant, so section
 * progress and the Submit button judge completeness exactly as the server
 * will at submit.
 */
export function buildFormContext(
  app: ApplicationView | undefined,
  files: readonly ApplicationFile[],
): FormContext {
  return {
    applicantType: app?.applicantType ?? null,
    completedCourses: (app?.previousCoursesCompleted ?? []).map((c) => c.courseKey),
    previousAnswers: app?.previousAnswers ?? {},
    fileKinds: new Set(files.map((f) => f.kind)),
  };
}

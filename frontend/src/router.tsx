import { rootRoute } from './routes/root';
import { indexRoute } from './routes/index';
import { coursesRoute } from './routes/courses';
import { parentsRoute } from './routes/parents';
import { faqRoute } from './routes/faq';
import { privacyRoute } from './routes/privacy';
import { termsRoute } from './routes/terms';
import {
  authRequestRoute,
  authCheckEmailRoute,
  authVerifyRoute,
  authCompleteRoute,
} from './routes/auth';
import { applyRoute } from './routes/apply';
import { applySectionRoute } from './routes/apply-section';
import { statusRoute } from './routes/status';
import { agreementsRoute } from './routes/agreements';
import { classesRoute } from './routes/classes';
import { parentRoute } from './routes/parent';
import { parentApplicantRoute } from './routes/parent-applicant';
import { adminIndexRoute } from './routes/admin';
import { adminApplicationRoute } from './routes/admin-application';
import { adminOffersRoute } from './routes/admin-offers';
import { adminOnboardingRoute } from './routes/admin-onboarding';
import { mentorRoute } from './routes/mentor';
import { surveyRoute } from './routes/survey';
import { parentSurveyRoute } from './routes/parent-survey';
import { adminSurveysRoute } from './routes/admin-surveys';
import { adminAttendanceRoute } from './routes/admin-attendance';

export const routeTree = rootRoute.addChildren([
  indexRoute,
  coursesRoute,
  parentsRoute,
  faqRoute,
  privacyRoute,
  termsRoute,
  authRequestRoute,
  authCheckEmailRoute,
  authVerifyRoute,
  authCompleteRoute,
  applyRoute,
  applySectionRoute,
  statusRoute,
  agreementsRoute,
  classesRoute,
  parentRoute,
  parentApplicantRoute,
  adminIndexRoute,
  adminApplicationRoute,
  adminOffersRoute,
  adminOnboardingRoute,
  mentorRoute,
  surveyRoute,
  parentSurveyRoute,
  adminSurveysRoute,
  adminAttendanceRoute,
]);

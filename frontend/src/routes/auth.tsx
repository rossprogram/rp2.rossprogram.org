import { useEffect, useState } from 'react';
import { createRoute, Link, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { rootRoute } from './root';
import { Prose } from '../components/Layout';
import { api, ApiError, requestSignInLink, type SignInRole } from '../api/client';
import { applicationsOpen } from '@rp2/shared';
import { roundClosedSentence } from '../features/applicant/roundCopy';

const RequestSearch = z.object({
  role: z.enum(['applicant', 'guardian']).optional(),
});

function RequestLinkPage() {
  const navigate = useNavigate();
  const { role: initialRole } = authRequestRoute.useSearch();
  const [role, setRole] = useState<SignInRole>(initialRole ?? 'applicant');
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState<SignInRole | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMismatch(null);
    const parsed = z.string().email().safeParse(email);
    if (!parsed.success) {
      setError('Please enter a valid email address.');
      return;
    }
    setSubmitting(true);
    try {
      await requestSignInLink({ email: parsed.data, role });
      navigate({ to: '/auth/check-email', search: { email: parsed.data } });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const body = err.body as { error?: string; registeredAs?: SignInRole };
        if (body?.error === 'role_mismatch' && body.registeredAs) {
          setMismatch(body.registeredAs);
        } else {
          setError('Something went wrong. Please try again.');
        }
      } else if (err instanceof ApiError && err.status === 429) {
        setError('Too many requests. Please wait a minute and try again.');
      } else {
        setError('Something went wrong. Please try again.');
      }
      setSubmitting(false);
    }
  }

  return (
    <Prose>
      <p className="smallcaps text-accent mb-6">Sign in</p>
      <h1 className="mb-4">Enter your email</h1>
      <p className="text-muted mb-8">
        We will email you a one-time sign-in link. No password required.
      </p>
      {applicationsOpen() ? (
        <p className="mb-8 max-w-md text-sm text-ink/85">
          Applied before or taken an RP2 course? Sign in with your existing
          account. Please don&rsquo;t create a new one.
        </p>
      ) : (
        <p className="mb-8 max-w-md pl-5 py-4 pr-5 bg-accent-soft border-l-2 border-accent">
          {roundClosedSentence()} Families already in the program can sign in
          as usual.
        </p>
      )}

      <form onSubmit={onSubmit} className="max-w-md">
        <fieldset className="mb-6">
          <legend className="smallcaps text-muted mb-2">
            I&rsquo;m signing in as
          </legend>
          <label className="flex items-baseline gap-3 py-1 cursor-pointer">
            <input
              type="radio"
              name="role"
              value="applicant"
              checked={role === 'applicant'}
              onChange={() => setRole('applicant')}
              disabled={submitting}
            />
            <span>
              <b>A student</b>{' '}
              <span className="text-muted italic">
                {applicationsOpen() ? 'applying to ℝℙ²' : 'in ℝℙ²'}
              </span>
            </span>
          </label>
          <label className="flex items-baseline gap-3 py-1 cursor-pointer">
            <input
              type="radio"
              name="role"
              value="guardian"
              checked={role === 'guardian'}
              onChange={() => setRole('guardian')}
              disabled={submitting}
            />
            <span>
              <b>A parent or guardian</b>{' '}
              <span className="text-muted italic">of a student</span>
            </span>
          </label>
        </fieldset>

        <label className="block">
          <span className="smallcaps text-muted">Email address</span>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="field-input mt-1"
            placeholder="you@example.com"
            disabled={submitting}
          />
        </label>

        {mismatch && (
          <div className="mt-6 pl-5 py-4 pr-5 bg-accent-soft border-l-2 border-accent">
            <p>
              This email is already registered as{' '}
              <b>{mismatch === 'guardian' ? 'a parent' : 'a student'}</b>.{' '}
              {role === 'guardian' ? (
                <>
                  To register a parent account, please use a different email
                  address than the one your student uses for their application.
                </>
              ) : (
                <>
                  To start a student application, please use a different email
                  address. If you meant to sign in to the parent portal,{' '}
                  <button
                    type="button"
                    className="underline underline-offset-2"
                    onClick={() => {
                      setRole('guardian');
                      setMismatch(null);
                    }}
                  >
                    switch to parent sign-in
                  </button>
                  .
                </>
              )}
            </p>
            <p className="mt-2 text-muted text-sm">
              If this looks like a mistake, write to{' '}
              <a
                href="mailto:ross@rossprogram.org"
                className="font-mono text-ink no-underline hover:underline"
              >
                ross@rossprogram.org
              </a>
              .
            </p>
          </div>
        )}

        {error && <p className="mt-4 text-accent">{error}</p>}

        <div className="mt-8 flex items-center gap-4">
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            {submitting ? 'Sending…' : 'Send sign-in link'}
          </button>
          <Link to="/" className="text-muted no-underline hover:underline">
            Back
          </Link>
        </div>
      </form>
    </Prose>
  );
}

export const authRequestRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/auth/request',
  validateSearch: RequestSearch,
  component: RequestLinkPage,
});

const CheckEmailSearch = z.object({ email: z.string().email().optional() });

function CheckEmailPage() {
  const { email } = authCheckEmailRoute.useSearch();
  return (
    <Prose>
      <p className="smallcaps text-accent mb-6">Check your inbox</p>
      <h1 className="mb-4">A sign-in link is on its way.</h1>
      <p className="text-lg">
        If an account exists for{' '}
        {email ? <em>{email}</em> : <em>that address</em>}, we&rsquo;ve just sent a
        link that will sign you in.
      </p>
      <p className="text-muted mt-6">
        The link expires in 15 minutes and can only be used once. If you don&rsquo;t
        see the email within a few minutes, check your spam folder.
      </p>
      <div className="mt-10">
        <Link to="/auth/request" className="btn btn-ghost no-underline">
          Use a different email
        </Link>
      </div>
    </Prose>
  );
}

export const authCheckEmailRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/auth/check-email',
  validateSearch: CheckEmailSearch,
  component: CheckEmailPage,
});

const VerifyErrorSearch = z.object({
  error: z.enum(['invalid', 'expired', 'used']).optional(),
});

function VerifyErrorPage() {
  const { error } = authVerifyRoute.useSearch();
  const msg =
    error === 'expired'
      ? 'That sign-in link has expired.'
      : error === 'used'
        ? 'That sign-in link has already been used.'
        : 'That sign-in link is not valid.';
  return (
    <Prose>
      <p className="smallcaps text-accent mb-6">Sign-in link problem</p>
      <h1 className="mb-4">{msg}</h1>
      <p className="text-muted mb-8">
        Please request a new one — we&rsquo;ll email it immediately.
      </p>
      <Link to="/auth/request" className="btn btn-primary no-underline">
        Request a new link
      </Link>
    </Prose>
  );
}

export const authVerifyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/auth/verify',
  validateSearch: VerifyErrorSearch,
  component: VerifyErrorPage,
});

/* -------- interstitial (scanner-safe consume) -------- */

const CompleteSearch = z.object({ token: z.string().optional() });

type Purpose = 'applicant_signin' | 'guardian_invite' | 'guardian_signin';

type PeekState =
  | { kind: 'loading' }
  | { kind: 'ready'; email: string; needsDob: boolean; purpose: Purpose };

type ConfirmError =
  | 'invalid'
  | 'expired'
  | 'used'
  | 'dob_required'
  | 'invalid_dob'
  | 'too_young'
  | 'unknown';

function CompletePage() {
  const { token } = authCompleteRoute.useSearch();
  const navigate = useNavigate();
  const [peek, setPeek] = useState<PeekState>({ kind: 'loading' });
  const [dob, setDob] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmError, setConfirmError] = useState<ConfirmError | null>(null);

  useEffect(() => {
    if (!token) {
      navigate({ to: '/auth/verify', search: { error: 'invalid' } });
      return;
    }
    (async () => {
      try {
        const res = await api.get<{
          email: string;
          expiresAt: number;
          needsDob: boolean;
          purpose: Purpose;
        }>(`/api/auth/verify/peek?token=${encodeURIComponent(token)}`);
        setPeek({
          kind: 'ready',
          email: res.email,
          needsDob: res.needsDob,
          purpose: res.purpose,
        });
      } catch (err) {
        const body =
          err instanceof ApiError &&
          typeof err.body === 'object' &&
          err.body !== null &&
          'error' in err.body
            ? (err.body as { error: string }).error
            : 'invalid';
        const reason: 'invalid' | 'expired' | 'used' =
          body === 'expired' ? 'expired' : body === 'used' ? 'used' : 'invalid';
        navigate({ to: '/auth/verify', search: { error: reason } });
      }
    })();
  }, [token, navigate]);

  async function onContinue() {
    if (!token) return;
    if (peek.kind === 'ready' && peek.needsDob && !isValidIsoDate(dob)) {
      setConfirmError('dob_required');
      return;
    }
    setSubmitting(true);
    setConfirmError(null);
    try {
      const body: Record<string, string> = { token };
      if (peek.kind === 'ready' && peek.needsDob) body.dob = dob;
      const res = await api.post<{ ok: true; purpose: Purpose }>(
        '/api/auth/complete',
        body,
      );
      const dest = res.purpose === 'applicant_signin' ? '/apply' : '/parent';
      window.location.assign(dest);
    } catch (err) {
      if (err instanceof ApiError) {
        const raw =
          typeof err.body === 'object' && err.body !== null && 'error' in err.body
            ? ((err.body as { error: string }).error as string)
            : 'unknown';
        const known: ConfirmError[] = [
          'invalid',
          'expired',
          'used',
          'dob_required',
          'invalid_dob',
          'too_young',
        ];
        setConfirmError(known.includes(raw as ConfirmError) ? (raw as ConfirmError) : 'unknown');
      } else {
        setConfirmError('unknown');
      }
      setSubmitting(false);
    }
  }

  if (peek.kind === 'loading') {
    return (
      <Prose>
        <p className="smallcaps text-accent mb-6">Sign in</p>
        <h1 className="mb-4">Checking your link…</h1>
      </Prose>
    );
  }

  if (confirmError === 'too_young') {
    return (
      <Prose>
        <p className="smallcaps text-accent mb-6">Sorry</p>
        <h1 className="mb-4">ℝℙ² is open to applicants aged 13 and older.</h1>
        <p className="text-muted mb-8">
          We&rsquo;re unable to offer accounts to children under 13. If this was
          a mistake, request a new sign-in link and enter the correct date of
          birth.
        </p>
        <Link to="/auth/request" className="btn btn-primary no-underline">
          Request a new link
        </Link>
      </Prose>
    );
  }

  const isGuardian = peek.purpose !== 'applicant_signin';
  return (
    <Prose>
      <p className="smallcaps text-accent mb-6">
        {isGuardian ? 'Parent portal sign-in' : 'Confirm sign-in'}
      </p>
      <h1 className="mb-4">
        {isGuardian ? (
          <>
            Sign in to the parent portal for <em>{peek.email}</em>.
          </>
        ) : (
          <>
            You&rsquo;re about to sign in as <em>{peek.email}</em>.
          </>
        )}
      </h1>
      <p className="text-muted mb-8 max-w-xl">
        Corporate email scanners sometimes open links before you do. To make
        sure it&rsquo;s really you, click below to complete sign-in.
      </p>

      {peek.needsDob && (
        <div className="mb-8 max-w-md">
          <label className="block">
            <span className="block text-ink leading-snug">
              Date of birth
              <sup
                aria-hidden
                title="required"
                className="text-accent font-sans font-normal text-[0.7em] ml-1 tracking-normal cursor-help"
              >
                ∗
              </sup>
            </span>
            <span className="block text-muted text-sm italic mt-1">
              ℝℙ² is open to applicants aged 13 and older. We store your date of
              birth privately and never share it with reviewers.
            </span>
            <input
              type="date"
              className="field-input font-mono mt-3"
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              max={todayIso()}
              required
            />
          </label>
        </div>
      )}

      {confirmError && (
        <p className="text-accent mb-6">
          {confirmError === 'expired'
            ? 'This link has expired — please request a new one.'
            : confirmError === 'used'
              ? 'This link has already been used — please request a new one.'
              : confirmError === 'invalid'
                ? 'This link is not valid.'
                : confirmError === 'dob_required'
                  ? 'Please enter your date of birth to continue.'
                  : confirmError === 'invalid_dob'
                    ? "That date doesn't look right — please check and try again."
                    : 'Something went wrong. Please try again.'}
        </p>
      )}

      <div className="flex items-center gap-4">
        <button
          className="btn btn-primary"
          onClick={onContinue}
          disabled={submitting}
          autoFocus={!peek.needsDob}
        >
          {submitting
            ? 'Signing in…'
            : isGuardian
              ? 'Continue to parent portal →'
              : 'Continue to my application →'}
        </button>
        <Link to="/auth/request" className="text-muted no-underline hover:underline">
          Cancel
        </Link>
      </div>
    </Prose>
  );
}

function isValidIsoDate(s: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const authCompleteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/auth/complete',
  validateSearch: CompleteSearch,
  component: CompletePage,
});

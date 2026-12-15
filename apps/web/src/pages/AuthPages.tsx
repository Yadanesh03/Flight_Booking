import {
  loginSchema,
  registerSchema,
  SIGNUP_OTP_LENGTH,
  type SignupPendingDto,
  type UserDto
} from '@flight/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { isApiError } from '../api/client';
import { fetchOAuthProviders, keys, login, oauthStartUrl, register, resendSignupCode, verifySignup } from '../api/endpoints';
import { useMe } from '../auth/useAuth';
import { CheckIcon, GitHubLogo, GoogleLogo, MailIcon, PlaneIcon, SeatIcon, ShieldIcon, TicketIcon } from '../components/icons';
import { Alert, Button, Field, Input, PasswordInput, errorMessage, fieldErrors, zodFieldErrors } from '../components/ui';
import { safeNext } from '../lib/format';

function useAuthSuccess() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  return {
    next,
    onSuccess: (user: UserDto) => {
      // A different account may now be signed in: drop every cached per-user query.
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'airports' && query.queryKey[0] !== 'oauthProviders' });
      queryClient.setQueryData(keys.me, { ...user, hasPassword: true, linkedProviders: [], createdAt: new Date().toISOString() });
      void queryClient.invalidateQueries({ queryKey: keys.me });
      void navigate(next, { replace: true });
    }
  };
}

/** Two-column auth layout: brand panel + form card. */
function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-5xl overflow-hidden rounded-3xl bg-white shadow-xl ring-1 ring-slate-200 md:grid-cols-2">
      <div className="hero-bg relative hidden flex-col justify-between p-10 text-white md:flex">
        <PlaneIcon size={140} className="absolute -right-6 bottom-24 rotate-12 opacity-15" />
        <div className="flex items-center gap-2 text-lg font-extrabold">
          <PlaneIcon /> AeroNest
        </div>
        <div>
          <h2 className="text-3xl font-extrabold leading-tight">Your next trip starts with the right seat.</h2>
          <ul className="mt-6 space-y-3 text-brand-50">
            {(
              [
                [<SeatIcon key="s" size={18} />, 'Live seat maps, updated every few seconds'],
                [<ShieldIcon key="sh" size={18} />, 'Secure sessions you can review and revoke'],
                [<TicketIcon key="t" size={18} />, 'Your trips and e-tickets in one place']
              ] as Array<[ReactNode, string]>
            ).map(([icon, text]) => (
              <li key={text} className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15">{icon}</span>
                {text}
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-brand-100">Demo system · synthetic flights · simulated payments</p>
      </div>
      <div className="p-6 sm:p-10">
        <h1 className="text-2xl font-extrabold tracking-tight">{title}</h1>
        <p className="mt-1 mb-6 text-sm text-slate-600">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}

/** "Continue with Google / GitHub" buttons for the providers the server has configured. */
function OAuthButtons({ next }: { next: string }) {
  const providers = useQuery({ queryKey: keys.oauthProviders, queryFn: fetchOAuthProviders, staleTime: 10 * 60_000 });
  const list = providers.data ?? [];
  if (list.length === 0) {
    return import.meta.env.DEV && providers.isSuccess ? (
      <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
        Google / GitHub sign-in appear here once <span className="font-mono">GOOGLE_CLIENT_ID</span> /{' '}
        <span className="font-mono">GITHUB_CLIENT_ID</span> (and secrets) are set in <span className="font-mono">.env</span>.
      </p>
    ) : null;
  }
  return (
    <div className="grid gap-2">
      {list.map((provider) => (
        <a
          key={provider}
          href={oauthStartUrl(provider, next)}
          className="flex items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
        >
          {provider === 'google' ? <GoogleLogo /> : <GitHubLogo />}
          Continue with {provider === 'google' ? 'Google' : 'GitHub'}
        </a>
      ))}
    </div>
  );
}

function Divider() {
  return (
    <div className="my-5 flex items-center gap-3 text-xs font-medium tracking-wide text-slate-400 uppercase">
      <span className="h-px flex-1 bg-slate-200" />
      or
      <span className="h-px flex-1 bg-slate-200" />
    </div>
  );
}

export function LoginPage() {
  const { user } = useMe();
  const { next, onSuccess } = useAuthSuccess();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({ mutationFn: login, onSuccess });
  const oauthError = params.get('oauthError');
  const oauthMessage = params.get('message');

  if (user !== null && !mutation.isPending && !mutation.isSuccess) return <Navigate to={next} replace />;

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    mutation.mutate(parsed.data);
  };

  const serverFields = fieldErrors(mutation.error);
  return (
    <AuthShell title="Welcome back" subtitle="Log in to manage your trips and book faster.">
      {oauthError !== null && (
        <div className="mb-4">
          <Alert>
            {oauthError === 'OAUTH_PROVIDER_DISABLED' ? 'That sign-in provider is not enabled.' : (oauthMessage ?? 'Sign-in failed. Please try again.')}
          </Alert>
        </div>
      )}
      <OAuthButtons next={next} />
      <Divider />
      <form className="space-y-4" onSubmit={submit} noValidate>
        {mutation.isError && <Alert>{errorMessage(mutation.error)}</Alert>}
        <Field label="Email" error={errors['email'] ?? serverFields['email']}>
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
        </Field>
        <Field label="Password" error={errors['password'] ?? serverFields['password']}>
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={mutation.isPending}>
          {mutation.isPending ? 'Logging in…' : 'Log in'}
        </Button>
      </form>
      {import.meta.env.DEV && (
        <p className="mt-4 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Dev demo account: <span className="font-mono">user1@example.com</span> / <span className="font-mono">password123</span> (also user2–user5).
          Admin: <span className="font-mono">admin@example.com</span> with <span className="font-mono">SEED_ADMIN_PASSWORD</span> from your .env.
        </p>
      )}
      <p className="mt-6 text-center text-sm text-slate-600">
        New here?{' '}
        <Link to={`/register?next=${encodeURIComponent(next)}`} className="font-semibold text-brand-700 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}

/** 0-4 password strength score (length + character variety). Guidance only; the server enforces the rules. */
function passwordStrength(password: string): { score: number; label: string } {
  let score = 0;
  if (password.length >= 8) score += 1;
  if (password.length >= 12) score += 1;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  return { score, label: ['Too short', 'Weak', 'Fair', 'Good', 'Strong'][score] ?? 'Strong' };
}

function StrengthMeter({ password }: { password: string }) {
  if (password === '') return null;
  const { score, label } = passwordStrength(password);
  const colors = ['bg-rose-500', 'bg-rose-500', 'bg-amber-500', 'bg-lime-500', 'bg-emerald-500'];
  return (
    <div className="mt-2 flex items-center gap-2" aria-live="polite">
      <div className="flex flex-1 gap-1">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= score ? colors[score] : 'bg-slate-200'}`} />
        ))}
      </div>
      <span className="w-16 text-right text-xs font-medium text-slate-600">{label}</span>
    </div>
  );
}

export function RegisterPage() {
  const { user } = useMe();
  const { next, onSuccess } = useAuthSuccess();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<SignupPendingDto | null>(null);
  const start = useMutation({
    mutationFn: register,
    onSuccess: (result) => {
      if ('user' in result) onSuccess(result.user);
      else setPending(result);
    }
  });

  if (user !== null && pending === null) return <Navigate to={next} replace />;

  if (pending !== null) {
    return <VerifyEmailStep pending={pending} onPending={setPending} onBack={() => setPending(null)} onVerified={onSuccess} />;
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const parsed = registerSchema.safeParse({ name, email, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    start.mutate(parsed.data);
  };

  const serverFields = fieldErrors(start.error);
  return (
    <AuthShell title="Create your account" subtitle="It takes less than a minute.">
      <OAuthButtons next={next} />
      <Divider />
      <form className="space-y-4" onSubmit={submit} noValidate>
        {start.isError && <Alert>{errorMessage(start.error)}</Alert>}
        <Field label="Full name" error={errors['name'] ?? serverFields['name']}>
          <Input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Asha Rao" required />
        </Field>
        <Field label="Email" error={errors['email'] ?? serverFields['email']}>
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" required />
        </Field>
        <Field label="Password" error={errors['password'] ?? serverFields['password']} hint="At least 8 characters.">
          <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <StrengthMeter password={password} />
        </Field>
        <Button type="submit" size="lg" className="w-full" disabled={start.isPending}>
          {start.isPending ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-slate-600">
        Already have an account?{' '}
        <Link to={`/login?next=${encodeURIComponent(next)}`} className="font-semibold text-brand-700 hover:underline">
          Log in
        </Link>
      </p>
    </AuthShell>
  );
}

/** Seconds until an ISO instant (never negative), re-rendered every second. */
function useSecondsUntil(iso: string): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
}

function OtpInput({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled: boolean }) {
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: SIGNUP_OTP_LENGTH }, (_, i) => value[i] ?? '');

  const setAt = (index: number, digit: string): void => {
    const next = digits.slice();
    next[index] = digit;
    onChange(next.join('').slice(0, SIGNUP_OTP_LENGTH));
  };
  const onKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Backspace' && digits[index] === '' && index > 0) {
      setAt(index - 1, '');
      refs.current[index - 1]?.focus();
    } else if (event.key === 'ArrowLeft' && index > 0) refs.current[index - 1]?.focus();
    else if (event.key === 'ArrowRight' && index < SIGNUP_OTP_LENGTH - 1) refs.current[index + 1]?.focus();
  };
  const onPaste = (event: ClipboardEvent<HTMLInputElement>): void => {
    const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, SIGNUP_OTP_LENGTH);
    if (pasted === '') return;
    event.preventDefault();
    onChange(pasted);
    refs.current[Math.min(pasted.length, SIGNUP_OTP_LENGTH - 1)]?.focus();
  };

  return (
    <div className="flex justify-between gap-2" role="group" aria-label="Verification code">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            refs.current[index] = el;
          }}
          value={digit}
          disabled={disabled}
          inputMode="numeric"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={1}
          autoFocus={index === 0}
          aria-label={`Digit ${index + 1}`}
          onPaste={onPaste}
          onKeyDown={(e) => onKeyDown(index, e)}
          onChange={(e) => {
            const d = e.target.value.replace(/\D/g, '').slice(-1);
            setAt(index, d);
            if (d !== '' && index < SIGNUP_OTP_LENGTH - 1) refs.current[index + 1]?.focus();
          }}
          className="h-14 w-full min-w-0 rounded-xl border border-slate-300 text-center text-2xl font-bold shadow-sm focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none disabled:bg-slate-100"
        />
      ))}
    </div>
  );
}

function VerifyEmailStep({
  pending,
  onPending,
  onBack,
  onVerified
}: {
  pending: SignupPendingDto;
  onPending: (p: SignupPendingDto) => void;
  onBack: () => void;
  onVerified: (user: UserDto) => void;
}) {
  const [code, setCode] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const verify = useMutation({ mutationFn: verifySignup, onSuccess: onVerified });
  const resend = useMutation({
    mutationFn: () => resendSignupCode(pending.email),
    onSuccess: (p) => {
      onPending(p);
      setCode('');
      verify.reset();
      setNotice('We sent you a new code.');
    }
  });
  const resendIn = useSecondsUntil(pending.resendAvailableAt);
  const expiresIn = useSecondsUntil(pending.expiresAt);
  const expiredFlow = isApiError(verify.error) && verify.error.code === 'VERIFICATION_EXPIRED';

  // Submit automatically once all digits are in.
  const submitted = useRef('');
  useEffect(() => {
    if (code.length === SIGNUP_OTP_LENGTH && submitted.current !== code && !verify.isPending) {
      submitted.current = code;
      setNotice(null);
      verify.mutate({ email: pending.email, code });
    }
  }, [code, pending.email, verify]);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (code.length !== SIGNUP_OTP_LENGTH) return;
    submitted.current = code;
    verify.mutate({ email: pending.email, code });
  };

  return (
    <AuthShell title="Check your email" subtitle="Enter the 6-digit code to finish creating your account.">
      <div className="mb-6 flex items-center gap-3 rounded-2xl bg-brand-50 p-4">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-brand-600 shadow-sm">
          <MailIcon />
        </span>
        <div className="min-w-0 text-sm">
          <div className="text-slate-600">We sent a code to</div>
          <div className="truncate font-semibold text-slate-900">{pending.email}</div>
        </div>
      </div>

      {pending.devCode !== undefined && (
        <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Dev mode (no SMTP configured): your code is <span className="font-mono text-sm font-bold">{pending.devCode}</span>
        </p>
      )}

      <form onSubmit={submit} className="space-y-4" noValidate>
        <OtpInput value={code} onChange={setCode} disabled={verify.isPending || expiredFlow} />
        {verify.isError && <Alert kind={expiredFlow ? 'warning' : 'error'}>{errorMessage(verify.error)}</Alert>}
        {notice !== null && !verify.isError && <Alert kind="success">{notice}</Alert>}
        {resend.isError && <Alert>{errorMessage(resend.error)}</Alert>}
        {expiredFlow ? (
          <Button size="lg" className="w-full" onClick={onBack}>
            Start again
          </Button>
        ) : (
          <Button type="submit" size="lg" className="w-full" disabled={verify.isPending || code.length !== SIGNUP_OTP_LENGTH}>
            {verify.isPending ? 'Verifying…' : verify.isSuccess ? <><CheckIcon size={18} /> Verified</> : 'Verify and create account'}
          </Button>
        )}
      </form>

      <div className="mt-5 flex items-center justify-between text-sm">
        <button type="button" onClick={onBack} className="font-medium text-slate-600 hover:text-slate-900">
          ← Use a different email
        </button>
        <button
          type="button"
          onClick={() => resend.mutate()}
          disabled={resendIn > 0 || resend.isPending || expiredFlow}
          className="font-semibold text-brand-700 hover:underline disabled:text-slate-400 disabled:no-underline"
        >
          {resend.isPending ? 'Sending…' : resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
        </button>
      </div>
      <p className="mt-4 text-center text-xs text-slate-500">
        {expiresIn > 0 ? `This code expires in ${Math.floor(expiresIn / 60)}:${String(expiresIn % 60).padStart(2, '0')}.` : 'This code has expired.'}
      </p>
    </AuthShell>
  );
}

import { loginSchema, registerSchema } from '@flight/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { keys, login, register } from '../api/endpoints';
import { useMe } from '../auth/useAuth';
import { Alert, Button, Card, errorMessage, Field, fieldErrors, Input, PasswordInput, zodFieldErrors } from '../components/ui';
import { safeNext } from '../lib/format';

function useAuthSuccess() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  return {
    next,
    onSuccess: (user: Awaited<ReturnType<typeof login>>) => {
      // A different account may now be signed in: drop every cached per-user query.
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'airports' });
      queryClient.setQueryData(keys.me, user);
      void navigate(next, { replace: true });
    }
  };
}

export function LoginPage() {
  const { user } = useMe();
  const { next, onSuccess } = useAuthSuccess();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = useMutation({ mutationFn: login, onSuccess });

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
    <div className="mx-auto max-w-sm">
      <Card>
        <h1 className="mb-4 text-xl font-semibold">Log in</h1>
        <form className="space-y-4" onSubmit={submit} noValidate>
          {mutation.isError && <Alert>{errorMessage(mutation.error)}</Alert>}
          <Field label="Email" error={errors['email'] ?? serverFields['email']}>
            <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Password" error={errors['password'] ?? serverFields['password']}>
            <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Button type="submit" className="w-full" disabled={mutation.isPending}>
            {mutation.isPending ? 'Logging in…' : 'Log in'}
          </Button>
        </form>
        {import.meta.env.DEV && (
          <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            Dev demo account: <span className="font-mono">user1@example.com</span> /{' '}
            <span className="font-mono">password123</span> (also user2–user5). Admin: <span className="font-mono">admin@example.com</span>{' '}
            with <span className="font-mono">SEED_ADMIN_PASSWORD</span> from your .env.
          </p>
        )}
        <p className="mt-4 text-center text-sm text-slate-600">
          New here?{' '}
          <Link to={`/register?next=${encodeURIComponent(next)}`} className="text-sky-700 hover:underline">
            Create an account
          </Link>
        </p>
      </Card>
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
  const mutation = useMutation({ mutationFn: register, onSuccess });

  if (user !== null && !mutation.isPending && !mutation.isSuccess) return <Navigate to={next} replace />;

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const parsed = registerSchema.safeParse({ name, email, password });
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    mutation.mutate(parsed.data);
  };

  const serverFields = fieldErrors(mutation.error);
  return (
    <div className="mx-auto max-w-sm">
      <Card>
        <h1 className="mb-4 text-xl font-semibold">Create an account</h1>
        <form className="space-y-4" onSubmit={submit} noValidate>
          {mutation.isError && <Alert>{errorMessage(mutation.error)}</Alert>}
          <Field label="Name" error={errors['name'] ?? serverFields['name']}>
            <Input autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label="Email" error={errors['email'] ?? serverFields['email']}>
            <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </Field>
          <Field label="Password" error={errors['password'] ?? serverFields['password']} hint="At least 8 characters.">
            <PasswordInput autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </Field>
          <Button type="submit" className="w-full" disabled={mutation.isPending}>
            {mutation.isPending ? 'Creating account…' : 'Create account'}
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-slate-600">
          Already have an account?{' '}
          <Link to={`/login?next=${encodeURIComponent(next)}`} className="text-sky-700 hover:underline">
            Log in
          </Link>
        </p>
      </Card>
    </div>
  );
}

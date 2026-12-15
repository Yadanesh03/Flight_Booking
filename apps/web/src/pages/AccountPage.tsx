import { ACCESS_TOKEN_TTL_SECONDS, type SessionDto } from '@flight/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { fetchOAuthProviders, fetchSessions, keys, revokeOtherSessions, revokeSession } from '../api/endpoints';
import { useMe } from '../auth/useAuth';
import { CheckIcon, DeviceIcon, GitHubLogo, GoogleLogo, MailIcon, ShieldIcon } from '../components/icons';
import { Alert, Badge, Button, Card, ErrorState, Skeleton, errorMessage } from '../components/ui';
import { formatDate, formatDateTime } from '../lib/format';
import { showToast as toast } from '../lib/toast';

/** A readable "Chrome on Windows" from a user-agent string (best effort). */
export function describeDevice(userAgent: string | null): string {
  if (userAgent === null || userAgent === '') return 'Unknown device';
  const browser = /Edg\//.test(userAgent)
    ? 'Edge'
    : /OPR\//.test(userAgent)
      ? 'Opera'
      : /Firefox\//.test(userAgent)
        ? 'Firefox'
        : /Chrome\//.test(userAgent)
          ? 'Chrome'
          : /Safari\//.test(userAgent)
            ? 'Safari'
            : null;
  const os = /Windows/.test(userAgent)
    ? 'Windows'
    : /Android/.test(userAgent)
      ? 'Android'
      : /iPhone|iPad/.test(userAgent)
        ? 'iOS'
        : /Mac OS X|Macintosh/.test(userAgent)
          ? 'macOS'
          : /Linux/.test(userAgent)
            ? 'Linux'
            : null;
  if (browser === null && os === null) return userAgent.slice(0, 40);
  return [browser ?? 'Browser', os === null ? null : `on ${os}`].filter(Boolean).join(' ');
}

const METHOD_LABEL: Record<string, string> = { password: 'Password', signup: 'Sign-up', google: 'Google', github: 'GitHub' };

function relative(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

export function AccountPage() {
  const { user } = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const sessions = useQuery({ queryKey: keys.sessions, queryFn: fetchSessions, refetchInterval: 60_000 });
  const enabledProviders = useQuery({ queryKey: keys.oauthProviders, queryFn: fetchOAuthProviders, staleTime: 10 * 60_000 });

  const revoke = useMutation({
    mutationFn: (session: SessionDto) => revokeSession(session.id),
    onSuccess: (_data, session) => {
      if (session.current) {
        queryClient.clear();
        queryClient.setQueryData(keys.me, null);
        void navigate('/login');
        return;
      }
      toast('Device signed out.', 'success');
      void queryClient.invalidateQueries({ queryKey: keys.sessions });
    }
  });
  const revokeOthers = useMutation({
    mutationFn: revokeOtherSessions,
    onSuccess: (count) => {
      toast(count === 0 ? 'No other devices were signed in.' : `Signed out of ${count} other device${count === 1 ? '' : 's'}.`, 'success');
      void queryClient.invalidateQueries({ queryKey: keys.sessions });
    }
  });

  if (user === null) return null;
  const others = (sessions.data ?? []).filter((s) => !s.current).length;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight">Account & security</h1>
        <p className="text-slate-600">Your profile, how you sign in, and where you are signed in.</p>
      </div>

      <Card className="flex flex-wrap items-center gap-5">
        <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-orange-400 to-rose-500 text-xl font-bold text-white">
          {user.name
            .split(/\s+/)
            .slice(0, 2)
            .map((p) => p[0]?.toUpperCase())
            .join('')}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-lg font-bold">{user.name}</h2>
            {user.role === 'ADMIN' && <Badge tone="violet">Admin</Badge>}
          </div>
          <div className="flex items-center gap-1.5 text-sm text-slate-600">
            <MailIcon size={16} /> {user.email}
            <Badge tone="green" className="ml-1">
              <CheckIcon size={12} /> Verified
            </Badge>
          </div>
          <div className="mt-1 text-xs text-slate-500">Member since {formatDate(user.createdAt)}</div>
        </div>
      </Card>

      <Card>
        <h2 className="mb-1 font-bold">Sign-in methods</h2>
        <p className="mb-4 text-sm text-slate-600">Ways you can log in to this account.</p>
        <ul className="divide-y divide-slate-100">
          <li className="flex items-center justify-between py-3">
            <span className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                <ShieldIcon size={18} />
              </span>
              <span>
                <span className="block text-sm font-semibold">Email & password</span>
                <span className="block text-xs text-slate-500">{user.email}</span>
              </span>
            </span>
            {user.hasPassword ? <Badge tone="green">Enabled</Badge> : <Badge>Not set</Badge>}
          </li>
          {(['google', 'github'] as const)
            .filter((provider) => (enabledProviders.data ?? []).includes(provider) || user.linkedProviders.includes(provider))
            .map((provider) => (
            <li key={provider} className="flex items-center justify-between py-3">
              <span className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100">
                  {provider === 'google' ? <GoogleLogo /> : <GitHubLogo />}
                </span>
                <span className="text-sm font-semibold">{provider === 'google' ? 'Google' : 'GitHub'}</span>
              </span>
              {user.linkedProviders.includes(provider) ? <Badge tone="green">Linked</Badge> : <Badge>Not linked</Badge>}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-slate-500">
          Signing in with a provider that uses this same verified email links it to your account automatically.
        </p>
      </Card>

      <Card>
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-bold">Where you're signed in</h2>
            <p className="text-sm text-slate-600">
              Sessions last up to 7 days. A device you sign out stops working within {Math.round(ACCESS_TOKEN_TTL_SECONDS / 60)} minutes.
            </p>
          </div>
          <Button variant="secondary" size="sm" disabled={others === 0 || revokeOthers.isPending} onClick={() => revokeOthers.mutate()}>
            Sign out all other devices
          </Button>
        </div>
        {(revoke.isError || revokeOthers.isError) && (
          <div className="mb-3">
            <Alert>{errorMessage(revoke.error ?? revokeOthers.error)}</Alert>
          </div>
        )}
        {sessions.isPending ? (
          <div className="space-y-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
        ) : sessions.isError ? (
          <ErrorState error={sessions.error} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {sessions.data.map((session) => (
              <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="flex items-center gap-3">
                  <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${session.current ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-500'}`}>
                    <DeviceIcon size={20} />
                  </span>
                  <span>
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      {describeDevice(session.userAgent)}
                      {session.current && <Badge tone="green">This device</Badge>}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {METHOD_LABEL[session.method] ?? session.method} · signed in {formatDateTime(session.createdAt)}
                      {session.ip !== null && ` · ${session.ip}`} · active {relative(session.lastSeenAt)}
                    </span>
                  </span>
                </span>
                <Button
                  variant={session.current ? 'ghost' : 'secondary'}
                  size="sm"
                  disabled={revoke.isPending}
                  onClick={() => revoke.mutate(session)}
                >
                  {session.current ? 'Log out' : 'Sign out'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

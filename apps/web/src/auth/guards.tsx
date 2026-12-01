import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Spinner } from '../components/ui';
import { useMe } from './useAuth';

export function loginPath(location: { pathname: string; search: string }): string {
  // Already on an auth page: keep its own `next` instead of nesting /login?next=/login?next=...
  if (location.pathname === '/login' || location.pathname === '/register') {
    const next = new URLSearchParams(location.search).get('next');
    return next === null ? '/login' : `/login?next=${encodeURIComponent(next)}`;
  }
  return `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, isLoading } = useMe();
  const location = useLocation();
  if (isLoading) return <Spinner />;
  if (user === null) return <Navigate to={loginPath(location)} replace />;
  return children;
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, isLoading } = useMe();
  const location = useLocation();
  if (isLoading) return <Spinner />;
  if (user === null) return <Navigate to={loginPath(location)} replace />;
  if (user.role !== 'ADMIN') {
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="text-xl font-semibold">Admins only</h1>
        <p className="mt-2 text-slate-600">You do not have permission to view this page.</p>
      </div>
    );
  }
  return children;
}

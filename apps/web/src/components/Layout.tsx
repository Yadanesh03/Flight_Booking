import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { keys, logout } from '../api/endpoints';
import { loginPath } from '../auth/guards';
import { useMe } from '../auth/useAuth';
import { Toasts } from './Toasts';

const navClass = ({ isActive }: { isActive: boolean }): string =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? 'bg-sky-50 text-sky-700' : 'text-slate-600 hover:text-slate-900'}`;

export function Layout() {
  const { user } = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const logoutMutation = useMutation({
    mutationFn: logout,
    onSettled: () => {
      queryClient.clear();
      queryClient.setQueryData(keys.me, null);
      void navigate('/');
    }
  });

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-2 text-lg font-bold text-sky-700">
            <span aria-hidden>✈</span> SkyBook
          </Link>
          <nav className="flex flex-wrap items-center gap-1">
            <NavLink to="/" end className={navClass}>
              Search
            </NavLink>
            {user !== null && (
              <NavLink to="/bookings" end className={navClass}>
                My bookings
              </NavLink>
            )}
            {user?.role === 'ADMIN' && (
              <>
                <NavLink to="/admin/flights" className={navClass}>
                  Admin · Flights
                </NavLink>
                <NavLink to="/admin/aircraft" className={navClass}>
                  Admin · Aircraft
                </NavLink>
              </>
            )}
            {user === null ? (
              <>
                <NavLink to={loginPath(location)} className={navClass}>
                  Log in
                </NavLink>
                <NavLink to="/register" className={navClass}>
                  Register
                </NavLink>
              </>
            ) : (
              <span className="ml-2 flex items-center gap-2 border-l border-slate-200 pl-3 text-sm text-slate-600">
                {user.name}
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-sm font-medium text-sky-700 hover:bg-sky-50 disabled:text-slate-400"
                  disabled={logoutMutation.isPending}
                  onClick={() => logoutMutation.mutate()}
                >
                  Log out
                </button>
              </span>
            )}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Outlet />
      </main>
      <footer className="border-t border-slate-200 py-4 text-center text-xs text-slate-500">
        Demo system · synthetic flights · simulated payments
      </footer>
      <Toasts />
    </div>
  );
}

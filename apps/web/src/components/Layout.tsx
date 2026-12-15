import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { keys, logout } from '../api/endpoints';
import { loginPath } from '../auth/guards';
import { useMe } from '../auth/useAuth';
import { ChevronDownIcon, CloseIcon, LogOutIcon, MenuIcon, PlaneIcon, SettingsIcon, TicketIcon } from './icons';
import { Toasts } from './Toasts';
import { buttonClass } from './ui';

const navClass = ({ isActive }: { isActive: boolean }): string =>
  `rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${isActive ? 'bg-brand-50 text-brand-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`;

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function Layout() {
  const { user } = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const logoutMutation = useMutation({
    mutationFn: logout,
    onSettled: () => {
      queryClient.clear();
      queryClient.setQueryData(keys.me, null);
      void navigate('/');
    }
  });

  // Close menus on navigation and on outside click.
  useEffect(() => {
    setMenuOpen(false);
    setMobileOpen(false);
  }, [location.pathname]);
  useEffect(() => {
    if (!menuOpen) return;
    const handler = (event: MouseEvent): void => {
      if (menuRef.current !== null && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  const links = (
    <>
      <NavLink to="/" end className={navClass}>
        Flights
      </NavLink>
      {user !== null && (
        <NavLink to="/bookings" className={navClass}>
          My trips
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
    </>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4">
          <Link to="/" className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-slate-900">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-md shadow-brand-600/30">
              <PlaneIcon size={20} />
            </span>
            <span>
              Aero<span className="text-brand-600">Nest</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-1 md:flex">{links}</nav>

          <div className="flex items-center gap-2">
            {user === null ? (
              <div className="hidden items-center gap-2 sm:flex">
                <Link to={loginPath(location)} className={buttonClass('ghost', 'sm')}>
                  Log in
                </Link>
                <Link to="/register" className={buttonClass('primary', 'sm')}>
                  Sign up
                </Link>
              </div>
            ) : (
              <div ref={menuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setMenuOpen((o) => !o)}
                  className="flex items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pr-3 pl-1 transition hover:border-slate-300 hover:shadow-sm"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-orange-400 to-rose-500 text-xs font-bold text-white">
                    {initials(user.name)}
                  </span>
                  <span className="hidden max-w-32 truncate text-sm font-semibold sm:block">{user.name.split(' ')[0]}</span>
                  <ChevronDownIcon size={16} className="text-slate-400" />
                </button>
                {menuOpen && (
                  <div role="menu" className="animate-fade-in absolute right-0 mt-2 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
                    <div className="border-b border-slate-100 px-4 py-3">
                      <div className="truncate font-semibold">{user.name}</div>
                      <div className="truncate text-xs text-slate-500">{user.email}</div>
                    </div>
                    <div className="p-1.5">
                      <Link role="menuitem" to="/bookings" className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-slate-50">
                        <TicketIcon size={18} className="text-slate-400" /> My trips
                      </Link>
                      <Link role="menuitem" to="/account" className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-slate-50">
                        <SettingsIcon size={18} className="text-slate-400" /> Account & security
                      </Link>
                      <button
                        role="menuitem"
                        type="button"
                        disabled={logoutMutation.isPending}
                        onClick={() => logoutMutation.mutate()}
                        className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm text-rose-600 hover:bg-rose-50"
                      >
                        <LogOutIcon size={18} /> Log out
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
              onClick={() => setMobileOpen((o) => !o)}
              aria-label="Menu"
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <CloseIcon /> : <MenuIcon />}
            </button>
          </div>
        </div>
        {mobileOpen && (
          <nav className="animate-fade-in flex flex-col gap-1 border-t border-slate-200 bg-white px-4 py-3 md:hidden">
            {links}
            {user === null && (
              <>
                <NavLink to={loginPath(location)} className={navClass}>
                  Log in
                </NavLink>
                <NavLink to="/register" className={navClass}>
                  Sign up
                </NavLink>
              </>
            )}
          </nav>
        )}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
        <Outlet />
      </main>

      <footer className="mt-12 border-t border-slate-200 bg-white">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <div className="flex items-center gap-2 text-lg font-extrabold">
              <PlaneIcon className="text-brand-600" /> AeroNest
            </div>
            <p className="mt-2 text-sm text-slate-500">Domestic flights across 12 Indian cities, with live seat selection.</p>
          </div>
          <div>
            <h3 className="text-sm font-bold">Book</h3>
            <ul className="mt-2 space-y-1 text-sm text-slate-600">
              <li>
                <Link to="/" className="hover:text-brand-700">
                  Search flights
                </Link>
              </li>
              <li>
                <Link to="/bookings" className="hover:text-brand-700">
                  My trips
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-bold">Account</h3>
            <ul className="mt-2 space-y-1 text-sm text-slate-600">
              <li>
                <Link to="/account" className="hover:text-brand-700">
                  Account & security
                </Link>
              </li>
              <li>
                <Link to="/register" className="hover:text-brand-700">
                  Create an account
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-bold">About this demo</h3>
            <p className="mt-2 text-sm text-slate-500">Airlines and flights are fictional. Payments are simulated; nothing is charged.</p>
          </div>
        </div>
        <div className="border-t border-slate-100 py-4 text-center text-xs text-slate-400">© {new Date().getFullYear()} AeroNest demo</div>
      </footer>
      <Toasts />
    </div>
  );
}

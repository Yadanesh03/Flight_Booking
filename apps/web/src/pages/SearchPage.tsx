import { AIRLINES } from '@flight/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { BoltIcon, ChevronRightIcon, HistoryIcon, PlaneIcon, SeatIcon, ShieldIcon, TicketIcon, TimerIcon } from '../components/icons';
import { SearchForm, searchUrl } from '../components/SearchForm';
import { Card } from '../components/ui';
import { formatDate, todayIn } from '../lib/format';
import { clearRecentSearches, loadRecentSearches } from '../lib/recentSearches';
import { useAirports } from '../lib/useAirports';

const POPULAR: Array<{ from: string; to: string; tag: string; gradient: string }> = [
  { from: 'BOM', to: 'DEL', tag: 'Most booked', gradient: 'from-orange-400 to-rose-500' },
  { from: 'DEL', to: 'BLR', tag: 'Tech corridor', gradient: 'from-brand-500 to-indigo-600' },
  { from: 'BOM', to: 'GOI', tag: 'Beach weekend', gradient: 'from-emerald-400 to-teal-600' },
  { from: 'BLR', to: 'COK', tag: 'Backwaters', gradient: 'from-lime-400 to-emerald-600' },
  { from: 'DEL', to: 'JAI', tag: 'Pink City', gradient: 'from-pink-400 to-fuchsia-600' },
  { from: 'HYD', to: 'MAA', tag: 'Quick hop', gradient: 'from-sky-400 to-cyan-600' }
];

const FEATURES = [
  { icon: <SeatIcon />, title: 'Live seat maps', text: 'See every seat update in real time and choose exactly where you sit.' },
  { icon: <TimerIcon />, title: '10-minute seat hold', text: 'Your seats are reserved while you enter passenger details and pay.' },
  { icon: <ShieldIcon />, title: 'Safe, one-tap payment', text: 'Every payment is idempotent: a retry or refresh can never charge you twice.' },
  { icon: <TicketIcon />, title: 'Instant e-ticket', text: 'Your booking reference and boarding details the moment you pay.' }
];

export function SearchPage() {
  const airports = useAirports();
  const [recent, setRecent] = useState(loadRecentSearches);
  const tomorrow = todayIn(undefined, 1);
  const cityOf = (code: string): string => airports?.find((a) => a.code === code)?.city ?? code;
  const initial = recent[0] !== undefined && recent[0].date >= todayIn() ? recent[0] : { from: 'BOM', to: 'DEL', date: tomorrow, pax: 1 };

  return (
    <div className="-mt-8">
      {/* Hero */}
      <section className="hero-bg relative -mx-4 overflow-hidden px-4 pt-14 pb-28 text-white sm:rounded-b-[2.5rem]">
        <PlaneIcon className="absolute top-10 right-[8%] hidden rotate-12 opacity-20 md:block" size={120} />
        <div className="mx-auto max-w-6xl">
          <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tracking-wide backdrop-blur">
            <BoltIcon size={14} /> {AIRLINES.length} airlines · 12 cities · live seat maps
          </p>
          <h1 className="max-w-2xl text-4xl font-extrabold tracking-tight sm:text-5xl">Fly anywhere in India, your seat, your way.</h1>
          <p className="mt-3 max-w-xl text-lg text-brand-100">Compare fares across airlines, pick the exact seat you want and get your e-ticket in minutes.</p>
        </div>
      </section>

      {/* Search card */}
      <section className="relative z-20 mx-auto -mt-20 max-w-6xl">
        <Card className="p-4 shadow-xl shadow-brand-900/10 sm:p-6">
          <div className="mb-4 flex items-center gap-2">
            <span className="rounded-full bg-brand-600 px-3 py-1 text-xs font-bold text-white">One way</span>
            <span className="text-xs text-slate-500">Non-stop flights · fares include all taxes</span>
          </div>
          <SearchForm initial={initial} />
        </Card>
      </section>

      <div className="mx-auto mt-20 max-w-6xl space-y-14">
        {recent.length > 0 && (
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-lg font-bold">
                <HistoryIcon size={18} className="text-slate-400" /> Recent searches
              </h2>
              <button
                type="button"
                className="text-sm text-slate-500 hover:text-slate-800"
                onClick={() => {
                  clearRecentSearches();
                  setRecent([]);
                }}
              >
                Clear
              </button>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-2">
              {recent.map((s) => (
                <Link
                  key={`${s.from}-${s.to}-${s.date}`}
                  to={searchUrl({ ...s, date: s.date < todayIn() ? tomorrow : s.date })}
                  className="min-w-56 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md"
                >
                  <div className="font-semibold">
                    {cityOf(s.from)} → {cityOf(s.to)}
                  </div>
                  <div className="text-xs text-slate-500">
                    {formatDate(`${s.date < todayIn() ? tomorrow : s.date}T12:00:00Z`)} · {s.pax} traveller{s.pax === 1 ? '' : 's'}
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        <section>
          <div className="mb-4 flex items-end justify-between">
            <div>
              <h2 className="text-2xl font-bold tracking-tight">Popular routes</h2>
              <p className="text-slate-600">Departing tomorrow: tap a route to see every fare.</p>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {POPULAR.map((route) => (
              <Link
                key={`${route.from}-${route.to}`}
                to={searchUrl({ from: route.from, to: route.to, date: tomorrow, pax: 1 })}
                className="group relative overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-200 transition hover:-translate-y-1 hover:shadow-lg"
              >
                <div className={`h-24 bg-gradient-to-br ${route.gradient} p-4 text-white`}>
                  <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold backdrop-blur">{route.tag}</span>
                  <PlaneIcon className="absolute top-6 right-5 opacity-40 transition-transform group-hover:translate-x-2" size={40} />
                </div>
                <div className="flex items-center justify-between p-4">
                  <div>
                    <div className="font-bold text-slate-900">
                      {cityOf(route.from)} <span className="text-slate-400">→</span> {cityOf(route.to)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {route.from} · {route.to} · several flights daily
                    </div>
                  </div>
                  <ChevronRightIcon className="text-slate-400 transition-transform group-hover:translate-x-1" />
                </div>
              </Link>
            ))}
          </div>
        </section>

        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map((feature) => (
            <div key={feature.title} className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-600">{feature.icon}</div>
              <h3 className="font-bold">{feature.title}</h3>
              <p className="mt-1 text-sm text-slate-600">{feature.text}</p>
            </div>
          ))}
        </section>

        <section>
          <h2 className="mb-4 text-2xl font-bold tracking-tight">Airlines you can book</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {AIRLINES.map((airline) => (
              <div key={airline.code} className="flex items-center gap-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-xs font-extrabold text-white"
                  style={{ background: airline.color }}
                >
                  {airline.code}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{airline.name}</div>
                  <div className="text-xs text-slate-500 capitalize">{airline.tier}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

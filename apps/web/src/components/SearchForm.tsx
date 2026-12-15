import { MAX_SEATS_PER_FLIGHT_HOLD, SEARCH_MAX_DAYS_AHEAD, type AirportDto } from '@flight/shared';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router';
import { airportTz, formatDate, todayIn } from '../lib/format';
import { saveRecentSearch } from '../lib/recentSearches';
import { useAirports } from '../lib/useAirports';
import { CalendarIcon, LandingIcon, SearchIcon, SwapIcon, TakeoffIcon, UsersIcon } from './icons';
import { Button } from './ui';

export interface SearchValues {
  from: string;
  to: string;
  date: string;
  pax: number;
}

export function searchUrl(values: SearchValues, extra: Record<string, string> = {}): string {
  return `/flights?${new URLSearchParams({ from: values.from, to: values.to, date: values.date, pax: String(values.pax), ...extra }).toString()}`;
}

/** Closes a popover when clicking outside `ref`. */
function useOutsideClick(ref: React.RefObject<HTMLElement | null>, open: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!open) return;
    const handler = (event: MouseEvent): void => {
      if (ref.current !== null && !ref.current.contains(event.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [ref, open, onClose]);
}

function AirportPicker({
  label,
  value,
  exclude,
  airports,
  onChange,
  icon,
  compact
}: {
  label: string;
  value: string;
  exclude: string;
  airports: AirportDto[];
  onChange: (code: string) => void;
  icon: React.ReactNode;
  compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const close = (): void => {
    setOpen(false);
    setQuery('');
  };
  useOutsideClick(ref, open, close);

  const current = airports.find((a) => a.code === value);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return airports.filter(
      (a) => q === '' || a.code.toLowerCase().includes(q) || a.city.toLowerCase().includes(q) || a.name.toLowerCase().includes(q)
    );
  }, [airports, query]);

  const choose = (airport: AirportDto): void => {
    onChange(airport.code);
    close();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const pick = matches[active];
      if (pick !== undefined) choose(pick);
    } else if (event.key === 'Escape') {
      close();
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          setOpen((o) => !o);
          setActive(0);
        }}
        className={`flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white text-left transition-colors hover:border-brand-400 ${
          compact ? 'px-3 py-2' : 'px-4 py-3'
        } ${open ? 'border-brand-500 ring-4 ring-brand-100' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className="text-brand-600">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{label}</span>
          <span className={`block truncate font-bold text-slate-900 ${compact ? 'text-sm' : 'text-lg'}`}>
            {current?.city ?? value} <span className="font-medium text-slate-400">{value}</span>
          </span>
          {!compact && <span className="block truncate text-xs text-slate-500">{current?.name ?? ' '}</span>}
        </span>
      </button>
      {open && (
        <div className="animate-fade-in absolute top-full left-0 z-30 mt-2 w-full min-w-[280px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2">
            <input
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="City, airport or code"
              className="w-full rounded-lg bg-slate-50 px-3 py-2 text-sm focus:outline-none"
              aria-label={`Search ${label.toLowerCase()} airport`}
            />
          </div>
          <ul role="listbox" className="max-h-72 overflow-y-auto py-1">
            {matches.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No airports match “{query}”.</li>}
            {matches.map((airport, index) => {
              const disabled = airport.code === exclude;
              return (
                <li key={airport.code} role="option" aria-selected={airport.code === value} aria-disabled={disabled}>
                  <button
                    type="button"
                    disabled={disabled}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(airport)}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left disabled:opacity-40 ${index === active ? 'bg-brand-50' : ''}`}
                  >
                    <span className="flex h-9 w-12 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-700">
                      {airport.code}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-slate-900">{airport.city}</span>
                      <span className="block truncate text-xs text-slate-500">{airport.name}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function TravellersPicker({ value, onChange, compact }: { value: number; onChange: (n: number) => void; compact: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useOutsideClick(ref, open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white text-left hover:border-brand-400 ${
          compact ? 'px-3 py-2' : 'px-4 py-3'
        } ${open ? 'border-brand-500 ring-4 ring-brand-100' : ''}`}
        aria-expanded={open}
      >
        <span className="text-brand-600">
          <UsersIcon />
        </span>
        <span>
          <span className="block text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Travellers</span>
          <span className={`block font-bold text-slate-900 ${compact ? 'text-sm' : 'text-lg'}`}>
            {value} {value === 1 ? 'Adult' : 'Adults'}
          </span>
          {!compact && <span className="block text-xs text-slate-500">Economy / Business</span>}
        </span>
      </button>
      {open && (
        <div className="animate-fade-in absolute top-full right-0 z-30 mt-2 w-64 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold">Adults</div>
              <div className="text-xs text-slate-500">Up to {MAX_SEATS_PER_FLIGHT_HOLD} per booking</div>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                className="h-8 w-8 rounded-full border border-slate-300 text-lg leading-none disabled:opacity-40"
                onClick={() => onChange(Math.max(1, value - 1))}
                disabled={value <= 1}
                aria-label="Fewer travellers"
              >
                −
              </button>
              <span className="w-4 text-center font-semibold">{value}</span>
              <button
                type="button"
                className="h-8 w-8 rounded-full border border-slate-300 text-lg leading-none disabled:opacity-40"
                onClick={() => onChange(Math.min(MAX_SEATS_PER_FLIGHT_HOLD, value + 1))}
                disabled={value >= MAX_SEATS_PER_FLIGHT_HOLD}
                aria-label="More travellers"
              >
                +
              </button>
            </div>
          </div>
          <Button size="sm" className="mt-4 w-full" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The flight search widget. `hero` is the large homepage version; `compact` sits on top of the
 * results page to modify the search in place.
 */
export function SearchForm({ initial, variant = 'hero' }: { initial: SearchValues; variant?: 'hero' | 'compact' }) {
  const airports = useAirports();
  const navigate = useNavigate();
  const [values, setValues] = useState<SearchValues>(initial);
  const [error, setError] = useState<string | null>(null);
  const [spin, setSpin] = useState(false);
  const compact = variant === 'compact';

  // Follow external changes (e.g. clicking a date in the fare strip).
  const { from: iFrom, to: iTo, date: iDate, pax: iPax } = initial;
  useEffect(() => setValues({ from: iFrom, to: iTo, date: iDate, pax: iPax }), [iFrom, iTo, iDate, iPax]);

  const tz = airportTz(airports, values.from);
  const minDate = todayIn(tz);
  const maxDate = todayIn(tz, SEARCH_MAX_DAYS_AHEAD);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (values.from === values.to) {
      setError('Origin and destination must differ.');
      return;
    }
    if (values.date < minDate || values.date > maxDate) {
      setError(`Choose a date between today and ${SEARCH_MAX_DAYS_AHEAD} days ahead.`);
      return;
    }
    setError(null);
    saveRecentSearch(values);
    void navigate(searchUrl(values));
  };

  const swap = (): void => {
    setSpin((s) => !s);
    setValues((v) => ({ ...v, from: v.to, to: v.from }));
  };

  const list = airports ?? [];
  return (
    <form onSubmit={submit} noValidate>
      <div
        className={`grid gap-2 ${
          compact ? 'md:grid-cols-[1fr_auto_1fr_1fr_1fr_auto] md:items-center' : 'lg:grid-cols-[1fr_auto_1fr_1fr_1fr] lg:items-center'
        }`}
      >
        <AirportPicker
          label="From"
          value={values.from}
          exclude={values.to}
          airports={list}
          onChange={(from) => setValues((v) => ({ ...v, from }))}
          icon={<TakeoffIcon />}
          compact={compact}
        />
        <div className="relative z-10 -my-4 flex justify-center lg:-mx-4 lg:my-0">
          <button
            type="button"
            onClick={swap}
            aria-label="Swap origin and destination"
            className={`flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-brand-600 shadow-md transition-transform duration-300 hover:border-brand-400 ${
              spin ? 'rotate-180' : ''
            }`}
          >
            <SwapIcon size={18} />
          </button>
        </div>
        <AirportPicker
          label="To"
          value={values.to}
          exclude={values.from}
          airports={list}
          onChange={(to) => setValues((v) => ({ ...v, to }))}
          icon={<LandingIcon />}
          compact={compact}
        />
        <label
          className={`relative flex cursor-pointer items-center gap-3 rounded-xl border border-slate-200 bg-white hover:border-brand-400 focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-100 ${
            compact ? 'px-3 py-2' : 'px-4 py-3'
          }`}
        >
          <span className="text-brand-600">
            <CalendarIcon />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold tracking-wider text-slate-500 uppercase">Departure</span>
            <input
              type="date"
              value={values.date}
              min={minDate}
              max={maxDate}
              onChange={(e) => setValues((v) => ({ ...v, date: e.target.value }))}
              className={`w-full bg-transparent font-bold text-slate-900 focus:outline-none ${compact ? 'text-sm' : 'text-lg'}`}
              required
            />
            {!compact && (
              <span className="block text-xs text-slate-500">
                {/^\d{4}-\d{2}-\d{2}$/.test(values.date) ? formatDate(`${values.date}T12:00:00Z`, tz).split(',')[0] : ' '}
              </span>
            )}
          </span>
        </label>
        <TravellersPicker value={values.pax} onChange={(pax) => setValues((v) => ({ ...v, pax }))} compact={compact} />
        {compact && (
          <Button type="submit" className="h-full min-h-11">
            <SearchIcon size={18} /> Update
          </Button>
        )}
      </div>
      {error !== null && <p className="mt-3 text-sm font-medium text-rose-600">{error}</p>}
      {!compact && (
        <div className="mt-5 flex justify-center">
          <Button type="submit" variant="accent" size="lg" className="-mb-12 min-w-56 rounded-full py-3.5 text-lg shadow-lg">
            <SearchIcon /> Search flights
          </Button>
        </div>
      )}
    </form>
  );
}

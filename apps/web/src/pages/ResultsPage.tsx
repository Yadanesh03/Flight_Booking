import { airlineOf, flightSearchQuerySchema, MAX_SEATS_PER_FLIGHT_HOLD, SEARCH_MAX_DAYS_AHEAD, type FlightSummaryDto } from '@flight/shared';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { fetchAvailability, keys, searchFlights } from '../api/endpoints';
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  FilterIcon,
  MoonIcon,
  PlaneIcon,
  SeatIcon,
  SunIcon,
  SunriseIcon,
  SunsetIcon
} from '../components/icons';
import { SearchForm, searchUrl } from '../components/SearchForm';
import { Alert, AirlineLogo, Badge, Button, ButtonLink, Card, Chip, Drawer, EmptyState, ErrorState, Skeleton } from '../components/ui';
import { addDaysIso, airportTz, formatClock, formatDate, formatDuration, formatMoneyShort, hourIn, todayIn } from '../lib/format';
import { useAirports } from '../lib/useAirports';

type SortKey = 'cheapest' | 'fastest' | 'earliest' | 'latest';
const SORTS: SortKey[] = ['cheapest', 'fastest', 'earliest', 'latest'];

type Bucket = 'early' | 'morning' | 'afternoon' | 'night';
const BUCKETS: Array<{ key: Bucket; label: string; range: string; icon: ReactNode; from: number; to: number }> = [
  { key: 'early', label: 'Early', range: '00–06', icon: <SunriseIcon size={18} />, from: 0, to: 6 },
  { key: 'morning', label: 'Morning', range: '06–12', icon: <SunIcon size={18} />, from: 6, to: 12 },
  { key: 'afternoon', label: 'Afternoon', range: '12–18', icon: <SunsetIcon size={18} />, from: 12, to: 18 },
  { key: 'night', label: 'Night', range: '18–24', icon: <MoonIcon size={18} />, from: 18, to: 24 }
];
const bucketOf = (hour: number): Bucket => (BUCKETS.find((b) => hour >= b.from && hour < b.to) ?? BUCKETS[3]!).key;

interface Filters {
  maxPrice: number | null;
  departure: Set<Bucket>;
  arrival: Set<Bucket>;
  airlines: Set<string>;
  maxDuration: number | null;
}
const emptyFilters = (): Filters => ({ maxPrice: null, departure: new Set(), arrival: new Set(), airlines: new Set(), maxDuration: null });
const activeFilterCount = (f: Filters): number =>
  (f.maxPrice !== null ? 1 : 0) + f.departure.size + f.arrival.size + f.airlines.size + (f.maxDuration !== null ? 1 : 0);

function toggleIn<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

const price = (f: FlightSummaryDto): number => Number(f.fromPrice);
const localDate = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

export function ResultsPage() {
  const [params, setParams] = useSearchParams();
  const airports = useAirports();
  const parsed = flightSearchQuerySchema.safeParse({
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    date: params.get('date') ?? ''
  });
  const query = parsed.success ? parsed.data : null;
  const pax = Math.min(MAX_SEATS_PER_FLIGHT_HOLD, Math.max(1, Number(params.get('pax') ?? 1) || 1));
  const sortParam = params.get('sort');
  const sort: SortKey = SORTS.includes(sortParam as SortKey) ? (sortParam as SortKey) : 'cheapest';

  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [drawer, setDrawer] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);

  const results = useQuery({
    queryKey: query === null ? ['search', 'invalid'] : keys.search(query.from, query.to, query.date, 'departure'),
    queryFn: () => (query === null ? Promise.resolve([]) : searchFlights({ ...query, sort: 'departure' })),
    enabled: query !== null
  });
  const flights = useMemo(() => results.data ?? [], [results.data]);
  const ids = useMemo(() => flights.map((f) => f.flightId), [flights]);
  const availability = useQuery({
    queryKey: keys.availability(ids),
    queryFn: () => fetchAvailability(ids.slice(0, 50)),
    enabled: ids.length > 0,
    refetchInterval: 30_000
  });

  const setParam = useCallback(
    (key: string, value: string) => {
      const next = new URLSearchParams(params);
      next.set(key, value);
      setParams(next, { replace: true });
    },
    [params, setParams]
  );

  if (query === null) {
    return (
      <div className="mx-auto max-w-xl py-10">
        <Alert>
          That search is not valid.{' '}
          <Link to="/" className="font-semibold underline">
            Start a new search
          </Link>
          .
        </Alert>
      </div>
    );
  }

  const fromTz = airportTz(airports, query.from);
  const toTz = airportTz(airports, query.to);
  const cityOf = (code: string): string => airports?.find((a) => a.code === code)?.city ?? code;
  const airportName = (code: string): string => airports?.find((a) => a.code === code)?.name ?? code;

  // --- facets over the unfiltered results ---
  const prices = flights.map(price);
  const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
  const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
  const durations = flights.map((f) => f.durationMinutes);
  const minDuration = durations.length > 0 ? Math.min(...durations) : 0;
  const maxDuration = durations.length > 0 ? Math.max(...durations) : 0;
  const airlineFacets = [...new Set(flights.map((f) => airlineOf(f.flightNumber).code))]
    .map((code) => {
      const own = flights.filter((f) => airlineOf(f.flightNumber).code === code);
      return { airline: airlineOf(`${code}-0`), count: own.length, from: Math.min(...own.map(price)) };
    })
    .sort((a, b) => a.from - b.from);

  // --- filter + sort ---
  const visible = flights
    .filter((f) => filters.maxPrice === null || price(f) <= filters.maxPrice)
    .filter((f) => filters.maxDuration === null || f.durationMinutes <= filters.maxDuration)
    .filter((f) => filters.departure.size === 0 || filters.departure.has(bucketOf(hourIn(f.departureTime, fromTz))))
    .filter((f) => filters.arrival.size === 0 || filters.arrival.has(bucketOf(hourIn(f.arrivalTime, toTz))))
    .filter((f) => filters.airlines.size === 0 || filters.airlines.has(airlineOf(f.flightNumber).code));
  const sorted = [...visible].sort((a, b) => {
    switch (sort) {
      case 'cheapest':
        return price(a) - price(b) || a.departureTime.localeCompare(b.departureTime);
      case 'fastest':
        return a.durationMinutes - b.durationMinutes || price(a) - price(b);
      case 'earliest':
        return a.departureTime.localeCompare(b.departureTime);
      case 'latest':
        return b.departureTime.localeCompare(a.departureTime);
    }
  });
  const cheapestId = [...flights].sort((a, b) => price(a) - price(b))[0]?.flightId;
  const fastestId = [...flights].sort((a, b) => a.durationMinutes - b.durationMinutes || price(a) - price(b))[0]?.flightId;
  const filterCount = activeFilterCount(filters);

  const sortSummary: Record<SortKey, { label: string; value: string }> = {
    cheapest: { label: 'Cheapest', value: flights.length > 0 ? formatMoneyShort(minPrice) : '–' },
    fastest: { label: 'Fastest', value: flights.length > 0 ? formatDuration(minDuration) : '–' },
    earliest: {
      label: 'Earliest',
      value: flights[0] !== undefined ? formatClock(flights[0].departureTime, fromTz) : '–'
    },
    latest: {
      label: 'Latest',
      value: flights.at(-1) !== undefined ? formatClock(flights.at(-1)!.departureTime, fromTz) : '–'
    }
  };

  const filtersPanel = (
    <FiltersPanel
      filters={filters}
      setFilters={setFilters}
      minPrice={minPrice}
      maxPrice={maxPrice}
      minDuration={minDuration}
      maxDuration={maxDuration}
      airlines={airlineFacets}
      fromCity={cityOf(query.from)}
      toCity={cityOf(query.to)}
    />
  );

  return (
    <div className="space-y-5">
      {/* Modify search */}
      <Card className="p-3 sm:p-4">
        <SearchForm variant="compact" initial={{ from: query.from, to: query.to, date: query.date, pax }} />
      </Card>

      <FareStrip from={query.from} to={query.to} date={query.date} pax={pax} timeZone={fromTz} onPick={(date) => setParam('date', date)} />

      <div className="grid gap-5 lg:grid-cols-[280px_1fr]">
        <aside className="hidden lg:block">
          <div className="sticky top-20">{filtersPanel}</div>
        </aside>

        <section className="min-w-0">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
                {cityOf(query.from)} <span className="text-slate-400">→</span> {cityOf(query.to)}
              </h1>
              <p className="text-sm text-slate-600">
                {formatDate(`${query.date}T12:00:00Z`, fromTz)} · {pax} traveller{pax === 1 ? '' : 's'}
                {results.isSuccess && (
                  <>
                    {' '}
                    · <span className="font-semibold text-slate-800">{sorted.length}</span> of {flights.length} flights
                  </>
                )}
              </p>
            </div>
            <Button variant="secondary" size="sm" className="lg:hidden" onClick={() => setDrawer(true)}>
              <FilterIcon size={16} /> Filters{filterCount > 0 && <Badge tone="sky">{filterCount}</Badge>}
            </Button>
          </div>

          {/* Sort tabs */}
          <div className="mb-4 grid grid-cols-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm sm:grid-cols-4" role="tablist">
            {SORTS.map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={sort === key}
                onClick={() => setParam('sort', key)}
                className={`relative px-4 py-3 text-left transition-colors ${sort === key ? 'bg-brand-50' : 'hover:bg-slate-50'}`}
              >
                <span className={`block text-xs font-semibold tracking-wide uppercase ${sort === key ? 'text-brand-700' : 'text-slate-500'}`}>
                  {sortSummary[key].label}
                </span>
                <span className="block font-bold text-slate-900">{sortSummary[key].value}</span>
                {sort === key && <span className="absolute inset-x-0 bottom-0 h-0.5 bg-brand-600" />}
              </button>
            ))}
          </div>

          {filterCount > 0 && (
            <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-slate-500">Filters:</span>
              {filters.maxPrice !== null && <Badge tone="sky">Up to {formatMoneyShort(filters.maxPrice)}</Badge>}
              {filters.maxDuration !== null && <Badge tone="sky">≤ {formatDuration(filters.maxDuration)}</Badge>}
              {[...filters.departure].map((b) => (
                <Badge key={`d${b}`} tone="sky">
                  Departs {BUCKETS.find((x) => x.key === b)?.label.toLowerCase()}
                </Badge>
              ))}
              {[...filters.arrival].map((b) => (
                <Badge key={`a${b}`} tone="sky">
                  Arrives {BUCKETS.find((x) => x.key === b)?.label.toLowerCase()}
                </Badge>
              ))}
              {[...filters.airlines].map((code) => (
                <Badge key={code} tone="sky">
                  {airlineOf(`${code}-0`).name}
                </Badge>
              ))}
              <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => setFilters(emptyFilters())}>
                Clear all
              </button>
            </div>
          )}

          {results.isPending ? (
            <ResultsSkeleton />
          ) : results.isError ? (
            <ErrorState error={results.error} />
          ) : flights.length === 0 ? (
            <EmptyState icon={<PlaneIcon />} title="No flights on this date">
              There are no flights from {cityOf(query.from)} to {cityOf(query.to)} on this day. Try a nearby date in the fare
              calendar above, or{' '}
              <Link to="/" className="font-semibold text-brand-700 hover:underline">
                search another route
              </Link>
              .
            </EmptyState>
          ) : sorted.length === 0 ? (
            <EmptyState icon={<FilterIcon />} title="No flights match your filters">
              <Button variant="secondary" size="sm" className="mt-2" onClick={() => setFilters(emptyFilters())}>
                Clear filters
              </Button>
            </EmptyState>
          ) : (
            <ul className="space-y-3">
              {sorted.map((flight, index) => (
                <li key={flight.flightId} className="animate-slide-up" style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}>
                  <FlightCard
                    flight={flight}
                    pax={pax}
                    fromTz={fromTz}
                    toTz={toTz}
                    seatsLeft={availability.data?.[String(flight.flightId)]}
                    cheapest={flight.flightId === cheapestId}
                    fastest={flight.flightId === fastestId && fastestId !== cheapestId}
                    expanded={expanded === flight.flightId}
                    onToggle={() => setExpanded((e) => (e === flight.flightId ? null : flight.flightId))}
                    fromName={airportName(flight.from)}
                    toName={airportName(flight.to)}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <Drawer open={drawer} onClose={() => setDrawer(false)} title="Filters">
        {filtersPanel}
        <Button className="mt-6 w-full" onClick={() => setDrawer(false)}>
          Show {sorted.length} flight{sorted.length === 1 ? '' : 's'}
        </Button>
      </Drawer>
    </div>
  );
}

function FlightCard({
  flight,
  pax,
  fromTz,
  toTz,
  seatsLeft,
  cheapest,
  fastest,
  expanded,
  onToggle,
  fromName,
  toName
}: {
  flight: FlightSummaryDto;
  pax: number;
  fromTz: string;
  toTz: string;
  seatsLeft: number | undefined;
  cheapest: boolean;
  fastest: boolean;
  expanded: boolean;
  onToggle: () => void;
  fromName: string;
  toName: string;
}) {
  const airline = airlineOf(flight.flightNumber);
  const notEnough = seatsLeft !== undefined && seatsLeft < pax;
  const nextDay = localDate(flight.arrivalTime, toTz) > localDate(flight.departureTime, fromTz);
  return (
    <Card className={`p-0 transition-shadow hover:shadow-md ${cheapest ? 'ring-1 ring-emerald-300' : ''}`}>
      {(cheapest || fastest) && (
        <div className="flex gap-2 px-5 pt-3">
          {cheapest && <Badge tone="green">Cheapest</Badge>}
          {fastest && <Badge tone="violet">Fastest</Badge>}
        </div>
      )}
      <div className="grid gap-4 p-5 sm:grid-cols-[180px_1fr_auto] sm:items-center">
        <div className="flex items-center gap-3">
          <AirlineLogo flightNumber={flight.flightNumber} />
          <div className="min-w-0">
            <div className="truncate font-semibold text-slate-900">{airline.name}</div>
            <div className="text-xs text-slate-500">
              {flight.flightNumber} · {flight.aircraftModel}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 sm:gap-5">
          <div className="text-left">
            <div className="text-2xl font-bold tracking-tight">{formatClock(flight.departureTime, fromTz)}</div>
            <div className="text-xs font-semibold text-slate-500">{flight.from}</div>
          </div>
          <div className="flex flex-1 flex-col items-center px-1 text-xs text-slate-500">
            <span className="flex items-center gap-1">
              <ClockIcon size={12} /> {formatDuration(flight.durationMinutes)}
            </span>
            <span className="relative my-1.5 h-px w-full min-w-16 bg-slate-300">
              <span className="absolute top-1/2 left-0 h-2 w-2 -translate-y-1/2 rounded-full border-2 border-slate-300 bg-white" />
              <PlaneIcon size={14} className="absolute top-1/2 right-0 -translate-y-1/2 rotate-45 text-brand-500" />
            </span>
            <span className="font-medium text-emerald-700">Non-stop</span>
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold tracking-tight">
              {formatClock(flight.arrivalTime, toTz)}
              {nextDay && <sup className="ml-0.5 text-xs text-rose-600">+1</sup>}
            </div>
            <div className="text-xs font-semibold text-slate-500">{flight.to}</div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 border-t border-slate-100 pt-3 sm:flex-col sm:items-end sm:border-0 sm:pt-0">
          <div className="sm:text-right">
            <div className="text-2xl font-extrabold text-slate-900">{formatMoneyShort(flight.fromPrice)}</div>
            <div className="text-xs text-slate-500">
              {pax > 1 ? `per adult · ${formatMoneyShort(Number(flight.fromPrice) * pax)} for ${pax}` : 'per adult, from'}
            </div>
          </div>
          {notEnough ? (
            <Button disabled size="md">
              {seatsLeft === 0 ? 'Sold out' : 'Not enough seats'}
            </Button>
          ) : (
            <ButtonLink to={`/flights/${flight.flightId}/seats?pax=${pax}`} size="md">
              Select seats <ChevronRightIcon size={16} />
            </ButtonLink>
          )}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/60 px-5 py-2 text-xs">
        <span className="flex items-center gap-3">
          {seatsLeft !== undefined && seatsLeft > 0 && seatsLeft <= 12 ? (
            <span className="flex items-center gap-1 font-semibold text-orange-600">
              <SeatIcon size={14} /> Only {seatsLeft} seat{seatsLeft === 1 ? '' : 's'} left
            </span>
          ) : seatsLeft !== undefined && seatsLeft > 0 ? (
            <span className="flex items-center gap-1 text-slate-500">
              <SeatIcon size={14} /> {seatsLeft} seats available
            </span>
          ) : null}
          <span className="hidden text-slate-500 sm:inline">Free seat selection · Fare includes taxes</span>
        </span>
        <button type="button" onClick={onToggle} className="flex items-center gap-1 font-semibold text-brand-700" aria-expanded={expanded}>
          Flight details <ChevronDownIcon size={14} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {expanded && (
        <div className="animate-fade-in grid gap-4 border-t border-slate-100 px-5 py-4 text-sm sm:grid-cols-[1fr_1fr]">
          <ol className="relative space-y-4 border-l-2 border-dashed border-slate-200 pl-5">
            <li>
              <span className="absolute -left-[7px] mt-1 h-3 w-3 rounded-full bg-brand-600" />
              <div className="font-semibold">
                {formatClock(flight.departureTime, fromTz)} · {flight.from}
              </div>
              <div className="text-slate-500">{fromName}</div>
            </li>
            <li className="text-xs text-slate-500">
              {formatDuration(flight.durationMinutes)} non-stop · {airline.name} {flight.flightNumber}
            </li>
            <li>
              <span className="absolute -left-[7px] mt-1 h-3 w-3 rounded-full border-2 border-brand-600 bg-white" />
              <div className="font-semibold">
                {formatClock(flight.arrivalTime, toTz)} · {flight.to}
              </div>
              <div className="text-slate-500">{toName}</div>
            </li>
          </ol>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl bg-slate-50 p-4">
            <dt className="text-slate-500">Aircraft</dt>
            <dd className="font-medium">{flight.aircraftModel}</dd>
            <dt className="text-slate-500">Airline</dt>
            <dd className="font-medium">{airline.name}</dd>
            <dt className="text-slate-500">Seat selection</dt>
            <dd className="font-medium">Included, held 10 min</dd>
            <dt className="text-slate-500">Seats left</dt>
            <dd className="font-medium">{seatsLeft ?? '…'}</dd>
          </dl>
        </div>
      )}
    </Card>
  );
}

function FiltersPanel({
  filters,
  setFilters,
  minPrice,
  maxPrice,
  minDuration,
  maxDuration,
  airlines,
  fromCity,
  toCity
}: {
  filters: Filters;
  setFilters: (update: (f: Filters) => Filters) => void;
  minPrice: number;
  maxPrice: number;
  minDuration: number;
  maxDuration: number;
  airlines: Array<{ airline: { code: string; name: string; color: string }; count: number; from: number }>;
  fromCity: string;
  toCity: string;
}) {
  const priceValue = filters.maxPrice ?? maxPrice;
  const durationValue = filters.maxDuration ?? maxDuration;
  return (
    <div className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-bold">Filters</h2>
        {activeFilterCount(filters) > 0 && (
          <button type="button" className="text-sm font-semibold text-brand-700 hover:underline" onClick={() => setFilters(() => emptyFilters())}>
            Reset
          </button>
        )}
      </div>

      {maxPrice > minPrice && (
        <div>
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-semibold">Max price</span>
            <span className="font-bold text-brand-700">{formatMoneyShort(priceValue)}</span>
          </div>
          <input
            type="range"
            className="w-full"
            min={minPrice}
            max={maxPrice}
            step={50}
            value={priceValue}
            onChange={(e) => {
              const value = Number(e.target.value);
              setFilters((f) => ({ ...f, maxPrice: value >= maxPrice ? null : value }));
            }}
            aria-label="Maximum price"
          />
          <div className="flex justify-between text-xs text-slate-500">
            <span>{formatMoneyShort(minPrice)}</span>
            <span>{formatMoneyShort(maxPrice)}</span>
          </div>
        </div>
      )}

      <TimeFilter
        title={`Departure from ${fromCity}`}
        selected={filters.departure}
        onToggle={(b) => setFilters((f) => ({ ...f, departure: toggleIn(f.departure, b) }))}
      />
      <TimeFilter
        title={`Arrival at ${toCity}`}
        selected={filters.arrival}
        onToggle={(b) => setFilters((f) => ({ ...f, arrival: toggleIn(f.arrival, b) }))}
      />

      {maxDuration > minDuration && (
        <div>
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-semibold">Max duration</span>
            <span className="font-bold text-brand-700">{formatDuration(durationValue)}</span>
          </div>
          <input
            type="range"
            className="w-full"
            min={minDuration}
            max={maxDuration}
            step={5}
            value={durationValue}
            onChange={(e) => {
              const value = Number(e.target.value);
              setFilters((f) => ({ ...f, maxDuration: value >= maxDuration ? null : value }));
            }}
            aria-label="Maximum duration"
          />
        </div>
      )}

      {airlines.length > 0 && (
        <div>
          <div className="mb-2 text-sm font-semibold">Airlines</div>
          <ul className="space-y-1">
            {airlines.map(({ airline, count, from }) => (
              <li key={airline.code}>
                <label className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-brand-600"
                    checked={filters.airlines.has(airline.code)}
                    onChange={() => setFilters((f) => ({ ...f, airlines: toggleIn(f.airlines, airline.code) }))}
                  />
                  <span className="h-3 w-3 rounded-full" style={{ background: airline.color }} />
                  <span className="flex-1 text-sm">
                    {airline.name} <span className="text-slate-400">({count})</span>
                  </span>
                  <span className="text-xs font-semibold text-slate-600">{formatMoneyShort(from)}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function TimeFilter({ title, selected, onToggle }: { title: string; selected: Set<Bucket>; onToggle: (b: Bucket) => void }) {
  return (
    <div>
      <div className="mb-2 text-sm font-semibold">{title}</div>
      <div className="grid grid-cols-2 gap-2">
        {BUCKETS.map((bucket) => (
          <Chip key={bucket.key} active={selected.has(bucket.key)} onClick={() => onToggle(bucket.key)} className="flex flex-col items-center gap-0.5 py-2">
            <span className="text-brand-600">{bucket.icon}</span>
            <span className="text-xs font-semibold">{bucket.label}</span>
            <span className="text-[10px] text-slate-500">{bucket.range}</span>
          </Chip>
        ))}
      </div>
    </div>
  );
}

/** Lowest fare for each of the 7 days around the selected date. */
function FareStrip({
  from,
  to,
  date,
  pax,
  timeZone,
  onPick
}: {
  from: string;
  to: string;
  date: string;
  pax: number;
  timeZone: string;
  onPick: (date: string) => void;
}) {
  const today = todayIn(timeZone);
  const last = todayIn(timeZone, SEARCH_MAX_DAYS_AHEAD);
  let start = addDaysIso(date, -3);
  if (start < today) start = today;
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(start, i)).filter((d) => d <= last);
  const queries = useQueries({
    queries: days.map((d) => ({
      queryKey: keys.search(from, to, d, 'departure'),
      queryFn: () => searchFlights({ from, to, date: d, sort: 'departure' }),
      staleTime: 60_000
    }))
  });
  const lows = queries.map((q) => (q.data !== undefined && q.data.length > 0 ? Math.min(...q.data.map(price)) : null));
  const known = lows.filter((v): v is number => v !== null);
  const best = known.length > 0 ? Math.min(...known) : null;

  return (
    <div className="flex items-stretch gap-2">
      <button
        type="button"
        className="hidden rounded-xl border border-slate-200 bg-white px-2 text-slate-500 hover:text-slate-900 disabled:opacity-30 sm:block"
        onClick={() => onPick(addDaysIso(date, -1))}
        disabled={date <= today}
        aria-label="Previous day"
      >
        <ChevronLeftIcon />
      </button>
      <div className="grid flex-1 grid-cols-4 gap-2 sm:grid-cols-7">
        {days.map((d, i) => {
          const low = lows[i];
          const selected = d === date;
          const loading = queries[i]?.isPending === true;
          return (
            <Link
              key={d}
              to={searchUrl({ from, to, date: d, pax })}
              onClick={(e) => {
                e.preventDefault();
                onPick(d);
              }}
              className={`rounded-xl border px-2 py-2 text-center transition ${i >= 4 ? 'hidden sm:block' : ''} ${
                selected ? 'border-brand-600 bg-brand-600 text-white shadow-md' : 'border-slate-200 bg-white hover:border-brand-300'
              }`}
            >
              <div className={`text-xs ${selected ? 'text-brand-100' : 'text-slate-500'}`}>
                {new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`))}
              </div>
              <div className="mt-0.5 text-sm font-bold">
                {loading ? (
                  <Skeleton className="mx-auto h-4 w-14" />
                ) : low === null || low === undefined ? (
                  <span className={selected ? 'text-brand-100' : 'text-slate-400'}>—</span>
                ) : (
                  <span className={!selected && low === best ? 'text-emerald-600' : ''}>{formatMoneyShort(low)}</span>
                )}
              </div>
            </Link>
          );
        })}
      </div>
      <button
        type="button"
        className="hidden rounded-xl border border-slate-200 bg-white px-2 text-slate-500 hover:text-slate-900 disabled:opacity-30 sm:block"
        onClick={() => onPick(addDaysIso(date, 1))}
        disabled={date >= last}
        aria-label="Next day"
      >
        <ChevronRightIcon />
      </button>
    </div>
  );
}

function ResultsSkeleton() {
  return (
    <ul className="space-y-3">
      {Array.from({ length: 4 }, (_, i) => (
        <li key={i}>
          <Card className="grid gap-4 sm:grid-cols-[180px_1fr_auto] sm:items-center">
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-xl" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-3 w-16" />
              </div>
            </div>
            <div className="flex items-center gap-4">
              <Skeleton className="h-8 w-16" />
              <Skeleton className="h-2 flex-1" />
              <Skeleton className="h-8 w-16" />
            </div>
            <Skeleton className="h-10 w-32" />
          </Card>
        </li>
      ))}
    </ul>
  );
}

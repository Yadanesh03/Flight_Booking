import { flightSearchQuerySchema, type SearchSort } from '@flight/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { keys, searchFlights } from '../api/endpoints';
import { Alert, Card, ErrorState, Spinner } from '../components/ui';
import { airportTz, formatDate, formatDuration, formatMoney, formatTime } from '../lib/format';
import { useAirports } from '../lib/useAirports';

export function ResultsPage() {
  const [params, setParams] = useSearchParams();
  const airports = useAirports();
  const parsed = flightSearchQuerySchema.safeParse({
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    date: params.get('date') ?? '',
    sort: params.get('sort') ?? undefined
  });
  const query = parsed.success ? parsed.data : null;

  const results = useQuery({
    queryKey: query === null ? ['search', 'invalid'] : keys.search(query.from, query.to, query.date, query.sort),
    queryFn: () => (query === null ? Promise.resolve([]) : searchFlights(query)),
    enabled: query !== null
  });

  if (query === null) {
    return (
      <Alert>
        Invalid search. <Link to="/" className="underline">Start a new search</Link>.
      </Alert>
    );
  }

  const setSort = (sort: SearchSort): void => {
    const next = new URLSearchParams(params);
    next.set('sort', sort);
    setParams(next, { replace: true });
  };

  const fromTz = airportTz(airports, query.from);
  const toTz = airportTz(airports, query.to);
  const cityOf = (code: string): string => airports?.find((a) => a.code === code)?.city ?? code;

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link to="/" className="text-sm text-sky-700 hover:underline">
            ← Modify search
          </Link>
          <h1 className="mt-1 text-2xl font-semibold">
            {cityOf(query.from)} → {cityOf(query.to)}
          </h1>
          <p className="text-slate-600">{formatDate(`${query.date}T12:00:00Z`, fromTz)}</p>
        </div>
        <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm" role="group" aria-label="Sort by">
          {(['departure', 'price'] as const).map((sort) => (
            <button
              key={sort}
              type="button"
              onClick={() => setSort(sort)}
              className={`rounded-md px-3 py-1.5 font-medium ${query.sort === sort ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              {sort === 'departure' ? 'Earliest departure' : 'Lowest price'}
            </button>
          ))}
        </div>
      </div>

      {results.isPending ? (
        <Spinner label="Searching flights…" />
      ) : results.isError ? (
        <ErrorState error={results.error} />
      ) : results.data.length === 0 ? (
        <Card className="text-center text-slate-600">No flights found for this route and date. Try another date.</Card>
      ) : (
        <ul className="space-y-3">
          {results.data.map((flight) => (
            <li key={flight.flightId}>
              <Card className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-6">
                  <div className="w-24">
                    <div className="font-semibold">{flight.flightNumber}</div>
                    <div className="text-xs text-slate-500">{flight.aircraftModel}</div>
                  </div>
                  <div>
                    <div className="text-lg font-semibold">{formatTime(flight.departureTime, fromTz)}</div>
                    <div className="text-xs text-slate-500">{flight.from}</div>
                  </div>
                  <div className="text-center text-xs text-slate-500">
                    <div>{formatDuration(flight.durationMinutes)}</div>
                    <div className="my-1 h-px w-20 bg-slate-300" />
                    <div>Non-stop</div>
                  </div>
                  <div>
                    <div className="text-lg font-semibold">{formatTime(flight.arrivalTime, toTz)}</div>
                    <div className="text-xs text-slate-500">{flight.to}</div>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <div className="text-xs text-slate-500">from</div>
                    <div className="text-lg font-bold">{formatMoney(flight.fromPrice)}</div>
                  </div>
                  <Link
                    to={`/flights/${flight.flightId}/seats`}
                    className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
                  >
                    Select seats
                  </Link>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

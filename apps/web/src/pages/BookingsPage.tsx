import { BOOKING_LIST_STATUSES, type BookingListStatus } from '@flight/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { fetchBookings, keys } from '../api/endpoints';
import { Badge, Card, ErrorState, Spinner } from '../components/ui';
import { airportTz, formatDateTime, formatMoney } from '../lib/format';
import { useAirports } from '../lib/useAirports';

const LABELS: Record<BookingListStatus, string> = { CONFIRMED: 'Confirmed', FAILED: 'Failed', ALL: 'All' };

function isStatus(value: string | null): value is BookingListStatus {
  return (BOOKING_LIST_STATUSES as readonly (string | null)[]).includes(value);
}

export function BookingsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('status');
  const status: BookingListStatus = isStatus(raw) ? raw : 'CONFIRMED';
  const airports = useAirports();

  const query = useInfiniteQuery({
    queryKey: keys.bookings(status),
    queryFn: ({ pageParam }) => fetchBookings(status, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined
  });

  // Infinite scroll: load the next page when the sentinel scrolls into view.
  const sentinel = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    const node = sentinel.current;
    if (node === null || !hasNextPage) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const items = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">My bookings</h1>
        <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm" role="tablist">
          {BOOKING_LIST_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={status === s}
              onClick={() => setParams({ status: s }, { replace: true })}
              className={`rounded-md px-3 py-1.5 font-medium ${status === s ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-50'}`}
            >
              {LABELS[s]}
            </button>
          ))}
        </div>
      </div>

      {query.isPending ? (
        <Spinner />
      ) : query.isError ? (
        <ErrorState error={query.error} />
      ) : items.length === 0 ? (
        <Card className="text-center text-slate-600">
          Nothing here yet.{' '}
          <Link to="/" className="text-sky-700 hover:underline">
            Search flights
          </Link>
        </Card>
      ) : (
        <ul className="space-y-3">
          {items.map((booking) => (
            <li key={booking.bookingRef}>
              <Link to={`/bookings/${booking.bookingRef}`} className="block">
                <Card className="flex flex-wrap items-center justify-between gap-4 transition-shadow hover:shadow-md">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-lg font-bold tracking-wider">{booking.bookingRef}</span>
                      <Badge tone={booking.status === 'CONFIRMED' ? 'green' : 'red'}>{booking.status}</Badge>
                    </div>
                    <div className="text-sm text-slate-600">
                      {booking.flight.flightNumber} · {booking.flight.from} → {booking.flight.to}
                      {booking.flight.departureTime !== undefined &&
                        ` · ${formatDateTime(booking.flight.departureTime, airportTz(airports, booking.flight.from))}`}
                    </div>
                    <div className="text-xs text-slate-500">
                      {booking.seats.length} seat{booking.seats.length === 1 ? '' : 's'}: {booking.seats.map((s) => s.seatNumber).join(', ')}
                    </div>
                  </div>
                  <div className="text-lg font-semibold">{formatMoney(booking.totalAmount, booking.currency)}</div>
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div ref={sentinel} className="h-8" />
      {isFetchingNextPage && <Spinner label="Loading more…" />}
    </div>
  );
}

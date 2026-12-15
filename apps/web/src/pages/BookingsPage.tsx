import { airlineOf, BOOKING_LIST_STATUSES, type BookingDto, type BookingListStatus } from '@flight/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router';
import { fetchBookings, keys } from '../api/endpoints';
import { ChevronRightIcon, TicketIcon } from '../components/icons';
import { AirlineLogo, Badge, ButtonLink, EmptyState, ErrorState, Skeleton, Spinner } from '../components/ui';
import { airportTz, formatClock, formatDate, formatMoney } from '../lib/format';
import { useAirports } from '../lib/useAirports';

const LABELS: Record<BookingListStatus, string> = { CONFIRMED: 'Confirmed', FAILED: 'Failed attempts', ALL: 'All' };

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
  const now = Date.now();
  const isUpcoming = (b: BookingDto): boolean => b.status === 'CONFIRMED' && b.flight.departureTime !== undefined && Date.parse(b.flight.departureTime) > now;
  const upcoming = items.filter(isUpcoming);
  const rest = items.filter((b) => !isUpcoming(b));

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">My trips</h1>
          <p className="text-slate-600">Your bookings and e-tickets.</p>
        </div>
        <div className="flex rounded-xl border border-slate-200 bg-white p-1 text-sm shadow-sm" role="tablist">
          {BOOKING_LIST_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={status === s}
              onClick={() => setParams({ status: s }, { replace: true })}
              className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${status === s ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
            >
              {LABELS[s]}
            </button>
          ))}
        </div>
      </div>

      {query.isPending ? (
        <div className="space-y-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState error={query.error} />
      ) : items.length === 0 ? (
        <EmptyState icon={<TicketIcon />} title={status === 'FAILED' ? 'No failed attempts' : 'No trips yet'}>
          {status === 'FAILED' ? 'Payments that did not go through would show up here.' : 'When you book a flight, your e-ticket will appear here.'}
          <div className="mt-4">
            <ButtonLink to="/">Search flights</ButtonLink>
          </div>
        </EmptyState>
      ) : (
        <div className="space-y-8">
          {upcoming.length > 0 && (
            <section>
              <h2 className="mb-3 text-sm font-bold tracking-wider text-slate-500 uppercase">Upcoming</h2>
              <ul className="space-y-3">
                {upcoming.map((booking) => (
                  <TripCard key={booking.bookingRef} booking={booking} airports={airports} upcoming />
                ))}
              </ul>
            </section>
          )}
          {rest.length > 0 && (
            <section>
              {upcoming.length > 0 && <h2 className="mb-3 text-sm font-bold tracking-wider text-slate-500 uppercase">Past & other</h2>}
              <ul className="space-y-3">
                {rest.map((booking) => (
                  <TripCard key={booking.bookingRef} booking={booking} airports={airports} upcoming={false} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
      <div ref={sentinel} className="h-8" />
      {isFetchingNextPage && <Spinner label="Loading more…" />}
    </div>
  );
}

function TripCard({
  booking,
  airports,
  upcoming
}: {
  booking: BookingDto;
  airports: ReturnType<typeof useAirports>;
  upcoming: boolean;
}) {
  const { flight } = booking;
  const cityOf = (code: string | undefined): string => airports?.find((a) => a.code === code)?.city ?? code ?? '—';
  const fromTz = airportTz(airports, flight.from);
  const confirmed = booking.status === 'CONFIRMED';
  const daysAway = flight.departureTime === undefined ? null : Math.ceil((Date.parse(flight.departureTime) - Date.now()) / 86_400_000);
  return (
    <li>
      <Link
        to={`/bookings/${booking.bookingRef}`}
        className="group flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:p-5"
      >
        {flight.flightNumber !== undefined ? <AirlineLogo flightNumber={flight.flightNumber} /> : <TicketIcon />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">
              {cityOf(flight.from)} → {cityOf(flight.to)}
            </span>
            <Badge tone={confirmed ? 'green' : 'red'}>{confirmed ? 'Confirmed' : 'Failed'}</Badge>
            {upcoming && daysAway !== null && daysAway <= 7 && <Badge tone="orange">{daysAway <= 1 ? 'Tomorrow or sooner' : `In ${daysAway} days`}</Badge>}
          </div>
          <div className="mt-0.5 text-sm text-slate-600">
            {flight.departureTime !== undefined && `${formatDate(flight.departureTime, fromTz)} · ${formatClock(flight.departureTime, fromTz)} · `}
            {flight.flightNumber !== undefined && `${airlineOf(flight.flightNumber).name} ${flight.flightNumber}`}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Ref <span className="font-mono font-semibold text-slate-700">{booking.bookingRef}</span> · {booking.seats.length} traveller
            {booking.seats.length === 1 ? '' : 's'} · seats {booking.seats.map((s) => s.seatNumber).join(', ')}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-lg font-bold">{formatMoney(booking.totalAmount, booking.currency)}</span>
          <ChevronRightIcon className="text-slate-400 transition-transform group-hover:translate-x-1" />
        </div>
      </Link>
    </li>
  );
}

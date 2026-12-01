import { MAX_SEATS_PER_FLIGHT_HOLD, SEAT_MAP_POLL_INTERVAL_MS, type SeatDto } from '@flight/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { isApiError } from '../api/client';
import { fetchFlight, fetchSeatMap, keys, putHolds, releaseHolds } from '../api/endpoints';
import { loginPath } from '../auth/guards';
import { useMe } from '../auth/useAuth';
import { Alert, Button, Card, ErrorState, Spinner } from '../components/ui';
import { formatDateTime, formatMoney, sumMoney } from '../lib/format';

type Notice = { kind: 'error' | 'warning' | 'info'; text: string } | null;

const SELECTABLE = new Set<SeatDto['status']>(['AVAILABLE', 'HELD_BY_YOU']);

export function SeatMapPage() {
  const flightId = Number(useParams()['flightId']);
  const { user } = useMe();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();

  const flight = useQuery({ queryKey: keys.flight(flightId), queryFn: () => fetchFlight(flightId), enabled: flightId > 0 });
  // Poll every 5 s; TanStack Query pauses interval refetches while the tab is hidden (Section 18.3).
  const seatMap = useQuery({
    queryKey: keys.seatMap(flightId),
    queryFn: () => fetchSeatMap(flightId),
    enabled: flightId > 0,
    staleTime: 0,
    refetchInterval: SEAT_MAP_POLL_INTERVAL_MS,
    refetchIntervalInBackground: false
  });

  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [conflicts, setConflicts] = useState<Set<number>>(new Set());
  const [notice, setNotice] = useState<Notice>(null);
  const initialised = useRef(false);

  // Seats this user already holds start out selected, so "Change seats" from checkout edits the current hold.
  useEffect(() => {
    if (initialised.current || seatMap.data === undefined) return;
    initialised.current = true;
    setSelected(new Set(seatMap.data.seats.filter((seat) => seat.status === 'HELD_BY_YOU').map((seat) => seat.seatId)));
  }, [seatMap.data]);

  const seatsById = useMemo(() => new Map((seatMap.data?.seats ?? []).map((seat) => [seat.seatId, seat])), [seatMap.data]);
  // A seat someone else took since it was selected silently drops out of the selection.
  const effectiveSelection = useMemo(
    () => [...selected].filter((id) => SELECTABLE.has(seatsById.get(id)?.status ?? 'BOOKED')),
    [selected, seatsById]
  );
  const selectedSeats = effectiveSelection.map((id) => seatsById.get(id)).filter((seat): seat is SeatDto => seat !== undefined);
  const heldByMe = (seatMap.data?.seats ?? []).filter((seat) => seat.status === 'HELD_BY_YOU');

  const holdMutation = useMutation({
    mutationFn: (seatIds: number[]) => putHolds(flightId, seatIds),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.holds }),
        queryClient.invalidateQueries({ queryKey: keys.seatMap(flightId) })
      ]);
      void navigate(`/checkout/${flightId}`);
    },
    onError: (error) => {
      if (!isApiError(error)) return;
      switch (error.code) {
        case 'SEAT_TEMPORARILY_UNAVAILABLE':
        case 'SEAT_UNAVAILABLE': {
          const taken = new Set(error.seatIds);
          const names = error.seatIds.map((id) => seatsById.get(id)?.seatNumber ?? `#${id}`).join(', ');
          setConflicts(taken);
          setSelected((current) => new Set([...current].filter((id) => !taken.has(id))));
          setNotice({
            kind: 'warning',
            text:
              error.code === 'SEAT_UNAVAILABLE'
                ? `Seat ${names} was just booked by someone else. Please pick another seat.`
                : `Seat ${names} is temporarily held by another traveller. Please pick another seat.`
          });
          void seatMap.refetch();
          break;
        }
        case 'HOLD_LIMIT_EXCEEDED':
          setNotice({
            kind: 'error',
            text: `${error.message} You can hold up to ${MAX_SEATS_PER_FLIGHT_HOLD} seats on a flight, on at most 2 flights at a time.`
          });
          break;
        case 'RATE_LIMITED':
        case 'UNAUTHENTICATED':
          break; // handled globally (toast / redirect)
        default:
          setNotice({ kind: 'error', text: error.message });
      }
    }
  });

  const releaseMutation = useMutation({
    mutationFn: () => releaseHolds(flightId),
    onSuccess: async () => {
      setSelected(new Set());
      setNotice({ kind: 'info', text: 'Your held seats were released.' });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.holds }),
        queryClient.invalidateQueries({ queryKey: keys.seatMap(flightId) })
      ]);
    }
  });

  useEffect(() => {
    if (conflicts.size === 0) return;
    const timer = setTimeout(() => setConflicts(new Set()), 4000);
    return () => clearTimeout(timer);
  }, [conflicts]);

  if (!(flightId > 0)) return <ErrorState error={null} />;
  if (seatMap.isPending || flight.isPending) return <Spinner label="Loading seat map…" />;
  if (flight.isError) return <ErrorState error={flight.error} />;
  if (seatMap.isError) return <ErrorState error={seatMap.error} />;

  const map = seatMap.data;
  const f = flight.data;
  const bookable = f.status === 'SCHEDULED';

  const toggle = (seat: SeatDto): void => {
    if (!SELECTABLE.has(seat.status)) return;
    setNotice(null);
    setSelected((current) => {
      const next = new Set([...current].filter((id) => SELECTABLE.has(seatsById.get(id)?.status ?? 'BOOKED')));
      if (next.has(seat.seatId)) next.delete(seat.seatId);
      else if (next.size >= MAX_SEATS_PER_FLIGHT_HOLD) {
        setNotice({ kind: 'warning', text: `You can select up to ${MAX_SEATS_PER_FLIGHT_HOLD} seats.` });
        return current;
      } else next.add(seat.seatId);
      return next;
    });
  };

  const onContinue = (): void => {
    if (user === null) {
      void navigate(loginPath(location));
      return;
    }
    setNotice(null);
    holdMutation.mutate(effectiveSelection);
  };

  const byPosition = new Map(map.seats.map((seat) => [`${seat.row}${seat.column}`, seat]));
  const rows = Array.from({ length: map.layout.rows }, (_, i) => i + 1);
  const fromTz = f.fromAirport.timezone;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div>
        <button type="button" onClick={() => void navigate(-1)} className="text-sm text-sky-700 hover:underline">
          ← Back
        </button>
        <h1 className="mt-1 text-2xl font-semibold">
          {f.flightNumber} · {f.from} → {f.to}
        </h1>
        <p className="text-slate-600">
          {formatDateTime(f.departureTime, fromTz)} · {f.aircraft.model}
        </p>

        <div className="mt-4 space-y-3">
          {!bookable && <Alert>This flight is no longer available for booking.</Alert>}
          {map.holdsUnavailable && (
            <Alert kind="warning">Seat availability may be out of date and seat holds are temporarily unavailable. Please try again shortly.</Alert>
          )}
          {notice !== null && <Alert kind={notice.kind}>{notice.text}</Alert>}
        </div>

        <Legend />

        <Card className="mt-4 overflow-x-auto">
          <div className="mx-auto w-max">
            <div className="mb-2 flex gap-1 pl-8">
              {map.layout.columns.map((column, index) => (
                <div key={index} className="w-9 text-center text-xs font-medium text-slate-500">
                  {column ?? ''}
                </div>
              ))}
            </div>
            {rows.map((row) => {
              const rowSeats = map.layout.columns.map((column) => (column === null ? null : byPosition.get(`${row}${column}`)));
              const isBusiness = rowSeats.some((seat) => seat?.cabinClass === 'BUSINESS');
              const prev = byPosition.get(`${row - 1}${map.layout.columns.find((c) => c !== null) ?? ''}`);
              const cabinBreak = row > 1 && prev !== undefined && prev.cabinClass === 'BUSINESS' && !isBusiness;
              return (
                <div key={row}>
                  {(row === 1 || cabinBreak) && (
                    <div className="my-2 pl-8 text-xs font-semibold tracking-wide text-slate-500 uppercase">
                      {isBusiness ? 'Business' : 'Economy'}
                    </div>
                  )}
                  <div className="mb-1 flex items-center gap-1">
                    <div className="w-7 text-right text-xs text-slate-400">{row}</div>
                    {rowSeats.map((seat, index) =>
                      seat === null ? (
                        <div key={index} className="w-9" aria-hidden />
                      ) : seat === undefined ? (
                        <div key={index} className="h-9 w-9" aria-hidden />
                      ) : (
                        <SeatButton
                          key={seat.seatId}
                          seat={seat}
                          selected={effectiveSelection.includes(seat.seatId)}
                          conflict={conflicts.has(seat.seatId)}
                          disabled={!bookable}
                          onClick={() => toggle(seat)}
                        />
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      <aside className="lg:sticky lg:top-4 lg:self-start">
        <Card>
          <h2 className="font-semibold">Your selection</h2>
          {selectedSeats.length === 0 ? (
            <p className="mt-2 text-sm text-slate-600">Select up to {MAX_SEATS_PER_FLIGHT_HOLD} seats on the map.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100 text-sm">
              {selectedSeats.map((seat) => (
                <li key={seat.seatId} className="flex justify-between py-2">
                  <span>
                    <span className="font-medium">{seat.seatNumber}</span>{' '}
                    <span className="text-slate-500">
                      {seat.cabinClass === 'BUSINESS' ? 'Business' : 'Economy'} · {seat.seatType.toLowerCase()}
                    </span>
                  </span>
                  <span>{formatMoney(seat.price)}</span>
                </li>
              ))}
            </ul>
          )}
          {selectedSeats.length > 0 && (
            <div className="mt-3 flex justify-between border-t border-slate-200 pt-3 font-semibold">
              <span>Total</span>
              <span>{formatMoney(sumMoney(selectedSeats.map((seat) => seat.price)))}</span>
            </div>
          )}
          <Button
            className="mt-4 w-full"
            disabled={effectiveSelection.length === 0 || holdMutation.isPending || !bookable || map.holdsUnavailable}
            onClick={onContinue}
          >
            {holdMutation.isPending ? 'Holding seats…' : user === null ? 'Log in to continue' : 'Continue'}
          </Button>
          <p className="mt-2 text-xs text-slate-500">Seats are held for 10 minutes while you check out.</p>
          {heldByMe.length > 0 && (
            <Button
              variant="ghost"
              className="mt-2 w-full"
              disabled={releaseMutation.isPending}
              onClick={() => releaseMutation.mutate()}
            >
              Release my {heldByMe.length} held seat{heldByMe.length === 1 ? '' : 's'}
            </Button>
          )}
        </Card>
      </aside>
    </div>
  );
}

function seatClass(seat: SeatDto, selected: boolean, conflict: boolean): string {
  if (conflict) return 'bg-rose-100 border-rose-500 text-rose-700 ring-2 ring-rose-400';
  if (selected) return 'bg-sky-600 border-sky-700 text-white';
  switch (seat.status) {
    case 'AVAILABLE':
      return seat.cabinClass === 'BUSINESS'
        ? 'bg-amber-50 border-amber-400 text-amber-900 hover:bg-amber-100'
        : 'bg-white border-emerald-400 text-emerald-800 hover:bg-emerald-50';
    case 'HELD_BY_YOU':
      return 'bg-sky-100 border-sky-400 text-sky-800';
    case 'HELD':
      // "Temporarily unavailable": styled like unavailable, not like an error (Section 18.3).
      return 'bg-slate-200 border-slate-300 text-slate-400 border-dashed';
    case 'BOOKED':
      return 'bg-slate-300 border-slate-400 text-slate-500';
  }
}

function seatTitle(seat: SeatDto): string {
  const cabin = seat.cabinClass === 'BUSINESS' ? 'Business' : 'Economy';
  const state = {
    AVAILABLE: 'Available',
    HELD_BY_YOU: 'Held by you',
    HELD: 'Temporarily unavailable',
    BOOKED: 'Booked'
  }[seat.status];
  return `${seat.seatNumber} · ${cabin} ${seat.seatType.toLowerCase()} · ${formatMoney(seat.price)} · ${state}`;
}

function SeatButton({
  seat,
  selected,
  conflict,
  disabled,
  onClick
}: {
  seat: SeatDto;
  selected: boolean;
  conflict: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const selectable = SELECTABLE.has(seat.status) && !disabled;
  return (
    <button
      type="button"
      title={seatTitle(seat)}
      aria-label={seatTitle(seat)}
      aria-pressed={selected}
      disabled={!selectable}
      onClick={onClick}
      className={`h-9 w-9 rounded-md border text-[10px] font-medium transition-colors disabled:cursor-not-allowed ${seatClass(seat, selected, conflict)}`}
    >
      {seat.status === 'BOOKED' ? '✕' : seat.seatNumber}
    </button>
  );
}

function Legend() {
  const items = [
    ['bg-white border-emerald-400', 'Available'],
    ['bg-amber-50 border-amber-400', 'Business'],
    ['bg-sky-600 border-sky-700', 'Selected'],
    ['bg-sky-100 border-sky-400', 'Held by you'],
    ['bg-slate-200 border-slate-300 border-dashed', 'Temporarily unavailable'],
    ['bg-slate-300 border-slate-400', 'Booked']
  ] as const;
  return (
    <div className="mt-4 flex flex-wrap gap-4 text-xs text-slate-600">
      {items.map(([cls, label]) => (
        <span key={label} className="flex items-center gap-1.5">
          <span className={`inline-block h-4 w-4 rounded border ${cls}`} />
          {label}
        </span>
      ))}
    </div>
  );
}

import { airlineOf, MAX_SEATS_PER_FLIGHT_HOLD, SEAT_MAP_POLL_INTERVAL_MS, type SeatDto } from '@flight/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { isApiError } from '../api/client';
import { fetchFlight, fetchSeatMap, keys, putHolds, releaseHolds } from '../api/endpoints';
import { loginPath } from '../auth/guards';
import { useMe } from '../auth/useAuth';
import { ChevronLeftIcon, ClockIcon, PlaneIcon, SeatIcon, TimerIcon } from '../components/icons';
import { Stepper } from '../components/Stepper';
import { Alert, AirlineLogo, Badge, Button, Card, ErrorState, Spinner } from '../components/ui';
import { formatClock, formatDate, formatDuration, formatMoney, formatMoneyShort, sumMoney } from '../lib/format';

type Notice = { kind: 'error' | 'warning' | 'info'; text: string } | null;

const SELECTABLE = new Set<SeatDto['status']>(['AVAILABLE', 'HELD_BY_YOU']);

export function SeatMapPage() {
  const flightId = Number(useParams()['flightId']);
  const { user } = useMe();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const pax = Math.min(MAX_SEATS_PER_FLIGHT_HOLD, Math.max(1, Number(searchParams.get('pax') ?? 1) || 1));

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
  const toTz = f.toAirport.timezone;
  const airline = airlineOf(f.flightNumber);
  const total = sumMoney(selectedSeats.map((seat) => seat.price));
  const available = map.seats.filter((seat) => seat.status === 'AVAILABLE').length;
  const cheapest = (cabin: SeatDto['cabinClass']): string | null => {
    const prices = map.seats.filter((seat) => seat.cabinClass === cabin).map((seat) => Number(seat.price));
    return prices.length === 0 ? null : formatMoneyShort(Math.min(...prices));
  };
  const remaining = Math.max(0, pax - effectiveSelection.length);
  const continueLabel = holdMutation.isPending ? 'Holding seats…' : user === null ? 'Log in to continue' : 'Continue to passenger details';
  const canContinue = effectiveSelection.length > 0 && !holdMutation.isPending && bookable && !map.holdsUnavailable;

  return (
    <div className="space-y-5 pb-24 lg:pb-0">
      <Stepper current={1} />

      {/* Flight summary */}
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => void navigate(-1)}
            className="rounded-xl border border-slate-200 p-2 text-slate-500 hover:bg-slate-50"
            aria-label="Back to results"
          >
            <ChevronLeftIcon />
          </button>
          <AirlineLogo flightNumber={f.flightNumber} size="lg" />
          <div>
            <div className="text-lg font-bold">
              {f.fromAirport.city} <span className="text-slate-400">→</span> {f.toAirport.city}
            </div>
            <div className="text-sm text-slate-500">
              {airline.name} · {f.flightNumber} · {f.aircraft.model}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm sm:gap-5">
          <div>
            <div className="text-xs text-slate-500">{formatDate(f.departureTime, fromTz)}</div>
            <div className="font-bold">
              {formatClock(f.departureTime, fromTz)} – {formatClock(f.arrivalTime, toTz)}
            </div>
          </div>
          <Badge tone="sky">
            <ClockIcon size={12} /> {formatDuration(f.durationMinutes)} non-stop
          </Badge>
          <Badge tone={available < 15 ? 'orange' : 'green'}>
            <SeatIcon size={12} /> {available} free
          </Badge>
        </div>
      </Card>

      {(!bookable || map.holdsUnavailable || notice !== null) && (
        <div className="space-y-3">
          {!bookable && <Alert>This flight is no longer available for booking.</Alert>}
          {map.holdsUnavailable && (
            <Alert kind="warning">Seat availability may be out of date and seat holds are temporarily unavailable. Please try again shortly.</Alert>
          )}
          {notice !== null && <Alert kind={notice.kind}>{notice.text}</Alert>}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0">
          <Legend economyFrom={cheapest('ECONOMY')} businessFrom={cheapest('BUSINESS')} />
          <div className="mt-4 overflow-x-auto rounded-3xl bg-gradient-to-b from-slate-100 to-slate-50 p-4 sm:p-8">
            {/* Fuselage */}
            <div className="mx-auto w-max">
              <div className="mx-auto flex h-24 items-end justify-center rounded-t-[50%] border-x-4 border-t-4 border-slate-300 bg-white px-10 pb-3">
                <span className="flex items-center gap-1 text-xs font-semibold tracking-widest text-slate-400 uppercase">
                  <PlaneIcon size={14} className="-rotate-45" /> Front
                </span>
              </div>
              <div className="border-x-4 border-slate-300 bg-white px-4 pt-2 pb-6 sm:px-6">
                <div className="mb-2 flex gap-1.5 pl-8">
                  {map.layout.columns.map((column, index) => (
                    <div key={index} className={`text-center text-xs font-bold text-slate-400 ${column === null ? 'w-6' : 'w-10'}`}>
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
                        <div
                          className={`my-3 flex items-center gap-2 pl-8 text-[11px] font-bold tracking-widest uppercase ${
                            isBusiness ? 'text-amber-600' : 'text-brand-600'
                          }`}
                        >
                          <span className="h-px flex-1 bg-current opacity-30" />
                          {isBusiness ? 'Business' : 'Economy'}
                          <span className="h-px flex-1 bg-current opacity-30" />
                        </div>
                      )}
                      <div className="mb-1.5 flex items-center gap-1.5">
                        <div className="w-6 text-right text-xs font-medium text-slate-400">{row}</div>
                        <div className="w-1" />
                        {rowSeats.map((seat, index) =>
                          seat === null ? (
                            <div key={index} className="w-6" aria-hidden />
                          ) : seat === undefined ? (
                            <div key={index} className="h-10 w-10" aria-hidden />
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
              <div className="mx-auto h-10 rounded-b-3xl border-x-4 border-b-4 border-slate-300 bg-white" />
            </div>
          </div>
        </div>

        <aside className="hidden lg:block">
          <div className="sticky top-20 space-y-4">
            <Card>
              <h2 className="font-bold">Your seats</h2>
              <p className="mt-1 text-sm text-slate-600">
                {remaining > 0
                  ? `Select ${remaining} more seat${remaining === 1 ? '' : 's'} for your ${pax} traveller${pax === 1 ? '' : 's'}.`
                  : `All ${pax} traveller${pax === 1 ? '' : 's'} seated. You can pick up to ${MAX_SEATS_PER_FLIGHT_HOLD}.`}
              </p>
              {selectedSeats.length > 0 && (
                <ul className="mt-3 space-y-2 text-sm">
                  {selectedSeats.map((seat) => (
                    <li key={seat.seatId} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                      <span className="flex items-center gap-2">
                        <span
                          className={`flex h-8 w-8 items-center justify-center rounded-lg text-xs font-bold text-white ${
                            seat.cabinClass === 'BUSINESS' ? 'bg-amber-500' : 'bg-brand-600'
                          }`}
                        >
                          {seat.seatNumber}
                        </span>
                        <span className="text-slate-600 capitalize">
                          {seat.cabinClass === 'BUSINESS' ? 'Business' : 'Economy'} · {seat.seatType.toLowerCase()}
                        </span>
                      </span>
                      <span className="font-semibold">{formatMoney(seat.price)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {selectedSeats.length > 0 && (
                <div className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-lg font-bold">
                  <span>Total</span>
                  <span>{formatMoney(total)}</span>
                </div>
              )}
              <Button size="lg" className="mt-4 w-full" disabled={!canContinue} onClick={onContinue}>
                {continueLabel}
              </Button>
              <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500">
                <TimerIcon size={14} /> Seats are held for 10 minutes while you check out.
              </p>
              {heldByMe.length > 0 && (
                <Button variant="ghost" className="mt-2 w-full" disabled={releaseMutation.isPending} onClick={() => releaseMutation.mutate()}>
                  Release my {heldByMe.length} held seat{heldByMe.length === 1 ? '' : 's'}
                </Button>
              )}
            </Card>
            <p className="px-2 text-xs text-slate-500">The map refreshes every few seconds, so you always see seats other travellers take.</p>
          </div>
        </aside>
      </div>

      {/* Mobile sticky summary */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-4 py-3 shadow-[0_-8px_24px_rgba(15,23,42,0.08)] backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-xs text-slate-500">
              {selectedSeats.length === 0 ? 'No seats selected' : selectedSeats.map((seat) => seat.seatNumber).join(', ')}
            </div>
            <div className="text-lg font-bold">{selectedSeats.length > 0 ? formatMoney(total) : `Pick ${pax} seat${pax === 1 ? '' : 's'}`}</div>
          </div>
          <Button disabled={!canContinue} onClick={onContinue}>
            {holdMutation.isPending ? 'Holding…' : user === null ? 'Log in' : 'Continue'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function seatClass(seat: SeatDto, selected: boolean, conflict: boolean): string {
  if (conflict) return 'bg-rose-100 border-rose-500 text-rose-700 ring-2 ring-rose-400 animate-pulse';
  if (selected)
    return seat.cabinClass === 'BUSINESS'
      ? 'bg-amber-500 border-amber-600 text-white shadow-md shadow-amber-500/40 -translate-y-0.5'
      : 'bg-brand-600 border-brand-700 text-white shadow-md shadow-brand-600/40 -translate-y-0.5';
  switch (seat.status) {
    case 'AVAILABLE':
      return seat.cabinClass === 'BUSINESS'
        ? 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100 hover:-translate-y-0.5'
        : 'bg-white border-brand-200 text-brand-700 hover:bg-brand-50 hover:border-brand-400 hover:-translate-y-0.5';
    case 'HELD_BY_YOU':
      return 'bg-brand-100 border-brand-400 text-brand-800';
    case 'HELD':
      // "Temporarily unavailable": styled like unavailable, not like an error (Section 18.3).
      return 'bg-slate-100 border-slate-300 text-slate-400 border-dashed';
    case 'BOOKED':
      return 'bg-slate-200 border-slate-300 text-slate-400';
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
  const unavailable = seat.status === 'BOOKED' || seat.status === 'HELD';
  return (
    <button
      type="button"
      title={seatTitle(seat)}
      aria-label={seatTitle(seat)}
      aria-pressed={selected}
      disabled={!selectable}
      onClick={onClick}
      className={`group relative h-10 w-10 rounded-t-xl rounded-b-md border-2 text-[10px] font-bold transition-all disabled:cursor-not-allowed ${seatClass(seat, selected, conflict)}`}
    >
      {unavailable ? (
        <span aria-hidden>✕</span>
      ) : (
        <>
          <span className={selectable ? 'group-hover:hidden' : ''}>{seat.seatNumber}</span>
          {selectable && <span className="hidden text-[9px] group-hover:inline">{formatMoneyShort(seat.price)}</span>}
        </>
      )}
    </button>
  );
}

function Legend({ economyFrom, businessFrom }: { economyFrom: string | null; businessFrom: string | null }) {
  const items: Array<[string, string]> = [
    ['bg-white border-brand-200', economyFrom === null ? 'Economy' : `Economy · from ${economyFrom}`],
    ...(businessFrom === null ? [] : [['bg-amber-50 border-amber-300', `Business · from ${businessFrom}`] as [string, string]]),
    ['bg-brand-600 border-brand-700', 'Selected'],
    ['bg-brand-100 border-brand-400', 'Held by you'],
    ['bg-slate-100 border-slate-300 border-dashed', 'Temporarily held'],
    ['bg-slate-200 border-slate-300', 'Booked']
  ];
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2 rounded-2xl bg-white px-4 py-3 text-xs text-slate-600 shadow-sm ring-1 ring-slate-200">
      {items.map(([cls, label]) => (
        <span key={label} className="flex items-center gap-2">
          <span className={`inline-block h-4 w-4 rounded-t-md rounded-b-sm border-2 ${cls}`} />
          {label}
        </span>
      ))}
    </div>
  );
}

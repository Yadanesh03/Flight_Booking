import {
  ERROR_MESSAGES,
  PAYMENT_METHODS,
  passengerSchema,
  type BookingDto,
  type BookingRequestInput,
  type PaymentMethod
} from '@flight/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { isApiError } from '../api/client';
import { fetchFlight, fetchHolds, fetchSeatMap, keys } from '../api/endpoints';
import { Alert, Button, Card, ErrorState, Field, Input, Spinner } from '../components/ui';
import { formatDateTime, formatMoney, sumMoney } from '../lib/format';
import { beginAttempt, loadAttempt, submitAttempt, type PayProgress, type StoredAttempt } from '../lib/payment';

interface PassengerForm {
  fullName: string;
  age: string;
}

const PAYMENT_LABELS: Record<PaymentMethod, string> = { UPI: 'UPI', CARD: 'Card', NETBANKING: 'Net banking' };

/** Re-renders every second for the countdown. */
function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function CheckoutPage() {
  const flightId = Number(useParams()['flightId']);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const now = useNow();

  // Holds are read fresh on mount; clockOffset = serverTime − Date.now() at receipt (Section 18.4).
  const holds = useQuery({
    queryKey: keys.holds,
    queryFn: async () => {
      const response = await fetchHolds();
      return { ...response, clockOffset: Date.parse(response.serverTime) - Date.now() };
    },
    staleTime: 0,
    refetchOnMount: 'always'
  });
  const flight = useQuery({ queryKey: keys.flight(flightId), queryFn: () => fetchFlight(flightId), enabled: flightId > 0 });
  const seatMap = useQuery({ queryKey: keys.seatMap(flightId), queryFn: () => fetchSeatMap(flightId), enabled: flightId > 0 });

  const stored = useRef<StoredAttempt | null>(loadAttempt(flightId));
  const [passengers, setPassengers] = useState<Record<number, PassengerForm>>(() => {
    const initial: Record<number, PassengerForm> = {};
    for (const seat of stored.current?.body.seats ?? []) {
      initial[seat.seatId] = { fullName: seat.passenger.fullName, age: String(seat.passenger.age) };
    }
    return initial;
  });
  const [method, setMethod] = useState<PaymentMethod>(stored.current?.body.payment.method ?? 'UPI');
  const [simulateDecline, setSimulateDecline] = useState(stored.current?.body.payment.simulateOutcome === 'DECLINED');
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<PayProgress | null>(null);
  const [outcome, setOutcome] = useState<{ kind: 'error' | 'warning'; text: string; reselect?: boolean } | null>(null);

  const [confirmed, setConfirmed] = useState(false);
  const onBooked = (booking: BookingDto): void => {
    // Set first: the hold refetch below would otherwise briefly render "no holds" and redirect away.
    setConfirmed(true);
    queryClient.setQueryData(keys.booking(booking.bookingRef), booking);
    void navigate(`/bookings/${booking.bookingRef}`, { replace: true, state: { justBooked: true } });
    void queryClient.invalidateQueries({ queryKey: keys.bookingsAll });
    void queryClient.invalidateQueries({ queryKey: keys.seatMap(flightId) });
    void queryClient.invalidateQueries({ queryKey: keys.holds });
  };

  const pay = useMutation({
    mutationFn: (attempt: StoredAttempt) => submitAttempt(flightId, attempt, setProgress),
    onSuccess: onBooked,
    onSettled: () => setProgress(null),
    onError: (error) => {
      if (!isApiError(error)) return;
      switch (error.code) {
        case 'PAYMENT_DECLINED':
          setOutcome({ kind: 'error', text: ERROR_MESSAGES.PAYMENT_DECLINED });
          break;
        case 'HOLD_EXPIRED':
          setOutcome({ kind: 'error', text: ERROR_MESSAGES.HOLD_EXPIRED, reselect: true });
          break;
        case 'SEAT_UNAVAILABLE':
        case 'FLIGHT_NOT_BOOKABLE':
        case 'BOOKING_ABANDONED':
          setOutcome({ kind: 'error', text: error.message, reselect: error.code !== 'FLIGHT_NOT_BOOKABLE' });
          break;
        case 'UNAUTHENTICATED':
          break; // global redirect to login
        default:
          setOutcome({
            kind: 'error',
            text: error.isNetworkError
              ? 'We could not reach the server. Your payment attempt is saved — press Pay to check its status safely.'
              : error.message
          });
      }
      void queryClient.invalidateQueries({ queryKey: keys.holds });
    }
  });

  const myHolds = (holds.data?.holds ?? []).filter((hold) => hold.flightId === flightId);
  const noHolds = holds.isSuccess && myHolds.length === 0;

  // Refresh after paying: the holds are gone because the booking consumed them. Replaying the stored
  // attempt (same key) safely recovers the booking result instead of dropping the user on the seat map.
  // Decided once, on the first holds response only.
  const resumed = useRef(false);
  useEffect(() => {
    if (!holds.isSuccess || resumed.current) return;
    resumed.current = true;
    if (noHolds && stored.current !== null) pay.mutate(stored.current);
  }, [holds.isSuccess, noHolds, pay]);

  if (!(flightId > 0)) return <Navigate to="/" replace />;
  if (confirmed) return <Spinner label="Booking confirmed…" />;
  if (holds.isPending || flight.isPending || seatMap.isPending) return <Spinner label="Loading checkout…" />;
  if (holds.isError) return <ErrorState error={holds.error} />;
  if (flight.isError) return <ErrorState error={flight.error} />;
  if (seatMap.isError) return <ErrorState error={seatMap.error} />;

  if (noHolds) {
    if (stored.current !== null && (pay.isPending || !resumed.current)) return <Spinner label="Checking your previous payment…" />;
    if (outcome !== null)
      return (
        <div className="mx-auto max-w-lg space-y-4">
          <Alert>{outcome.text}</Alert>
          <Link to={`/flights/${flightId}/seats`} className="text-sky-700 hover:underline">
            Select seats again
          </Link>
        </div>
      );
    return <Navigate to={`/flights/${flightId}/seats`} replace />;
  }

  const f = flight.data;
  const seatsById = new Map(seatMap.data.seats.map((seat) => [seat.seatId, seat]));
  const heldSeats = myHolds
    .map((hold) => ({ hold, seat: seatsById.get(hold.seatId) }))
    .sort((a, b) => a.hold.seatNumber.localeCompare(b.hold.seatNumber, undefined, { numeric: true }));
  const total = sumMoney(heldSeats.map(({ seat }) => seat?.price ?? '0'));

  const earliestExpiry = Math.min(...myHolds.map((hold) => Date.parse(hold.expiresAt)));
  const remainingMs = Math.max(0, earliestExpiry - (now + holds.data.clockOffset));
  const expired = remainingMs <= 0;
  const minutes = Math.floor(remainingMs / 60_000);
  const seconds = Math.floor((remainingMs % 60_000) / 1000);

  const updatePassenger = (seatId: number, patch: Partial<PassengerForm>): void => {
    setPassengers((current) => ({ ...current, [seatId]: { fullName: '', age: '', ...current[seatId], ...patch } }));
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (pay.isPending || expired) return;
    const errors: Record<string, string> = {};
    const seats: BookingRequestInput['seats'] = [];
    for (const { hold } of heldSeats) {
      const form = passengers[hold.seatId] ?? { fullName: '', age: '' };
      const parsed = passengerSchema.safeParse({ fullName: form.fullName, age: form.age.trim() === '' ? NaN : Number(form.age) });
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          const field = String(issue.path[0] ?? 'fullName');
          errors[`${hold.seatId}.${field}`] ??= field === 'age' ? 'Enter an age between 0 and 120.' : 'Enter the full name (2–100 characters).';
        }
        continue;
      }
      seats.push({ seatId: hold.seatId, passenger: parsed.data });
    }
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setOutcome(null);
    const body: BookingRequestInput = {
      flightId,
      seats,
      payment: { method, ...(simulateDecline ? { simulateOutcome: 'DECLINED' as const } : {}) }
    };
    pay.mutate(beginAttempt(flightId, body));
  };

  const progressLabel =
    progress === 'retrying' ? 'Connection problem — retrying…' : progress === 'processing' ? 'Still processing…' : 'Processing payment…';

  return (
    <form className="grid gap-6 lg:grid-cols-[1fr_340px]" onSubmit={submit} noValidate>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Checkout</h1>
          <p className="text-slate-600">
            {f.flightNumber} · {f.from} → {f.to} · {formatDateTime(f.departureTime, f.fromAirport.timezone)}
          </p>
        </div>

        <div
          className={`flex items-center justify-between rounded-lg border px-4 py-3 ${
            expired ? 'border-rose-200 bg-rose-50' : remainingMs < 120_000 ? 'border-amber-200 bg-amber-50' : 'border-sky-200 bg-sky-50'
          }`}
          role="timer"
          aria-live="off"
        >
          {expired ? (
            <span className="text-sm font-medium text-rose-800">{ERROR_MESSAGES.HOLD_EXPIRED}</span>
          ) : (
            <span className="text-sm">
              Seats held for{' '}
              <span className="font-mono text-base font-semibold">
                {minutes}:{String(seconds).padStart(2, '0')}
              </span>
            </span>
          )}
          <Link to={`/flights/${flightId}/seats`} className="text-sm font-medium text-sky-700 hover:underline">
            {expired ? 'Select seats again' : 'Change seats'}
          </Link>
        </div>

        {outcome !== null && (
          <Alert kind={outcome.kind}>
            {outcome.text}{' '}
            {outcome.reselect === true && (
              <Link to={`/flights/${flightId}/seats`} className="font-medium underline">
                Select seats again
              </Link>
            )}
          </Alert>
        )}

        <Card>
          <h2 className="mb-4 font-semibold">Passengers</h2>
          <div className="space-y-5">
            {heldSeats.map(({ hold }, index) => (
              <fieldset key={hold.seatId} className="grid gap-3 sm:grid-cols-[80px_1fr_120px] sm:items-start">
                <legend className="sr-only">Passenger {index + 1}</legend>
                <div className="pt-7 text-sm font-semibold">Seat {hold.seatNumber}</div>
                <Field label={`Passenger ${index + 1} full name`} error={formErrors[`${hold.seatId}.fullName`]}>
                  <Input
                    value={passengers[hold.seatId]?.fullName ?? ''}
                    onChange={(e) => updatePassenger(hold.seatId, { fullName: e.target.value })}
                    disabled={pay.isPending}
                    autoComplete={index === 0 ? 'name' : 'off'}
                  />
                </Field>
                <Field label="Age" error={formErrors[`${hold.seatId}.age`]}>
                  <Input
                    type="number"
                    min={0}
                    max={120}
                    inputMode="numeric"
                    value={passengers[hold.seatId]?.age ?? ''}
                    onChange={(e) => updatePassenger(hold.seatId, { age: e.target.value })}
                    disabled={pay.isPending}
                  />
                </Field>
              </fieldset>
            ))}
          </div>
        </Card>

        <Card>
          <h2 className="mb-4 font-semibold">Payment method</h2>
          <div className="flex flex-wrap gap-3">
            {PAYMENT_METHODS.map((option) => (
              <label
                key={option}
                className={`flex cursor-pointer items-center gap-2 rounded-lg border px-4 py-2 text-sm ${
                  method === option ? 'border-sky-500 bg-sky-50' : 'border-slate-300'
                }`}
              >
                <input
                  type="radio"
                  name="method"
                  value={option}
                  checked={method === option}
                  onChange={() => setMethod(option)}
                  disabled={pay.isPending}
                />
                {PAYMENT_LABELS[option]}
              </label>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">Payments are simulated; no real charge is made.</p>
          {import.meta.env.DEV && (
            <label className="mt-3 flex items-center gap-2 text-sm text-amber-800">
              <input type="checkbox" checked={simulateDecline} onChange={(e) => setSimulateDecline(e.target.checked)} />
              Dev only: simulate payment failure
            </label>
          )}
        </Card>
      </div>

      <aside className="lg:sticky lg:top-4 lg:self-start">
        <Card>
          <h2 className="font-semibold">Fare summary</h2>
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {heldSeats.map(({ hold, seat }) => (
              <li key={hold.seatId} className="flex justify-between py-2">
                <span>
                  {hold.seatNumber}{' '}
                  {seat !== undefined && (
                    <span className="text-slate-500">{seat.cabinClass === 'BUSINESS' ? 'Business' : 'Economy'}</span>
                  )}
                </span>
                <span>{seat === undefined ? '—' : formatMoney(seat.price)}</span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-between border-t border-slate-200 pt-3 text-lg font-semibold">
            <span>Total</span>
            <span>{formatMoney(total)}</span>
          </div>
          <Button type="submit" className="mt-4 w-full" disabled={pay.isPending || expired}>
            {pay.isPending ? progressLabel : `Pay ${formatMoney(total)}`}
          </Button>
        </Card>
      </aside>
    </form>
  );
}

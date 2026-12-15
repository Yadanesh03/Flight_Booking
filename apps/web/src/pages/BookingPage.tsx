import { airlineOf } from '@flight/shared';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useParams } from 'react-router';
import { fetchBooking, keys } from '../api/endpoints';
import { CheckIcon, PlaneIcon, PrinterIcon } from '../components/icons';
import { Stepper } from '../components/Stepper';
import { Alert, AirlineLogo, Badge, Button, ButtonLink, ErrorState, Spinner } from '../components/ui';
import { airportTz, formatClock, formatDate, formatDateTime, formatDuration, formatMoney } from '../lib/format';
import { useAirports } from '../lib/useAirports';

const PAYMENT_LABELS: Record<string, string> = { UPI: 'UPI', CARD: 'Card', NETBANKING: 'Net banking' };

export function BookingPage() {
  const ref = (useParams()['bookingRef'] ?? '').toUpperCase();
  const location = useLocation();
  const justBooked = (location.state as { justBooked?: boolean } | null)?.justBooked === true;
  const airports = useAirports();
  const booking = useQuery({ queryKey: keys.booking(ref), queryFn: () => fetchBooking(ref) });

  if (booking.isPending) return <Spinner label="Loading booking…" />;
  if (booking.isError) return <ErrorState error={booking.error} />;
  const b = booking.data;
  const { flight } = b;
  const confirmed = b.status === 'CONFIRMED';
  const fromTz = airportTz(airports, flight.from);
  const toTz = airportTz(airports, flight.to);
  const airport = (code: string | undefined) => airports?.find((a) => a.code === code);
  const duration =
    flight.departureTime !== undefined && flight.arrivalTime !== undefined
      ? Math.round((Date.parse(flight.arrivalTime) - Date.parse(flight.departureTime)) / 60_000)
      : null;

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      {justBooked && confirmed && <Stepper current={3} />}
      {justBooked && confirmed && (
        <div className="animate-slide-up flex items-center gap-4 rounded-2xl bg-emerald-50 p-5 ring-1 ring-emerald-200">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500 text-white shadow-lg shadow-emerald-500/30">
            <CheckIcon size={26} />
          </span>
          <div>
            <div className="text-lg font-bold text-emerald-900">You're all set!</div>
            <div className="text-sm text-emerald-800">Payment successful and your booking is confirmed. Have a great trip.</div>
          </div>
        </div>
      )}

      {/* Boarding-pass style ticket */}
      <article className="overflow-hidden rounded-3xl bg-white shadow-xl ring-1 ring-slate-200">
        <div className={`relative px-6 py-6 text-white sm:px-8 ${confirmed ? 'hero-bg' : 'bg-slate-600'}`}>
          <PlaneIcon size={110} className="absolute -right-4 -bottom-6 rotate-12 opacity-15" />
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              {flight.flightNumber !== undefined && <AirlineLogo flightNumber={flight.flightNumber} size="lg" />}
              <div>
                <div className="text-sm opacity-80">{flight.flightNumber !== undefined ? airlineOf(flight.flightNumber).name : 'Flight'}</div>
                <div className="font-bold">{flight.flightNumber ?? `#${flight.flightId}`}</div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs tracking-widest uppercase opacity-80">Booking ref</div>
              <div className="font-mono text-3xl font-extrabold tracking-widest">{b.bookingRef}</div>
            </div>
          </div>

          {flight.from !== undefined && flight.to !== undefined && (
            <div className="mt-6 grid grid-cols-[1fr_auto_1fr] items-center gap-4">
              <div>
                <div className="text-4xl font-extrabold">{flight.from}</div>
                <div className="text-sm opacity-90">{airport(flight.from)?.city}</div>
                {flight.departureTime !== undefined && <div className="mt-1 text-2xl font-bold">{formatClock(flight.departureTime, fromTz)}</div>}
              </div>
              <div className="flex flex-col items-center text-xs opacity-90">
                <PlaneIcon className="rotate-45" />
                {duration !== null && <span className="mt-1">{formatDuration(duration)}</span>}
              </div>
              <div className="text-right">
                <div className="text-4xl font-extrabold">{flight.to}</div>
                <div className="text-sm opacity-90">{airport(flight.to)?.city}</div>
                {flight.arrivalTime !== undefined && <div className="mt-1 text-2xl font-bold">{formatClock(flight.arrivalTime, toTz)}</div>}
              </div>
            </div>
          )}
        </div>

        {/* Perforation */}
        <div className="relative h-0 border-t-2 border-dashed border-slate-200">
          <span className="absolute -top-3 -left-3 h-6 w-6 rounded-full bg-slate-50 ring-1 ring-slate-200" />
          <span className="absolute -top-3 -right-3 h-6 w-6 rounded-full bg-slate-50 ring-1 ring-slate-200" />
        </div>

        <div className="space-y-6 px-6 py-6 sm:px-8">
          {!confirmed && b.failureReason !== undefined && (
            <Alert>This booking attempt failed ({b.failureReason.replaceAll('_', ' ').toLowerCase()}). No seats were booked.</Alert>
          )}

          <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-slate-500 uppercase">Date</dt>
              <dd className="font-semibold">{flight.departureTime !== undefined ? formatDate(flight.departureTime, fromTz) : '—'}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 uppercase">Status</dt>
              <dd>
                <Badge tone={confirmed ? 'green' : 'red'}>{confirmed ? 'Confirmed' : 'Failed'}</Badge>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 uppercase">Travellers</dt>
              <dd className="font-semibold">{b.seats.length}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 uppercase">Seats</dt>
              <dd className="font-mono font-semibold">{b.seats.map((s) => s.seatNumber).join(', ')}</dd>
            </div>
          </dl>

          <div className="overflow-hidden rounded-2xl ring-1 ring-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs tracking-wide text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Passenger</th>
                  <th className="px-4 py-2.5 font-semibold">Age</th>
                  <th className="px-4 py-2.5 font-semibold">Seat</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Fare</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {b.seats.map((seat) => (
                  <tr key={seat.seatId}>
                    <td className="px-4 py-3 font-medium">{seat.passenger.fullName}</td>
                    <td className="px-4 py-3">{seat.passenger.age}</td>
                    <td className="px-4 py-3">
                      <span className="rounded-md bg-brand-50 px-2 py-0.5 font-mono font-bold text-brand-700">{seat.seatNumber}</span>
                    </td>
                    <td className="px-4 py-3 text-right">{formatMoney(seat.price, b.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="text-sm text-slate-500">
              Paid with {PAYMENT_LABELS[b.payment.method] ?? b.payment.method}
              {b.payment.reference !== null && <div className="font-mono text-xs">{b.payment.reference}</div>}
              {b.confirmedAt !== null && <div>Confirmed {formatDateTime(b.confirmedAt)}</div>}
            </div>
            <div className="text-right">
              <div className="text-sm text-slate-500">Total paid</div>
              <div className="text-3xl font-extrabold">{formatMoney(b.totalAmount, b.currency)}</div>
            </div>
          </div>
        </div>
      </article>

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link to="/bookings" className="text-sm font-semibold text-brand-700 hover:underline">
          ← All trips
        </Link>
        <div className="flex gap-2">
          {confirmed && (
            <Button variant="secondary" onClick={() => window.print()}>
              <PrinterIcon size={18} /> Print e-ticket
            </Button>
          )}
          <ButtonLink to="/">Book another flight</ButtonLink>
        </div>
      </div>
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useParams } from 'react-router';
import { fetchBooking, keys } from '../api/endpoints';
import { Alert, Badge, Card, ErrorState, Spinner } from '../components/ui';
import { airportTz, formatDateTime, formatMoney } from '../lib/format';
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

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {justBooked && confirmed && <Alert kind="success">Payment successful — your booking is confirmed.</Alert>}
      <Card className="overflow-hidden p-0">
        <div className={`px-6 py-5 text-white ${confirmed ? 'bg-sky-700' : 'bg-slate-600'}`}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-xs tracking-widest uppercase opacity-80">Booking reference</div>
              <div className="font-mono text-3xl font-bold tracking-widest">{b.bookingRef}</div>
            </div>
            <Badge tone={confirmed ? 'green' : 'red'}>{b.status}</Badge>
          </div>
          {flight.from !== undefined && flight.to !== undefined && (
            <div className="mt-4 text-lg font-semibold">
              {flight.flightNumber} · {flight.from} → {flight.to}
            </div>
          )}
        </div>
        <div className="space-y-5 px-6 py-5">
          {!confirmed && b.failureReason !== undefined && (
            <Alert>This booking attempt failed ({b.failureReason.replaceAll('_', ' ').toLowerCase()}).</Alert>
          )}
          {flight.departureTime !== undefined && flight.arrivalTime !== undefined && (
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <div className="text-slate-500">Departs {flight.from}</div>
                <div className="font-medium">{formatDateTime(flight.departureTime, airportTz(airports, flight.from))}</div>
              </div>
              <div>
                <div className="text-slate-500">Arrives {flight.to}</div>
                <div className="font-medium">{formatDateTime(flight.arrivalTime, airportTz(airports, flight.to))}</div>
              </div>
            </div>
          )}
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-slate-500">
                <th className="py-2 font-medium">Passenger</th>
                <th className="py-2 font-medium">Age</th>
                <th className="py-2 font-medium">Seat</th>
                <th className="py-2 text-right font-medium">Fare</th>
              </tr>
            </thead>
            <tbody>
              {b.seats.map((seat) => (
                <tr key={seat.seatId} className="border-b border-slate-100">
                  <td className="py-2">{seat.passenger.fullName}</td>
                  <td className="py-2">{seat.passenger.age}</td>
                  <td className="py-2 font-mono">{seat.seatNumber}</td>
                  <td className="py-2 text-right">{formatMoney(seat.price, b.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-end justify-between gap-4">
            <div className="text-sm text-slate-500">
              Payment: {PAYMENT_LABELS[b.payment.method] ?? b.payment.method}
              {b.payment.reference !== null && <div className="font-mono text-xs">{b.payment.reference}</div>}
              {b.confirmedAt !== null && <div>Confirmed {formatDateTime(b.confirmedAt)}</div>}
            </div>
            <div className="text-right">
              <div className="text-sm text-slate-500">Total</div>
              <div className="text-2xl font-bold">{formatMoney(b.totalAmount, b.currency)}</div>
            </div>
          </div>
        </div>
      </Card>
      <div className="flex justify-between text-sm">
        <Link to="/bookings" className="text-sky-700 hover:underline">
          ← All bookings
        </Link>
        <Link to="/" className="text-sky-700 hover:underline">
          Book another flight
        </Link>
      </div>
    </div>
  );
}

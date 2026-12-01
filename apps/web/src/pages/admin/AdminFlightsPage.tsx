import { FLIGHT_STATUSES, flightCreateSchema, type AdminFlightDto, type AirportDto, type FlightStatus } from '@flight/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import {
  cancelFlight,
  createFlight,
  deleteFlight,
  fetchAdminAircraft,
  fetchAdminFlights,
  fetchAdminInventory,
  keys,
  patchFlight,
  publishFlight,
  type FlightInput
} from '../../api/endpoints';
import { Alert, Badge, Button, Card, ErrorState, errorMessage, Field, fieldErrors, Input, Select, Spinner, zodFieldErrors } from '../../components/ui';
import { airportTz, formatDateTime, formatMoney, isoToZonedLocal, zonedLocalToIso } from '../../lib/format';
import { showToast } from '../../lib/toast';
import { useAirports } from '../../lib/useAirports';

type Filter = FlightStatus | 'ALL';
const FILTERS: Filter[] = ['ALL', ...FLIGHT_STATUSES];
const STATUS_TONE = { DRAFT: 'amber', SCHEDULED: 'green', CANCELLED: 'red' } as const;

export function AdminFlightsPage() {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [creating, setCreating] = useState(false);
  const airports = useAirports();

  const flights = useInfiniteQuery({
    queryKey: keys.adminFlights(filter),
    queryFn: ({ pageParam }) => fetchAdminFlights(filter, pageParam),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined
  });
  const items = flights.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Flights</h1>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-lg border border-slate-300 bg-white p-0.5 text-sm">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`rounded-md px-3 py-1.5 font-medium ${filter === f ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-50'}`}
              >
                {f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
          <Button onClick={() => setCreating((v) => !v)}>{creating ? 'Close' : 'New flight'}</Button>
        </div>
      </div>

      {creating && (
        <Card className="mb-6">
          <h2 className="mb-4 text-lg font-semibold">New draft flight</h2>
          <FlightForm airports={airports} onDone={() => setCreating(false)} />
        </Card>
      )}

      {flights.isPending ? (
        <Spinner />
      ) : flights.isError ? (
        <ErrorState error={flights.error} />
      ) : items.length === 0 ? (
        <Card className="text-slate-600">No flights.</Card>
      ) : (
        <div className="space-y-2">
          {items.map((flight) => (
            <FlightRow key={flight.flightId} flight={flight} airports={airports} />
          ))}
          {flights.hasNextPage && (
            <div className="pt-2 text-center">
              <Button variant="secondary" disabled={flights.isFetchingNextPage} onClick={() => void flights.fetchNextPage()}>
                {flights.isFetchingNextPage ? 'Loading…' : 'Load more'}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function useInvalidateFlights(): () => Promise<void> {
  const queryClient = useQueryClient();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: keys.adminFlightsAll });
    // Public caches for search/details may show this flight too.
    await queryClient.invalidateQueries({ queryKey: ['search'] });
    await queryClient.invalidateQueries({ queryKey: ['flight'] });
  };
}

function FlightRow({ flight, airports }: { flight: AdminFlightDto; airports: AirportDto[] | undefined }) {
  const [panel, setPanel] = useState<'edit' | 'inventory' | null>(null);
  const invalidate = useInvalidateFlights();
  const onError = (error: unknown): void => showToast(errorMessage(error), 'error');

  const publish = useMutation({
    mutationFn: () => publishFlight(flight.flightId),
    onSuccess: async () => {
      showToast(`${flight.flightNumber} published.`, 'success');
      await invalidate();
    },
    onError
  });
  const cancel = useMutation({
    mutationFn: () => cancelFlight(flight.flightId),
    onSuccess: async () => {
      showToast(`${flight.flightNumber} cancelled.`, 'success');
      await invalidate();
    },
    onError
  });
  const remove = useMutation({
    mutationFn: () => deleteFlight(flight.flightId),
    onSuccess: async () => {
      showToast(`Draft ${flight.flightNumber} deleted.`, 'success');
      await invalidate();
    },
    onError
  });
  const busy = publish.isPending || cancel.isPending || remove.isPending;

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-20 font-mono font-semibold">{flight.flightNumber}</div>
          <Badge tone={STATUS_TONE[flight.status]}>{flight.status}</Badge>
          <div className="text-sm">
            <span className="font-medium">
              {flight.from} → {flight.to}
            </span>{' '}
            <span className="text-slate-500">{formatDateTime(flight.departureTime, airportTz(airports, flight.from))}</span>
          </div>
          <div className="text-sm text-slate-500">
            {flight.aircraftCode} · {formatMoney(flight.basePrice)}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {flight.status === 'DRAFT' && (
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setPanel(panel === 'edit' ? null : 'edit')}>
                Edit
              </Button>
              <Button
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Publish ${flight.flightNumber}? Seat inventory is created and the flight becomes bookable.`))
                    publish.mutate();
                }}
              >
                Publish
              </Button>
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Delete draft ${flight.flightNumber}?`)) remove.mutate();
                }}
              >
                Delete
              </Button>
            </>
          )}
          {flight.status !== 'DRAFT' && (
            <Button variant="secondary" onClick={() => setPanel(panel === 'inventory' ? null : 'inventory')}>
              Inventory
            </Button>
          )}
          {flight.status === 'SCHEDULED' && (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Cancel ${flight.flightNumber}? It can no longer be held or booked. Existing bookings are kept.`))
                  cancel.mutate();
              }}
            >
              Cancel flight
            </Button>
          )}
        </div>
      </div>
      {panel === 'edit' && (
        <div className="mt-4 border-t border-slate-100 pt-4">
          <FlightForm airports={airports} existing={flight} onDone={() => setPanel(null)} />
        </div>
      )}
      {panel === 'inventory' && <InventoryPanel flightId={flight.flightId} />}
    </Card>
  );
}

function InventoryPanel({ flightId }: { flightId: number }) {
  const inventory = useQuery({ queryKey: keys.adminInventory(flightId), queryFn: () => fetchAdminInventory(flightId), staleTime: 0 });
  if (inventory.isPending) return <Spinner />;
  if (inventory.isError) return <ErrorState error={inventory.error} />;
  const stats = [
    ['Seats', inventory.data.seatCount],
    ['Booked', inventory.data.booked],
    ['Available', inventory.data.available],
    ['Held now', inventory.data.heldNow]
  ] as const;
  return (
    <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 sm:grid-cols-4">
      {stats.map(([label, value]) => (
        <div key={label} className="rounded-lg bg-slate-50 px-4 py-3">
          <div className="text-xs text-slate-500">{label}</div>
          <div className="text-xl font-semibold">{value}</div>
        </div>
      ))}
    </div>
  );
}

function FlightForm({
  airports,
  existing,
  onDone
}: {
  airports: AirportDto[] | undefined;
  existing?: AdminFlightDto;
  onDone: () => void;
}) {
  const aircraft = useQuery({ queryKey: keys.adminAircraft, queryFn: fetchAdminAircraft });
  const invalidate = useInvalidateFlights();
  const [form, setForm] = useState(() => ({
    flightNumber: existing?.flightNumber ?? '',
    aircraftId: existing === undefined ? '' : String(existing.aircraftId),
    from: existing?.from ?? 'BOM',
    to: existing?.to ?? 'DEL',
    departure: existing === undefined ? '' : isoToZonedLocal(existing.departureTime, airportTz(airports, existing.from)),
    arrival: existing === undefined ? '' : isoToZonedLocal(existing.arrivalTime, airportTz(airports, existing.to)),
    basePrice: existing?.basePrice ?? ''
  }));
  const [errors, setErrors] = useState<Record<string, string>>({});

  const save = useMutation({
    mutationFn: (input: FlightInput) => (existing === undefined ? createFlight(input) : patchFlight(existing.flightId, input)),
    onSuccess: async (saved) => {
      showToast(existing === undefined ? `Draft ${saved.flightNumber} created.` : `${saved.flightNumber} updated.`, 'success');
      await invalidate();
      onDone();
    },
    onError: (error) => setErrors(fieldErrors(error))
  });

  const set = (field: keyof typeof form) => (event: { target: { value: string } }) =>
    setForm((current) => ({ ...current, [field]: event.target.value }));

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const local: Record<string, string> = {};
    if (form.departure === '') local['departureTime'] = 'Required.';
    if (form.arrival === '') local['arrivalTime'] = 'Required.';
    if (Object.keys(local).length > 0) {
      setErrors(local);
      return;
    }
    const input: FlightInput = {
      flightNumber: form.flightNumber,
      aircraftId: Number(form.aircraftId),
      from: form.from,
      to: form.to,
      // Admins type local airport times; the API stores UTC instants.
      departureTime: zonedLocalToIso(form.departure, airportTz(airports, form.from)),
      arrivalTime: zonedLocalToIso(form.arrival, airportTz(airports, form.to)),
      basePrice: form.basePrice
    };
    const parsed = flightCreateSchema.safeParse(input);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error.issues));
      return;
    }
    setErrors({});
    save.mutate(input);
  };

  const airportOptions = (airports ?? []).map((a) => (
    <option key={a.code} value={a.code}>
      {a.code} · {a.city}
    </option>
  ));

  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      {save.isError && Object.keys(fieldErrors(save.error)).length === 0 && <Alert>{errorMessage(save.error)}</Alert>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Flight number" error={errors['flightNumber']} hint="e.g. AI-101">
          <Input value={form.flightNumber} onChange={set('flightNumber')} />
        </Field>
        <Field label="Aircraft" error={errors['aircraftId']}>
          <Select value={form.aircraftId} onChange={set('aircraftId')}>
            <option value="">Select…</option>
            {(aircraft.data ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.aircraftCode} · {a.model} ({a.seatCount})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="From" error={errors['from']}>
          <Select value={form.from} onChange={set('from')}>
            {airportOptions}
          </Select>
        </Field>
        <Field label="To" error={errors['to']}>
          <Select value={form.to} onChange={set('to')}>
            {airportOptions}
          </Select>
        </Field>
        <Field label={`Departure (${form.from} local)`} error={errors['departureTime']}>
          <Input type="datetime-local" value={form.departure} onChange={set('departure')} />
        </Field>
        <Field label={`Arrival (${form.to} local)`} error={errors['arrivalTime']}>
          <Input type="datetime-local" value={form.arrival} onChange={set('arrival')} />
        </Field>
        <Field label="Base price (INR)" error={errors['basePrice']}>
          <Input inputMode="decimal" value={form.basePrice} onChange={set('basePrice')} />
        </Field>
      </div>
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : existing === undefined ? 'Create draft' : 'Save changes'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

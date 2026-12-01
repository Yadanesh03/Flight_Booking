import { SEARCH_MAX_DAYS_AHEAD } from '@flight/shared';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { Alert, Button, Card, Field, Input, Select } from '../components/ui';
import { airportTz, todayIn } from '../lib/format';
import { useAirports } from '../lib/useAirports';

export function SearchPage() {
  const airports = useAirports();
  const navigate = useNavigate();
  const [from, setFrom] = useState('BOM');
  const [to, setTo] = useState('DEL');
  const [date, setDate] = useState(() => todayIn(undefined, 1));
  const [error, setError] = useState<string | null>(null);

  const tz = airportTz(airports, from);
  const minDate = todayIn(tz);
  const maxDate = todayIn(tz, SEARCH_MAX_DAYS_AHEAD);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (from === to) {
      setError('Origin and destination must differ.');
      return;
    }
    if (date < minDate || date > maxDate) {
      setError(`Choose a date between today and ${SEARCH_MAX_DAYS_AHEAD} days ahead.`);
      return;
    }
    setError(null);
    void navigate(`/flights?${new URLSearchParams({ from, to, date }).toString()}`);
  };

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight">Where to next?</h1>
        <p className="mt-2 text-slate-600">Search flights, pick your seats, and book in minutes.</p>
      </div>
      <Card>
        <form className="grid gap-4 sm:grid-cols-[1fr_auto_1fr_1fr_auto] sm:items-end" onSubmit={submit}>
          <Field label="From">
            <Select value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Origin airport">
              {(airports ?? [{ code: from, city: from }]).map((airport) => (
                <option key={airport.code} value={airport.code}>
                  {airport.city} ({airport.code})
                </option>
              ))}
            </Select>
          </Field>
          <Button
            variant="ghost"
            className="mb-0.5 px-2"
            aria-label="Swap origin and destination"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
          >
            ⇄
          </Button>
          <Field label="To">
            <Select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Destination airport">
              {(airports ?? [{ code: to, city: to }]).map((airport) => (
                <option key={airport.code} value={airport.code}>
                  {airport.city} ({airport.code})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date">
            <Input type="date" value={date} min={minDate} max={maxDate} onChange={(e) => setDate(e.target.value)} required />
          </Field>
          <Button type="submit">Search</Button>
        </form>
        {error !== null && (
          <div className="mt-4">
            <Alert>{error}</Alert>
          </div>
        )}
      </Card>
    </div>
  );
}

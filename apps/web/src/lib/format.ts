import type { AirportDto } from '@flight/shared';

const DEFAULT_TZ = 'Asia/Kolkata';

/**
 * Times are shown in the airport's local timezone with its abbreviation (Section 18.5).
 * DECISION: the `en-IN` locale is used because it renders Asia/Kolkata as "IST" rather than "GMT+5:30".
 */
export function formatTime(iso: string, timeZone: string = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZoneName: 'short'
  }).format(new Date(iso));
}

export function formatDate(iso: string, timeZone: string = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).format(
    new Date(iso)
  );
}

export function formatDateTime(iso: string, timeZone: string = DEFAULT_TZ): string {
  return `${formatDate(iso, timeZone)}, ${formatTime(iso, timeZone)}`;
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

/** Money arrives as a decimal string; display only, never used for arithmetic sent to the server. */
export function formatMoney(amount: string, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 2 }).format(Number(amount));
}

/** Sum decimal strings exactly by working in paise. */
export function sumMoney(amounts: string[]): string {
  const paise = amounts.reduce((total, amount) => total + Math.round(Number(amount) * 100), 0);
  return (paise / 100).toFixed(2);
}

export function airportTz(airports: AirportDto[] | undefined, code: string | undefined): string {
  return airports?.find((airport) => airport.code === code)?.timezone ?? DEFAULT_TZ;
}

/** Today's date (YYYY-MM-DD) in a timezone. */
export function todayIn(timeZone: string = DEFAULT_TZ, plusDays = 0): string {
  const date = new Date(Date.now() + plusDays * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(instant);
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * Converts a wall-clock `YYYY-MM-DDTHH:mm` in an airport's timezone to an ISO UTC instant, so admins
 * enter departure/arrival times as local airport times.
 */
export function zonedLocalToIso(local: string, timeZone: string): string {
  const [datePart = '', timePart = '00:00'] = local.split('T');
  const [y, mo, d] = datePart.split('-').map(Number) as [number, number, number];
  const [h, mi] = timePart.split(':').map(Number) as [number, number];
  const wallAsUtc = Date.UTC(y, mo - 1, d, h, mi);
  // Two passes handle DST transitions correctly.
  let guess = wallAsUtc - zoneOffsetMs(new Date(wallAsUtc), timeZone);
  guess = wallAsUtc - zoneOffsetMs(new Date(guess), timeZone);
  return new Date(guess).toISOString();
}

/** Inverse of `zonedLocalToIso`, for prefilling `datetime-local` inputs. */
export function isoToZonedLocal(iso: string, timeZone: string): string {
  const instant = new Date(iso);
  const shifted = new Date(instant.getTime() + zoneOffsetMs(instant, timeZone));
  return shifted.toISOString().slice(0, 16);
}

/** Only allow same-app relative redirects (`/x`, not `//evil.com`). */
export function safeNext(next: string | null): string {
  return next !== null && next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

/** Local hour (0-23.99) of an instant in a timezone, for time-of-day filters. */
export function hourIn(iso: string, timeZone: string = DEFAULT_TZ): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso));
  const get = (type: string): number => Number(parts.find((part) => part.type === type)?.value ?? 0);
  return get('hour') + get('minute') / 60;
}

/** `HH:mm` only (no zone), for compact displays. */
export function formatClock(iso: string, timeZone: string = DEFAULT_TZ): string {
  return new Intl.DateTimeFormat('en-IN', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
}

/** Whole rupees, e.g. "₹4,523" (display only). */
export function formatMoneyShort(amount: string | number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 0 }).format(Number(amount));
}

/** Adds days to a YYYY-MM-DD date (calendar arithmetic in UTC, no timezone involved). */
export function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

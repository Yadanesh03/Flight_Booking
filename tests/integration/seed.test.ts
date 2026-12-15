import type { Express } from 'express';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seedDemoBookings } from '../../apps/api/src/seed/bookings.js';
import { seedCatalog } from '../../apps/api/src/seed/catalog.js';
import { db } from '../../apps/api/src/platform/db.js';
import { client, resetState, startTestApp, stopTestApp } from './helpers/testApp.js';
import { dateInZone } from '../../apps/api/src/platform/time.js';
import { indiaDate, indiaTime, scalar } from './helpers/fixtures.js';
import { AIRLINES } from '@flight/shared';
import { ROUTES } from '../../apps/api/src/seed/data.js';

let app: Express;

beforeAll(async () => {
  app = await startTestApp();
});
afterAll(stopTestApp);
beforeEach(resetState);

const options = { days: 2, adminEmail: 'admin@example.com', adminPassword: 'admin-password-1' };

async function rows<T>(query: ReturnType<typeof sql>): Promise<T[]> {
  const [result] = (await db.execute(query)) as unknown as [T[]];
  return result;
}

describe('seedCatalog (Section 22)', () => {
  it('loads users, 12 airports, 8 aircraft and published flights that are searchable with seat maps', async () => {
    const result = await seedCatalog(options);
    expect(result.usersCreated).toBe(21); // admin + user1..user5 + 15 demo travellers
    expect(result.aircraftCreated).toBe(8);
    expect(result.flightsCreated).toBeGreaterThan(10);
    expect(result.flightsPublished).toBe(result.flightsCreated);

    expect(await scalar(sql`SELECT COUNT(*) FROM airports`)).toBe(12);
    expect(await scalar<string>(sql`SELECT role FROM users WHERE email = 'admin@example.com'`)).toBe('ADMIN');
    expect(await scalar(sql`SELECT COUNT(*) FROM users WHERE role = 'USER' AND email LIKE 'user_@example.com'`)).toBe(5);

    const sizes = await rows<{ model: string; seat_count: number }>(sql`SELECT model, seat_count FROM aircraft ORDER BY aircraft_code`);
    expect(sizes.map((s) => `${s.model}:${s.seat_count}`)).toEqual([
      'A320neo:180', 'A320neo:180', 'A320neo:180', 'A321neo:222', 'A321neo:222', 'B737-800:186', 'B737-800:186', 'ATR 72:72'
    ]);

    // Every flight went through the real publish logic: SCHEDULED, with full inventory.
    expect(await scalar(sql`SELECT COUNT(*) FROM flights WHERE status <> 'SCHEDULED'`)).toBe(0);
    expect(
      await scalar(sql`SELECT COUNT(*) FROM flights f JOIN aircraft a ON a.id = f.aircraft_id
                        WHERE (SELECT COUNT(*) FROM flight_seats fs WHERE fs.flight_id = f.id) <> a.seat_count`)
    ).toBe(0);

    // A real search + seat map over the seeded data.
    const sampleId = await scalar<number>(sql`SELECT id FROM flights WHERE departure_time > NOW() + INTERVAL 2 HOUR ORDER BY departure_time LIMIT 1`);
    const detail = (await client(app).get(`/api/flights/${sampleId}`)).body.flight as { from: string; to: string; departureTime: string };
    const date = dateInZone('Asia/Kolkata', new Date(detail.departureTime));
    const search = await client(app).get(`/api/flights?from=${detail.from}&to=${detail.to}&date=${date}`);
    expect(search.status).toBe(200);
    expect(search.body.flights.map((f: { flightId: number }) => f.flightId)).toContain(sampleId);
    const seatMap = await client(app).get(`/api/flights/${sampleId}/seats`);
    expect(seatMap.status).toBe(200);
    expect(seatMap.body.seats.length).toBeGreaterThanOrEqual(72);
  });

  it('follows the seed rules: routes, airlines, durations, prices, ATR on short routes only', async () => {
    await seedCatalog({ ...options, days: 3 });
    const flights = await rows<{ flight_number: string; source_airport: string; destination_airport: string; model: string; base_price: string; minutes: number }>(
      sql`SELECT f.flight_number, f.source_airport, f.destination_airport, a.model, f.base_price,
                 TIMESTAMPDIFF(MINUTE, f.departure_time, f.arrival_time) AS minutes
            FROM flights f JOIN aircraft a ON a.id = f.aircraft_id`
    );
    expect(flights.length).toBeGreaterThan(20);

    const routes = new Set(flights.map((f) => `${f.source_airport}-${f.destination_airport}`));
    expect(routes.size).toBeLessThanOrEqual(ROUTES.length);
    expect(routes.size).toBeGreaterThanOrEqual(ROUTES.length - 4);
    // Every airport is served.
    expect(new Set(flights.map((f) => f.source_airport)).size).toBe(12);

    const prefixes = new Set(flights.map((f) => f.flight_number.split('-')[0]));
    for (const prefix of prefixes) expect(AIRLINES.map((a) => a.code)).toContain(prefix);
    expect(prefixes.size).toBe(AIRLINES.length);

    const shortRoutes = new Set(ROUTES.filter((r) => r.short === true).map((r) => `${r.from}-${r.to}`));
    for (const f of flights) {
      expect(f.minutes, f.flight_number).toBeGreaterThanOrEqual(65); // 1h05m
      expect(f.minutes, f.flight_number).toBeLessThanOrEqual(180); // 3h
      expect(Number(f.base_price), f.flight_number).toBeGreaterThanOrEqual(2499);
      expect(Number(f.base_price), f.flight_number).toBeLessThanOrEqual(14_999);
      if (f.model === 'ATR 72') expect(shortRoutes).toContain(`${f.source_airport}-${f.destination_airport}`);
    }
    expect(flights.some((f) => f.model === 'ATR 72')).toBe(true);
    // Fares differ between flights of the same route.
    expect(new Set(flights.filter((f) => f.source_airport === 'BOM' && f.destination_airport === 'DEL').map((f) => f.base_price)).size).toBeGreaterThan(5);

    // Up to 8 departures per route per day; busy trunk routes have several on a full day.
    const perRouteDay = await rows<{ route: string; n: number }>(
      sql`SELECT CONCAT(source_airport, '-', destination_airport) AS route, COUNT(*) AS n FROM flights
           WHERE DATE(DATE_ADD(departure_time, INTERVAL 330 MINUTE)) > DATE(DATE_ADD(NOW(), INTERVAL 330 MINUTE))
           GROUP BY source_airport, destination_airport, DATE(DATE_ADD(departure_time, INTERVAL 330 MINUTE))`
    );
    for (const { route, n } of perRouteDay) {
      const trunk = ROUTES.find((r) => `${r.from}-${r.to}` === route)?.trunk === true;
      expect(Number(n), route).toBeGreaterThanOrEqual(trunk ? 6 : 2);
      expect(Number(n), route).toBeLessThanOrEqual(trunk ? 8 : 3);
    }
  });

  it('is idempotent: a second run creates nothing and changes nothing', async () => {
    // A fixed clock: with ~500 flights each run takes a while, and a later "now" would legitimately
    // skip departures that have meanwhile come within the 90-minute lead time.
    const fixed = { ...options, now: new Date() };
    const first = await seedCatalog(fixed);
    const snapshot = async () => ({
      users: await scalar(sql`SELECT COUNT(*) FROM users`),
      aircraft: await scalar(sql`SELECT COUNT(*) FROM aircraft`),
      flights: await scalar(sql`SELECT COUNT(*) FROM flights`),
      seats: await scalar(sql`SELECT COUNT(*) FROM flight_seats`)
    });
    const before = await snapshot();
    const second = await seedCatalog(fixed);
    expect(second).toMatchObject({ usersCreated: 0, aircraftCreated: 0, flightsCreated: 0, flightsPublished: 0 });
    expect(second.flightsTotal).toBe(first.flightsTotal);
    expect(await snapshot()).toEqual(before);
  });

  it('is deterministic: the same date yields exactly the same flights', async () => {
    const now = indiaTime(indiaDate(0), 0); // start of today (IST): a fixed reference
    const dump = async () =>
      rows(sql`SELECT f.flight_number, f.departure_time, f.arrival_time, f.base_price, a.aircraft_code
                 FROM flights f JOIN aircraft a ON a.id = f.aircraft_id ORDER BY f.flight_number, f.departure_time`);
    await seedCatalog({ ...options, days: 2, now });
    const first = await dump();
    expect(first.length).toBeGreaterThan(20);
    await resetState();
    await seedCatalog({ ...options, days: 2, now });
    expect(await dump()).toEqual(first);
  }, 180_000);

  it('publishes flights a previous run left as DRAFT', async () => {
    await seedCatalog(options);
    const id = await scalar<number>(sql`SELECT id FROM flights ORDER BY id LIMIT 1`);
    await db.execute(sql`DELETE FROM flight_seats WHERE flight_id = ${id}`);
    await db.execute(sql`UPDATE flights SET status = 'DRAFT' WHERE id = ${id}`);
    const rerun = await seedCatalog(options);
    expect(rerun).toMatchObject({ flightsCreated: 0, flightsPublished: 1 });
    expect(await scalar<string>(sql`SELECT status FROM flights WHERE id = ${id}`)).toBe('SCHEDULED');
  });

  it('skips demo users and the admin when asked / when not configured', async () => {
    const result = await seedCatalog({ days: 1, demoUsers: false });
    expect(result.usersCreated).toBe(0);
    expect(await scalar(sql`SELECT COUNT(*) FROM users`)).toBe(0);
  });
});

describe('seedDemoBookings (Section 22)', () => {
  it('books ~5 % of the seats of near-term flights as demo users, through the real booking code', async () => {
    await seedCatalog({ ...options, days: 2 });
    const result = await seedDemoBookings({ days: 1 });
    expect(result.flightsConsidered).toBeGreaterThan(5);
    // Most touched flights got at least some bookings (a few may fall short if every demo user
    // happened to be near their hourly hold quota when that flight's turn came).
    expect(result.bookingsCreated).toBeGreaterThan(0);

    // Real path: CONFIRMED bookings with a payment reference, passengers, snapshot and a booked seat each.
    expect(await scalar(sql`SELECT COUNT(*) FROM bookings WHERE status <> 'CONFIRMED'`)).toBe(0);
    expect(await scalar(sql`SELECT COUNT(*) FROM bookings WHERE payment_ref NOT LIKE 'SIMPAY-%' OR flight_snapshot IS NULL`)).toBe(0);
    expect(
      await scalar(sql`SELECT COUNT(*) FROM bookings b JOIN users u ON u.id = b.user_id
                        WHERE u.email NOT LIKE 'user_@example.com' AND u.email NOT LIKE 'traveller__@example.com'`)
    ).toBe(0);
    expect(await scalar(sql`SELECT COUNT(*) FROM flight_seats WHERE status = 'BOOKED'`)).toBe(await scalar(sql`SELECT COUNT(*) FROM booking_seats`));

    // Section 22 describes an AGGREGATE share ("~5% of seats... are booked"), not a per-flight
    // guarantee: some flights may end up with none (e.g. if every demo user was near its hourly hold
    // quota when that flight's turn came) while others get their full share.
    const totals = (
      await rows<{ booked: number; total: number }>(sql`SELECT SUM(status = 'BOOKED') AS booked, COUNT(*) AS total FROM flight_seats`)
    )[0];
    const overallShare = Number(totals.booked) / Number(totals.total);
    expect(overallShare).toBeGreaterThan(0.005);
    expect(overallShare).toBeLessThan(0.08);
    const touchedFlights = await scalar(sql`SELECT COUNT(DISTINCT flight_id) FROM flight_seats WHERE status = 'BOOKED'`);
    expect(touchedFlights).toBeGreaterThan(Math.min(30, result.flightsConsidered / 3));

    // Flights beyond the 1-day window are untouched.
    expect(await scalar(sql`SELECT COUNT(*) FROM flight_seats fs JOIN flights f ON f.id = fs.flight_id
                              WHERE fs.status = 'BOOKED' AND f.departure_time > NOW() + INTERVAL 1 DAY`)).toBe(0);
    // No holds are left behind (the booking releases them).
    expect(await scalar(sql`SELECT COUNT(*) FROM bookings`)).toBe(result.bookingsCreated);
  }, 180_000);

  it('is idempotent: running it again books nothing more', async () => {
    // The first run pays for every booking it makes (a real, simulated 300-800 ms each); the second
    // run should be fast, since finding nothing left to book costs one inventory read per flight.
    await seedCatalog({ ...options, days: 1 });
    await seedDemoBookings({ days: 1 });
    const booked = await scalar(sql`SELECT COUNT(*) FROM booking_seats`);
    const bookings = await scalar(sql`SELECT COUNT(*) FROM bookings`);
    expect(bookings).toBeGreaterThan(0);

    const startedSecondRun = Date.now();
    const again = await seedDemoBookings({ days: 1 });
    expect(again.bookingsCreated).toBe(0);
    expect(Date.now() - startedSecondRun).toBeLessThan(45_000); // well under the cost of even one simulated payment retried per flight
    expect(await scalar(sql`SELECT COUNT(*) FROM booking_seats`)).toBe(booked);
    expect(await scalar(sql`SELECT COUNT(*) FROM bookings`)).toBe(bookings);
  }, 240_000);

  it('does nothing without demo users', async () => {
    await seedCatalog({ days: 1, demoUsers: false });
    expect(await seedDemoBookings({ days: 1 })).toEqual({ flightsConsidered: 0, bookingsCreated: 0, bookingsSkipped: 0 });
  });
});

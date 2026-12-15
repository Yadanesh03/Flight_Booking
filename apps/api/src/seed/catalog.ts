import { AIRLINES, airlineOf, type AdminFlightDto, type AirlineInfo, type FlightCreateInput } from '@flight/shared';
import { authService } from '../modules/auth/index.js';
import { catalogService, flightsAdminService } from '../modules/flights/index.js';
import { AppError } from '../platform/errors.js';
import { moduleLogger } from '../platform/logger.js';
import { addDays, dateInZone, zonedMidnightUtc } from '../platform/time.js';
import { AIRCRAFT, AIRPORTS, ATR_AIRCRAFT_CODE, DEMO_TRAVELLERS, DEMO_USERS, JET_AIRCRAFT_CODES, ROUTES, type RouteSpec } from './data.js';
import { createRandom, hashString, randomInt } from './prng.js';

const log = moduleLogger('seed');

/** Fixed seed: the same routes/slots/prices come out on every run. */
const SEED = 20_260_928;
/** Recurring daily schedule slots per route; each day flies all but 0-2 of them (trunk) or 0-1 (others). */
const TRUNK_SLOTS = 8;
const OTHER_SLOTS = 3;
/** Departures are spread between 05:30 and 23:00 local time. */
const FIRST_DEPARTURE_MINUTE = 5 * 60 + 30;
const LAST_DEPARTURE_MINUTE = 23 * 60;
const MAX_BLOCK_MINUTES = 180;
const MIN_FARE = 2499;
const MAX_FARE = 14_999;
/** Flights created + published in parallel (each is its own publish transaction). */
const SEED_CONCURRENCY = 6;
/** Flights must be publishable (future) and bookable (beyond the 60-minute cutoff) when seeded. */
const MIN_LEAD_MINUTES = 90;

const JET_AIRLINES = AIRLINES.filter((a) => a.tier !== 'regional').map((a) => a.code);
const REGIONAL_AIRLINE = AIRLINES.find((a) => a.tier === 'regional')?.code ?? 'DK';
const TIER_FACTOR: Record<AirlineInfo['tier'], number> = { full: 1.18, 'low-cost': 0.92, regional: 1 };

interface Slot {
  flightNumber: string;
  airline: AirlineInfo;
  /** Minutes after local midnight (IST). */
  departureMinute: number;
  durationMinutes: number;
  aircraftCode: string;
}

/**
 * The recurring daily schedule of one route: the same flight number departs at the same time every
 * day. Trunk routes are shared by four airlines, other routes by two; on short routes the regional
 * airline flies the ATR 72.
 */
function slotsForRoute(route: RouteSpec, routeIndex: number): Slot[] {
  const random = createRandom(SEED + routeIndex * 7919);
  const count = route.trunk ? TRUNK_SLOTS : OTHER_SLOTS;
  const start = randomInt(random, 0, JET_AIRLINES.length - 1);
  const carriers = Array.from({ length: route.trunk ? 4 : 2 }, (_, i) => JET_AIRLINES[(start + i) % JET_AIRLINES.length]);
  const segment = (LAST_DEPARTURE_MINUTE - FIRST_DEPARTURE_MINUTE) / count;
  const slots: Slot[] = [];
  for (let k = 0; k < count; k += 1) {
    // One departure per equal segment of the day, on a 5-minute grid: spread out and distinct.
    const departureMinute = FIRST_DEPARTURE_MINUTE + Math.floor((segment * k + random() * (segment - 10)) / 5) * 5;
    const regional = route.short === true && k === 0;
    const code = regional ? REGIONAL_AIRLINE : (carriers[k % carriers.length]);
    const airline = airlineOf(`${code}-0`);
    slots.push({
      flightNumber: `${code}-${100 + routeIndex * 10 + k}`,
      airline,
      departureMinute,
      durationMinutes: Math.min(MAX_BLOCK_MINUTES, route.durationMinutes + randomInt(random, 0, 2) * 5),
      aircraftCode: regional ? ATR_AIRCRAFT_CODE : (JET_AIRCRAFT_CODES[(routeIndex + k) % JET_AIRCRAFT_CODES.length])
    });
  }
  return slots;
}

/** Which of a route's slots fly on `date` (a few are dropped on some days). */
function slotsFlying(route: RouteSpec, routeIndex: number, date: string): Slot[] {
  const random = createRandom(SEED ^ hashString(`${routeIndex}|${date}`));
  const slots = slotsForRoute(route, routeIndex);
  let drop = route.trunk ? randomInt(random, 0, 2) : randomInt(random, 0, 1);
  const kept = [...slots];
  while (drop > 0) {
    kept.splice(randomInt(random, 0, kept.length - 1), 1);
    drop -= 1;
  }
  return kept;
}

/**
 * Fare for one flight: distance (block time) x airline tier x time of day x day demand x how soon it
 * departs, with a little per-flight noise. Deterministic for a (route, date, slot).
 */
function fareFor(route: RouteSpec, routeIndex: number, date: string, dayOffset: number, slot: Slot): string {
  const random = createRandom(SEED ^ hashString(`fare|${routeIndex}|${date}|${slot.flightNumber}`));
  const dayRandom = createRandom(SEED ^ hashString(`day|${routeIndex}|${date}`));
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const hour = slot.departureMinute / 60;
  const timeOfDay = hour < 7 || hour >= 21 ? 0.88 : (hour >= 7 && hour < 10) || (hour >= 17 && hour < 21) ? 1.12 : 1;
  const dayDemand = 0.88 + dayRandom() * 0.34 + (weekday === 5 || weekday === 0 ? 0.06 : 0);
  const lead = dayOffset <= 1 ? 1.25 : dayOffset <= 4 ? 1.1 : 1;
  const noise = 0.95 + random() * 0.1;
  const base = 1800 + route.durationMinutes * 30;
  const fare = Math.round(base * TIER_FACTOR[slot.airline.tier] * timeOfDay * dayDemand * lead * noise);
  return Math.min(MAX_FARE, Math.max(MIN_FARE, fare)).toFixed(2);
}

/** Runs `tasks` with at most `limit` in flight at once. */
async function runPool(tasks: Array<() => Promise<void>>, limit: number): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < tasks.length) {
      const task = tasks[next];
      next += 1;
      await task();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

export interface CatalogSeedOptions {
  /** Number of days to schedule, starting today (IST). Default 14. */
  days?: number;
  /** Also create the demo users. Default true (the CLI turns this off in production). */
  demoUsers?: boolean;
  adminEmail?: string | undefined;
  adminPassword?: string | undefined;
  now?: Date;
}

export interface CatalogSeedResult {
  usersCreated: number;
  aircraftCreated: number;
  flightsCreated: number;
  flightsPublished: number;
  flightsTotal: number;
}

async function ensureUser(user: { name: string; email: string; password: string; role?: 'USER' | 'ADMIN' }): Promise<boolean> {
  try {
    await authService.createUser(user);
    return true;
  } catch (error) {
    if (error instanceof AppError && error.code === 'EMAIL_TAKEN') return false;
    throw error;
  }
}

/**
 * Loads users, airports, aircraft and ~2 weeks of flights (~3,500 across 72 routes and 6 airlines). Idempotent (existing records are
 * skipped) and it goes through the module services, so every business rule applies. Flights are
 * created as DRAFT and then published through the real publish transaction.
 */
export async function seedCatalog(options: CatalogSeedOptions = {}): Promise<CatalogSeedResult> {
  const now = options.now ?? new Date();
  const days = options.days ?? 14;
  const result: CatalogSeedResult = { usersCreated: 0, aircraftCreated: 0, flightsCreated: 0, flightsPublished: 0, flightsTotal: 0 };

  // Users
  if (options.adminEmail !== undefined && options.adminPassword !== undefined) {
    if (await ensureUser({ name: 'Admin', email: options.adminEmail.trim().toLowerCase(), password: options.adminPassword, role: 'ADMIN' })) {
      result.usersCreated += 1;
    }
  } else {
    log.warn('SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD not set: no admin user created');
  }
  if (options.demoUsers !== false) {
    for (const user of [...DEMO_USERS, ...DEMO_TRAVELLERS]) if (await ensureUser(user)) result.usersCreated += 1;
  }

  // Airports and aircraft
  await catalogService.ensureAirports(AIRPORTS);
  const existingAircraft = new Map((await catalogService.listAircraft()).map((a) => [a.aircraftCode, a.id] as const));
  for (const spec of AIRCRAFT) {
    if (existingAircraft.has(spec.aircraftCode)) continue;
    const created = await catalogService.createAircraft(spec);
    existingAircraft.set(created.aircraftCode, created.id);
    result.aircraftCreated += 1;
  }

  // Existing flights, so a re-run skips them (and publishes any that were left as DRAFT).
  const existing = new Map<string, AdminFlightDto>();
  let cursor: number | undefined;
  do {
    const page = await flightsAdminService.listFlights({ cursor });
    for (const flight of page.items) existing.set(`${flight.flightNumber}|${flight.departureTime}`, flight);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);

  const today = dateInZone('Asia/Kolkata', now);
  const earliestDeparture = now.getTime() + MIN_LEAD_MINUTES * 60_000;
  const tasks: Array<() => Promise<void>> = [];
  for (let dayOffset = 0; dayOffset < days; dayOffset += 1) {
    const date = addDays(today, dayOffset);
    const midnight = zonedMidnightUtc(date, 'Asia/Kolkata').getTime();
    for (const [routeIndex, route] of ROUTES.entries()) {
      for (const slot of slotsFlying(route, routeIndex, date)) {
        const departure = new Date(midnight + slot.departureMinute * 60_000);
        if (departure.getTime() < earliestDeparture) continue;
        result.flightsTotal += 1;
        const existingFlight = existing.get(`${slot.flightNumber}|${departure.toISOString()}`);
        if (existingFlight !== undefined && existingFlight.status !== 'DRAFT') continue;
        tasks.push(async () => {
          let flight = existingFlight;
          if (flight === undefined) {
            const input: FlightCreateInput = {
              flightNumber: slot.flightNumber,
              aircraftId: existingAircraft.get(slot.aircraftCode) as number,
              from: route.from,
              to: route.to,
              departureTime: departure,
              arrivalTime: new Date(departure.getTime() + slot.durationMinutes * 60_000),
              basePrice: fareFor(route, routeIndex, date, dayOffset, slot)
            };
            flight = await flightsAdminService.createFlight(input);
            result.flightsCreated += 1;
          }
          if (flight.status === 'DRAFT') {
            await flightsAdminService.publishFlight(flight.flightId, now);
            result.flightsPublished += 1;
          }
        });
      }
    }
  }
  await runPool(tasks, SEED_CONCURRENCY);
  log.info({ event: 'SEED_CATALOG', ...result }, 'catalog seeded');
  return result;
}

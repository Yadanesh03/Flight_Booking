import type { AirportDto } from '@flight/shared';

/** Seed reference data (Architecture spec, Section 22). All flight data is synthetic. */

export const AIRPORTS: AirportDto[] = [
  { code: 'BOM', name: 'Chhatrapati Shivaji Maharaj International Airport', city: 'Mumbai', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'DEL', name: 'Indira Gandhi International Airport', city: 'Delhi', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'BLR', name: 'Kempegowda International Airport', city: 'Bengaluru', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'HYD', name: 'Rajiv Gandhi International Airport', city: 'Hyderabad', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'MAA', name: 'Chennai International Airport', city: 'Chennai', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'CCU', name: 'Netaji Subhas Chandra Bose International Airport', city: 'Kolkata', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'GOI', name: 'Manohar International Airport', city: 'Goa', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'PNQ', name: 'Pune Airport', city: 'Pune', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'AMD', name: 'Sardar Vallabhbhai Patel International Airport', city: 'Ahmedabad', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'COK', name: 'Cochin International Airport', city: 'Kochi', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'JAI', name: 'Jaipur International Airport', city: 'Jaipur', country: 'India', timezone: 'Asia/Kolkata' },
  { code: 'LKO', name: 'Chaudhary Charan Singh International Airport', city: 'Lucknow', country: 'India', timezone: 'Asia/Kolkata' }
];

export interface AircraftSpec {
  aircraftCode: string;
  model: string;
  layoutColumns: string;
  totalRows: number;
  businessRows: number;
}

/** 8 aircraft: A320neo x3 (180), A321neo x2 (222), B737-800 x2 (186), ATR 72 x1 (72). */
export const AIRCRAFT: AircraftSpec[] = [
  { aircraftCode: 'VT-SEA', model: 'A320neo', layoutColumns: 'ABC-DEF', totalRows: 30, businessRows: 2 },
  { aircraftCode: 'VT-SEB', model: 'A320neo', layoutColumns: 'ABC-DEF', totalRows: 30, businessRows: 2 },
  { aircraftCode: 'VT-SEC', model: 'A320neo', layoutColumns: 'ABC-DEF', totalRows: 30, businessRows: 2 },
  { aircraftCode: 'VT-SFA', model: 'A321neo', layoutColumns: 'ABC-DEF', totalRows: 37, businessRows: 2 },
  { aircraftCode: 'VT-SFB', model: 'A321neo', layoutColumns: 'ABC-DEF', totalRows: 37, businessRows: 2 },
  { aircraftCode: 'VT-SGA', model: 'B737-800', layoutColumns: 'ABC-DEF', totalRows: 31, businessRows: 2 },
  { aircraftCode: 'VT-SGB', model: 'B737-800', layoutColumns: 'ABC-DEF', totalRows: 31, businessRows: 2 },
  { aircraftCode: 'VT-SHA', model: 'ATR 72', layoutColumns: 'AC-DF', totalRows: 18, businessRows: 0 }
];

export const ATR_AIRCRAFT_CODE = 'VT-SHA';
export const JET_AIRCRAFT_CODES = AIRCRAFT.filter((a) => a.aircraftCode !== ATR_AIRCRAFT_CODE).map((a) => a.aircraftCode);

export interface RouteSpec {
  from: string;
  to: string;
  /** Block time in minutes for this city pair (each airline adds 0-10 minutes). */
  durationMinutes: number;
  /** Busy trunk routes get many daily departures; others a few. */
  trunk: boolean;
  /** Only these short routes may use the ATR 72. */
  short?: boolean;
}

type Pair = [a: string, b: string, minutes: number, kind?: 'trunk' | 'short' | 'trunk-short'];

/**
 * 36 city pairs (72 directed routes) connecting all 12 airports. Durations stay within 1h05m-3h.
 * Trunk routes: 6-8 departures a day across several airlines; the rest 2-3.
 */
const PAIRS: Pair[] = [
  ['BOM', 'DEL', 130, 'trunk'],
  ['BOM', 'BLR', 105, 'trunk'],
  ['BOM', 'HYD', 85, 'trunk'],
  ['BOM', 'MAA', 115, 'trunk'],
  ['BOM', 'CCU', 165, 'trunk'],
  ['BOM', 'GOI', 65, 'trunk-short'],
  ['BOM', 'AMD', 70, 'short'],
  ['BOM', 'COK', 115],
  ['BOM', 'JAI', 105],
  ['BOM', 'LKO', 125],
  ['BOM', 'PNQ', 65, 'short'],
  ['DEL', 'BLR', 170, 'trunk'],
  ['DEL', 'HYD', 135, 'trunk'],
  ['DEL', 'MAA', 170, 'trunk'],
  ['DEL', 'CCU', 135, 'trunk'],
  ['DEL', 'GOI', 160],
  ['DEL', 'AMD', 100],
  ['DEL', 'JAI', 65, 'short'],
  ['DEL', 'LKO', 70, 'short'],
  ['DEL', 'PNQ', 130],
  ['DEL', 'COK', 180],
  ['BLR', 'HYD', 75, 'trunk-short'],
  ['BLR', 'MAA', 65, 'trunk-short'],
  ['BLR', 'CCU', 155, 'trunk'],
  ['BLR', 'COK', 70, 'short'],
  ['BLR', 'GOI', 75],
  ['BLR', 'PNQ', 95],
  ['BLR', 'AMD', 130],
  ['BLR', 'JAI', 160],
  ['HYD', 'MAA', 80],
  ['HYD', 'CCU', 125],
  ['HYD', 'GOI', 80],
  ['HYD', 'PNQ', 80],
  ['MAA', 'CCU', 140],
  ['MAA', 'COK', 75, 'short'],
  ['CCU', 'LKO', 110]
];

export const ROUTES: RouteSpec[] = PAIRS.flatMap(([a, b, durationMinutes, kind]) => {
  const trunk = kind === 'trunk' || kind === 'trunk-short';
  const short = kind === 'short' || kind === 'trunk-short';
  const base = { durationMinutes, trunk, ...(short ? { short: true } : {}) };
  return [
    { from: a, to: b, ...base },
    { from: b, to: a, ...base }
  ];
});

export const DEMO_USERS = [1, 2, 3, 4, 5].map((n) => ({
  name: `Demo User ${n}`,
  email: `user${n}@example.com`,
  password: 'password123'
}));

/**
 * Extra dev-only accounts that only exist to make seat maps look lived-in: demo bookings rotate
 * across them so the per-user hourly hold quota (Section 6.1) does not cap the seeded share.
 */
export const DEMO_TRAVELLERS = Array.from({ length: 15 }, (_, i) => ({
  name: `Demo Traveller ${i + 1}`,
  email: `traveller${String(i + 1).padStart(2, '0')}@example.com`,
  password: 'password123'
}));

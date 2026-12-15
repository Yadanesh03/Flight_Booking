/**
 * Airlines of the demo catalog. All fictional: the 2-character code is the flight-number prefix
 * (e.g. `SF-104`), so the airline of any flight is derived from its number, with no extra column.
 */
export interface AirlineInfo {
  code: string;
  name: string;
  /** Full-service carriers price higher than low-cost ones in the seed. */
  tier: 'full' | 'low-cost' | 'regional';
  /** Brand colour for the logo badge in the UI. */
  color: string;
}

export const AIRLINES: readonly AirlineInfo[] = [
  { code: 'SF', name: 'Saffron Air', tier: 'full', color: '#ea580c' },
  { code: 'MN', name: 'Monsoon Airways', tier: 'full', color: '#0f766e' },
  { code: 'IJ', name: 'IndusJet', tier: 'low-cost', color: '#2563eb' },
  { code: 'PK', name: 'Peacock Air', tier: 'low-cost', color: '#7c3aed' },
  { code: 'BL', name: 'Blue Lotus', tier: 'low-cost', color: '#0284c7' },
  { code: 'DK', name: 'Deccan Skies', tier: 'regional', color: '#15803d' }
];

const BY_CODE = new Map(AIRLINES.map((airline) => [airline.code, airline]));

/** The airline of a flight number such as `SF-104`. Unknown prefixes get a neutral placeholder. */
export function airlineOf(flightNumber: string): AirlineInfo {
  const code = flightNumber.split('-')[0] ?? flightNumber;
  return BY_CODE.get(code) ?? { code, name: `Airline ${code}`, tier: 'full', color: '#475569' };
}

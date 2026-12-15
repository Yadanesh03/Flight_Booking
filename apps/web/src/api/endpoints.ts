import type {
  AdminFlightDto,
  AdminInventoryDto,
  AircraftDto,
  AirportDto,
  BookingDto,
  BookingListResponse,
  BookingListStatus,
  FlightDetailDto,
  FlightStatus,
  FlightSummaryDto,
  HoldsResponse,
  MeDto,
  SearchSort,
  SeatMapDto,
  SessionDto,
  SignupPendingDto,
  UserDto
} from '@flight/shared';
import { api, ApiError } from './client';

/** Query keys in one place so invalidation stays consistent. */
export const keys = {
  me: ['me'] as const,
  sessions: ['sessions'] as const,
  oauthProviders: ['oauthProviders'] as const,
  airports: ['airports'] as const,
  availability: (ids: number[]) => ['availability', ids.join(',')] as const,
  search: (from: string, to: string, date: string, sort: SearchSort) => ['search', from, to, date, sort] as const,
  flight: (flightId: number) => ['flight', flightId] as const,
  seatMap: (flightId: number) => ['seatMap', flightId] as const,
  holds: ['holds'] as const,
  bookings: (status: BookingListStatus) => ['bookings', status] as const,
  bookingsAll: ['bookings'] as const,
  booking: (ref: string) => ['booking', ref] as const,
  adminAircraft: ['admin', 'aircraft'] as const,
  adminFlights: (status: FlightStatus | 'ALL') => ['admin', 'flights', status] as const,
  adminFlightsAll: ['admin', 'flights'] as const,
  adminInventory: (flightId: number) => ['admin', 'inventory', flightId] as const
};

// --- auth -------------------------------------------------------------------

/** `null` when not logged in (401 is the expected answer here, not an error). */
export async function fetchMe(): Promise<MeDto | null> {
  try {
    return (await api<{ user: MeDto }>('/api/auth/me')).user;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export async function login(body: { email: string; password: string }): Promise<UserDto> {
  return (await api<{ user: UserDto }>('/api/auth/login', { method: 'POST', body })).user;
}

/**
 * Sign-up. Returns `{ user }` when the account was created and signed in, or a pending sign-up
 * (a code was emailed) when the server has email verification enabled.
 */
export function register(body: { name: string; email: string; password: string }): Promise<{ user: UserDto } | SignupPendingDto> {
  return api<{ user: UserDto } | SignupPendingDto>('/api/auth/register', { method: 'POST', body });
}

/** Step 2 of sign-up: creates the account and signs in. */
export async function verifySignup(body: { email: string; code: string }): Promise<UserDto> {
  return (await api<{ user: UserDto }>('/api/auth/register/verify', { method: 'POST', body })).user;
}

export function resendSignupCode(email: string): Promise<SignupPendingDto> {
  return api<SignupPendingDto>('/api/auth/register/resend', { method: 'POST', body: { email } });
}

export async function fetchOAuthProviders(): Promise<Array<'google' | 'github'>> {
  return (await api<{ providers: Array<'google' | 'github'> }>('/api/auth/oauth/providers')).providers;
}

/** Full-page navigation target that starts an OAuth sign-in (the API redirects to the provider). */
export function oauthStartUrl(provider: 'google' | 'github', next: string): string {
  return `/api/auth/oauth/${provider}/start?${new URLSearchParams({ next }).toString()}`;
}

export async function fetchSessions(): Promise<SessionDto[]> {
  return (await api<{ sessions: SessionDto[] }>('/api/auth/sessions')).sessions;
}

export async function revokeSession(id: string): Promise<void> {
  await api<undefined>(`/api/auth/sessions/${id}`, { method: 'DELETE' });
}

export async function revokeOtherSessions(): Promise<number> {
  return (await api<{ revoked: number }>('/api/auth/sessions/revoke-others', { method: 'POST' })).revoked;
}

export async function logout(): Promise<void> {
  await api<undefined>('/api/auth/logout', { method: 'POST' });
}

// --- catalog ----------------------------------------------------------------

export async function fetchAirports(): Promise<AirportDto[]> {
  return (await api<{ airports: AirportDto[] }>('/api/airports')).airports;
}

export async function searchFlights(params: {
  from: string;
  to: string;
  date: string;
  sort: SearchSort;
}): Promise<FlightSummaryDto[]> {
  const query = new URLSearchParams(params);
  return (await api<{ flights: FlightSummaryDto[] }>(`/api/flights?${query.toString()}`)).flights;
}

/** Unbooked seats per flight (for "N seats left"). */
export async function fetchAvailability(flightIds: number[]): Promise<Record<string, number>> {
  if (flightIds.length === 0) return {};
  const query = new URLSearchParams({ flightIds: flightIds.join(',') });
  return (await api<{ availability: Record<string, number> }>(`/api/availability?${query.toString()}`)).availability;
}

export async function fetchFlight(flightId: number): Promise<FlightDetailDto> {
  return (await api<{ flight: FlightDetailDto }>(`/api/flights/${flightId}`)).flight;
}

// --- seats, holds, bookings ---------------------------------------------------

export function fetchSeatMap(flightId: number): Promise<SeatMapDto> {
  return api<SeatMapDto>(`/api/flights/${flightId}/seats`);
}

export function putHolds(flightId: number, seatIds: number[]): Promise<HoldsResponse> {
  return api<HoldsResponse>(`/api/flights/${flightId}/holds`, { method: 'PUT', body: { seatIds } });
}

export async function releaseHolds(flightId: number): Promise<void> {
  await api<undefined>(`/api/flights/${flightId}/holds`, { method: 'DELETE' });
}

export function fetchHolds(): Promise<HoldsResponse> {
  return api<HoldsResponse>('/api/holds');
}

export function fetchBookings(status: BookingListStatus, cursor: number | undefined): Promise<BookingListResponse> {
  const query = new URLSearchParams({ status });
  if (cursor !== undefined) query.set('cursor', String(cursor));
  return api<BookingListResponse>(`/api/bookings?${query.toString()}`);
}

export function fetchBooking(ref: string): Promise<BookingDto> {
  return api<BookingDto>(`/api/bookings/${encodeURIComponent(ref)}`);
}

// --- admin ------------------------------------------------------------------

export interface AircraftInput {
  aircraftCode: string;
  model: string;
  layoutColumns: string;
  totalRows: number;
  businessRows: number;
}

export interface FlightInput {
  flightNumber: string;
  aircraftId: number;
  from: string;
  to: string;
  departureTime: string;
  arrivalTime: string;
  basePrice: string;
}

export async function fetchAdminAircraft(): Promise<AircraftDto[]> {
  return (await api<{ aircraft: AircraftDto[] }>('/api/admin/aircraft')).aircraft;
}

export async function createAircraft(body: AircraftInput): Promise<AircraftDto> {
  return (await api<{ aircraft: AircraftDto }>('/api/admin/aircraft', { method: 'POST', body })).aircraft;
}

export function fetchAdminFlights(
  status: FlightStatus | 'ALL',
  cursor: number | undefined
): Promise<{ items: AdminFlightDto[]; nextCursor: number | null }> {
  const query = new URLSearchParams();
  if (status !== 'ALL') query.set('status', status);
  if (cursor !== undefined) query.set('cursor', String(cursor));
  return api(`/api/admin/flights?${query.toString()}`);
}

export async function createFlight(body: FlightInput): Promise<AdminFlightDto> {
  return (await api<{ flight: AdminFlightDto }>('/api/admin/flights', { method: 'POST', body })).flight;
}

export async function patchFlight(id: number, body: Partial<FlightInput>): Promise<AdminFlightDto> {
  return (await api<{ flight: AdminFlightDto }>(`/api/admin/flights/${id}`, { method: 'PATCH', body })).flight;
}

export async function deleteFlight(id: number): Promise<void> {
  await api<undefined>(`/api/admin/flights/${id}`, { method: 'DELETE' });
}

export async function publishFlight(id: number): Promise<AdminFlightDto> {
  return (await api<{ flight: AdminFlightDto }>(`/api/admin/flights/${id}/publish`, { method: 'POST' })).flight;
}

export async function cancelFlight(id: number): Promise<AdminFlightDto> {
  return (await api<{ flight: AdminFlightDto }>(`/api/admin/flights/${id}/cancel`, { method: 'POST' })).flight;
}

export function fetchAdminInventory(flightId: number): Promise<AdminInventoryDto> {
  return api<AdminInventoryDto>(`/api/admin/inventory/flights/${flightId}`);
}

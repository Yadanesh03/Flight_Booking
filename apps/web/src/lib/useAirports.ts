import type { AirportDto } from '@flight/shared';
import { useQuery } from '@tanstack/react-query';
import { fetchAirports, keys } from '../api/endpoints';

export function useAirports(): AirportDto[] | undefined {
  return useQuery({ queryKey: keys.airports, queryFn: fetchAirports, staleTime: 60 * 60_000 }).data;
}

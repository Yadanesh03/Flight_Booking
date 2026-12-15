import type { MeDto } from '@flight/shared';
import { useQuery } from '@tanstack/react-query';
import { fetchMe, keys } from '../api/endpoints';

export function useMe(): { user: MeDto | null; isLoading: boolean } {
  const query = useQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 5 * 60_000 });
  return { user: query.data ?? null, isLoading: query.isPending };
}

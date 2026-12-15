/** Recent searches, remembered per browser (a convenience only; storage may be unavailable). */
export interface RecentSearch {
  from: string;
  to: string;
  date: string;
  pax: number;
}

const KEY = 'recent-searches';
const MAX = 5;

export function loadRecentSearches(): RecentSearch[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return [];
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is RecentSearch =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as RecentSearch).from === 'string' &&
        typeof (item as RecentSearch).to === 'string' &&
        typeof (item as RecentSearch).date === 'string' &&
        typeof (item as RecentSearch).pax === 'number'
    );
  } catch {
    return [];
  }
}

export function saveRecentSearch(search: RecentSearch): void {
  try {
    const rest = loadRecentSearches().filter((s) => !(s.from === search.from && s.to === search.to && s.date === search.date));
    localStorage.setItem(KEY, JSON.stringify([search, ...rest].slice(0, MAX)));
  } catch {
    // Storage unavailable (private mode, blocked): recent searches are just not remembered.
  }
}

export function clearRecentSearches(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignore
  }
}

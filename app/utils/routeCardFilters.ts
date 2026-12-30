import type { TerrainCategory } from '../../shared/types/catalog'
import type { RouteCardData } from '#shared/utils/routeCards'
import { hasBeenRun, type EventRace } from '#shared/utils/events'
import { matchesSearch } from './homeSearch'

/** The top of the homepage's distance slider, in km: a range ending here is open above. */
export const ROUTE_DISTANCE_MAX_KM = 120
/** The top of the homepage's elevation slider, in m: a range ending here is open above. */
export const ROUTE_ELEVATION_MAX_M = 2000

/**
 * How many cards the homepage shows before its "Show more" button, and how
 * many each press adds. The first page is the only one in the server's HTML,
 * which is why every route also has a World page to be linked from (#58).
 */
export const ROUTE_LIST_PAGE_SIZE = 24

/**
 * What the filters read of a route: the card's own fields, so the Standings
 * pages cut their routes by exactly the rules the homepage cuts its grid by.
 */
export type FilterableRoute = Pick<RouteCardData, 'name' | 'worldName' | 'world' | 'gravel' | 'cobble' | 'distance' | 'elevation' | 'terrain'>

/** The homepage's route filters, as its controls hold them. */
export interface RouteCardFilters {
  /** What the rider typed, as typed. */
  search: string
  world?: string
  surface?: 'gravel' | 'cobble'
  distance: readonly [number, number]
  elevation: readonly [number, number]
  /** Any of these; none chosen is every terrain. */
  terrain: readonly TerrainCategory[]
}

export const NO_ROUTE_FILTERS: RouteCardFilters = {
  search: '',
  distance: [0, ROUTE_DISTANCE_MAX_KM],
  elevation: [0, ROUTE_ELEVATION_MAX_M],
  terrain: []
}

const withinRange = (value: number, [low, high]: readonly [number, number], max: number) =>
  (low <= 0 || value >= low) && (high >= max || value <= high)

/**
 * The cards the homepage's filters leave, in the order given (#262). The
 * homepage holds every route's card from its prerendered payload and filters
 * them here, so a filter change makes no request. The rules are the ones
 * `/api/routes` has always applied to the same controls - a slider at its
 * end leaves that side open - except the search, which matches the way the
 * homepage search's dropdown does (`matchesSearch`, #331): accents,
 * punctuation and the world's name included.
 */
export function filterRouteCards<T extends FilterableRoute>(cards: readonly T[], filters: RouteCardFilters): T[] {
  return cards.filter(card =>
    matchesSearch(card, filters.search)
    && (!filters.world || card.world === filters.world)
    && (!filters.surface || card[filters.surface])
    && withinRange(card.distance, filters.distance, ROUTE_DISTANCE_MAX_KM)
    && withinRange(card.elevation, filters.elevation, ROUTE_ELEVATION_MAX_M)
    && (!filters.terrain.length || filters.terrain.includes(card.terrain)))
}

/** The homepage's sort orders, in the order its control lists them. */
export const ROUTE_SORTS = ['upcoming', 'name', 'shortest', 'longest', 'least-climbing', 'most-climbing'] as const
export type RouteSort = typeof ROUTE_SORTS[number]

/** Route slug -> ISO start day of the earliest race on it that has not been run on `today`; every Category group counts. */
export function upcomingRouteDays(races: readonly { race: Pick<EventRace, 'date' | 'endDate' | 'categories'> }[], today: string): Map<string, string> {
  const days = new Map<string, string>()
  for (const { race } of races) {
    if (hasBeenRun(race, today)) continue
    for (const { routeSlug } of race.categories) {
      if (!routeSlug) continue
      const earliest = days.get(routeSlug)
      if (!earliest || race.date < earliest) days.set(routeSlug, race.date)
    }
  }
  return days
}

// The locale is pinned: the homepage is prerendered, and a browser collating
// in its own locale could order the names differently from the served HTML (a
// hydration mismatch).
const collator = new Intl.Collator('en')

/** A-Z, with the names that start with a digit after Z: otherwise "1 x 3 min Lightning Lap" and its like open the list. */
function byName(a: { name: string }, b: { name: string }): number {
  return Number(/^\d/.test(a.name)) - Number(/^\d/.test(b.name)) || collator.compare(a.name, b.name)
}

/** The cards in the chosen order, as a new array. Ties are A-Z. */
export function sortRouteCards<T extends Pick<RouteCardData, 'slug' | 'name' | 'distance' | 'elevation'>>(cards: readonly T[], sort: RouteSort, upcoming: ReadonlyMap<string, string>): T[] {
  // A route no race is coming up on sorts after every real day.
  const day = (card: T) => upcoming.get(card.slug) ?? '9999-12-31'
  const orders: Record<RouteSort, (a: T, b: T) => number> = {
    'upcoming': (a, b) => day(a).localeCompare(day(b)),
    'name': () => 0,
    'shortest': (a, b) => a.distance - b.distance,
    'longest': (a, b) => b.distance - a.distance,
    'least-climbing': (a, b) => a.elevation - b.elevation,
    'most-climbing': (a, b) => b.elevation - a.elevation
  }
  return [...cards].sort((a, b) => orders[sort](a, b) || byName(a, b))
}

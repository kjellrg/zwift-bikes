import type { BikeCategory } from '../../shared/types/catalog'
import { DEFAULT_PREFERENCES, type BriefingVisibility } from '../utils/storedSettings'
import { useStoredSection } from './useStoredSettings'

/**
 * Small general-purpose UI preferences that should persist across visits
 * (as opposed to `useGarage`/`useRiderProfile`, which track "who you are"
 * data). Persisted to localStorage only.
 *
 * The seeds come from `DEFAULT_PREFERENCES` (`storedSettings.ts`), not from
 * literals here: what shapes a Ranking must be what the markdown twin of a
 * prerendered page ranks for on the server, or one page has two rankings.
 */
export function usePreferences() {
  const verifiedOnly = useState<boolean>('pref-verified-only', () => DEFAULT_PREFERENCES.verifiedOnly)
  const myBikesOnly = useState<boolean>('pref-my-bikes-only', () => DEFAULT_PREFERENCES.myBikesOnly)
  /**
   * Which bike category the route/segment pages rank by. Defaults to
   * `standard`, NOT `all`: TT frames win outright on most routes but are
   * restricted in a large share of organised events, so an all-categories
   * default answers a question most riders can't act on - and, because the
   * TT answer barely varies between routes, it also made ~150 route pages
   * give near-identical advice. The decision that actually depends on the
   * route (aero vs. lightweight, wheel class on rough surfaces) lives inside
   * `standard`. The genuinely fastest combo is never hidden: when it falls
   * outside this filter the pages surface it via the endpoints'
   * `fastestOverall` field.
   *
   * This default is also what web crawlers see. There is no localStorage at
   * render time, so a server-rendered pass always uses this initial value -
   * which is exactly why it must stay identical to the value a fresh client
   * ends up with after reading an empty storage. If the two ever diverge,
   * hydration flips the visible content and the rendered DOM stops matching
   * the prerendered HTML.
   */
  const bikeCategory = useState<BikeCategory | 'all'>('pref-bike-category', () => DEFAULT_PREFERENCES.bikeCategory)
  /**
   * The rider's own choice, as last read or set through `setBikeCategory`.
   * `bikeCategory` itself can hold a value a link supplied for the visit
   * (`showLinkedCategory`), which must never be stored (issue #198), so only
   * this copy is the rider's.
   * Seeded from the ref so the default above stays the one place it is
   * written: a copy that drifted from it would report a link on every
   * fresh visit.
   */
  const storedBikeCategory = useState<BikeCategory | 'all'>('pref-bike-category-stored', () => bikeCategory.value)
  /**
   * Set while a link's category is on screen, even one that equals the rider's
   * own, where `categoryFromLink` is false: reading storage again must not
   * move it.
   */
  const categorySetByLink = useState<boolean>('pref-bike-category-set-by-link', () => false)
  /** Whether the page shows a category a link supplied rather than the rider's own. */
  const categoryFromLink = computed(() => bikeCategory.value !== storedBikeCategory.value)
  /** The rider's own category, for a control that edits the default rather than the visit - the profile page's select. */
  const savedBikeCategory = computed(() => storedBikeCategory.value)
  /**
   * Whether the race calendar shows outside the events section: the
   * homepage's "Next race" card, the homepage's default order (routes in
   * upcoming races first) and the route pages' "Featured in upcoming races"
   * row. Defaults to on - the events pages themselves are always reachable
   * from the nav regardless. Same SSR rule as `bikeCategory` above: the
   * default is what a crawler and a fresh visitor both see, so the served
   * homepage is in the upcoming-first order, while the two teasers only ever
   * appear post-mount.
   */
  const showUpcomingRaces = useState<boolean>('pref-show-upcoming-races', () => DEFAULT_PREFERENCES.showUpcomingRaces)
  /**
   * Whether the three purchasable Halo bikes (`PURCHASABLE_HALO_FRAMES` in
   * `classifyBikeFrame.ts`) appear in rankings. Defaults to off: each one
   * takes three fully upgraded frames of one brand plus ~20M Drops, so for
   * almost every rider they answer "what should I ride" with a bike they
   * can't select - the same reasoning as `bikeCategory`'s `standard` default.
   * And as there, nothing is silently hidden: a Halo bike that would win
   * still surfaces through the endpoints' `fastestOverall` disclosure, and
   * the filter is bypassed server-side for owned Halo frames and for
   * directed searches.
   *
   * Same SSR rule as `bikeCategory` above. This default deliberately
   * diverges from the ENDPOINTS' own default (absent `includeHalo` means
   * include, so the MCP tools and existing API consumers keep today's
   * behavior); the pages always send the param explicitly, so the two
   * defaults never meet.
   */
  const includeHaloBikes = useState<boolean>('pref-include-halo-bikes', () => DEFAULT_PREFERENCES.includeHaloBikes)
  /**
   * Whether the Ranking table shows every column - the drag-area and mass
   * deltas, the wheel type and the data source - in a horizontally scrolling
   * container, rather than the default few. Off by default, and optional in
   * the stored record: a record written before it existed parses exactly as
   * it did (absent means off), and one written with it is ignored field by
   * field by a site that predates it.
   */
  const allColumns = useState<boolean>('pref-all-columns', () => DEFAULT_PREFERENCES.allColumns)
  /**
   * Where briefings show. A display choice only: it reaches no ranking
   * request, and no link can set it. Holds the default until storage is read.
   */
  const showBriefings = useState<BriefingVisibility>('pref-show-briefings', () => DEFAULT_PREFERENCES.showBriefings)
  const { save } = useStoredSection('preferences', (stored) => {
    verifiedOnly.value = stored.verifiedOnly
    myBikesOnly.value = stored.myBikesOnly
    if (!categorySetByLink.value) bikeCategory.value = stored.bikeCategory
    storedBikeCategory.value = stored.bikeCategory
    showUpcomingRaces.value = stored.showUpcomingRaces
    includeHaloBikes.value = stored.includeHaloBikes
    allColumns.value = stored.allColumns
    showBriefings.value = stored.showBriefings
  })

  function setVerifiedOnly(value: boolean) {
    verifiedOnly.value = value
    save({ verifiedOnly: value })
  }

  function setMyBikesOnly(value: boolean) {
    myBikesOnly.value = value
    save({ myBikesOnly: value })
  }

  // No equality guard needed before assigning (unlike `useGarage`,
  // which guards because its object refs hand watchers a fresh reference
  // on every read): this is a primitive, and Vue skips watchers on an
  // `Object.is`-equal assignment. That's what keeps a fresh visitor - and a
  // crawler - from firing a redundant recommend refetch right after
  // hydration. Don't mirror this into a second page-local ref.
  function setBikeCategory(value: BikeCategory | 'all') {
    categorySetByLink.value = false
    bikeCategory.value = value
    storedBikeCategory.value = value
    save({ bikeCategory: value })
  }

  /**
   * Drops a link's category in favour of the rider's own. Nothing to
   * save: the stored copy is what comes back, so storage already holds
   * it. The assignment moves the ref only when a link changed it, and a
   * moved ref is what refetches the ranking.
   */
  function restoreBikeCategory() {
    categorySetByLink.value = false
    bikeCategory.value = storedBikeCategory.value
  }

  /** Shows a link's category for the visit, without making it the rider's. */
  function showLinkedCategory(value: BikeCategory | 'all') {
    categorySetByLink.value = true
    bikeCategory.value = value
  }

  function setShowUpcomingRaces(value: boolean) {
    showUpcomingRaces.value = value
    save({ showUpcomingRaces: value })
  }

  function setIncludeHaloBikes(value: boolean) {
    includeHaloBikes.value = value
    save({ includeHaloBikes: value })
  }

  function setAllColumns(value: boolean) {
    allColumns.value = value
    save({ allColumns: value })
  }

  function setShowBriefings(value: BriefingVisibility) {
    showBriefings.value = value
    save({ showBriefings: value })
  }

  return { verifiedOnly, myBikesOnly, bikeCategory, categoryFromLink, savedBikeCategory, showUpcomingRaces, includeHaloBikes, allColumns, showBriefings, setVerifiedOnly, setMyBikesOnly, setBikeCategory, restoreBikeCategory, showLinkedCategory, setShowUpcomingRaces, setIncludeHaloBikes, setAllColumns, setShowBriefings }
}

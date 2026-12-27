import type { Ref } from 'vue'
import type { RaceFormat } from '../../shared/utils/events'
import type { DraftMode } from '../../shared/utils/physics/draft'
import { draftingAllowed, formatDraftMode } from '#shared/utils/events'
import { LEAD_IN_LINK_KEY, rideDraftMode, rideRulesForFormat } from '#shared/utils/recommendQuery'
import { sharedViewFromQuery, sharedViewQueryPatch, type DraftChoice, type SharedViewSelectionBounds, type SharedViewState } from '../utils/sharedView'

/**
 * What a page ranks by beyond the Ride's identity, where it has such a thing:
 * the lap count on a route, the Category group on a race, the Race format a
 * segment is ridden under. One page has at most one, beside which a route page
 * has the Lead-in switch (`SharedViewLeadIn`) and a page told a Race format its
 * draft (`SharedViewRaceDraft`).
 */
export type SharedViewSelection<Value extends string = string>
  = | {
    /** The query key it rides under: `?laps=3`, `?group=1`. */
    key: 'laps' | 'group'
    value: Ref<number>
    /** The lowest selectable value, and the hard default: one lap, or the first category group. */
    min: number
    /**
     * The ceiling, read when the link is applied (at mount) rather than
     * snapshotted at setup, so the page can call this anywhere in its setup -
     * before or after the fetch the ceiling comes from.
     */
    max: () => number
  }
  | {
    /** `?rules=points` - see **Race format** in `CONTEXT.md`. */
    key: 'rules'
    /** `undefined` is the hard default here: the page is ridden as no race at all. */
    value: Ref<Value | undefined>
    /** Every format the control offers, so a link carrying anything else is dropped. */
    values: readonly Value[]
  }

/**
 * A route page's Lead-in switch, the page's own selection beside its laps:
 * `?leadin=off` when it is left out. `offered` is asked when the link is
 * applied, at mount: a route with no lead-in has nothing to leave out, so
 * the link's value is quietly ignored there.
 */
export interface SharedViewLeadIn {
  value: Ref<boolean>
  offered: () => boolean
}

/**
 * The draft of a page that can be told a Race format. While there is a format
 * the draft is the page's own selection: `?draft=` sets `choice`, and the
 * rider's draft mode - with whatever a link on an earlier page put in it - is
 * neither read nor written. Without one the page's draft is the rider's, as on
 * a route page.
 */
export interface SharedViewRaceDraft {
  format: () => RaceFormat | undefined
  /** What replaces the format's draft, whose `mode` is the Ride's `draftMode`; undefined while nothing does. */
  choice: Ref<DraftChoice | undefined>
}

export interface SharedViewOptions {
  /** On a route page: see `SharedViewLeadIn`. */
  leadIn?: SharedViewLeadIn
  /**
   * A page whose Ride has an Assigned bike: a link's `bike` and `category`
   * could change nothing there, so they are neither applied nor kept in the
   * URL, and the page never writes them.
   */
  filtersLocked?: boolean
  /** On a page that can be told a Race format: see `SharedViewRaceDraft`. */
  raceDraft?: SharedViewRaceDraft
}

/** How a selection reads out of a link: its ceiling is asked for here, at mount, not at setup. */
function selectionBounds<Value extends string>(selection: SharedViewSelection<Value>): SharedViewSelectionBounds {
  return selection.key === 'rules'
    ? { key: selection.key, values: selection.values }
    : { key: selection.key, min: selection.min, max: selection.max() }
}

/**
 * How a selection writes back into one. Read off the ref rather than taken
 * from the watcher's tuple, which flattens both shapes into one type and
 * would need a cast back out of it; the watcher still names the ref as a
 * source, so this runs on exactly the changes it used to.
 */
function selectionState<Value extends string>(selection: SharedViewSelection<Value>): SharedViewState['selection'] {
  return selection.key === 'rules'
    ? { key: selection.key, value: selection.value.value }
    : { key: selection.key, value: selection.value.value, min: selection.min }
}

/**
 * Carries a ranking page's shared view (see `CONTEXT.md`) in the URL:
 * `?laps=3&leadin=off&bike=tarmac&category=tt&draft=ttt`, or `?group=1&...` on a race.
 * The rules are in `app/utils/sharedView.ts`; this is the Nuxt side of them,
 * and it follows
 * `useUrlState`'s two rules, plus one carry of its own (below the read):
 * a value a link supplied on the previous ranking page is written into this
 * page's URL on mount when the URL lacks it, so the view lasts the visit.
 *
 * - **Read once, after mount.** By then the child controls' own `onMounted`
 *   has loaded the rider's stored preferences, so a value in the link wins
 *   over the stored one for this visit. Assigned to the state refs directly
 *   rather than through the setters on purpose: a link someone sent must
 *   not overwrite the rider's saved category or draft mode. The composables
 *   keep that promise on their side too - they persist a stored copy of
 *   those two fields, never the ref, so an unrelated setter during the
 *   visit cannot store the link's value (issue #198), and they read storage
 *   only once, so a control mounting later cannot reassign the ref from it.
 *   `categoryFromLink` / `draftModeFromLink` report the divergence, and
 *   `restoreBikeCategory` / `restoreDraftMode` end it. Everything is
 *   assigned in one tick, so the view costs one request.
 * - **Write from state, never from the query.** A watcher on the committed
 *   refs - the settled search term, not the keystrokes - replaces the query
 *   with what `sharedViewQueryPatch` says is worth carrying.
 *
 * Reads `bikeCategory` and `draftMode` from their composables itself, the
 * way `useRecommendRequest` reaches the same stored state; the search refs
 * and the selection come from the page because they are the page's own, not
 * stored.
 * Called after `useRecommendRequest`, so its `onMounted` runs after the
 * request's own `load()` calls.
 */
export function useSharedView<Value extends string = string>(
  request: Pick<ReturnType<typeof useRecommendRequest>, 'bikeSearch' | 'bikeSearchDebounced'>,
  selection?: SharedViewSelection<Value>,
  { leadIn, filtersLocked = false, raceDraft }: SharedViewOptions = {}
) {
  const { param, replaceQuery } = useUrlState(useRoute(), useRouter())
  const { bikeCategory, categoryFromLink } = usePreferences()
  const { draftMode, draftModeFromLink } = useRiderProfile()

  /** The draft the page ranks in: the page's own under a format, the rider's without one. */
  function liveDraft(): DraftMode {
    return rideDraftMode(draftMode.value, { ...rideRulesForFormat(raceDraft?.format()), draftMode: raceDraft?.choice.value?.mode })
  }

  onMounted(() => {
    const view = sharedViewFromQuery(param, selection && selectionBounds(selection), leadIn?.offered())
    // `sharedViewFromQuery` returns the shape the bounds it was handed ask for
    // - a clamped number for `laps`/`group`, one of `values` for `rules` -
    // which the single `SharedView` type cannot express, so each branch says
    // which it got rather than re-checking what is already checked.
    if (view.selection !== undefined && selection) {
      if (selection.key === 'rules') selection.value.value = view.selection as Value
      else selection.value.value = view.selection as number
    }
    if (view.includeLeadIn !== undefined && leadIn) leadIn.value.value = view.includeLeadIn
    if (view.bike !== undefined && !filtersLocked) {
      // Both refs, not just the box: the debounce exists to hold keystrokes
      // back, and a link's term is already settled. Seeding only `bikeSearch`
      // fetched the category and draft mode at once and the search 300 ms
      // later - two requests for one view. The debounce timer still fires
      // and finds the same value, which moves nothing.
      request.bikeSearch.value = view.bike
      request.bikeSearchDebounced.value = view.bike
    }
    if (view.category !== undefined && !filtersLocked) bikeCategory.value = view.category
    // Asked after the selection above, which on a segment page is the format.
    const format = raceDraft?.format()
    if (view.draft !== undefined) {
      if (!format || !raceDraft) draftMode.value = view.draft
      else if (draftingAllowed(format) && view.draft !== formatDraftMode(format)) raceDraft.choice.value = { mode: view.draft, fromLink: true }
    }

    // A link's value follows the rider to the next ranking page (see
    // **Shared view** in `CONTEXT.md`): the refs still hold it, but a
    // client-side navigation arrives with a clean query and the watcher
    // below only writes when a ref moves. So an override that is active and
    // missing from the URL is written now, and a reload of this page
    // reproduces it. Only link overrides: a stored non-default preference is
    // not written on load, as before - the rider's own choice keeps a clean
    // URL until a control moves. (A link carrying the hard default, say
    // `?category=standard` to a rider who stores `tt`, is carried here but
    // dropped by the next write, which cannot tell it from "nothing to
    // carry" - a link nobody can produce through the controls.)
    const carry: Record<string, string | undefined> = {}
    if (filtersLocked) {
      if (param('bike') !== undefined) carry.bike = undefined
      if (param('category') !== undefined) carry.category = undefined
    } else if (categoryFromLink.value && param('category') === undefined) {
      carry.category = bikeCategory.value
    }
    // Under a format the URL says what the page made of the link's draft: one
    // the race has no use for (a Race of Truth has none, a race's own needs no
    // key) comes out, and a link's draft from an earlier page is not carried.
    if (format) {
      const chosen = raceDraft?.choice.value?.mode
      if (param('draft') !== chosen) carry.draft = chosen
    } else if (draftModeFromLink.value && param('draft') === undefined) {
      carry.draft = draftMode.value
    }
    // A `leadin` the page ignored - on a route with no lead-in, or any word
    // but `off` - comes out, so the URL says only what the page shows.
    if (leadIn && view.includeLeadIn === undefined && param(LEAD_IN_LINK_KEY) !== undefined) carry[LEAD_IN_LINK_KEY] = undefined
    if (Object.keys(carry).length) replaceQuery(carry)
  })

  watch(
    [() => selection?.value.value, () => leadIn?.value.value, request.bikeSearchDebounced, bikeCategory, liveDraft],
    ([, , bike, category, draft]) => {
      const patch = sharedViewQueryPatch({
        selection: selection && selectionState(selection),
        includeLeadIn: leadIn?.value.value,
        bike,
        category,
        draft,
        raceFormat: raceDraft?.format()
      })
      if (filtersLocked) {
        patch.bike = undefined
        patch.category = undefined
      }
      replaceQuery(patch)
    }
  )
}

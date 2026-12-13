/**
 * Open/closed state for the about, garage, profile and report Overlays
 * (see `CONTEXT.md`), plus the click handlers that open them - and, since
 * #239, the mobile menu's state and the one close path that dismisses
 * whichever of them is up, which is what the back gesture and a dismissing
 * swipe both call.
 *
 * `useState` rather than Nuxt UI's `useOverlay()`: the openers live in
 * deeply nested components (the header, `RideEquipmentFilters`,
 * `RideRiderSummary`) while the overlays themselves are mounted once in
 * `app.vue` with `v-model:open`, exactly like `AboutModal`. A shared piece
 * of global state is what lets those two ends meet without prop drilling,
 * and it matches the idiom the rest of the app's composables already use.
 *
 * The handlers carry the same modifier-key guard as `app.vue`'s About
 * opener: every call site keeps a real `href="/garage"` / `href="/profile"`
 * (both are still real routes), so cmd/ctrl/shift/alt-click and middle-click
 * open the page for real, while a plain left click shows the overlay instead
 * of navigating away. Plain `<a>` elements rather than `ULink`/`NuxtLink` at
 * those call sites: vue-router's own click handler would run before this
 * one, so `.prevent` on a NuxtLink wouldn't reliably stop the navigation.
 */
import type { ReportKind } from '../utils/report'
import type { ComboScore } from '../../shared/types/catalog'
import type { EquipmentDrawerRecord } from '../utils/equipmentDrawer'
import type { StandingsBikeRecord, StandingsWinsRecord } from '../utils/standings'

/**
 * Takes over a plain left click on an Overlay link and reports whether it
 * did. A modifier-click (cmd/ctrl/shift/alt) is left alone, so the link's
 * real `href` opens the page as the rider asked - see the note above.
 */
function claimsPlainClick(event: MouseEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  event.preventDefault()
  return true
}

/** What a contextual "something look wrong here?" link prefills the report form with. */
export interface ReportSeed {
  kind: ReportKind
  /** Which frame, wheelset or route the link was next to. */
  item?: string
  /**
   * The APPLIED Ride the ranking above the link was computed for, already
   * worded by `formatRideLine`. The report's auto-context can read the page
   * URL and the stored filters on its own, but not the laps, power, draft
   * rule or TT rule a page fixed for one ranking - only the page knows those.
   */
  ride?: string
}

export function useOverlays() {
  // The Ranking on screen, which the drawer is opened under. `app.vue` mounts
  // the drawer once, far from any ranking page, so this is read rather than
  // passed - see `useAppliedRankingSlot`.
  const appliedRanking = useAppliedRankingSlot()
  // About started out as a plain `ref` in `app.vue`, which was fine while the
  // header was its only opener. `AboutContent` now links to the report form,
  // and a link inside an overlay has to be able to close the overlay it's in - the
  // same reason Garage and Profile live here rather than in `app.vue`.
  const isAboutOpen = useState<boolean>('overlay-about-open', () => false)
  const isGarageOpen = useState<boolean>('overlay-garage-open', () => false)
  const isProfileOpen = useState<boolean>('overlay-profile-open', () => false)
  const isReportOpen = useState<boolean>('overlay-report-open', () => false)
  const reportSeed = useState<ReportSeed | undefined>('overlay-report-seed', () => undefined)
  // The drawer is opened from a button, not a link, so no modifier-key guard:
  // there is no page to open in a new tab.
  const isBikeDetailOpen = useState<boolean>('overlay-bike-detail-open', () => false)
  // The Equipment drawer's record: the setup it was opened with and the ride
  // facts it was opened under - see `EquipmentDrawerRecord`. It is re-taken
  // from the Applied Ranking on screen for as long as that ranking contains
  // its bike, which `BikeDetailSlideover` does; nothing pushes at it.
  const bikeDetail = useState<EquipmentDrawerRecord | undefined>('overlay-bike-detail', () => undefined)
  // The Standings' Fastest on Overlay: also opened from a button, over a page
  // that has no ranking for it to read, so its record is whole at opening.
  const isStandingsWinsOpen = useState<boolean>('overlay-standings-wins-open', () => false)
  const standingsWins = useState<StandingsWinsRecord | undefined>('overlay-standings-wins', () => undefined)
  // The Bikes standings' bike Overlay, opened the same way from a row's name.
  const isStandingsBikeOpen = useState<boolean>('overlay-standings-bike-open', () => false)
  const standingsBike = useState<StandingsBikeRecord | undefined>('overlay-standings-bike', () => undefined)
  // The settings import confirmation, opened by a `#import=` link (see
  // `plugins/settings-import-link.client.ts`). Like the Standings Overlays,
  // its record - the code - is whole at opening.
  const isSettingsImportOpen = useState<boolean>('overlay-settings-import-open', () => false)
  const settingsImportCode = useState<string | undefined>('overlay-settings-import-code', () => undefined)
  // True while the open overlay was opened from the mobile menu, which is
  // gone by the time the overlay closes - `app.vue` then sends focus to the
  // menu toggle instead of letting Reka return it to a detached entry. Set
  // by `app.vue`'s menu openers and reset when the overlay chain closes;
  // cleared here too by every opener that is not the menu, because those
  // openers are still on the page and Reka's own return is right.
  const returnsFocusToMenuToggle = useState<boolean>('overlay-returns-to-menu-toggle', () => false)
  // The mobile menu. Not an Overlay - it is navigation, not content - but it
  // follows the same dismissal rule (#239), so its state lives here beside
  // the Overlays' rather than in `app.vue`, where the history mechanism
  // could not see it. `UHeader`'s toggle still owns flipping it.
  const isMenuOpen = useState<boolean>('overlay-menu-open', () => false)
  // True for the one tick a chain spends with nothing mounted, while an
  // Overlay hands over to another (`openReportFromAbout`). The gap is a swap,
  // not a close: without this the history mechanism would read it as the
  // chain ending, drop the chain's entry and push a second one for the
  // Overlay arriving, leaving the rider two back presses from the page.
  const isSwappingOverlays = useState<boolean>('overlay-swapping', () => false)

  /**
   * Whether anything a back gesture should dismiss is on screen: any of the
   * eight Overlays, the mobile menu, or a hand-over between two of them
   * mid-flight. One value, deliberately - the history entry (#239) belongs to
   * the chain rather than to whichever Overlay is mounted right now, so a menu
   * that opens an Overlay, or an About that becomes a Report, is one entry and
   * one back press.
   */
  const isOverlayVisible = computed(() => isAboutOpen.value
    || isGarageOpen.value
    || isProfileOpen.value
    || isReportOpen.value
    || isBikeDetailOpen.value
    || isStandingsWinsOpen.value
    || isStandingsBikeOpen.value
    || isSettingsImportOpen.value
    || isMenuOpen.value
    || isSwappingOverlays.value)

  /**
   * Closes the whole chain - what the back gesture and a dismissing swipe
   * both do (#239). It closes everything rather than the one Overlay that is
   * up because neither gesture knows which one that is, and only one is ever
   * open anyway (see `CONTEXT.md`); calling it with nothing open is a no-op.
   */
  function closeOverlays() {
    isAboutOpen.value = false
    isGarageOpen.value = false
    isProfileOpen.value = false
    isReportOpen.value = false
    isBikeDetailOpen.value = false
    isStandingsWinsOpen.value = false
    isStandingsBikeOpen.value = false
    isSettingsImportOpen.value = false
    isMenuOpen.value = false
    isSwappingOverlays.value = false
  }

  /**
   * Opens the drawer on one ranked setup. The combo alone is what a row
   * knows about the drawer: everything else the drawer needs is the Applied
   * Ranking that row belongs to, which is on screen and reads itself.
   */
  function openBikeDetail(combo: ComboScore) {
    bikeDetail.value = openedEquipmentDrawerRecord(combo, appliedRanking.value)
    isBikeDetailOpen.value = true
  }

  /** Opens the Fastest on Overlay on the routes one Standings row is fastest on. */
  function openStandingsWins(record: StandingsWinsRecord) {
    standingsWins.value = record
    isStandingsWinsOpen.value = true
  }

  /** Opens the bike Overlay on one bike's place in the Standings on screen. */
  function openStandingsBike(record: StandingsBikeRecord) {
    standingsBike.value = record
    isStandingsBikeOpen.value = true
  }

  /**
   * Opens the import confirmation for a settings link. Unlike every other
   * opener, a link can arrive while another Overlay is up - pasted into the
   * address bar of the page already open - so whatever is up hands over to
   * it, as About does to Report in `openReportFromAbout`: closed first so
   * only one is ever mounted, with `isSwappingOverlays` keeping the chain's
   * one history entry (#239). A second link while this one is up just
   * replaces the code it shows.
   */
  function openSettingsImport(code: string) {
    settingsImportCode.value = code
    returnsFocusToMenuToggle.value = false
    if (!isOverlayVisible.value || isSettingsImportOpen.value) {
      isSettingsImportOpen.value = true
      return
    }
    handOverOverlay(() => {
      isSettingsImportOpen.value = true
    })
  }

  function openAbout(event: MouseEvent) {
    if (!claimsPlainClick(event)) return
    returnsFocusToMenuToggle.value = false
    isAboutOpen.value = true
  }

  function openGarage(event: MouseEvent) {
    if (!claimsPlainClick(event)) return
    returnsFocusToMenuToggle.value = false
    isGarageOpen.value = true
  }

  function openProfile(event: MouseEvent) {
    if (!claimsPlainClick(event)) return
    returnsFocusToMenuToggle.value = false
    isProfileOpen.value = true
  }

  /**
   * `seed` is what separates the footer's generic "Report an issue" from a
   * result card's "this number looks wrong" - the latter arrives with the
   * bike already named. Cleared on a seedless open so a previous contextual
   * report can't bleed into an unrelated one.
   */
  function openReport(event: MouseEvent, seed?: ReportSeed) {
    if (!claimsPlainClick(event)) return
    returnsFocusToMenuToggle.value = false
    reportSeed.value = seed
    isReportOpen.value = true
  }

  /**
   * Hands the chain from the Overlay that is up to the one `open` shows - an
   * Overlay that opens another closes first.
   *
   * Opening is deferred to `nextTick` rather than done in the same tick, so
   * only one overlay is ever mounted at a time - two overlapping ones fight
   * over focus trapping and the body scroll lock, and whichever unmounts
   * second can leave the page unscrollable.
   *
   * `isSwappingOverlays` holds the chain open across that tick, so the swap
   * keeps the one history entry the first Overlay pushed instead of closing
   * it and pushing a second (#239).
   */
  function handOverOverlay(open: () => void) {
    closeOverlays()
    isSwappingOverlays.value = true
    nextTick(() => {
      // Unless the chain was dismissed while the swap was in the air, in
      // which case there is nothing left to hand over to.
      if (!isSwappingOverlays.value) return
      open()
      isSwappingOverlays.value = false
    })
  }

  /**
   * Swaps the About overlay for the Report overlay, for the report link
   * inside `AboutContent`. Without this the link just navigated: `/report`
   * is a real route, so the rider was dropped on the page with About still
   * sitting over it.
   */
  function openReportFromAbout(event: MouseEvent) {
    if (!claimsPlainClick(event)) return
    handOverOverlay(() => {
      reportSeed.value = undefined
      isReportOpen.value = true
    })
  }

  /**
   * The Profile link inside `GarageContent`, which points at the settings
   * code there. Over the Garage Overlay it swaps one for the other, as
   * `openReportFromAbout` does; on the `/garage` page, where no Overlay is
   * up, it is a plain Profile opener.
   */
  function openProfileFromGarage(event: MouseEvent) {
    if (!isGarageOpen.value) return openProfile(event)
    if (!claimsPlainClick(event)) return
    handOverOverlay(() => {
      isProfileOpen.value = true
    })
  }

  return {
    isAboutOpen,
    isGarageOpen,
    isProfileOpen,
    isReportOpen,
    reportSeed,
    isBikeDetailOpen,
    bikeDetail,
    openBikeDetail,
    isStandingsWinsOpen,
    standingsWins,
    openStandingsWins,
    isStandingsBikeOpen,
    standingsBike,
    openStandingsBike,
    isSettingsImportOpen,
    settingsImportCode,
    openSettingsImport,
    openAbout,
    openGarage,
    openProfile,
    openReport,
    openReportFromAbout,
    openProfileFromGarage,
    returnsFocusToMenuToggle,
    isMenuOpen,
    isOverlayVisible,
    closeOverlays
  }
}

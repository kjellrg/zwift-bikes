import type { DraftMode } from '../../shared/utils/physics/draft'
import { clampTttClimbWkg, clampTttRiders } from '#shared/utils/physics/draft'
import { clampPowerW, clampSprintPowerW } from '#shared/utils/riderBounds'
import { toUpgradeStage } from '#shared/utils/upgradeStage'
import { clampHeightCm, clampWeightKg, DEFAULT_PROFILE, type SettingsChanges } from '../utils/storedSettings'
import { useStoredSection } from './useStoredSettings'

// The seeds below are `DEFAULT_PROFILE` (`storedSettings.ts`), which takes
// `DEFAULT_RIDER_INPUTS` (`shared/utils/recommendQuery.ts`): the Worker
// renders the markdown twin of a prerendered page for this same phantom
// rider, so the numbers cannot live only here. The stage clamp
// deliberately isn't defined here either: the recommend endpoints and the
// MCP tools have to hold the stage to the same bounds, so it lives in
// `upgradeStage.ts` alongside the rest of the stage semantics.

/**
 * Tracks rider dimensions and power used by the route physics model.
 * Persisted to localStorage only.
 */
export function useRiderProfile() {
  /**
   * Whether anything has ever been saved: false means every number below is
   * the composable default, and the times on screen are for a phantom
   * 75 kg / 175 cm / 225 W rider. The pages say so until the rider sets a
   * profile - without this flag they showed confident times with no hint.
   * Flips on the first change too, whether or not the browser stores it: the
   * values are the rider's own for the visit.
   */
  const hasStoredProfile = useState<boolean>('rider-profile-stored', () => false)

  const weightKg = useState<number>('rider-weight-kg', () => DEFAULT_PROFILE.weightKg)
  const heightCm = useState<number>('rider-height-cm', () => DEFAULT_PROFILE.heightCm)
  // Power is stored in absolute watts and stays put when weight changes -
  // the sliders show W/kg only as a derived readout. Sprint segments get
  // their own value: a sprint effort is a different physical quantity from
  // race-pace power, and cranking one must never drag the other along.
  const powerW = useState<number>('rider-power-w', () => DEFAULT_PROFILE.powerW)
  const sprintPowerW = useState<number>('rider-sprint-power-w', () => DEFAULT_PROFILE.sprintPowerW)
  // There is deliberately no separate "FTP" value: the profile page's slider
  // and the route/segment/event page sliders edit this same `powerW`, so the
  // number a rider sets in one place is the number every page ranks with. A
  // separate `ftpWatts` existed once and fed only the profile readout -
  // riders read that as "my FTP isn't being used", because it wasn't.
  const defaultUnownedLevel = useState<number>('rider-default-unowned-level', () => DEFAULT_PROFILE.defaultUnownedLevel)
  // Draft mode (see `shared/utils/physics/draft.ts`): 'solo' is a lone rider;
  // 'ttt' reads the entered watts as each rider's own rotation average; 'race'
  // reads them as the rider's own race average in a typical mass-start bunch
  // and needs no sub-state of its own (one field-calibrated constant).
  const draftMode = useState<DraftMode>('rider-draft-mode', () => DEFAULT_PROFILE.draftMode)
  /**
   * The rider's own draft mode, as last read or set through `setDraftMode`.
   * `draftMode` itself can hold a value a link supplied for the visit
   * (`showLinkedDraftMode`), which must never be stored (issue #198), so
   * only this copy is the rider's. Seeded from
   * the ref for the same reason as in `usePreferences`.
   */
  const storedDraftMode = useState<DraftMode>('rider-draft-mode-stored', () => draftMode.value)
  /**
   * Set while a link's draft mode is on screen, even one that equals the
   * rider's own, where `draftModeFromLink` is false: reading storage again
   * must not move it.
   */
  const draftModeSetByLink = useState<boolean>('rider-draft-mode-set-by-link', () => false)
  /** Whether `draftMode` is one a link supplied rather than the rider's own. A page told a Race format ranks in neither - see `rideDraftMode`. */
  const draftModeFromLink = computed(() => draftMode.value !== storedDraftMode.value)
  /** The rider's own draft mode, for a control that edits the default rather than the visit - the profile page's select. */
  const savedDraftMode = computed(() => storedDraftMode.value)
  const tttRiders = useState<number>('rider-ttt-riders', () => DEFAULT_PROFILE.tttRiders)
  // Optional "avg W/kg on climbs over 3-4 min" (TTT only) - undefined means
  // the rider's normal power applies everywhere, climbs included.
  const tttClimbWkg = useState<number | undefined>('rider-ttt-climb-wkg', () => DEFAULT_PROFILE.tttClimbWkg)
  const { save } = useStoredSection('profile', (stored, isStored) => {
    hasStoredProfile.value = isStored
    weightKg.value = stored.weightKg
    heightCm.value = stored.heightCm
    powerW.value = stored.powerW
    sprintPowerW.value = stored.sprintPowerW
    defaultUnownedLevel.value = stored.defaultUnownedLevel
    if (!draftModeSetByLink.value) draftMode.value = stored.draftMode
    storedDraftMode.value = stored.draftMode
    tttRiders.value = stored.tttRiders
    tttClimbWkg.value = stored.tttClimbWkg
  })

  function keep(changes: SettingsChanges<'profile'>) {
    hasStoredProfile.value = true
    save(changes)
  }

  function setWeightKg(value: number) {
    // Power is stored in watts, so it stays put by construction - a rider
    // who corrects their weight has not changed how many watts they can
    // push. Only the derived W/kg readouts move.
    weightKg.value = clampWeightKg(value)
    keep({ weightKg: weightKg.value })
  }

  function setHeightCm(value: number) {
    heightCm.value = clampHeightCm(value)
    keep({ heightCm: heightCm.value })
  }

  function setPowerW(value: number) {
    powerW.value = clampPowerW(value)
    keep({ powerW: powerW.value })
  }

  function setSprintPowerW(value: number) {
    sprintPowerW.value = clampSprintPowerW(value)
    keep({ sprintPowerW: sprintPowerW.value })
  }

  function setDefaultUnownedLevel(value: number) {
    defaultUnownedLevel.value = toUpgradeStage(value)
    keep({ defaultUnownedLevel: defaultUnownedLevel.value })
  }

  function setDraftMode(value: DraftMode) {
    draftModeSetByLink.value = false
    draftMode.value = value === 'ttt' || value === 'race' ? value : 'solo'
    storedDraftMode.value = draftMode.value
    keep({ draftMode: draftMode.value })
  }

  /**
   * Drops a link's draft mode in favour of the rider's own. Nothing to
   * save: storage already holds the stored copy. The ref moves only when
   * a link changed it, and a moved ref is what refetches the ranking.
   */
  function restoreDraftMode() {
    draftModeSetByLink.value = false
    draftMode.value = storedDraftMode.value
  }

  /** Shows a link's draft mode for the visit, without making it the rider's. */
  function showLinkedDraftMode(value: DraftMode) {
    draftModeSetByLink.value = true
    draftMode.value = value
  }

  function setTttRiders(value: number) {
    tttRiders.value = clampTttRiders(value)
    keep({ tttRiders: tttRiders.value })
  }

  // Deliberately independent of `powerW`: the pages seed the control from the
  // rider's normal power the first time it is shown, but once a team climb
  // pace exists it is never dragged along by later power changes.
  function setTttClimbWkg(value: number | undefined) {
    tttClimbWkg.value = clampTttClimbWkg(value)
    keep({ tttClimbWkg: tttClimbWkg.value })
  }

  return {
    weightKg,
    heightCm,
    powerW,
    sprintPowerW,
    defaultUnownedLevel,
    hasStoredProfile,
    draftMode,
    draftModeFromLink,
    savedDraftMode,
    tttRiders,
    tttClimbWkg,
    setWeightKg,
    setHeightCm,
    setPowerW,
    setSprintPowerW,
    setDefaultUnownedLevel,
    setDraftMode,
    restoreDraftMode,
    showLinkedDraftMode,
    setTttRiders,
    setTttClimbWkg
  }
}

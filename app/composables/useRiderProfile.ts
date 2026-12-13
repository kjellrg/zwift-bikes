import type { DraftMode } from '../../shared/utils/physics/draft'
import { clampTttClimbWkg, clampTttRiders } from '#shared/utils/physics/draft'
import { DEFAULT_RIDER_INPUTS } from '#shared/utils/recommendQuery'
import { clampPowerW, clampSprintPowerW, storedPowerW } from '#shared/utils/riderBounds'
import { toUpgradeStage } from '#shared/utils/upgradeStage'
import { SETTINGS_STORAGE_KEYS } from '../utils/settingsTransfer'

const STORAGE_KEY = SETTINGS_STORAGE_KEYS.profile

/**
 * Weight bounds, matching the sliders on the route/segment pages. Kept wide
 * enough to cover any realistic Zwift rider but not so wide that a stray digit
 * (7 kg, 750 kg) silently produces nonsense finish times.
 */
const MIN_WEIGHT_KG = 40
const MAX_WEIGHT_KG = 130
const clampWeightKg = (value: number) => Math.min(MAX_WEIGHT_KG, Math.max(MIN_WEIGHT_KG, Math.round(value)))
// The seeds below come from `DEFAULT_RIDER_INPUTS`
// (`shared/utils/recommendQuery.ts`), which takes the numbers from
// `shared/utils/riderBounds.ts` and `shared/utils/upgradeStage.ts`: the
// Worker renders the markdown twin of a prerendered page for this same
// phantom rider, so the numbers cannot live only here. The stage clamp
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
   * Flips on the first `persist()` too, since that writes the key `load()`
   * reads.
   */
  const hasStoredProfile = useState<boolean>('rider-profile-stored', () => false)

  const weightKg = useState<number>('rider-weight-kg', () => DEFAULT_RIDER_INPUTS.weightKg)
  const heightCm = useState<number>('rider-height-cm', () => DEFAULT_RIDER_INPUTS.heightCm)
  // Power is stored in absolute watts and stays put when weight changes -
  // the sliders show W/kg only as a derived readout. Sprint segments get
  // their own value: a sprint effort is a different physical quantity from
  // race-pace power, and cranking one must never drag the other along.
  const powerW = useState<number>('rider-power-w', () => DEFAULT_RIDER_INPUTS.powerW)
  const sprintPowerW = useState<number>('rider-sprint-power-w', () => DEFAULT_RIDER_INPUTS.sprintPowerW)
  // There is deliberately no separate "FTP" value: the profile page's slider
  // and the route/segment/event page sliders edit this same `powerW`, so the
  // number a rider sets in one place is the number every page ranks with. A
  // separate `ftpWatts` existed once and fed only the profile readout -
  // riders read that as "my FTP isn't being used", because it wasn't.
  const defaultUnownedLevel = useState<number>('rider-default-unowned-level', () => DEFAULT_RIDER_INPUTS.defaultUnownedLevel)
  // Draft mode (see `shared/utils/physics/draft.ts`): 'solo' is a lone rider;
  // 'ttt' reads the entered watts as each rider's own rotation average; 'race'
  // reads them as the rider's own race average in a typical mass-start bunch
  // and needs no sub-state of its own (one field-calibrated constant).
  const draftMode = useState<DraftMode>('rider-draft-mode', () => DEFAULT_RIDER_INPUTS.draftMode)
  /**
   * The draft mode `persist()` writes: the rider's own, as last loaded or
   * set through `setDraftMode`. `draftMode` itself can hold a value a link
   * supplied for the visit (`useSharedView` assigns the ref directly, on
   * purpose), and serialising the ref stored that value on the next
   * unrelated setter call - a weight change after opening a `?draft=ttt`
   * link saved TTT as the rider's mode (issue #198). So every setter
   * persists this copy, and only `setDraftMode` moves it. Seeded from the
   * ref for the same reason as in `usePreferences`.
   */
  const storedDraftMode = useState<DraftMode>('rider-draft-mode-stored', () => draftMode.value)
  /** Whether the page ranks under a draft mode a link supplied rather than the rider's own. */
  const draftModeFromLink = computed(() => draftMode.value !== storedDraftMode.value)
  /** The rider's own draft mode, for a control that edits the default rather than the visit - the profile page's select. */
  const savedDraftMode = computed(() => storedDraftMode.value)
  /**
   * Storage is read once per app lifetime, for the same reason as in
   * `usePreferences`: `load()` is called from every control's `onMounted`,
   * and `RiderProfileControls` mounts lazily behind "Adjust effort" on the
   * route and segment pages - a repeat read there reassigned `draftMode`
   * from storage and undid the link's mode. The first caller wins.
   */
  const loaded = useState<boolean>('rider-profile-loaded', () => false)
  const tttRiders = useState<number>('rider-ttt-riders', () => DEFAULT_RIDER_INPUTS.tttRiders)
  // Optional "avg W/kg on climbs over 3-4 min" (TTT only) - undefined means
  // the rider's normal power applies everywhere, climbs included.
  const tttClimbWkg = useState<number | undefined>('rider-ttt-climb-wkg', () => DEFAULT_RIDER_INPUTS.tttClimbWkg)

  function persist() {
    if (!import.meta.client) return
    hasStoredProfile.value = true
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      weightKg: weightKg.value,
      heightCm: heightCm.value,
      powerW: powerW.value,
      sprintPowerW: sprintPowerW.value,
      defaultUnownedLevel: defaultUnownedLevel.value,
      draftMode: storedDraftMode.value,
      tttRiders: tttRiders.value,
      tttClimbWkg: tttClimbWkg.value
    }))
  }

  function load() {
    if (!import.meta.client || loaded.value) return
    loaded.value = true
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (!raw) return
      hasStoredProfile.value = true
      const parsed = JSON.parse(raw)
      if (typeof parsed.weightKg === 'number') weightKg.value = clampWeightKg(parsed.weightKg)
      if (typeof parsed.heightCm === 'number') heightCm.value = Math.min(220, Math.max(100, parsed.heightCm))
      // Clamped into the sliders' own ranges (well inside the API's bounds,
      // so a stored value can never produce a request the API refuses).
      // `storedPowerW` also migrates pre-watt payloads that stored `wkg`,
      // converting at the weight loaded just above - which is why weight is
      // read first.
      const migratedPowerW = storedPowerW(parsed, weightKg.value)
      if (migratedPowerW !== undefined) powerW.value = migratedPowerW
      if (typeof parsed.sprintPowerW === 'number') sprintPowerW.value = clampSprintPowerW(parsed.sprintPowerW)
      // Rounded as well as clamped: only hand-edited storage can get here
      // (the profile's control is a six-option select), but a tampered `3.5`
      // used to persist forever while every page ranked it at 4. The stored
      // value should be the value that ranks.
      if (typeof parsed.defaultUnownedLevel === 'number') defaultUnownedLevel.value = toUpgradeStage(parsed.defaultUnownedLevel)
      if (parsed.draftMode === 'ttt' || parsed.draftMode === 'race' || parsed.draftMode === 'solo') {
        draftMode.value = parsed.draftMode
        storedDraftMode.value = parsed.draftMode
      }
      if (typeof parsed.tttRiders === 'number') tttRiders.value = clampTttRiders(parsed.tttRiders)
      if (typeof parsed.tttClimbWkg === 'number') tttClimbWkg.value = clampTttClimbWkg(parsed.tttClimbWkg)
    } catch {
      // ignore corrupted storage
    }
  }

  function setWeightKg(value: number) {
    // Power is stored in watts, so it stays put by construction - a rider
    // who corrects their weight has not changed how many watts they can
    // push. Only the derived W/kg readouts move.
    weightKg.value = clampWeightKg(value)
    persist()
  }

  function setHeightCm(value: number) {
    heightCm.value = Math.min(220, Math.max(100, Math.round(value)))
    persist()
  }

  function setPowerW(value: number) {
    powerW.value = clampPowerW(value)
    persist()
  }

  function setSprintPowerW(value: number) {
    sprintPowerW.value = clampSprintPowerW(value)
    persist()
  }

  function setDefaultUnownedLevel(value: number) {
    defaultUnownedLevel.value = toUpgradeStage(value)
    persist()
  }

  function setDraftMode(value: DraftMode) {
    draftMode.value = value === 'ttt' || value === 'race' ? value : 'solo'
    storedDraftMode.value = draftMode.value
    persist()
  }

  /**
   * Drops a link's draft mode in favour of the rider's own. Nothing to
   * persist: storage already holds the stored copy. The ref moves only when
   * a link changed it, and a moved ref is what refetches the ranking.
   */
  function restoreDraftMode() {
    draftMode.value = storedDraftMode.value
  }

  function setTttRiders(value: number) {
    tttRiders.value = clampTttRiders(value)
    persist()
  }

  // Deliberately independent of `powerW`: the pages seed the control from the
  // rider's normal power the first time it is shown, but once a team climb
  // pace exists it is never dragged along by later power changes.
  function setTttClimbWkg(value: number | undefined) {
    tttClimbWkg.value = clampTttClimbWkg(value)
    persist()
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
    load,
    setWeightKg,
    setHeightCm,
    setPowerW,
    setSprintPowerW,
    setDefaultUnownedLevel,
    setDraftMode,
    restoreDraftMode,
    setTttRiders,
    setTttClimbWkg
  }
}

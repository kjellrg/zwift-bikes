/**
 * The four localStorage records that hold a rider's settings (see **Stored
 * settings** in `CONTEXT.md`), the one set of rules each is read back by, and
 * the one way a change is saved into them. Pure and framework-free, so the
 * composables (through `useStoredSettings`) and a settings import
 * (`settingsTransfer.ts`) apply the exact same validation:
 * localStorage is user-editable and survives schema changes, and an import
 * code is whatever someone pasted, so neither can be trusted as-is.
 *
 * Each parser keeps only the fields that pass and drops the rest, rather
 * than failing the whole record - a stored `null` garage would otherwise
 * crash every recommend query on every page, and a non-numeric level would
 * 400 every request it's serialized into.
 */
import type { BikeCategory } from '../../shared/types/catalog'
import type { DraftMode } from '../../shared/utils/physics/draft'
import { BIKE_CATEGORY_FILTERS } from '#shared/types/catalog'
import { clampTttClimbWkg, clampTttRiders } from '#shared/utils/physics/draft'
import { DEFAULT_RIDER_INPUTS } from '#shared/utils/recommendQuery'
import { clampSprintPowerW, storedPowerW } from '#shared/utils/riderBounds'
import { toUpgradeStage } from '#shared/utils/upgradeStage'
import { migrateWheelsetKeys } from '#shared/data/wheelSupplement'

export const SETTINGS_STORAGE_KEYS = {
  garage: 'zwift-bikes:garage',
  wheels: 'zwift-bikes:garage-wheels',
  preferences: 'zwift-bikes:preferences',
  profile: 'zwift-bikes:rider-profile'
} as const

export type SettingsSection = keyof typeof SETTINGS_STORAGE_KEYS

/** Said wherever the site says settings are stored, while a change is waiting to be. */
export const SETTINGS_REFUSED_MESSAGE = 'This browser won\'t let the site save settings, so your changes last until you reload or close this page. Check that it isn\'t blocking site data.'

/** Frame id -> upgrade stage. */
export type StoredGarage = Record<number, number>
/** `Wheelset.key` -> owned. */
export type StoredGarageWheels = Record<string, true>

/** Where the Briefing (compare buttons, Finish details, Compare setups) shows: race and route pages, race pages only, or nowhere. */
export const BRIEFING_VISIBILITIES = ['all', 'races', 'off'] as const
export type BriefingVisibility = typeof BRIEFING_VISIBILITIES[number]

export interface StoredPreferences {
  showBriefings?: BriefingVisibility
  verifiedOnly?: boolean
  myBikesOnly?: boolean
  bikeCategory?: BikeCategory | 'all'
  showUpcomingRaces?: boolean
  includeHaloBikes?: boolean
  allColumns?: boolean
}

export interface StoredProfile {
  weightKg?: number
  heightCm?: number
  powerW?: number
  sprintPowerW?: number
  defaultUnownedLevel?: number
  draftMode?: DraftMode
  tttRiders?: number
  tttClimbWkg?: number
}

/**
 * Weight bounds, matching the sliders on the route/segment pages. Kept wide
 * enough to cover any realistic Zwift rider but not so wide that a stray digit
 * (7 kg, 750 kg) silently produces nonsense finish times.
 */
const MIN_WEIGHT_KG = 40
const MAX_WEIGHT_KG = 130
export const clampWeightKg = (value: number) => Math.min(MAX_WEIGHT_KG, Math.max(MIN_WEIGHT_KG, Math.round(value)))
export const clampHeightCm = (value: number) => Math.min(220, Math.max(100, Math.round(value)))

/**
 * The profile and preferences of a rider who has stored nothing, and what a
 * field missing from a record means. The composables seed their state from
 * these. What shapes a Ranking comes from `DEFAULT_RIDER_INPUTS`, which the
 * server ranks the prerendered pages for.
 */
export const DEFAULT_PROFILE: Required<Omit<StoredProfile, 'tttClimbWkg'>> & Pick<StoredProfile, 'tttClimbWkg'> = {
  weightKg: DEFAULT_RIDER_INPUTS.weightKg,
  heightCm: DEFAULT_RIDER_INPUTS.heightCm,
  powerW: DEFAULT_RIDER_INPUTS.powerW,
  sprintPowerW: DEFAULT_RIDER_INPUTS.sprintPowerW,
  defaultUnownedLevel: DEFAULT_RIDER_INPUTS.defaultUnownedLevel,
  draftMode: DEFAULT_RIDER_INPUTS.draftMode,
  tttRiders: DEFAULT_RIDER_INPUTS.tttRiders,
  tttClimbWkg: DEFAULT_RIDER_INPUTS.tttClimbWkg
}

export const DEFAULT_PREFERENCES: Required<StoredPreferences> = {
  verifiedOnly: DEFAULT_RIDER_INPUTS.verifiedOnly,
  myBikesOnly: DEFAULT_RIDER_INPUTS.myBikesOnly,
  bikeCategory: DEFAULT_RIDER_INPUTS.bikeCategory,
  showUpcomingRaces: true,
  includeHaloBikes: DEFAULT_RIDER_INPUTS.includeHaloBikes,
  allColumns: false,
  showBriefings: 'races'
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The browser's storage, behind a getter: in private mode or with site data blocked, even touching `localStorage` throws. */
export const browserStorage = (): StorageLike => localStorage

/** Reads a stored string; `null` when there is none or storage is unavailable. `readSettings` tells the two apart. */
export function readStoredItem(key: string, storage: () => StorageLike = browserStorage): string | null {
  try {
    return storage().getItem(key)
  } catch {
    return null
  }
}

/** Parses a stored string; anything missing or malformed reads as `null`. */
export function parseStoredJson(raw: string | null): unknown {
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function keepValid<T>(value: unknown, sanitize: (entry: unknown) => T | undefined): Record<string, T> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value)
    .map(([key, entry]) => [key, sanitize(entry)] as const)
    .filter((pair): pair is readonly [string, T] => pair[1] !== undefined))
}

/** Levels sanitize with the same clamp `useGarage().setOwned` applies on the way in. */
export const parseGarage = (value: unknown): StoredGarage =>
  keepValid(value, entry => typeof entry === 'number' && Number.isFinite(entry) ? toUpgradeStage(entry) : undefined)

/** Ownership only, under the keys as stored; `parseWheels` moves the renamed ones. */
export const parseGarageWheels = (value: unknown): StoredGarageWheels =>
  keepValid(value, entry => entry === true ? true as const : undefined)

/** Wheel ownership as the site reads it: a wheel the game renamed is under its new key. */
export const parseWheels = (value: unknown): StoredGarageWheels => ({ ...migrateWheelsetKeys(parseGarageWheels(value)) })

export function parsePreferences(value: unknown): StoredPreferences {
  if (!isRecord(value)) return {}
  const stored: StoredPreferences = {}
  if (typeof value.verifiedOnly === 'boolean') stored.verifiedOnly = value.verifiedOnly
  if (typeof value.myBikesOnly === 'boolean') stored.myBikesOnly = value.myBikesOnly
  // Validated against the one category list rather than trusted: a stale
  // or hand-edited value would otherwise reach the recommend endpoints
  // as a category no frame has - see `BIKE_CATEGORY_FILTERS`.
  if (typeof value.bikeCategory === 'string' && (BIKE_CATEGORY_FILTERS as readonly string[]).includes(value.bikeCategory)) {
    stored.bikeCategory = value.bikeCategory as BikeCategory | 'all'
  }
  if (typeof value.showUpcomingRaces === 'boolean') stored.showUpcomingRaces = value.showUpcomingRaces
  if (typeof value.includeHaloBikes === 'boolean') stored.includeHaloBikes = value.includeHaloBikes
  if (typeof value.allColumns === 'boolean') stored.allColumns = value.allColumns
  if ((BRIEFING_VISIBILITIES as readonly unknown[]).includes(value.showBriefings)) stored.showBriefings = value.showBriefings as BriefingVisibility
  return stored
}

export function parseProfile(value: unknown): StoredProfile {
  if (!isRecord(value)) return {}
  const stored: StoredProfile = {}
  if (typeof value.weightKg === 'number') stored.weightKg = clampWeightKg(value.weightKg)
  if (typeof value.heightCm === 'number') stored.heightCm = clampHeightCm(value.heightCm)
  // Clamped into the sliders' own ranges (well inside the API's bounds,
  // so a stored value can never produce a request the API refuses).
  // `storedPowerW` also migrates pre-watt payloads that stored `wkg`,
  // converting at the weight read just above - which is why weight is
  // read first.
  const powerW = storedPowerW(value, stored.weightKg ?? DEFAULT_RIDER_INPUTS.weightKg)
  if (powerW !== undefined) stored.powerW = powerW
  if (typeof value.sprintPowerW === 'number') stored.sprintPowerW = clampSprintPowerW(value.sprintPowerW)
  // Rounded as well as clamped: only hand-edited storage can get here
  // (the profile's control is a six-option select), but a tampered `3.5`
  // used to persist forever while every page ranked it at 4. The stored
  // value should be the value that ranks.
  if (typeof value.defaultUnownedLevel === 'number') stored.defaultUnownedLevel = toUpgradeStage(value.defaultUnownedLevel)
  if (value.draftMode === 'ttt' || value.draftMode === 'race' || value.draftMode === 'solo') stored.draftMode = value.draftMode
  if (typeof value.tttRiders === 'number') stored.tttRiders = clampTttRiders(value.tttRiders)
  // A non-positive pace clamps to `undefined` - "not set", which is also the default.
  const tttClimbWkg = clampTttClimbWkg(typeof value.tttClimbWkg === 'number' ? value.tttClimbWkg : undefined)
  if (tttClimbWkg !== undefined) stored.tttClimbWkg = tttClimbWkg
  return stored
}

/** What each section reads as. */
export interface SettingsValues {
  garage: StoredGarage
  wheels: StoredGarageWheels
  preferences: typeof DEFAULT_PREFERENCES
  profile: typeof DEFAULT_PROFILE
}

/** What changed in one section, by field or key; `undefined` means removed. */
export type SettingsChanges<S extends SettingsSection> = {
  [K in keyof SettingsValues[S]]?: SettingsValues[S][K] | undefined
}

/** The changes not stored yet. */
export type Waiting = { [S in SettingsSection]?: SettingsChanges<S> }

/** A record as stored, before it is read field by field. */
type RawRecord = Record<string, unknown>

/**
 * The record a change is laid over: what is stored, as this version of the
 * site reads it, with any field a newer version added. A pre-watt profile
 * gets its power here, before a new weight can change what it converts to.
 */
function recordBase(value: unknown, parse: (value: unknown) => object, defaults: object): RawRecord {
  return isRecord(value) ? { ...value, ...parse(value) } : { ...defaults }
}

const SECTION_RULES: {
  [S in SettingsSection]: {
    base: (stored: unknown) => RawRecord
    values: (record: RawRecord) => SettingsValues[S]
  }
} = {
  garage: { base: parseGarage, values: parseGarage },
  wheels: { base: parseWheels, values: parseWheels },
  preferences: {
    base: stored => recordBase(stored, parsePreferences, DEFAULT_PREFERENCES),
    values: record => ({ ...DEFAULT_PREFERENCES, ...parsePreferences(record) })
  },
  profile: {
    base: stored => recordBase(stored, parseProfile, DEFAULT_PROFILE),
    values: record => ({ ...DEFAULT_PROFILE, ...parseProfile(record) })
  }
}

/**
 * A wheel the game renamed is stored under its old key; write it back under
 * the new one, so the rename costs no rider a wheel. The one write a read
 * makes. A browser that refuses it is asked again at the next read.
 */
function storeRenamedWheels(value: unknown, storage: () => StorageLike) {
  const stored = parseGarageWheels(value)
  const renamed = migrateWheelsetKeys(stored)
  if (renamed === stored) return
  try {
    storage().setItem(SETTINGS_STORAGE_KEYS.wheels, JSON.stringify(renamed))
  } catch {
    // Read under its new name all the same.
  }
}

/**
 * One section as the rider has it: what is stored with the waiting changes on
 * top, and whether there is either. `undefined` when storage can't be read,
 * which is not the same as nothing being stored.
 */
export function readSettings<S extends SettingsSection>(
  section: S,
  changes: SettingsChanges<S> | undefined,
  storage: () => StorageLike = browserStorage
): { values: SettingsValues[S], stored: boolean } | undefined {
  let raw: string | null
  try {
    raw = storage().getItem(SETTINGS_STORAGE_KEYS[section])
  } catch {
    return undefined
  }
  const record = parseStoredJson(raw)
  if (section === 'wheels') storeRenamedWheels(record, storage)
  const { base, values } = SECTION_RULES[section]
  return { values: values({ ...base(record), ...changes }), stored: Boolean(raw) || changes !== undefined }
}

/**
 * Applies each section's changes to what is stored now, not to what the page
 * holds, so a change made in another tab survives. Returns what the browser
 * refused, which waits for the next save.
 */
export function saveSettings(waiting: Waiting, storage: () => StorageLike = browserStorage): Waiting {
  const refused: Waiting = {}
  for (const [section, changes] of Object.entries(waiting) as [SettingsSection, object][]) {
    const key = SETTINGS_STORAGE_KEYS[section]
    try {
      const target = storage()
      const record = SECTION_RULES[section].base(parseStoredJson(target.getItem(key)))
      target.setItem(key, JSON.stringify({ ...record, ...changes }))
    } catch {
      Object.assign(refused, { [section]: changes })
    }
  }
  return refused
}

/**
 * The four localStorage records that hold a rider's settings, and the one
 * set of rules each is read back by. Pure and framework-free, so the
 * composables (`useGarage`, `usePreferences`, `useRiderProfile`) and a
 * settings import (`settingsTransfer.ts`) apply the exact same validation:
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

export const SETTINGS_STORAGE_KEYS = {
  garage: 'zwift-bikes:garage',
  wheels: 'zwift-bikes:garage-wheels',
  preferences: 'zwift-bikes:preferences',
  profile: 'zwift-bikes:rider-profile'
} as const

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

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The browser's storage, behind a getter: in private mode or with site data blocked, even touching `localStorage` throws. */
export const browserStorage = (): StorageLike => localStorage

/** Reads a stored string; `null` when there is none or storage is unavailable, so a load falls back to defaults. */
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

/**
 * The refs a composable keeps its plain stored fields in, keyed exactly like
 * its stored record. One map drives both `load()` and `persist()`, so a new
 * field is its ref, its map entry and its rule in the parser below - nothing
 * else to keep in step. (Fields with a link-override twin, like
 * `bikeCategory` and `draftMode`, stay out of it and are handled by hand.)
 */
export type StoredFieldRefs<T> = { [K in keyof T]-?: { value: T[K] } }

/** Copies each field the parsed record has onto its ref; absent fields keep their current value. */
export function assignStoredFields<T extends object>(refs: StoredFieldRefs<T>, stored: T) {
  for (const key of Object.keys(refs) as (keyof T)[]) {
    const value = stored[key]
    if (value !== undefined) refs[key].value = value
  }
}

/** Every field's current value, for `persist()` to write. */
export function storedFieldValues<T extends object>(refs: StoredFieldRefs<T>): T {
  return Object.fromEntries(Object.entries(refs).map(([key, ref]) => [key, (ref as { value: unknown }).value])) as T
}

/** Levels sanitize with the same clamp `useGarage().setOwned` applies on the way in. */
export const parseGarage = (value: unknown): StoredGarage =>
  keepValid(value, entry => typeof entry === 'number' && Number.isFinite(entry) ? toUpgradeStage(entry) : undefined)

/** Ownership only - renamed wheel keys are migrated by the caller with `migrateWheelsetKeys`. */
export const parseGarageWheels = (value: unknown): StoredGarageWheels =>
  keepValid(value, entry => entry === true ? true as const : undefined)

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
  if (typeof value.heightCm === 'number') stored.heightCm = Math.min(220, Math.max(100, value.heightCm))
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

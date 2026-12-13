import { toUpgradeStage } from '#shared/utils/upgradeStage'
import { migrateWheelsetKeys } from '#shared/data/wheelSupplement'
import { parseGarage, parseGarageWheels, parseStoredJson, readStoredItem, SETTINGS_STORAGE_KEYS, type StoredGarage, type StoredGarageWheels } from '../utils/storedSettings'

const STORAGE_KEY = SETTINGS_STORAGE_KEYS.garage
const WHEELS_STORAGE_KEY = SETTINGS_STORAGE_KEYS.wheels

/**
 * Tracks which bike frames the user says they own, and at what upgrade
 * level (0 = stock/just purchased, 5 = fully upgraded - see
 * `classifyBikeFrame.ts`), as well as which wheelsets they own (Zwift wheels
 * don't have upgrade levels, so ownership is just a flag - keyed by
 * `Wheelset.key`).
 * Persisted to localStorage only (no backend/account system), so it's tied
 * to a single browser.
 */
export function useGarage() {
  const owned = useState<StoredGarage>('garage-owned', () => ({}))
  const ownedWheels = useState<StoredGarageWheels>('garage-owned-wheels', () => ({}))

  function persist() {
    if (!import.meta.client) return
    localStorage.setItem(STORAGE_KEY, JSON.stringify(owned.value))
    localStorage.setItem(WHEELS_STORAGE_KEY, JSON.stringify(ownedWheels.value))
  }

  /** Only reassigns when the stored content actually differs from current state - a fresh object
   * reference on every call (even when the content is identical, e.g. an empty garage) would trigger
   * any watcher on `owned`/`ownedWheels` needlessly on every mount. Both records are validated by
   * the parsers in `storedSettings.ts`, which a settings import shares. */
  function load() {
    if (!import.meta.client) return
    const nextOwned = parseGarage(parseStoredJson(readStoredItem(STORAGE_KEY)))
    if (JSON.stringify(nextOwned) !== JSON.stringify(owned.value)) owned.value = nextOwned
    const storedWheels = parseGarageWheels(parseStoredJson(readStoredItem(WHEELS_STORAGE_KEY)))
    // A wheel the game renamed is stored under its old key; move it to the
    // new one and write the garage back, so the rename costs no rider a wheel.
    const nextOwnedWheels = migrateWheelsetKeys(storedWheels)
    if (JSON.stringify(nextOwnedWheels) !== JSON.stringify(ownedWheels.value)) ownedWheels.value = { ...nextOwnedWheels }
    if (nextOwnedWheels !== storedWheels) persist()
  }

  /** Marks a frame as owned at the given level (0-5), or removes it when `level` is null. */
  function setOwned(frameId: number, level: number | null) {
    if (level === null) {
      const next = { ...owned.value }
      const remaining = Object.fromEntries(Object.entries(next).filter(([id]) => Number(id) !== frameId))
      owned.value = remaining
    } else {
      owned.value = { ...owned.value, [frameId]: toUpgradeStage(level) }
    }
    persist()
  }

  function isOwned(frameId: number): boolean {
    return frameId in owned.value
  }

  /** Marks a wheelset (by its `key`) as owned or not. */
  function setWheelOwned(key: string, isOwnedValue: boolean) {
    if (isOwnedValue) {
      ownedWheels.value = { ...ownedWheels.value, [key]: true }
    } else {
      const remaining = Object.fromEntries(Object.entries(ownedWheels.value).filter(([k]) => k !== key))
      ownedWheels.value = remaining
    }
    persist()
  }

  function isWheelOwned(key: string): boolean {
    return key in ownedWheels.value
  }

  return { owned, ownedWheels, load, setOwned, isOwned, setWheelOwned, isWheelOwned }
}

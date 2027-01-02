import { toUpgradeStage } from '#shared/utils/upgradeStage'
import type { StoredGarage, StoredGarageWheels } from '../utils/storedSettings'
import { useStoredSection } from './useStoredSettings'

/** The same keys with the same values, in any order. */
function sameEntries(a: object, b: object) {
  const entries = Object.entries(a)
  return entries.length === Object.keys(b).length
    && entries.every(([key, value]) => (b as Record<string, unknown>)[key] === value)
}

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

  // Assigned only when the content differs: a new object with the same bikes
  // would refetch every ranking.
  const frames = useStoredSection('garage', (stored) => {
    if (!sameEntries(stored, owned.value)) owned.value = stored
  })
  const wheels = useStoredSection('wheels', (stored) => {
    if (!sameEntries(stored, ownedWheels.value)) ownedWheels.value = stored
  })

  function load() {
    frames.load()
    wheels.load()
  }

  /** Marks a frame as owned at the given level (0-5), or removes it when `level` is null. */
  function setOwned(frameId: number, level: number | null) {
    const stage = level === null ? undefined : toUpgradeStage(level)
    owned.value = stage === undefined
      ? Object.fromEntries(Object.entries(owned.value).filter(([id]) => Number(id) !== frameId))
      : { ...owned.value, [frameId]: stage }
    frames.save({ [frameId]: stage })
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
    wheels.save({ [key]: isOwnedValue || undefined })
  }

  function isWheelOwned(key: string): boolean {
    return key in ownedWheels.value
  }

  return { owned, ownedWheels, load, setOwned, isOwned, setWheelOwned, isWheelOwned }
}

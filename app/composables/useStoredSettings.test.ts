import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { useGarage } from './useGarage'
import { usePreferences } from './usePreferences'
import { useRiderProfile } from './useRiderProfile'
import { SETTINGS_STORAGE_KEYS, type SettingsSection } from '../utils/storedSettings'

/** One browser's localStorage, shared by every tab, which can be told to refuse. */
function fakeStorage() {
  const items = new Map<string, string>()
  const refusing = { writes: false, reads: false }
  return {
    items,
    refusing,
    getItem(key: string) {
      if (refusing.reads) throw new DOMException('Blocked.', 'SecurityError')
      return items.get(key) ?? null
    },
    setItem(key: string, value: string) {
      if (refusing.writes) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      items.set(key, value)
    },
    removeItem: (key: string) => void items.delete(key)
  }
}

let storage: ReturnType<typeof fakeStorage>

const put = (section: SettingsSection, record: unknown) =>
  storage.items.set(SETTINGS_STORAGE_KEYS[section], JSON.stringify(record))
const stored = (section: SettingsSection) => {
  const raw = storage.items.get(SETTINGS_STORAGE_KEYS[section])
  return raw === undefined ? undefined : JSON.parse(raw)
}

/**
 * One tab of the app: its own `useState` and mount hooks, over the shared
 * storage. `hydrating` is a first load of a served page, as against a page
 * reached by a link inside the app.
 */
function openTab({ hydrating = false } = {}) {
  const state = new Map<string, ReturnType<typeof ref>>()
  const mounted: (() => void)[] = []
  function enter() {
    vi.stubGlobal('useNuxtApp', () => ({ isHydrating: hydrating }))
    vi.stubGlobal('onMounted', (hook: () => void) => void mounted.push(hook))
    vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
      const existing = state.get(key)
      if (existing) return existing
      const created = ref(init())
      state.set(key, created)
      return created
    })
  }
  return {
    /** Runs the mount hooks registered since the last call. */
    mount() {
      enter()
      mounted.splice(0).forEach(hook => hook())
    },
    /** Calls the composables as a component of this tab would. */
    use() {
      enter()
      const garage = useGarage()
      const profile = useRiderProfile()
      const preferences = usePreferences()
      return { garage, profile, preferences }
    }
  }
}

const use = () => openTab().use()

const DEFAULT_PROFILE = { weightKg: 75, heightCm: 175, powerW: 225, sprintPowerW: 600, defaultUnownedLevel: 5, tttRiders: 8, draftMode: 'solo' }

beforeEach(() => {
  storage = fakeStorage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('computed', computed)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('saving stored settings', () => {
  it('keeps both tabs\' changes to different values', () => {
    put('profile', { weightKg: 75, heightCm: 175 })
    const a = use()
    const b = use()
    b.profile.setWeightKg(76)
    a.profile.setHeightCm(180)
    expect(stored('profile')).toEqual({ weightKg: 76, heightCm: 180 })
  })

  it('lets the last change to one value win', () => {
    const a = use()
    const b = use()
    b.profile.setWeightKg(76)
    a.profile.setWeightKg(80)
    expect(stored('profile').weightKg).toBe(80)
  })

  it('keeps both tabs\' bikes and wheels, and leaves a removed one removed', () => {
    put('garage', { 1: 5, 2: 3 })
    const a = use()
    const b = use()
    b.garage.setOwned(1, null)
    b.garage.setOwned(3, 2)
    b.garage.setWheelOwned('Zipp 808', true)
    a.garage.setOwned(4, 1)
    a.garage.setWheelOwned('Zipp 404', true)
    expect(stored('garage')).toEqual({ 2: 3, 3: 2, 4: 1 })
    expect(stored('wheels')).toEqual({ 'Zipp 808': true, 'Zipp 404': true })
  })

  it('removes a wheel that is stored under its old name', () => {
    const tab = use()
    put('wheels', { 'Shimano C50': true, 'Zipp 404': true })
    tab.garage.setWheelOwned('Shimano DURA-ACE C50', false)
    expect(stored('wheels')).toEqual({ 'Zipp 404': true })
  })

  it('stores a new rider\'s whole profile with their first change, and only that record', () => {
    use().profile.setWeightKg(70)
    expect(stored('profile')).toEqual({ ...DEFAULT_PROFILE, weightKg: 70 })
    expect([...storage.items.keys()]).toEqual([SETTINGS_STORAGE_KEYS.profile])
  })

  it('stores a new rider\'s whole preferences with their first change', () => {
    use().preferences.setAllColumns(true)
    expect(stored('preferences')).toEqual({
      verifiedOnly: true,
      myBikesOnly: false,
      bikeCategory: 'standard',
      showUpcomingRaces: true,
      includeHaloBikes: false,
      allColumns: true,
      showBriefings: 'races'
    })
  })

  it('changes one value of an existing record, and keeps what it doesn\'t know', () => {
    put('profile', { weightKg: 75, fromANewerSite: [1] })
    put('preferences', { verifiedOnly: false, alsoNewer: 'x' })
    const { profile, preferences } = use()
    profile.setPowerW(250)
    preferences.setMyBikesOnly(true)
    expect(stored('profile')).toEqual({ weightKg: 75, powerW: 250, fromANewerSite: [1] })
    expect(stored('preferences')).toEqual({ verifiedOnly: false, myBikesOnly: true, alsoNewer: 'x' })
  })

  it('keeps the watts of a profile that stored W/kg when the weight changes', () => {
    put('profile', { weightKg: 80, wkg: 3 })
    const { profile } = use()
    profile.setWeightKg(60)
    expect(stored('profile').powerW).toBe(240)
    expect(use().profile.powerW.value).toBe(240)
  })

  it('removes the team climb pace when it is cleared', () => {
    put('profile', { weightKg: 75, tttClimbWkg: 4 })
    use().profile.setTttClimbWkg(undefined)
    expect(stored('profile')).toEqual({ weightKg: 75 })
  })

  it('never stores a link\'s value with another change', () => {
    const { preferences } = use()
    preferences.bikeCategory.value = 'tt'
    preferences.setIncludeHaloBikes(true)
    expect(stored('preferences').bikeCategory).toBe('standard')
  })

  it('holds a refused change and stores it with the next save that works', () => {
    put('profile', { weightKg: 75 })
    put('garage', { 1: 5 })
    const { profile, garage, preferences } = use()
    storage.refusing.writes = true
    profile.setWeightKg(80)
    garage.setOwned(1, null)
    garage.setOwned(2, 4)
    garage.setWheelOwned('Zipp 404', true)
    expect(profile.weightKg.value).toBe(80)
    expect(garage.owned.value).toEqual({ 2: 4 })
    expect(profile.hasStoredProfile.value).toBe(true)
    expect(stored('profile')).toEqual({ weightKg: 75 })

    storage.refusing.writes = false
    preferences.setVerifiedOnly(false)
    expect(stored('profile')).toEqual({ weightKg: 80 })
    expect(stored('garage')).toEqual({ 2: 4 })
    expect(stored('wheels')).toEqual({ 'Zipp 404': true })
    expect(stored('preferences').verifiedOnly).toBe(false)
  })

  it('holds a change made while storage can\'t be read', () => {
    put('garage', { 1: 5 })
    const { garage } = use()
    storage.refusing.reads = true
    garage.setOwned(2, 4)
    expect(stored('garage')).toEqual({ 1: 5 })
    storage.refusing.reads = false
    garage.setOwned(3, 0)
    expect(stored('garage')).toEqual({ 1: 5, 2: 4, 3: 0 })
  })

  it('rounds a height as it is set and as it is read', () => {
    put('profile', { heightCm: 180.6 })
    const { profile } = use()
    expect(profile.heightCm.value).toBe(181)
    profile.setHeightCm(176.4)
    expect(stored('profile').heightCm).toBe(176)
  })
})

describe('reading stored settings', () => {
  it('writes nothing', () => {
    put('profile', { weightKg: 999 })
    put('garage', { 1: 3.5 })
    const before = [...storage.items]
    const { profile, garage } = use()
    expect(profile.weightKg.value).toBe(130)
    expect(garage.owned.value).toEqual({ 1: 4 })
    expect([...storage.items]).toEqual(before)
  })

  it('moves a renamed wheel to its new name', () => {
    put('wheels', { 'Shimano C50': true })
    const { garage } = use()
    expect(garage.ownedWheels.value).toEqual({ 'Shimano DURA-ACE C50': true })
    expect(stored('wheels')).toEqual({ 'Shimano DURA-ACE C50': true })
    expect(storage.items.has(SETTINGS_STORAGE_KEYS.garage)).toBe(false)
  })

  it('reads a renamed wheel even when the browser refuses to move it, and does not keep it waiting', () => {
    put('wheels', { 'Shimano C50': true })
    storage.refusing.writes = true
    const { garage, preferences } = use()
    expect(garage.ownedWheels.value).toEqual({ 'Shimano DURA-ACE C50': true })
    storage.refusing.writes = false
    preferences.setVerifiedOnly(false)
    expect(stored('wheels')).toEqual({ 'Shimano C50': true })
  })
})

describe('loading stored settings', () => {
  beforeEach(() => {
    put('profile', { weightKg: 68 })
    put('preferences', { allColumns: true })
    put('garage', { 1: 5 })
    put('wheels', { 'Zipp 404': true })
  })

  const values = ({ garage, profile, preferences }: ReturnType<typeof use>) =>
    [profile.weightKg.value, preferences.allColumns.value, garage.owned.value, garage.ownedWheels.value]

  it('is done by using a composable', () => {
    expect(values(use())).toEqual([68, true, { 1: 5 }, { 'Zipp 404': true }])
  })

  it('waits for the mount while a served page hydrates', () => {
    const tab = openTab({ hydrating: true })
    const composables = tab.use()
    expect(values(composables)).toEqual([75, false, {}, {}])
    expect(composables.profile.hasStoredProfile.value).toBe(false)
    tab.mount()
    expect(values(composables)).toEqual([68, true, { 1: 5 }, { 'Zipp 404': true }])
    expect(composables.profile.hasStoredProfile.value).toBe(true)
  })

  it('happens once, so a component mounting later changes nothing', () => {
    const tab = openTab()
    const first = tab.use()
    put('profile', { weightKg: 90 })
    tab.use()
    expect(first.profile.weightKg.value).toBe(68)
  })
})

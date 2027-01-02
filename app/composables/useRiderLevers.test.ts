import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import { useRiderLevers } from './useRiderLevers'
import { SETTINGS_STORAGE_KEYS } from '../utils/storedSettings'

let items: Map<string, string>
const stored = (): Record<string, unknown> => JSON.parse(items.get(SETTINGS_STORAGE_KEYS.profile) ?? '{}')

beforeEach(() => {
  items = new Map()
  const state = new Map<string, ReturnType<typeof ref>>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key)
  })
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }))
  vi.stubGlobal('useNuxtApp', () => ({ isHydrating: false }))
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('useState', <T>(key: string, init: () => T) => {
    if (!state.has(key)) state.set(key, ref(init()))
    return state.get(key)
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

/** The rider moving a slider and letting go. */
function set(lever: ReturnType<typeof useRiderLevers>['power'], value: number) {
  lever.move([value])
  lever.commit()
}

describe('a lever', () => {
  it('shows a move at once and stores it on commit', () => {
    const { weight } = useRiderLevers()
    weight.move([82])
    expect(weight.shown).toBe(82)
    expect(items.size).toBe(0)
    weight.commit()
    expect(weight.shown).toBe(82)
    expect(stored().weightKg).toBe(82)
  })

  it('stores nothing when nothing was moved', () => {
    const levers = useRiderLevers()
    for (const lever of [levers.weight, levers.height, levers.power, levers.sprintPower, levers.riders, levers.climbPace]) lever.commit()
    expect(items.size).toBe(0)
  })

  it('stores what was committed within its limits', () => {
    const { weight, climbPace } = useRiderLevers()
    set(weight, 500)
    set(climbPace, 20)
    expect(weight.shown).toBe(weight.max)
    expect(stored().weightKg).toBe(weight.max)
    expect(stored().tttClimbWkg).toBe(climbPace.max)
  })

  it('shows what the value has become once let go of without a commit', () => {
    const { weight } = useRiderLevers()
    weight.move([82])
    set(useRiderLevers().weight, 90)
    expect(weight.shown).toBe(82)
    weight.move([75])
    weight.release()
    expect(weight.shown).toBe(90)
  })

  it('agrees with a second set of levers at once', () => {
    const card = useRiderLevers()
    const profile = useRiderLevers()
    set(profile.climbPace, 4.2)
    expect([card.climbPace.shown, card.climbPace.notSet]).toEqual([4.2, false])
    profile.climbPace.clear()
    expect([card.climbPace.shown, card.climbPace.notSet]).toEqual([3, true])
  })
})

describe('the climb pace lever', () => {
  it('follows power and weight while no pace is set, and stores none', () => {
    const { climbPace, power, weight } = useRiderLevers()
    expect([climbPace.shown, climbPace.watts, climbPace.notSet]).toEqual([3, 225, true])
    set(power, 300)
    expect([climbPace.shown, climbPace.wkg, climbPace.watts]).toEqual([4, 4, 300])
    set(weight, 60)
    expect([climbPace.shown, climbPace.watts]).toEqual([5, 300])
    expect(stored()).not.toHaveProperty('tttClimbWkg')
  })

  it('reads the rider\'s real watts, not the rounded pace times weight', () => {
    const { climbPace, power } = useRiderLevers()
    set(power, 250)
    expect(climbPace.watts).toBe(250)
  })

  it('reads the real W/kg of a rider below the slider\'s range', () => {
    const { climbPace, power } = useRiderLevers()
    set(power, 100)
    expect(climbPace.wkg).toBe(1.3)
    expect(climbPace.shown).toBe(climbPace.min)
  })

  it('keeps a set pace when power changes', () => {
    const { climbPace, power } = useRiderLevers()
    set(climbPace, 4.2)
    set(power, 300)
    expect([climbPace.shown, climbPace.wkg, climbPace.watts, climbPace.notSet]).toEqual([4.2, 4.2, 315, false])
  })

  it('goes back to following power once cleared', () => {
    const { climbPace, power } = useRiderLevers()
    set(climbPace, 4.2)
    climbPace.clear()
    expect(stored()).not.toHaveProperty('tttClimbWkg')
    set(power, 300)
    expect([climbPace.shown, climbPace.notSet]).toEqual([4, true])
  })

  it('drops a move that was not committed when cleared', () => {
    const { climbPace } = useRiderLevers()
    climbPace.move([5])
    climbPace.clear()
    climbPace.commit()
    expect(climbPace.notSet).toBe(true)
    expect(stored()).not.toHaveProperty('tttClimbWkg')
  })

  it('is still not set, and following, after a move back to where it started', () => {
    const { climbPace, power } = useRiderLevers()
    climbPace.move([5])
    expect([climbPace.shown, climbPace.watts, climbPace.notSet]).toEqual([5, 375, false])
    climbPace.move([3])
    climbPace.release()
    expect(climbPace.notSet).toBe(true)
    set(power, 300)
    expect(climbPace.shown).toBe(4)
    expect(stored()).not.toHaveProperty('tttClimbWkg')
  })

  it('never follows sprint power', () => {
    const { climbPace, sprintPower } = useRiderLevers()
    set(sprintPower, 900)
    expect([climbPace.shown, climbPace.watts]).toEqual([3, 225])
  })
})

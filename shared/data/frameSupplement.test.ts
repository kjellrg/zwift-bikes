import { describe, expect, it } from 'vitest'
import { bikeFrames } from 'zwift-data'
import { FRAME_SPEED_DATA, TT_FRAME_SPEED_DATA } from './frameSpeedData'
import { FRAME_UPGRADE_SCHEMES } from './frameUpgradeSchemes'
import { getFrames } from '../utils/catalog'
import { getWheelsets } from '../utils/wheelsets'
import { applyFrameSupplement, isProvisionalFrameId, PROVISIONAL_FRAME_ID_BASE, SUPPLEMENT_FRAMES, UNLOCALIZED_FRAME_NAME } from './frameSupplement'

describe('applyFrameSupplement', () => {
  const real = { id: 1, name: 'Real Bike', isTT: false }
  const placeholder = { id: 2, name: 'Brand LOC_ENTITLEMENT_CYCLING_BIKE_X_NAME', isTT: true }

  it('renames in place on an id match, appends new ids, and drops a new id that reuses an upstream name', () => {
    const merged = applyFrameSupplement([real], [
      { id: 1, name: 'Real Bike Renamed', isTT: false }, // same id: the entry's name replaces upstream's
      { id: 9, name: 'Real Bike', isTT: false }, // new id under an upstream name: dropped
      { id: 3, name: 'New Bike', isTT: true }
    ])
    expect(merged).toEqual([{ id: 1, name: 'Real Bike Renamed', isTT: false }, { id: 3, name: 'New Bike', isTT: true }])
  })

  it('an upstream placeholder under the same id is replaced by the supplement entry', () => {
    const merged = applyFrameSupplement([placeholder], [{ id: 2, name: 'Brand X', isTT: true }])
    expect(merged.map(f => f.name)).toEqual(['Brand X'])
    expect(merged.some(f => UNLOCALIZED_FRAME_NAME.test(f.name))).toBe(false)
  })

  it('a renamed frame keeps the id a garage holds, so the garage entry survives', () => {
    // The shape the Specialized S-Works Tarmac SL9 rename had until
    // zwift-data 2.1 caught up: same id, the game's newer name.
    const merged = applyFrameSupplement([{ id: 3371227947, name: 'Specialized Tarmac SL9', isTT: false }], [{ id: 3371227947, name: 'Specialized S-Works Tarmac SL9', isTT: false }])
    expect(merged.map(f => [f.id, f.name])).toEqual([[3371227947, 'Specialized S-Works Tarmac SL9']])
  })

  it('provisional ids sit above every possible Zwift signature', () => {
    expect(PROVISIONAL_FRAME_ID_BASE).toBe(4294967296)
    expect(isProvisionalFrameId(4294967295)).toBe(false)
    expect(isProvisionalFrameId(PROVISIONAL_FRAME_ID_BASE)).toBe(true)
    for (const frame of bikeFrames) expect(isProvisionalFrameId(frame.id), frame.name).toBe(false)
  })
})

describe('the shipped supplement', () => {
  it('every entry is scheme-mapped, unique against upstream by name, and measured unless its scheme is awaiting measurement', () => {
    const upstreamNames = new Set(bikeFrames.map(f => f.name))
    const seen = new Set<number>()
    for (const frame of SUPPLEMENT_FRAMES) {
      expect(upstreamNames.has(frame.name), frame.name).toBe(false)
      expect(seen.has(frame.id), `${frame.name} shares an id`).toBe(false)
      seen.add(frame.id)
      const scheme = FRAME_UPGRADE_SCHEMES[frame.name]
      expect(scheme, `${frame.name} scheme`).toBeDefined()
      if (!scheme?.awaitingMeasurement) expect((frame.isTT ? TT_FRAME_SPEED_DATA : FRAME_SPEED_DATA)[frame.name], `${frame.name} speed row`).toBeDefined()
    }
  })
})

describe('the Cervelo Baracchi Halo TT', () => {
  it('is one measured fixed-wheel TT under its game identity, with its own six-stage data', () => {
    const matches = getFrames().filter(f => f.id === 1298256174)
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({
      name: 'Cervelo Baracchi',
      modelYear: 2026,
      category: 'tt',
      confidence: 'measured',
      hasFixedWheels: true,
      upgradeScheme: { axis: 'duration', tier: 'high' },
      upgradeCurve: {
        flat: [94.6, 103.5, 103.9, 116.9, 117.3, 145.3],
        climb: [-12.9, -11.9, -4.3, 6.8, 10.6, 13.7]
      }
    })
    expect(matches[0]?.physics).toBeDefined()
  })

  it('never offers its integrated Zipp Baracchi wheels as a swappable wheelset', () => {
    expect(getWheelsets().some(w => w.front.id === 2616023348 || w.rear.id === 1462759504 || w.name === 'Zipp Baracchi')).toBe(false)
  })
})

describe('update 1.123\'s TT frames', () => {
  // zwift-data 2.1 shipped these four ids under localization placeholders and
  // the supplement named them; 2.3 ships the names. Each is the key of the
  // frame's measured speed row, so it must stay the one the catalog shows.
  const NAMES: Record<number, string> = {
    244289700: 'Giant Trinity Advanced SL',
    2124063579: 'Cannondale SuperSlice LAB71',
    3719018442: 'Factor Hanzō',
    3851032184: 'Liv Avow Advanced SL'
  }

  it('the catalog shows each under its name, once, as a measured TT frame', () => {
    for (const [id, name] of Object.entries(NAMES)) {
      const matches = getFrames().filter(f => f.id === Number(id))
      expect(matches.map(f => f.name), id).toEqual([name])
      expect(matches[0]?.category, name).toBe('tt')
      expect(matches[0]?.confidence, name).toBe('measured')
    }
  })
})

describe('the Wilier Filante SLR ID2 We Ride Paris (#272)', () => {
  const RECORD = { id: 3123624451, name: 'Wilier Filante SLR ID2 We Ride Paris', modelYear: 2026, isTT: false }

  it('is in the catalog under the game\'s id and name, as an estimated road frame', () => {
    const wilier = getFrames().find(f => f.id === RECORD.id)
    expect(wilier?.name).toBe(RECORD.name)
    expect(wilier?.category).toBe('standard')
    expect(wilier?.confidence).toBe('estimated')
  })

  it('does not borrow the Filante Team\'s measurement', () => {
    const team = getFrames().find(f => f.name === 'Wilier Filante SLR ID2 Team')
    const wilier = getFrames().find(f => f.id === RECORD.id)
    expect(team?.confidence).toBe('measured')
    expect(wilier?.scores).not.toEqual(team?.scores)
  })

  it('upgrades on the scheme its dictionary lvId names, distance / high-end, awaiting measurement', () => {
    expect(FRAME_UPGRADE_SCHEMES[RECORD.name]).toEqual({ axis: 'distance', tier: 'high', awaitingMeasurement: true })
  })

  it('ships from zwift-data itself now, with no supplement entry left behind', () => {
    expect(bikeFrames.filter(f => f.id === RECORD.id || f.name === RECORD.name)).toEqual([RECORD])
    expect(SUPPLEMENT_FRAMES.some(f => f.id === RECORD.id || f.name === RECORD.name)).toBe(false)
  })
})

describe('the two Canyon Aeroads the sheet\'s CANYON//SRAM row was confused between (#272)', () => {
  const byId = (id: number) => getFrames().find(f => f.id === id)

  it('the CFR - CANYON//SRAM is in the catalog under its game name, ranked on its own measurement', () => {
    const cfr = byId(2303301376)
    expect(cfr?.name).toBe('Canyon Aeroad CFR - CANYON//SRAM')
    expect(cfr?.confidence).toBe('measured')
    // The sheet's 300 W row for it: stages 0-5, flat and climb.
    expect(cfr?.upgradeCurve?.flat).toEqual([63.3, 74.6, 75.8, 87.6, 92.1, 92.4])
    expect(cfr?.upgradeCurve?.climb).toEqual([43.6, 44.6, 60.7, 71.7, 72.6, 80.1])
  })

  it('the Aeroad 2024 / SRAM, which nobody has measured, is estimated rather than ranked on the CFR\'s numbers', () => {
    const sram = byId(1122831861)
    expect(sram?.name).toBe('Canyon Aeroad 2024 / SRAM')
    expect(sram?.confidence).toBe('estimated')
    expect(sram?.upgradeCurve).toBeUndefined()
  })
})

describe('the frames the dictionary gave real records on 2026-10-09 (#314)', () => {
  const byId = (id: number) => getFrames().filter(f => f.id === id)

  it('each is one measured TT frame under its real id, and no provisional id is left in the catalog', () => {
    // Dictionary ids and names; the Cervelo is the one name kept (below).
    const REAL: Record<number, string> = {
      2460287610: 'Specialized S-Works Shiv Disc',
      2389526374: 'Cube Aerium C:68X',
      2475649027: 'QuintanaRoo V-PRI',
      1969226988: 'Cervelo P5 2026'
    }
    for (const [id, name] of Object.entries(REAL)) {
      const matches = byId(Number(id))
      expect(matches.map(f => f.name), id).toEqual([name])
      expect(matches[0]?.category, name).toBe('tt')
      expect(matches[0]?.confidence, name).toBe('measured')
      expect(matches[0]?.upgradeScheme, name).toEqual({ axis: 'duration', tier: 'high' })
    }
    expect(getFrames().filter(f => isProvisionalFrameId(f.id)).map(f => f.name)).toEqual([])
    for (const old of ['Specialized Shiv Disc', 'Quintana Roo V-PRi']) expect(getFrames().some(f => f.name === old), old).toBe(false)
  })

  it('the Shiv Disc keeps its own re-tested measurement under the new name', () => {
    // The sheet's 300 W row for the 1.123 re-test, stages 0-5.
    const shiv = byId(2460287610)[0]
    expect(shiv?.upgradeCurve?.flat).toEqual([43.8, 52.5, 52.9, 64.8, 65.2, 91.7])
    expect(shiv?.upgradeCurve?.climb?.[0]).toBe(20.2)
  })

  it('the Cervelo P5 of 2015 and of 2026 are two frames with their own ids, schemes and measurements', () => {
    // The dictionary calls both "Cervelo P5"; each keeps its year so no
    // name-keyed table, and no rider, confuses them.
    const p5 = byId(3932292289)
    const p5of2026 = byId(1969226988)
    expect(p5.map(f => [f.name, f.modelYear])).toEqual([['Cervelo P5 2015', 2015]])
    expect(p5of2026.map(f => [f.name, f.modelYear])).toEqual([['Cervelo P5 2026', 2026]])
    expect(p5[0]?.upgradeScheme).toEqual({ axis: 'duration', tier: 'mid' })
    expect(p5of2026[0]?.upgradeCurve?.flat[0]).toBe(48.4)
    expect(p5[0]?.upgradeCurve?.flat).not.toEqual(p5of2026[0]?.upgradeCurve?.flat)
  })

  it('the Factor One of 2020 and of 2026 both carry their year, on their own measurements', () => {
    const [old, current] = [byId(3469325930), byId(645692457)]
    expect(old.map(f => f.name)).toEqual(['Factor One 2020'])
    expect(current.map(f => f.name)).toEqual(['Factor ONE 2026'])
    // The sheet's 300 W stage 0 rows.
    expect(old[0]?.upgradeCurve?.flat[0]).toBe(51.5)
    expect(current[0]?.upgradeCurve?.flat[0]).toBe(64.6)
  })
})

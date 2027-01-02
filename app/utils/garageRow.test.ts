import { describe, expect, it } from 'vitest'
import type { ComboScore } from '#shared/types/catalog'
import type { GarageComparison, GarageComparisonSetup } from '#shared/types/garageComparison'
import { garageRow, type GarageRowInput } from './garageRow'

const setup = (overrides: Partial<GarageComparisonSetup> = {}): GarageComparisonSetup => ({
  frameId: 7,
  frameName: 'Mine',
  wheelsetName: 'Zipp 808',
  wheelKey: 'zipp',
  upgradeStage: 3,
  finishTimeSec: 1024.3,
  frameSource: 'owned',
  wheelSource: 'owned',
  ...overrides
})

const combo = (frameId: number, wheelKey: string, finishTimeSec: number, level = 3) => ({
  frame: { id: frameId, level, upgradeCurve: [], hasFixedWheels: false },
  wheelset: { key: wheelKey },
  finishTimeSec
}) as unknown as ComboScore

const comparison = (side: Partial<GarageComparisonSetup> = {}, gapSec = 24.3, sameAsBest = false): GarageComparison => ({
  best: setup({ frameId: 1 }),
  garage: { status: 'available', setup: setup(side), gapSec, sameAsBest }
})

const row = (overrides: Partial<GarageRowInput> = {}) => garageRow({
  comparison: comparison(),
  combos: [combo(1, 'cadex', 1000)],
  fastestTimeSec: 1000,
  search: '',
  garageOnly: false,
  ...overrides
})

describe('the Garage row', () => {
  it('has a row of its own where the setup is on none of the rows', () => {
    expect(row()).toMatchObject({ kind: 'extra', frame: 'Mine', detail: 'Zipp 808, stage 3', gap: '+24.30\u2009s', time: '17:04' })
  })

  it.each<[string, number[], number]>([
    ['before the first slower row', [1000, 1024.2, 1024.31, 1030], 2],
    ['after a row it ties with', [1000, 1024.3, 1030], 2],
    ['before rank 1\'s slower neighbour', [1000, 1030], 1],
    ['after every row on screen where none is slower', [1000, 1010], 2],
    ['before the first slower row even where a later one is quicker', [1000, 1025, 1024], 1]
  ])('stands %s', (_, times, at) => {
    expect(row({ combos: times.map((time, index) => combo(index + 20, 'cadex', time)) })).toMatchObject({ kind: 'extra', at })
  })

  it('marks the row the setup is on', () => {
    expect(row({ combos: [combo(1, 'cadex', 1000), combo(7, 'zipp', 1024.3)] }))
      .toMatchObject({ kind: 'marked', key: '7-zipp' })
  })

  it('marks rank 1 where the Garage holds the fastest setup', () => {
    expect(row({ comparison: comparison({ finishTimeSec: 1000 }, 0, true), combos: [combo(7, 'zipp', 1000)] }))
      .toEqual({ kind: 'marked', key: '7-zipp', gapSec: 0 })
  })

  it('does not take the same frame at another stage or on other wheels for it', () => {
    expect(row({ combos: [combo(7, 'zipp', 1010, 4)] })?.kind).toBe('extra')
    expect(row({ combos: [combo(7, 'cadex', 1012)] })?.kind).toBe('extra')
  })

  it.each([
    [1067, '+1:07'],
    [1000.03, '+0.03\u2009s'],
    [1000.06, '+0.06\u2009s'],
    [1000.004, 'fastest']
  ])('prints a finish of %s as %s', (finishTimeSec, gap) => {
    expect(row({ comparison: comparison({ finishTimeSec }, finishTimeSec - 1000) })).toMatchObject({ gap })
  })

  it('says what the organiser supplies, and leaves out what there is not', () => {
    expect(row({ comparison: comparison({ frameSource: 'supplied' }) }))
      .toMatchObject({ detail: 'Zipp 808, stage 3 (frame supplied by the organiser)' })
    expect(row({ comparison: comparison({ wheelsetName: undefined, wheelKey: undefined, upgradeStage: undefined }) }))
      .toMatchObject({ detail: '' })
  })

  it.each<[string, Partial<GarageRowInput>]>([
    ['a search', { search: 'mine' }],
    ['"My garage only"', { garageOnly: true }],
    ['no comparison', { comparison: undefined }],
    ['a Garage missing parts', { comparison: { best: null, garage: { status: 'missing-parts', missing: ['wheels'] } } }],
    ['a negative gap', { comparison: comparison({}, -1) }],
    ['nothing ranked', { combos: [], fastestTimeSec: undefined }]
  ])('is absent under %s', (_, overrides) => {
    expect(row(overrides)).toBeUndefined()
  })
})

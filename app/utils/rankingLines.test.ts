import { describe, expect, it } from 'vitest'
import type { ComboScore } from '#shared/types/catalog'
import { rankingLines, type RankingLinesInput } from './rankingLines'

const row = (gapSec: number, wheels: string | null = 'Disc', wheelOptions = 63) => ({
  frame: {},
  wheelOptions,
  wheelset: wheels === null ? undefined : { name: wheels },
  finishTimeSec: 1000 + gapSec
}) as unknown as ComboScore

const lines = (overrides: Partial<RankingLinesInput> = {}) => rankingLines({
  combos: [row(0), row(1), row(1.5)],
  hasMore: false,
  fastestTimeSec: 1000,
  closeCount: { withinSec: 2, frames: 3, more: false },
  search: '',
  assigned: false,
  allColumns: false,
  garageOnly: false,
  owns: { frames: false, wheels: false },
  unownedStage: 5,
  ...overrides
})

const rows = (count: number) => Array.from({ length: count }, (_, index) => row(index / 100))

describe('the Close count line', () => {
  it('says "All" only of a ranking that arrived whole', () => {
    expect(lines().close).toBe('All 3 frames finish within 2 seconds of each other.')
    expect(lines({ hasMore: true }).close).toBe('The 3 fastest frames finish within 2 seconds of each other.')
  })

  it('says the same after Show more has loaded the last row', () => {
    const closeCount = { withinSec: 2, frames: 12, more: false }
    const before = lines({ combos: rows(9), hasMore: true, closeCount }).close
    expect(before).toBe('The 12 fastest frames finish within 2 seconds of each other.')
    expect(lines({ combos: rows(12), hasMore: false, closeCount }).close).toBe(before)
  })

  it.each([[54, 50], [10, 10], [9, 9], [2, 2]])('says "at least" of an open count of %i', (frames, shown) => {
    expect(lines({ closeCount: { withinSec: 2, frames, more: true } }).close)
      .toBe(`At least ${shown} frames finish within 2 seconds of the fastest.`)
  })

  it('has no line where all an open count says is that the fastest is close to itself', () => {
    expect(lines({ closeCount: { withinSec: 2, frames: 1, more: true } }).close).toBeUndefined()
  })

  it('says how far back the second is where no other frame is close', () => {
    expect(lines({ combos: [row(0), row(16.97)], closeCount: { withinSec: 2, frames: 1, more: false } }).close)
      .toBe('No other frame finishes within 2 seconds of the fastest. The second is 17 s behind.')
  })

  it.each([[2.01, '2.01 s'], [2.04, '2.04 s'], [2.06, '2.1 s']])('never prints a second %s s back as 2.0', (gap, printed) => {
    expect(lines({ combos: [row(0), row(gap)], closeCount: { withinSec: 2, frames: 1, more: false } }).close)
      .toContain(`The second is ${printed} behind.`)
  })

  it('is absent for an Assigned bike, a single row, no rows and no count', () => {
    expect(lines({ assigned: true }).close).toBeUndefined()
    expect(lines({ combos: [row(0)] }).close).toBeUndefined()
    expect(lines({ combos: [] }).close).toBeUndefined()
    expect(lines({ closeCount: undefined }).close).toBeUndefined()
  })

  it('says what gaps are measured to during a search', () => {
    expect(lines({ search: 'disc' }).close).toBe('Gaps are measured to the fastest match.')
  })
})

describe('the shared wheels', () => {
  it('speaks for them where every row is on them', () => {
    const result = lines()
    expect(result.sharedWheel).toBe('Disc')
    expect(result.about).toBe('Every frame shown is quickest on Disc wheels. All are timed at upgrade stage 5. Open a row for other wheels.')
  })

  it('says so where some rows differ', () => {
    expect(lines({ combos: [row(0), row(1), row(1, 'Other')] }).about)
      .toMatch(/^Frames are quickest on Disc wheels unless their row names others\./)
  })

  it('reads them off the first page, so Show more does not change them', () => {
    const later = Array.from({ length: 9 }, () => row(3, 'Other'))
    expect(lines({ combos: [...rows(9), ...later] }).sharedWheel).toBe('Disc')
  })

  it('needs more than half of the rows, and two', () => {
    expect(lines({ combos: [row(0), row(1, 'Other')] }).sharedWheel).toBeUndefined()
    expect(lines({ combos: [row(0)] }).sharedWheel).toBeUndefined()
    expect(lines({ combos: [row(0), row(1), row(1, null), row(1, null)] }).sharedWheel).toBeUndefined()
  })

  it('claims only the owned wheels under "My garage only", where any are owned', () => {
    expect(lines({ garageOnly: true, owns: { frames: false, wheels: true } }).about)
      .toMatch(/^Of your wheels, every frame shown is quickest on Disc\./)
    // Garage fallback: no owned wheels ranks them all.
    expect(lines({ garageOnly: true, owns: { frames: true, wheels: false } }).about)
      .toMatch(/^Every frame shown is quickest on Disc wheels\./)
  })

  it.each([{ search: 'disc' }, { allColumns: true }, { assigned: true }])('is left out for %o', (overrides) => {
    const result = lines(overrides)
    expect(result.sharedWheel).toBeUndefined()
    expect(result.about).toContain('Open a row for other wheels, upgrades and the numbers behind it.')
  })
})

describe('the stage sentence', () => {
  it('follows the Garage and its fallback', () => {
    expect(lines().about).toContain('All are timed at upgrade stage 5.')
    expect(lines({ owns: { frames: true, wheels: false }, unownedStage: 3 }).about)
      .toContain('Frames you don\'t own are timed at stage 3, yours at their own stage.')
    expect(lines({ garageOnly: true, owns: { frames: true, wheels: true } }).about)
      .toContain('Your frames are timed at their own stage.')
    expect(lines({ garageOnly: true, owns: { frames: false, wheels: true } }).about)
      .toContain('All are timed at upgrade stage 5.')
  })

  it('is left out for an Assigned bike', () => {
    expect(lines({ assigned: true }).about).not.toContain('timed')
  })

  it('offers other wheels only where some row has them', () => {
    expect(lines({ assigned: true, combos: [row(0, null, 1)] }).about)
      .toBe('Open a row for its upgrades and the numbers behind it.')
    expect(lines({ combos: [row(0, 'Disc', 1), row(1, 'Disc', 1)] }).about)
      .toMatch(/stage 5\. Open a row for its upgrades and the numbers behind it\.$/)
    expect(lines({ combos: [row(0, 'Disc', 1), row(1)] }).about).toContain('Open a row for other wheels.')
  })
})

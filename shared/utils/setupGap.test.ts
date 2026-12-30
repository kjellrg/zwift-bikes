import { describe, expect, it } from 'vitest'
import { effortWindow, formatSetupGap, gapTakeaway, splitBoundaries, splitGaps } from './setupGap'

describe('formatSetupGap', () => {
  it.each([
    [0, 'equal'],
    [0.04, 'under 0.1 s slower'],
    [-0.04, 'under 0.1 s faster'],
    [0.1, '0.1 s slower'],
    [-3, '3.0 s faster'],
    [8, '8.0 s slower']
  ])('words %s s as %s', (gapSec, text) => {
    expect(formatSetupGap(gapSec)).toBe(text)
  })
})

describe('effortWindow', () => {
  it('leaves half the effort either side, never less than 250 m nor off the Ride', () => {
    expect(effortWindow({ fromM: 4000, toM: 6000 }, 10_000)).toEqual({ fromM: 3000, toM: 7000 })
    expect(effortWindow({ fromM: 9700, toM: 10_000 }, 10_000)).toEqual({ fromM: 9450, toM: 10_000 })
    expect(effortWindow({ fromM: 100, toM: 400 }, 10_000)).toEqual({ fromM: 0, toM: 650 })
  })
})

describe('gapTakeaway', () => {
  it.each([
    [-2.7, 50.8, 'B gains 2.7 s on the KOM but loses 53.5 s on the rest of the ride.'],
    [3, -8, 'B loses 3.0 s on the KOM but gains 11.0 s on the rest of the ride.'],
    [-1, -4, 'B gains 1.0 s on the KOM and gains 3.0 s on the rest of the ride.'],
    [0.01, 5, 'B is level on the KOM but loses 5.0 s on the rest of the ride.'],
    // The rest is what is left of the two rounded figures, so the three always add up.
    [-2.74, -2.66, 'B gains 2.7 s on the KOM but is level on the rest of the ride.']
  ])('words %s s on the effort and %s s overall', (target, finish, text) => {
    expect(gapTakeaway(target, finish, 'the KOM')).toBe(text)
  })
})

describe('splitBoundaries', () => {
  it('covers the Ride once, sorted and without duplicates', () => {
    // A ramp ending at the line, inside a climb that does too.
    expect(splitBoundaries(1000, [{ fromM: 700, toM: 1000 }, { fromM: 400, toM: 1000 }, { fromM: 700, toM: 1000 }]))
      .toEqual([0, 400, 700, 1000])
  })

  it('ignores float noise at a boundary and clamps to the Finish', () => {
    expect(splitBoundaries(1000, [{ fromM: 0.0000001, toM: 999.9999999 }, { fromM: 500, toM: 1200 }])).toEqual([0, 500, 1000])
  })
})

describe('splitGaps', () => {
  it('gives each stretch the change in B minus A, summing to the Finish gap', () => {
    const rows = splitGaps([0, 400, 1000], [0, 40, 100], [0, 41, 98])
    expect(rows).toEqual([{ fromM: 0, toM: 400, gapSec: 1 }, { fromM: 400, toM: 1000, gapSec: -3 }])
  })
})

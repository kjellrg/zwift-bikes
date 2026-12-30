import { describe, expect, it } from 'vitest'
import { formatSetupGap, splitBoundaries, splitGaps } from './setupGap'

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

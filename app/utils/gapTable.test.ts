import { describe, expect, it } from 'vitest'
import type { SectionPass } from '#shared/utils/courseKeySections'
import type { TargetEffort } from '#shared/utils/targetEfforts'
import { gapRows } from './gapTable'

const effort = (fromM: number, toM: number) => ({ name: 'Ramp', inSentence: 'the ramp', lapText: '', fromM, toM }) as TargetEffort
const pass: SectionPass = { fromM: 1000, toM: 5000, lap: 2, gapsM: [], efforts: [{ kind: 'climb', name: 'Alpe', evidence: 'published', fromM: 1000, toM: 5000 }] }
/** One split between each pair of positions, B losing the given seconds on it. */
const splits = (positions: number[], gaps: number[]) => gaps.map((gapSec, i) => ({ fromM: positions[i]!, toM: positions[i + 1]!, gapSec }))
const rows = (...args: Parameters<typeof gapRows>) => gapRows(...args).map(row => [row.name, row.fromM, row.toM, row.gapSec, row.total])

describe('gapRows', () => {
  it('marks what the chosen effort leaves of a Key section, approaching it by its plain name', () => {
    expect(rows(splits([0, 1000, 2000, 3000, 5000, 6000], [1, 2, 3, 4, 5]), effort(2000, 3000), [pass])).toEqual([
      ['Start to Alpe', 0, 1000, 1, 1],
      ['Alpe (first part) · Lap 2', 1000, 2000, 2, 3],
      ['Ramp', 2000, 3000, 3, 6],
      ['Alpe (last part) · Lap 2', 3000, 5000, 4, 10],
      ['Run to the finish', 5000, 6000, 5, 15]
    ])
  })

  it('leaves a section the effort does not cut unmarked', () => {
    const names = gapRows(splits([0, 1000, 5000, 6000, 7000], [1, 1, 1, 1]), effort(6000, 7000), [pass]).map(row => row.name)
    expect(names).toEqual(['Start to Alpe', 'Alpe · Lap 2', 'Approach to the ramp', 'Ramp'])
  })

  it('joins a sliver to a neighbour other than the chosen effort', () => {
    // 30 m of the section before the effort, and 30 m of road after the section.
    expect(rows(splits([0, 1000, 1030, 5000, 5030], [1, 2, 3, 4]), effort(1030, 5000), [pass])).toEqual([
      ['Start to the ramp', 0, 1030, 3, 3],
      ['Ramp', 1030, 5000, 3, 10]
    ])
    expect(rows(splits([0, 2000, 3000, 3030, 9000], [1, 2, 3, 4]), effort(2000, 3000), [])).toEqual([
      ['Start to the ramp', 0, 2000, 1, 1],
      ['Ramp', 2000, 3000, 2, 3],
      ['Run to the finish', 3000, 9000, 7, 10]
    ])
  })

  it('keeps the effort\'s own figure when only a running total can take a sliver', () => {
    expect(rows(splits([0, 30, 1000, 1030], [1, 2, 3]), effort(30, 1000), [])).toEqual([
      ['Ramp', 30, 1000, 2, 6]
    ])
  })
})

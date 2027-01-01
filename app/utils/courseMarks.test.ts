import { describe, expect, it } from 'vitest'
import { getRouteBySlug } from '#shared/utils/catalog'
import { courseFacts } from '#shared/utils/courseFacts'
import { measuredEdges } from '#shared/utils/courseElevation'
import type { SectionPass } from '#shared/utils/courseKeySections'
import { rideForRoute } from '#shared/utils/recommendRide'
import { bandPieces, finishLabel, keyEntries, passFigures, passName, sectionLabels } from './courseMarks'
import { gradeStep } from './gradeSteps'

const facts = (slug: string, laps = 1) => courseFacts(rideForRoute(getRouteBySlug(slug)!, laps))
const effort = (over: Partial<SectionPass['efforts'][number]> = {}) => ({ kind: 'climb' as const, evidence: 'measured' as const, fromM: 0, toM: 530, gradePercent: 4, ...over })
const pass = (...efforts: SectionPass['efforts']): SectionPass => ({ fromM: 0, toM: 3000, efforts, gapsM: efforts.slice(1).map(() => 0) })

describe('pass text', () => {
  it('names one effort, or counts several unless exactly one is named', () => {
    expect(passName(pass(effort()))).toBe('Climb')
    expect(passName(pass(effort(), effort()))).toBe('2 climbs')
    expect(passName(pass(effort({ kind: 'ramp' }), effort({ kind: 'ramp' })))).toBe('2 ramps')
    expect(passName(pass(effort(), effort({ kind: 'ramp' })))).toBe('2 climbs and ramps')
    expect(passName(pass(effort({ name: 'Hilly KOM' }), effort()))).toBe('Hilly KOM +1')
    expect(passName(pass(effort({ name: 'Hilly KOM' }), effort({ name: 'Hilly KOM' })))).toBe('Hilly KOM')
    expect(passName(pass(effort({ name: 'Hilly KOM' }), effort({ name: 'Box Hill' })))).toBe('2 climbs')
    expect(passName(pass(effort(), effort(), effort()))).toBe('3 climbs')
  })

  it('gives the figures of one or two efforts, and a total and the steepest of more', () => {
    expect(passFigures(pass(effort({ toM: 990, gradePercent: 3.3, steep: { fromM: 0, toM: 200, elevationM: 12, gradePercent: 6.1 } })))).toBe('990 m at +3.3%, 200 m at +6.1%')
    expect(passFigures(pass(effort(), effort({ toM: 970, gradePercent: 3.5 })))).toBe('530 m at +4%, 970 m at +3.5%')
    expect(passFigures(pass(effort(), effort(), effort({ gradePercent: 6.6 })))).toBe('1.6 km, up to +6.6%')
    expect(passFigures(pass(effort({ kind: 'gravel', gradePercent: undefined, toM: 800 })))).toBe('800 m')
  })
})

describe('labels and entries', () => {
  it('labels a repeated section once, at its last pass', () => {
    const [jarvis] = sectionLabels(facts('the-classic', 4))
    expect(jarvis).toMatchObject({ name: 'Jarvis KOM, 4 times', when: 'Last one ends 3.5 km to go' })
    expect(jarvis!.at).toBeGreaterThan(0.75)
  })

  it('says the borrowed name of a climb', () => {
    expect(sectionLabels(facts('tropic-rush')).map(label => label.name)).toContain('Rooftop KOM')
  })

  it('says flat or uphill only where the headline describes approach and line', () => {
    expect(finishLabel(facts('tire-bouchon').finish)).toEqual({ name: 'Flat finish', detail: 'Uphill approach', when: 'Last 300 m: +3.2%' })
    expect(finishLabel(facts('tropic-rush').finish).name).toBe('Finish')
    expect(finishLabel(facts('tempus-fugit').finish)).toEqual({ name: 'Finish', detail: 'Gradient not measured' })
  })

  it('has a chip and an accessible name of its own for every pass and the Finish', () => {
    for (const [slug, laps] of [['tire-bouchon', 1], ['yorkshire-double-loop', 1], ['tropic-rush', 1], ['the-classic', 4]] as const) {
      const entries = keyEntries(facts(slug, laps))
      expect(new Set(entries.map(entry => entry.chip)).size, slug).toBe(entries.length)
      expect(new Set(entries.map(entry => entry.label)).size, slug).toBe(entries.length)
      for (const entry of entries) expect(entry.label).toContain(entry.chip)
    }
    expect(keyEntries(facts('the-classic', 4)).map(entry => entry.chip).slice(0, 2)).toEqual(['Jarvis KOM +3.1%, lap 1', 'Jarvis KOM +3.1%, lap 2'])
  })
})

describe('bands', () => {
  it('steps at 2, 4, 6 and 8 percent, with descents at none', () => {
    expect([-5, 1.9, 2, 4, 6, 8, 12].map(gradeStep)).toEqual([0, 0, 1, 2, 3, 4, 4])
  })

  it('covers a pass without holes, cut at the samples and merged by step', () => {
    const ride = rideForRoute(getRouteBySlug('tropic-rush')!, 1)
    const { keySections, totalM } = courseFacts(ride)
    for (const { passes } of keySections) {
      for (const one of passes) {
        const pieces = bandPieces(one, measuredEdges(ride.route, 1), totalM)
        expect(pieces[0]!.from * totalM).toBeCloseTo(one.fromM, 3)
        expect(pieces.at(-1)!.to * totalM).toBeCloseTo(one.toM, 3)
        for (let i = 1; i < pieces.length; i++) {
          expect(pieces[i]!.from).toBeCloseTo(pieces[i - 1]!.to, 9)
          expect(pieces[i]!.step).not.toBe(pieces[i - 1]!.step)
        }
      }
    }
  })

  it('takes the effort\'s own gradient where the road is not measured, or none', () => {
    const climb = pass(effort({ fromM: 0, toM: 3000, gradePercent: 7 }))
    expect(bandPieces(climb, [], 3000)).toEqual([{ from: 0, to: 1, step: 3 }])
    expect(bandPieces(pass(effort({ kind: 'gravel', toM: 3000, gradePercent: undefined })), [], 3000)).toEqual([{ from: 0, to: 1, step: 0 }])
  })
})

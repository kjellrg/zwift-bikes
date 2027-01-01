import { describe, expect, it } from 'vitest'
import { getRouteBySlug, getRoutesWithMeta } from '#shared/utils/catalog'
import { maxLapsForRoute } from '#shared/utils/routeLaps'
import { courseFacts } from '#shared/utils/courseFacts'
import { measuredEdges } from '#shared/utils/courseElevation'
import { SUSTAINED_MIN_M, SUSTAINED_MIN_PERCENT, RAMP_MIN_PERCENT, RAMP_WINDOWS_M, steepRamps } from '#shared/utils/courseClimbing'
import { finishLabel } from '#shared/utils/courseFinish'
import { keySections, overlapM, sectionPasses, type SectionPass } from '#shared/utils/courseKeySections'
import { rideForRoute } from '#shared/utils/recommendRide'
import { targetEfforts } from '#shared/utils/targetEfforts'
import { findTarget } from './compareShortcut'
import { bandPieces, keyEntries, passFigures, passName, sectionLabels } from './courseMarks'
import { gradeStep } from './gradeSteps'

const facts = (slug: string, laps = 1) => courseFacts(rideForRoute(getRouteBySlug(slug)!, laps))
const effort = (over: Partial<SectionPass['efforts'][number]> = {}) => ({ kind: 'climb' as const, evidence: 'measured' as const, fromM: 0, toM: 530, gradePercent: 4, ...over })
const pass = (...efforts: SectionPass['efforts']): SectionPass => ({ fromM: 0, toM: 3000, efforts, gapsM: efforts.slice(1).map(() => 0) })

describe('pass text', () => {
  it('names one effort, or counts several unless a name or a kind tells two apart', () => {
    expect(passName(pass(effort()))).toBe('Climb')
    expect(passName(pass(effort(), effort()))).toBe('2 climbs')
    expect(passName(pass(effort({ kind: 'ramp' }), effort({ kind: 'ramp' })))).toBe('2 ramps')
    expect(passName(pass(effort(), effort({ kind: 'ramp' })))).toBe('Climb and ramp')
    expect(passName(pass(effort({ name: 'Hilly KOM' }), effort()))).toBe('Hilly KOM and climb')
    expect(passName(pass(effort(), effort({ name: 'Hilly KOM' })))).toBe('Climb and Hilly KOM')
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

describe('a pass of one named and one unnamed effort', () => {
  it('names both in the label, the row and the chip, each gradient beside its own', () => {
    const { keySections, totalM, finish } = courseFacts(rideForRoute(getRouteBySlug('hilly-route')!, 1))
    const named = effort({ name: 'Yorkshire KOM Rev.', fromM: 1000, toM: 2000, gradePercent: 3.8 })
    const first = effort({ fromM: 0, toM: 900 })
    const made = { keySections: [{ ...keySections[0]!, number: 1, passes: [{ fromM: 0, toM: 2000, efforts: [first, named], gapsM: [100] }] }], totalM, finish }
    const [entry] = keyEntries(made)
    expect(entry!.name).toBe('Climb and Yorkshire KOM Rev.')
    expect(entry!.chip).toBe('Climb +4% and Yorkshire KOM Rev. +3.8%')
    expect(sectionLabels(made)[0]!.name).toBe('Climb and Yorkshire KOM Rev.')
  })
})

describe('a climb segment', () => {
  it('calls its own climbing by the segment\'s name, and leaves gravel as gravel', () => {
    expect(passName(pass(effort(), effort(), effort()), 'Alpe du Zwift')).toBe('Alpe du Zwift')
    expect(passName(pass(effort()), 'Box Hill')).toBe('Box Hill')
    expect(passName(pass(effort({ kind: 'gravel' })), 'Box Hill')).toBe('Gravel')
  })
})

describe('a course with no Key sections', () => {
  it('lists the Finish alone', () => {
    const course = facts('tempus-fugit')
    expect(course.keySections).toEqual([])
    expect(keyEntries(course).map(entry => entry.key)).toEqual(['finish'])
    expect(sectionLabels(course)).toEqual([])
  })
})

const everyRide = () => getRoutesWithMeta().flatMap(route =>
  Array.from({ length: Math.min(3, route.lap ? maxLapsForRoute(route) : 1) }, (_, i) => rideForRoute(route, i + 1)))

describe('compare chips over the catalog', () => {
  it('open an effort that has what the chip says', () => {
    const wrong: string[] = []
    for (const ride of everyRide()) {
      const targets = targetEfforts(ride)
      for (const entry of keyEntries(courseFacts(ride))) {
        const found = findTarget(targets, entry.to)
        const where = `${ride.route.slug} x${ride.laps} "${entry.chip}"`
        if (!found) wrong.push(`${where}: nothing`)
        else if ('name' in entry.to && found.name !== entry.to.name) wrong.push(`${where}: ${found.name}`)
      }
    }
    expect(wrong).toEqual([])
  }, 60_000)
})

describe('lending names', () => {
  it('changes no Key section', () => {
    // Climbs whose names can only be lent: too small to be an effort on their
    // published facts, and naming no ramp. Blank them and nothing is borrowed.
    let lent = 0
    for (const ride of everyRide()) {
      const totalM = ride.totals.distanceKm * 1000
      const edges = measuredEdges(ride.route, ride.laps)
      const ramps = steepRamps(edges)
      const blanked = {
        ...ride,
        climbs: ride.climbs.map((climb) => {
          const span = { fromM: climb.rideFromKm * 1000, toM: Math.min(climb.rideToKm * 1000, totalM) }
          const lengthM = span.toM - span.fromM
          const effort = (lengthM >= SUSTAINED_MIN_M && climb.avgGradePercent >= SUSTAINED_MIN_PERCENT) || (lengthM >= RAMP_WINDOWS_M[0] && climb.avgGradePercent >= RAMP_MIN_PERCENT)
          const namesRamp = ramps.some(ramp => overlapM(span, ramp) >= (ramp.toM - ramp.fromM) / 2)
          return effort || namesRamp ? climb : { ...climb, name: '' }
        })
      }
      const shape = (of: typeof ride) => ({
        key: keySections(of, edges, totalM).map(section => ({ ...section, passes: section.passes.map(nameless) })),
        all: sectionPasses(of, edges, totalM).map(nameless)
      })
      const nameless = (one: SectionPass) => ({ ...one, efforts: one.efforts.map(({ name: _name, ...rest }) => rest) })
      expect(shape(ride), `${ride.route.slug} x${ride.laps}`).toEqual(shape(blanked))
      const names = (of: typeof ride) => JSON.stringify(sectionPasses(of, edges, totalM).map(one => one.efforts.map(each => each.name ?? '')))
      if (names(ride) !== names(blanked)) lent++
    }
    expect(lent).toBeGreaterThan(20)
  }, 60_000)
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
        const pieces = bandPieces([one], measuredEdges(ride.route, 1), totalM)
        expect(pieces[0]!.from * totalM).toBeCloseTo(one.fromM, 3)
        expect(pieces.at(-1)!.to * totalM).toBeCloseTo(one.toM, 3)
        for (let i = 1; i < pieces.length; i++) {
          expect(pieces[i]!.from).toBeCloseTo(pieces[i - 1]!.to, 9)
          expect(pieces[i]!.step).not.toBe(pieces[i - 1]!.step)
        }
      }
    }
  })

  it('paints road that two passes share once', () => {
    const gravel = { ...pass(effort({ kind: 'gravel', toM: 3000, gradePercent: undefined })), toM: 3000 }
    const climb = { ...pass(effort({ fromM: 1000, toM: 2000, gradePercent: 7 })), fromM: 1000, toM: 2000 }
    expect(bandPieces([gravel, climb], [], 4000)).toEqual([
      { from: 0, to: 0.25, step: 0 },
      { from: 0.25, to: 0.5, step: 3 },
      { from: 0.5, to: 0.75, step: 0 }
    ])
    for (const slug of ['jungle-circuit', 'climb-control', 'pacific-pursuit', 'the-big-ring']) {
      const ride = rideForRoute(getRouteBySlug(slug)!, 1)
      const { keySections, totalM } = courseFacts(ride)
      const pieces = bandPieces(keySections.flatMap(section => section.passes), measuredEdges(ride.route, 1), totalM)
      for (let i = 1; i < pieces.length; i++) expect(pieces[i]!.from, slug).toBeGreaterThanOrEqual(pieces[i - 1]!.to - 1e-9)
    }
  })

  it('takes the effort\'s own gradient where the road is not measured, or none', () => {
    const climb = pass(effort({ fromM: 0, toM: 3000, gradePercent: 7 }))
    expect(bandPieces([climb], [], 3000)).toEqual([{ from: 0, to: 1, step: 3 }])
    expect(bandPieces([pass(effort({ kind: 'gravel', toM: 3000, gradePercent: undefined }))], [], 3000)).toEqual([{ from: 0, to: 1, step: 0 }])
  })
})

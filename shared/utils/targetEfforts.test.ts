import { describe, expect, it } from 'vitest'
import { getRouteBySlug } from './catalog'
import { rideForRoute } from './recommendRide'
import { routeAsRidden } from './routeLaps'
import { sectionName, targetEfforts } from './targetEfforts'

const route = (slug: string) => getRouteBySlug(slug)!
const find = (slug: string, laps: number, includeLeadIn = true) => targetEfforts(rideForRoute(route(slug), laps, false, includeLeadIn))

describe('targetEfforts', () => {
  it('lists every pass of a climb and sprint on a lead-in plus two lap Ride', () => {
    const efforts = find('figure-8', 2)
    const kom = efforts.filter(effort => effort.id.startsWith('c:zwift-kom:'))
    expect(kom.map(effort => effort.id)).toEqual(['c:zwift-kom:1', 'c:zwift-kom:2'])
    expect(kom[1]!.label).toBe(`${kom[1]!.name} · +5% · Lap 2 · 51.7–52.6 km`)
    // Figure 8's sprints are not all in the Key sections, and every pass is offered.
    expect(efforts.filter(effort => effort.kind === 'sprint')).toHaveLength(4)
  })

  it('keeps a lap occurrence\'s identity when the Lead-in is left out, moving its distances', () => {
    const withLeadIn = find('figure-8', 2).find(effort => effort.id === 'c:zwift-kom:2')!
    const without = find('figure-8', 2, false).find(effort => effort.id === 'c:zwift-kom:2')!
    expect(withLeadIn.fromM - without.fromM).toBeCloseTo(492, 0)
  })

  it('drops later laps from a shortened race', () => {
    const shortened = targetEfforts(rideForRoute(routeAsRidden(route('figure-8'), 1), 1))
    expect(shortened.map(effort => effort.id)).toContain('c:zwift-kom:1')
    expect(shortened.map(effort => effort.id)).not.toContain('c:zwift-kom:2')
  })

  it('offers only the Finish distances that fit, the final kilometre included', () => {
    const finishes = (ride: ReturnType<typeof rideForRoute>) => targetEfforts(ride).filter(effort => effort.kind === 'finish').map(effort => effort.id)
    const full = rideForRoute(route('figure-8'), 1)
    expect(finishes(full)).toEqual(['f:1000', 'f:500', 'f:300'])
    const short = { ...full, totals: { ...full.totals, distanceKm: 0.4 } }
    expect(finishes(short)).toEqual(['f:300'])
  })

  it('offers Key section passes, and a steep ramp inside a climb, as targets of their own', () => {
    const efforts = find('road-to-sky', 1)
    const climb = efforts.find(effort => effort.id === 'c:alpe-du-zwift:1')!
    const sections = efforts.filter(effort => effort.kind === 'section')
    expect(sections.length).toBeGreaterThan(0)
    expect(sections.some(effort => effort.fromM >= climb.fromM && effort.toM <= climb.toM)).toBe(true)
    // Nothing repeats the climb's own stretch under another id.
    expect(sections.filter(effort => Math.abs(effort.fromM - climb.fromM) < 50 && Math.abs(effort.toM - climb.toM) < 50)).toEqual([])
    expect(new Set(efforts.map(effort => effort.id)).size).toBe(efforts.length)
  })

  it('reads a name that opens without one of its own with "the"', () => {
    const climb = { kind: 'climb' as const, evidence: 'measured' as const, fromM: 0, toM: 1000 }
    expect(sectionName([climb]).inSentence).toBe('the climb')
    expect(sectionName([climb, { ...climb, name: 'Hilly KOM' }]).inSentence).toBe('the climb + Hilly KOM')
    expect(sectionName([{ ...climb, name: 'Hilly KOM' }]).inSentence).toBe('Hilly KOM')
  })

  it('keeps that wording on a steep ramp and a Finish', () => {
    const named = find('road-to-sky', 1)
    expect(named.find(effort => effort.id === 'f:300')!.inSentence).toBe('the final 300 m')
    // A climb inside no named one.
    const unnamed = find('lady-liberty', 1)
    expect(unnamed.find(effort => effort.name === 'Climb steep ramp')?.inSentence).toBe('the climb steep ramp')
  })

  it('explains an occurrence the Finish cuts short rather than timing it as complete', () => {
    const ride = rideForRoute(route('figure-8'), 1)
    const clipped = { ...ride, climbs: ride.climbs.map(climb => ({ ...climb, rideToKm: climb.rideFromKm + 0.1 })) }
    const kom = targetEfforts(clipped).find(effort => effort.id === 'c:zwift-kom:1')!
    expect(kom.unavailable).toBe('The Ride ends before this climb does')
  })

  it('explains unmeasured stretches without disabling the measured ones', () => {
    const whole = route('figure-8')
    const unmeasured = rideForRoute({ ...whole, terrain: { ...whole.terrain, elevationProfile: undefined } }, 1)
    const efforts = targetEfforts(unmeasured)
    expect(efforts.find(effort => effort.id === 'f:300')!.unavailable).toBe('No measured elevation here')
    expect(efforts.find(effort => effort.kind === 'sprint')!.unavailable).toBe('No measured elevation here')
    // A named climb is modelled from its published facts, so it stays.
    expect(efforts.find(effort => effort.id === 'c:zwift-kom:1')!.unavailable).toBeUndefined()
  })

  it('lends a measured climb the name of the one it lies inside, said once', () => {
    expect(find('tropic-rush', 1).some(effort => effort.kind === 'section' && effort.name === 'Rooftop KOM')).toBe(true)
    const climb = { kind: 'climb' as const, name: 'Rooftop KOM', evidence: 'measured' as const, fromM: 0, toM: 1000 }
    expect(sectionName([climb, climb])).toEqual({ name: 'Rooftop KOM', inSentence: 'Rooftop KOM' })
  })

  it('shows the gradient of every effort that has one, which tells a climb from its steep part', () => {
    const rooftop = find('tropic-rush', 1).filter(effort => effort.name === 'Rooftop KOM')
    expect(rooftop.map(effort => effort.gradeText)).toEqual(['+2.7%', '+3.3%'])
    expect(rooftop[1]!.label).toBe(`Rooftop KOM · +3.3% · ${rooftop[1]!.rangeText}`)
    expect(find('tire-bouchon', 1).find(effort => effort.id === 'f:300')!.gradeText).toBe('+3.2%')
  })
})

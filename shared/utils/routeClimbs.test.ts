import { describe, expect, it } from 'vitest'
import { routes, segments } from 'zwift-data'
import type { RouteWithMeta } from '../types/catalog'
import { ROUTE_LEAD_IN_PLACEMENTS, getLeadInPlacements } from '../data/routeLeadInPlacements'
import { getRouteBySlug } from './catalog'
import { getRouteClimbs, getRouteSprints, placementsAreRideRelative } from './routeClimbs'
import { routeWithoutLeadIn } from './routeLaps'

const routeBySlug = (slug: string) => {
  const route = routes.find(r => r.slug === slug)
  expect(route, `zwift-data no longer has a route "${slug}"`).toBeDefined()
  return route!
}

describe('placementsAreRideRelative', () => {
  it('detects lutscher-style routes, whose placements run past the lap', () => {
    // lutscher: 13.7km lap, 10.8km lead-in, Innsbruck KOM placed at km
    // 16.8-24.2 - only a ride coordinate can reach 24km on a 13.7km lap.
    expect(placementsAreRideRelative(routeBySlug('lutscher'))).toBe(true)
    expect(placementsAreRideRelative(routeBySlug('lutscher-ccw'))).toBe(true)
  })

  it('reads the Alpe host routes as lap-relative despite their big lead-ins', () => {
    // Issue #126: assuming ride-relative here shifted the Alpe's placement
    // ~2.3-2.8km early, into the jungle dirt.
    expect(placementsAreRideRelative(routeBySlug('accelerate-to-elevate'))).toBe(false)
    expect(placementsAreRideRelative(routeBySlug('tour-of-fire-and-ice'))).toBe(false)
    expect(placementsAreRideRelative(routeBySlug('road-to-sky'))).toBe(false)
  })
})

describe('getRouteClimbs placement frames', () => {
  it('keeps the lead-in subtraction on ride-relative routes (lutscher, both KOM occurrences)', () => {
    const climbs = getRouteClimbs(routeBySlug('lutscher'))
    const koms = climbs.filter(c => c.slug === 'innsbruck-kom')
    expect(koms).toHaveLength(2)
    const leadInOccurrence = koms.find(c => !c.perLap)
    const lapOccurrence = koms.find(c => c.perLap)
    // Lead-in occurrence keeps its ride coordinate; the lap one is rebased.
    expect(leadInOccurrence?.fromKm).toBeCloseTo(3.13, 1)
    expect(lapOccurrence?.fromKm).toBeCloseTo(6.01, 1)
  })

  it('uses raw positions and perLap=true on lap-relative routes', () => {
    // tour-of-fire-and-ice (2.765km lead-in): the Alpe placement is already
    // lap-relative at km 12.86 - subtracting the lead-in put it at 10.09,
    // 2.77km into the jungle.
    const climbs = getRouteClimbs(routeBySlug('tour-of-fire-and-ice'))
    const alpe = climbs.find(c => c.slug === 'alpe-du-zwift')
    expect(alpe?.perLap).toBe(true)
    expect(alpe?.fromKm).toBeCloseTo(12.86, 1)

    // glyph-heights (8.62km lead-in): the Itza KOM at raw km 0.60 was
    // misclassified as a lead-in-only climb; it is a lap climb.
    const glyph = getRouteClimbs(routeBySlug('glyph-heights'))
    const itza = glyph.find(c => c.slug.includes('itza'))
    expect(itza?.perLap).toBe(true)
    expect(itza?.fromKm).toBeCloseTo(0.60, 1)
  })
})

describe('getRouteSprints placement frames', () => {
  it('rebases lap sprints on ride-relative routes and agrees with the climbs about the frame', () => {
    // shisa-shakedown (4.04km lead-in, ride-relative): zwift-data places the
    // railway sprint at ride km 17.75, which is lap km 13.71 once the lead-in
    // is subtracted - the same subtraction its two KOMs get.
    const route = routeBySlug('shisa-shakedown')
    expect(placementsAreRideRelative(route)).toBe(true)
    const sprints = getRouteSprints(route)
    const railway = sprints.find(s => s.slug === 'railway-sprint')
    expect(railway?.perLap).toBe(true)
    expect(railway?.fromKm).toBeCloseTo(13.71, 1)
    expect(railway?.type).toBe('sprint')
    expect(getRouteClimbs(route).every(c => c.perLap)).toBe(true)
  })

  it('uses raw positions on lap-relative routes despite a big lead-in', () => {
    // sugar-cookie (5.66km lead-in, lap-relative): the woodland sprint is
    // already a lap position at km 15.14; subtracting the lead-in would move
    // it 5.66km early, the issue #126 failure mode.
    const route = routeBySlug('sugar-cookie')
    expect(placementsAreRideRelative(route)).toBe(false)
    const woodland = getRouteSprints(route).find(s => s.slug === 'woodland-sprint')
    expect(woodland?.perLap).toBe(true)
    expect(woodland?.fromKm).toBeCloseTo(15.14, 1)
  })

  it('places every sprint a route lists, gradient data or not', () => {
    // Unlike climbs, a sprint with no published gradient is kept (as flat)
    // rather than skipped: most sprints have no gradient data at all, and a
    // sprint that vanished from the profile would read as "no sprint here".
    const sprintSlugs = new Set(segments.filter(s => s.type === 'sprint').map(s => s.slug))
    const missing = routes.filter((route) => {
      const listed = [...route.segmentsOnRoute ?? [], ...getLeadInPlacements(route.slug)]
        .filter(p => sprintSlugs.has(p.segment) && p.to > p.from).length
      return listed !== getRouteSprints(route).length
    }).map(r => r.slug)
    expect(missing).toEqual([])
    const placed = routes.flatMap(route => getRouteSprints(route))
    expect(placed.filter(s => s.elevationM === 0 && s.avgGradePercent === 0).length).toBeGreaterThan(0)
  })
})

describe('lead-in placements kept by hand', () => {
  const passes = (route: RouteWithMeta) => [...route.terrain.climbs, ...route.terrain.sprints]
    .sort((a, b) => Number(a.perLap) - Number(b.perLap) || a.fromKm - b.fromKm)
    .map(p => [p.slug, p.perLap ? 'lap' : 'lead-in', Math.round(p.fromKm * 10) / 10])

  it('gives Better Lap Than Never its lead-in passes beside the lap ones', () => {
    const route = getRouteBySlug('better-lap-than-never')!
    const onTheLap = [
      ['acropolis-sprint-rev', 'lap', 4.7],
      ['stoneway-sprint-rev', 'lap', 7.3],
      ['mayan-mountainside-kom', 'lap', 8.7],
      ['itza-kom', 'lap', 11.3]
    ]
    expect(passes(route)).toEqual([
      ['jarvis-sprint-rev', 'lead-in', 3.8],
      ['jarvis-kom-rev', 'lead-in', 4.3],
      ['sunset-sprint-rev', 'lead-in', 21.7],
      ['mayan-mountainside-kom', 'lead-in', 28.8],
      ['itza-kom', 'lead-in', 31.4],
      ...onTheLap
    ])
    expect(passes(routeWithoutLeadIn(route))).toEqual(onTheLap)
  })

  it('name a real route and segment, inside a lead-in the catalog cannot place itself', () => {
    const segmentSlugs = new Set(segments.map(s => s.slug))
    for (const [slug, placements] of Object.entries(ROUTE_LEAD_IN_PLACEMENTS)) {
      const route = getRouteBySlug(slug)!
      expect(route, slug).toBeDefined()
      // Once the package's own placements reach the lead-in, the entry is a second copy of them.
      expect(placementsAreRideRelative(route), `delete the "${slug}" entry`).toBe(false)
      for (const { segment, from, to } of placements) {
        expect(segmentSlugs, segment).toContain(segment)
        expect(from, segment).toBeGreaterThanOrEqual(0)
        expect(to, segment).toBeGreaterThan(from)
        expect(to, segment).toBeLessThanOrEqual(route.leadInDistance!)
      }
    }
  })
})

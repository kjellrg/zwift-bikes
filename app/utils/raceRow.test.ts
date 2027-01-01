import { describe, expect, it } from 'vitest'
import type { EventRaceCategoryWithRoute, EventRaceRoute, EventRaceWithRoute } from '../../shared/types/events'
import { groupTiles, raceCourseLines, raceTile, stageTiles, type RaceCourseLine } from './raceRow'

const innsbruck: EventRaceRoute = { slug: 'innsbruckring', name: 'Innsbruckring', world: 'innsbruck', worldName: 'Innsbruck', distance: 8.8, elevation: 77 }

function group(overrides: Partial<EventRaceCategoryWithRoute>): EventRaceCategoryWithRoute {
  return { cats: ['A', 'B'], routeSlug: 'innsbruckring', routeName: 'Innsbruckring', laps: 4, route: innsbruck, ...overrides }
}

/** A line as the row prints it. */
const printed = (line: RaceCourseLine) => [line.place, line.figures].filter(Boolean).join(' · ')

function race(categories: EventRaceCategoryWithRoute[]): EventRaceWithRoute {
  return { slug: 'round-1-week-2', round: 1, week: 2, date: '2026-09-29', format: 'points', updatedAt: '2026-09-01', categories }
}

describe('raceCourseLines', () => {
  it('gives the organiser\'s distance and elevation together where they differ from this site\'s totals', () => {
    const lines = raceCourseLines(race([group({
      officialDistanceKm: 35.4,
      officialElevationM: 309,
      computed: { laps: 4, distanceKm: 36.1, elevationM: 312 }
    })]))
    expect(lines).toEqual([{ key: 'A/B', label: undefined, place: 'Innsbruckring, Innsbruck', figures: '35.4 km / 309 m', distanceKm: 35.4 }])
  })

  it('gives this site\'s totals, as the race page does, where the organiser\'s agree with them', () => {
    const lines = raceCourseLines(race([group({
      officialDistanceKm: 19.6,
      officialElevationM: 123,
      computed: { laps: 1, distanceKm: 19.58, elevationM: 124.2 }
    })]))
    expect(printed(lines[0]!)).toBe('Innsbruckring, Innsbruck · 19.6 km / 124 m')
  })

  it('falls back to the computed totals where the organiser published none', () => {
    const lines = raceCourseLines(race([group({ computed: { laps: 4, distanceKm: 36.14, elevationM: 311.6 } })]))
    expect(printed(lines[0]!)).toBe('Innsbruckring, Innsbruck · 36.1 km / 312 m')
  })

  it('takes each figure from wherever it is known, one without the other', () => {
    const lines = raceCourseLines(race([group({ officialDistanceKm: 35.4, computed: { laps: 4, distanceKm: 36.1, elevationM: 312 } })]))
    expect(printed(lines[0]!)).toBe('Innsbruckring, Innsbruck · 35.4 km / 312 m')
    // A course off the catalog has only what the organiser published.
    const unlisted = raceCourseLines(race([group({ routeSlug: undefined, route: undefined, routeName: 'Exclusive Loop', officialDistanceKm: 30 })]))
    expect(printed(unlisted[0]!)).toBe('Exclusive Loop · 30.0 km')
  })

  it('names one course once when every group rides it', () => {
    const lines = raceCourseLines(race([
      group({ cats: ['A', 'B'], officialDistanceKm: 35.4, officialElevationM: 309 }),
      group({ cats: ['C', 'D'], officialDistanceKm: 35.4, officialElevationM: 309 })
    ]))
    expect(lines).toEqual([{ key: 'A/B, C/D', label: undefined, place: 'Innsbruckring, Innsbruck', figures: '35.4 km / 309 m', distanceKm: 35.4 }])
  })

  it('gives groups that differ only in elevation a line each, labelled', () => {
    const lines = raceCourseLines(race([
      group({ cats: ['A', 'B'], officialDistanceKm: 35.4, officialElevationM: 309 }),
      group({ cats: ['C', 'D'], officialDistanceKm: 35.4, officialElevationM: 280 })
    ]))
    expect(lines.map(line => [line.label, printed(line)])).toEqual([
      ['A/B', 'Innsbruckring, Innsbruck · 35.4 km / 309 m'],
      ['C/D', 'Innsbruckring, Innsbruck · 35.4 km / 280 m']
    ])
  })

  it('says the route is to come for a group with no course named', () => {
    const lines = raceCourseLines(race([group({ routeSlug: undefined, routeName: undefined, route: undefined })]))
    expect(printed(lines[0]!)).toBe('Route to come')
  })
})

describe('groupTiles', () => {
  it('puts a group\'s own PowerUps on its tile, and the race\'s on the others', () => {
    const tiles = groupTiles({
      ...race([group({}), group({ cats: ['C', 'D'], powerups: { allowed: ['feather'] } })]),
      powerups: { allowed: ['burrito', 'feather'] }
    }, 'zrl')
    expect(tiles.map(tile => tile.powerups)).toEqual(['PowerUps: Burrito, Feather', 'PowerUps: Feather'])
  })
  it('gives each Category group a tile that opens the race on it, with laps where they are the split', () => {
    const tiles = groupTiles(race([
      group({ officialDistanceKm: 35.4, officialElevationM: 309 }),
      group({ cats: ['C', 'D'], laps: 3, officialDistanceKm: 26.6, officialElevationM: 232 })
    ]), 'zrl')
    expect(tiles.map(tile => [tile.title, tile.to, tile.courses[0]!.figures])).toEqual([
      ['A/B', '/events/zrl/round-1-week-2', '4 laps · 35.4 km / 309 m'],
      ['C/D', '/events/zrl/round-1-week-2?group=1', '3 laps · 26.6 km / 232 m']
    ])
  })
})

describe('raceTile', () => {
  it('draws a race with nothing to choose as one tile naming its riders, its course and its PowerUps', () => {
    const tile = raceTile({ ...race([group({ cats: ['A', 'B', 'C', 'D'] })]), powerups: { allowed: [] } }, 'zrl', 'Round 1 Week 2, Tue 29 Sep')
    expect([tile.title, tile.to, tile.powerups]).toEqual(['All categories', '/events/zrl/round-1-week-2', 'No PowerUps'])
  })
})

describe('stageTiles', () => {
  const half = (length: 'short' | 'long', overrides: Partial<EventRaceWithRoute>): EventRaceWithRoute =>
    ({ ...race([group({ cats: [], label: 'All categories' })]), slug: `stage-5-${length}`, week: 5, length, format: 'scratch', ...overrides })

  it('puts each race\'s own PowerUps on its tile, and says when there are none', () => {
    const tiles = stageTiles([half('short', { powerups: { allowed: ['draft', 'aero'] } }), half('long', { powerups: { allowed: [] } })], 'tdz')
    expect(tiles.map(tile => [tile.title, tile.name, tile.to, tile.powerups])).toEqual([
      ['Short', 'Stage 5 short race', '/events/tdz/stage-5-short', 'PowerUps: Draft, Aero'],
      ['Long', 'Stage 5 long race', '/events/tdz/stage-5-long', 'No PowerUps']
    ])
    // Not published is not the same as none.
    expect(stageTiles([half('short', {})], 'tdz')[0]!.powerups).toBeUndefined()
  })

  const distance = (...groups: Partial<EventRaceCategoryWithRoute>[]) =>
    stageTiles([half('short', { categories: groups.map(group) })], 'tdz')[0]!.distance

  it('gives the distance alone, without the climbing', () => {
    expect(distance({ officialDistanceKm: 19.6, officialElevationM: 124 })).toBe('19.6 km')
  })

  it('gives one figure where groups ride the same distance, and the shortest to the longest where they don\'t', () => {
    expect(distance({ officialDistanceKm: 35.4, officialElevationM: 309 }, { cats: ['C', 'D'], officialDistanceKm: 35.4, officialElevationM: 280 })).toBe('35.4 km')
    expect(distance({ officialDistanceKm: 35.4 }, { cats: ['C', 'D'], officialDistanceKm: 26.6 })).toBe('26.6–35.4 km')
  })

  it('gives no distance where any group\'s is not known, rather than part of the range', () => {
    const unknown = { cats: ['C', 'D'] as EventRaceCategoryWithRoute['cats'], routeSlug: undefined, route: undefined, routeName: 'Exclusive Loop' }
    expect(distance(unknown)).toBeUndefined()
    expect(distance({ officialDistanceKm: 35.4 }, unknown)).toBeUndefined()
  })

  it('gives a race we can\'t rank no link, and says why', () => {
    const [tile] = stageTiles([half('long', { categories: [group({ routeSlug: undefined, route: undefined, routeName: 'Ring Leader' })] })], 'tdz')
    expect(tile!.to).toBeUndefined()
    expect(tile!.reason).toContain('isn\'t in our route data')
    expect(tile!.courses[0]!.place).toBe('Ring Leader')
  })
})

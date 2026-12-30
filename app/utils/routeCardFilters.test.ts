import { describe, expect, it } from 'vitest'
import type { RouteCardData } from '#shared/utils/routeCards'
import { filterRouteCards, NO_ROUTE_FILTERS, sortRouteCards, upcomingRouteDays, type RouteCardFilters, type RouteSort } from './routeCardFilters'

const card = (slug: string, overrides: Partial<RouteCardData> = {}): RouteCardData => ({
  slug,
  name: slug.replace(/-/g, ' '),
  world: 'watopia',
  worldName: 'Watopia',
  distance: 20,
  elevation: 200,
  climbRatio: 10,
  terrain: 'rolling',
  eventOnly: false,
  gravel: false,
  cobble: false,
  shape: undefined,
  ...overrides
})

const slugs = (cards: RouteCardData[]) => cards.map(entry => entry.slug)
const only = (filters: Partial<RouteCardFilters>) => ({ ...NO_ROUTE_FILTERS, ...filters })

describe('filterRouteCards', () => {
  const cards = [
    card('road-to-sky', { distance: 17, elevation: 1060, terrain: 'mountainous' }),
    card('tempus-fugit', { distance: 19, elevation: 30, terrain: 'flat' }),
    card('the-muckle-yin', { world: 'scotland', worldName: 'Scotland', gravel: true, distance: 23, elevation: 250 }),
    card('cobbled-climbs', { world: 'richmond', worldName: 'Richmond', cobble: true, distance: 88, elevation: 1000, terrain: 'hilly' })
  ]

  it('keeps every card, in order, with no filter set', () => {
    expect(slugs(filterRouteCards(cards, NO_ROUTE_FILTERS))).toEqual(slugs(cards))
  })

  it('searches the name the way the listing endpoint did: trimmed, any case, anywhere in it', () => {
    expect(slugs(filterRouteCards(cards, only({ search: '  FUGIT ' })))).toEqual(['tempus-fugit'])
    expect(slugs(filterRouteCards(cards, only({ search: '   ' })))).toEqual(slugs(cards))
  })

  it('searches the way the homepage search does (#331): accents, punctuation and the world\'s name', () => {
    const named = [
      card('champs-elysees', { name: 'Champs-Élysées', world: 'paris', worldName: 'Paris' }),
      card('temple-trek', { name: 'Temple Trek', world: 'makuri-islands', worldName: 'Makuri Islands' })
    ]
    expect(slugs(filterRouteCards(named, only({ search: 'champs elysees' })))).toEqual(['champs-elysees'])
    expect(slugs(filterRouteCards(named, only({ search: 'makuri' })))).toEqual(['temple-trek'])
  })

  it('narrows to a world and to a surface the route includes', () => {
    expect(slugs(filterRouteCards(cards, only({ world: 'scotland' })))).toEqual(['the-muckle-yin'])
    expect(slugs(filterRouteCards(cards, only({ surface: 'gravel' })))).toEqual(['the-muckle-yin'])
    expect(slugs(filterRouteCards(cards, only({ surface: 'cobble' })))).toEqual(['cobbled-climbs'])
  })

  it('keeps a distance and an elevation range inclusive, each end open at the slider\'s limit', () => {
    expect(slugs(filterRouteCards(cards, only({ distance: [17, 19] })))).toEqual(['road-to-sky', 'tempus-fugit'])
    expect(slugs(filterRouteCards(cards, only({ elevation: [250, 1000] })))).toEqual(['the-muckle-yin', 'cobbled-climbs'])
    // The top of each slider means "and over": a 3000 m route is not cut by 0-2000.
    const huge = card('huge', { distance: 200, elevation: 3000 })
    expect(slugs(filterRouteCards([huge], only({ distance: [0, 120], elevation: [0, 2000] })))).toEqual(['huge'])
    expect(slugs(filterRouteCards([huge], only({ distance: [0, 115] })))).toEqual([])
  })

  it('narrows to any of the chosen terrains', () => {
    expect(slugs(filterRouteCards(cards, only({ terrain: ['flat', 'hilly'] })))).toEqual(['tempus-fugit', 'cobbled-climbs'])
  })

  it('applies every filter at once', () => {
    expect(slugs(filterRouteCards(cards, only({ world: 'watopia', terrain: ['mountainous', 'flat'], elevation: [0, 500] })))).toEqual(['tempus-fugit'])
  })
})

describe('upcomingRouteDays', () => {
  /** A race with one Category group per route given; `undefined` is a group whose route has no page here. */
  const race = (date: string, endDate: string | undefined, ...routes: (string | undefined)[]) => ({
    race: { date, endDate, categories: routes.map((routeSlug, group) => ({ cats: [], label: `Range ${group + 1}`, laps: 1, routeSlug })) }
  })

  it('dates a route in several races by the earliest still to be run, whatever order they come in', () => {
    const races = [
      race('2026-10-20', undefined, 'innsbruckring'),
      race('2026-09-29', undefined, 'innsbruckring'),
      race('2026-10-06', undefined, 'innsbruckring')
    ]
    expect(upcomingRouteDays(races, '2026-10-01')).toEqual(new Map([['innsbruckring', '2026-10-06']]))
  })

  it('counts a race until its last day is over, by the day it started', () => {
    const races = [
      race('2026-09-24', '2026-09-30', 'ended-yesterday'),
      race('2026-09-25', '2026-10-01', 'last-day'),
      race('2026-09-30', undefined, 'yesterday-only'),
      race('2026-10-01', undefined, 'today-only')
    ]
    expect(upcomingRouteDays(races, '2026-10-01')).toEqual(new Map([['last-day', '2026-09-25'], ['today-only', '2026-10-01']]))
  })

  it('counts every Category group\'s route, and both a Stage\'s short and long race', () => {
    const races = [
      race('2027-01-04', '2027-01-10', 'short-only'),
      race('2027-01-04', '2027-01-10', 'both-lengths'),
      race('2027-01-11', '2027-01-17', 'both-lengths'),
      race('2027-01-12', undefined, 'group-one', undefined, 'group-three')
    ]
    expect(upcomingRouteDays(races, '2027-01-01')).toEqual(new Map([
      ['short-only', '2027-01-04'],
      ['both-lengths', '2027-01-04'],
      ['group-one', '2027-01-12'],
      ['group-three', '2027-01-12']
    ]))
  })
})

describe('sortRouteCards', () => {
  // Out of order on purpose, with a slug that would sort differently from its name.
  const cards = [
    card('3-x-3-laps', { name: '3 x 3 Laps', distance: 10, elevation: 0 }),
    card('volcano-flat', { name: 'Volcano Flat', distance: 12, elevation: 50 }),
    card('4092230492', { name: 'Urumaze', distance: 30, elevation: 300 }),
    card('casse-pattes', { name: 'Casse-Pattes', distance: 30, elevation: 300 }),
    card('zipline', { name: 'Zipline', distance: 10, elevation: 0 }),
    card('astoria', { name: 'Astoria', distance: 20, elevation: 50 })
  ]
  const races = new Map([
    ['zipline', '2026-10-06'],
    ['3-x-3-laps', '2026-09-28'],
    ['volcano-flat', '2026-10-13'],
    ['4092230492', '2026-10-06']
  ])
  const none = new Map<string, string>()

  it('puts routes in upcoming races first, soonest first and A-Z on the same day, then the rest A-Z', () => {
    const given = slugs(cards)
    expect(slugs(sortRouteCards(cards, 'upcoming', races))).toEqual(['3-x-3-laps', '4092230492', 'zipline', 'volcano-flat', 'astoria', 'casse-pattes'])
    expect(slugs(cards)).toEqual(given)
  })

  it('is A-Z, names that start with a digit after Z, when no race is ahead', () => {
    expect(slugs(sortRouteCards(cards, 'upcoming', none))).toEqual(['astoria', 'casse-pattes', '4092230492', 'volcano-flat', 'zipline', '3-x-3-laps'])
  })

  it.each<[RouteSort, string[]]>([
    ['name', ['astoria', 'casse-pattes', '4092230492', 'volcano-flat', 'zipline', '3-x-3-laps']],
    ['shortest', ['zipline', '3-x-3-laps', 'volcano-flat', 'astoria', 'casse-pattes', '4092230492']],
    ['longest', ['casse-pattes', '4092230492', 'astoria', 'volcano-flat', 'zipline', '3-x-3-laps']],
    ['least-climbing', ['zipline', '3-x-3-laps', 'astoria', 'volcano-flat', 'casse-pattes', '4092230492']],
    ['most-climbing', ['casse-pattes', '4092230492', 'astoria', 'volcano-flat', 'zipline', '3-x-3-laps']]
  ])('sorts by %s whatever races are ahead, ties A-Z in either direction', (sort, expected) => {
    expect(slugs(sortRouteCards(cards, sort, races))).toEqual(expected)
  })
})

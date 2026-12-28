import { describe, expect, it } from 'vitest'
import { getSeasonBySlug, type EventRace } from '#shared/utils/events'
import { bikeLine, coverageSummary, groupChoices, raceEntries, raceLink, racesToRank, resultsText, type RaceAnswer, type RaceEntry } from './seasonBikes'

const zrl = getSeasonBySlug('zrl-2026-27')!
const tour = getSeasonBySlug('tour-de-zwift-2027')!
const zracing = getSeasonBySlug('zracing-2026')!
/** Mid ZRL round 1: week 1 has been run. */
const DURING = '2026-09-25'

const entry = (entries: RaceEntry[], slug: string) => entries.find(candidate => candidate.slug === slug)!

describe('racesToRank', () => {
  it('covers every race still to run, and none that has been run', () => {
    const slugs = racesToRank(zrl, DURING).map(race => race.slug)
    expect(slugs).not.toContain('round-1-week-1')
    expect(slugs.slice(0, 2)).toEqual(['round-1-week-2', 'round-1-week-3'])
  })
})

describe('groupChoices', () => {
  it('offers the groups of the races that split riders', () => {
    expect(groupChoices(racesToRank(zrl, DURING)).map(group => group.key)).toEqual(['A/B', 'C/D'])
  })

  it('offers nothing where no race splits riders', () => {
    expect(groupChoices(racesToRank(tour, DURING))).toEqual([])
  })
})

describe('raceEntries', () => {
  const [, cd] = groupChoices(racesToRank(zrl, DURING))

  it('rides the group sharing a category with the rider\'s choice, and the only group where there is one', () => {
    const entries = raceEntries(zrl.slug, racesToRank(zrl, DURING), cd)
    // Week 2 splits A/B and C/D over different lap counts.
    expect(entry(entries, 'round-1-week-2').ride?.laps).toBe(3)
    // Week 4 is one group for everyone.
    expect(entry(entries, 'round-1-week-4').ride).toBeDefined()
  })

  it('leaves out a race with no group for the rider, and says why', () => {
    const entries = raceEntries(zrl.slug, racesToRank(zrl, DURING), { key: 'E', label: 'E', cats: ['E'] })
    expect(entry(entries, 'round-1-week-2')).toMatchObject({ reason: 'no E group in this race' })
    expect(entry(entries, 'round-1-week-2').ride).toBeUndefined()
  })

  it('leaves out a split race until the rider has picked a group', () => {
    const entries = raceEntries(zrl.slug, racesToRank(zrl, DURING), undefined)
    expect(entry(entries, 'round-1-week-2').ride).toBeUndefined()
    expect(entry(entries, 'round-1-week-4').ride).toBeDefined()
  })

  it('cannot rank a race on a course we do not have', () => {
    const entries = raceEntries(tour.slug, racesToRank(tour, DURING), undefined)
    expect(entry(entries, 'stage-5-long')).toMatchObject({
      name: 'Stage 5 long race',
      hasPage: false,
      reason: 'this course isn\'t in our route data, so there is nothing to rank on it'
    })
    expect(entries.filter(candidate => candidate.ride)).toHaveLength(11)
  })

  it('cannot rank the rider\'s group where only another group\'s course is known', () => {
    const split: EventRace = {
      ...zrl.rounds[0]!.races[1]!,
      categories: [zrl.rounds[0]!.races[1]!.categories[0]!, { cats: ['C', 'D'], routeName: 'Exclusive Loop', laps: 2 }]
    }
    expect(raceEntries(zrl.slug, [split], cd)[0]).toMatchObject({
      routeName: 'Exclusive Loop',
      reason: 'this course isn\'t in our route data, so there is nothing to rank on it'
    })
  })

  it('rides an assigned bike where the organiser assigns one', () => {
    const entries = raceEntries(zracing.slug, racesToRank(zracing, '2026-12-20'), undefined)
    expect(entry(entries, 'december-stage-3').ride?.assignedBike?.name).toContain('R4000 Roller Blade')
  })
})

describe('raceLink', () => {
  const [ab, cd] = groupChoices(racesToRank(zrl, DURING))
  const link = (choice: typeof cd, slug: string) => raceLink('zrl', entry(raceEntries(zrl.slug, racesToRank(zrl, DURING), choice), slug))

  it('opens a split race on the rider\'s category group', () => {
    expect(link(cd, 'round-1-week-2')).toBe('/events/zrl/round-1-week-2?group=1')
  })

  it('keeps the link clean for the group a race page starts on', () => {
    expect(link(ab, 'round-1-week-2')).toBe('/events/zrl/round-1-week-2')
    expect(link(cd, 'round-1-week-4')).toBe('/events/zrl/round-1-week-4')
  })

  it('has none for a race without a page', () => {
    expect(raceLink('tour', entry(raceEntries(tour.slug, racesToRank(tour, DURING), undefined), 'stage-5-long'))).toBeUndefined()
  })
})

const race = (slug: string) => ({ slug, name: slug, routeName: slug, hasPage: true })
const ranked = (slug: string): RaceEntry => ({ ...race(slug), ride: { course: { kind: 'route', slug } } })
const assigned = (slug: string): RaceEntry => ({ ...race(slug), ride: { course: { kind: 'route', slug }, assignedBike: { frameId: 1, name: 'Assigned' } } })
const unrankable = (slug: string, reason: string): RaceEntry => ({ ...race(slug), reason })
const on = (frameName: string): RaceAnswer => ({ frameName, finishTimeSec: 1800 })

describe('coverageSummary', () => {
  const entries = ['a', 'b', 'c', 'd', 'e'].map(ranked)

  it('counts the frames that cover the season, most used first', () => {
    const answers = { a: on('Aethos'), b: on('Factor'), c: on('Factor'), d: on('Tarmac'), e: on('Tarmac') }
    expect(coverageSummary([...entries, ranked('f')], { ...answers, f: on('Factor') }).frames)
      .toBe('Three frames cover all 6 races: Factor (3), Tarmac (2), Aethos (1).')
  })

  it('says how much of the season it covers while incomplete', () => {
    expect(coverageSummary(entries, { a: on('Factor'), c: on('Factor') }).frames).toBe('One frame covers 2 of 5 races: Factor (2).')
  })

  it('says nothing about frames before any race is ranked', () => {
    expect(coverageSummary(entries, {})).toEqual({})
  })

  it('counts races with an assigned bike apart from the frames the rider chooses', () => {
    const mixed = [...entries.slice(0, 2), assigned('x'), assigned('y')]
    expect(coverageSummary(mixed, { a: on('Factor'), b: on('Factor'), x: on('Assigned'), y: on('Assigned') })).toEqual({
      frames: 'One frame covers all 2 races: Factor (2).',
      assigned: '2 more races are on an assigned bike, which you don\'t need to own.'
    })
  })

  it('does not count a race it cannot rank', () => {
    expect(coverageSummary([ranked('a'), unrankable('z', 'no')], { a: on('Factor') }).frames).toBe('One frame covers the one race: Factor.')
  })
})

describe('bikeLine', () => {
  const entryA = ranked('a')

  it('names the setup and time of a ranked race', () => {
    expect(bikeLine(entryA, { answer: { frameName: 'Factor', wheelName: 'Cadex', finishTimeSec: 4002 } }, false))
      .toEqual({ bike: 'Factor', wheels: 'Cadex', time: '1:06:42', assigned: false })
  })

  it('marks a bike the organiser assigns', () => {
    expect(bikeLine(assigned('x'), { answer: on('Tron') }, false).assigned).toBe(true)
  })

  it('says what stands in for an answer', () => {
    expect(bikeLine(entryA, undefined, true).note).toBe('Ranking…')
    expect(bikeLine(entryA, undefined, false).note).toBe('Not ranked yet.')
    expect(bikeLine(entryA, { failed: true }, false).note).toBe('Couldn\'t rank this race.')
    expect(bikeLine(entryA, {}, false).note).toBe('No setup matches your filters.')
    expect(bikeLine(unrankable('a', 'no C/D group in this race'), undefined, false).note)
      .toBe('Not included – no C/D group in this race.')
  })
})

describe('resultsText', () => {
  it('sets out the series, whose numbers they are, each race and what covers them', () => {
    expect(resultsText({
      title: 'Tour de Zwift 2027',
      rider: 'For you, 80 kg at 260 W',
      rows: [
        { name: 'Stage 1 long race', routeName: 'Tropic Rush', line: { bike: 'Factor', wheels: 'Cadex', time: '1:06:42' } },
        { name: 'December stage 3', routeName: 'Crit', line: { bike: 'Roller', time: '20:00', assigned: true } },
        { name: 'Stage 5 long race', routeName: 'Ring Leader', line: { note: 'Not included – no route.' } }
      ],
      summary: { frames: 'One frame covers the one race: Factor.' },
      url: 'https://zwiftbikes.com/events/tour-de-zwift-2027'
    })).toBe(`Tour de Zwift 2027 – fastest bike for every race
For you, 80 kg at 260 W

Stage 1 long race (Tropic Rush)
  Factor, Cadex – 1:06:42
December stage 3 (Crit)
  Roller – 20:00 (assigned bike)
Stage 5 long race (Ring Leader)
  Not included – no route.

One frame covers the one race: Factor.

https://zwiftbikes.com/events/tour-de-zwift-2027`)
  })
})

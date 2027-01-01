import type { EventRaceWithRoute } from '../../shared/types/events'
import type { Silhouette } from '#shared/utils/silhouette'
import { officialFiguresDiffer } from '#shared/utils/rideStatement/race'
import { formatCategoryGroup, groupPowerups, isOnUnknownCourse, isRacePublishable, powerupsLabel, raceDisplayName, type EventRace } from '#shared/utils/events'
import { formatDistance, formatElevation } from './labels'

/** One course line of a race row: which groups ride it (when that needs saying) and what it is. */
export interface RaceCourseLine {
  key: string
  /** The Category groups that ride it - absent when the race has one course, which needs no owner named. */
  label?: string
  /** `Innsbruckring, Innsbruck` */
  place: string
  /** `35.4 km / 309 m`, or whichever of the two is known - absent when neither is. */
  figures?: string
  /** The distance alone, for where there is no room for the climbing - absent when it isn't known. */
  distanceKm?: number
}

/**
 * A race row's course lines: one per distinct course, not one per Category
 * group. Where every group rides the same route over the same distance and
 * climbing there is one course to name, and repeating it under each group's
 * label would be three ways of saying the same thing. Groups that differ in
 * any of it get a line each, labelled - that split IS the news, and it is
 * why the lines are collapsed on what they actually show rather than on
 * `hasSplitCourses`: two groups can share a route and a lap count and still
 * be published at different distances, or the same distance with different
 * climbing.
 *
 * The figures are this site's totals, as on the race's own page, unless the
 * organiser's differ by enough for that page to note it
 * (`officialFiguresDiffer`): then, and where the course is not in the route
 * data, a rider reads the numbers they were told to expect.
 */
export function raceCourseLines(race: EventRaceWithRoute): RaceCourseLine[] {
  const byLine = new Map<string, { labels: string[], place: string, figures?: string, distanceKm?: number }>()
  for (const group of race.categories) {
    const { computed } = group
    const agreed = computed && !officialFiguresDiffer(group, computed) ? computed : undefined
    const distanceKm = agreed?.distanceKm ?? group.officialDistanceKm ?? computed?.distanceKm
    const elevationM = agreed?.elevationM ?? group.officialElevationM ?? computed?.elevationM
    const place = [group.routeName ?? group.route?.name ?? 'Route to come', group.route?.worldName].filter(Boolean).join(', ')
    const figures = [
      distanceKm ? formatDistance(distanceKm) : undefined,
      elevationM !== undefined ? formatElevation(elevationM) : undefined
    ].filter(Boolean).join(' / ') || undefined
    const key = `${place}#${figures ?? ''}`
    const entry = byLine.get(key) ?? { labels: [], place, figures, distanceKm: distanceKm || undefined }
    entry.labels.push(formatCategoryGroup(group))
    byLine.set(key, entry)
  }
  const lines = [...byLine.values()]
  return lines.map(line => ({
    key: line.labels.join(', '),
    label: lines.length > 1 ? line.labels.join(', ') : undefined,
    place: line.place,
    figures: line.figures,
    distanceKm: line.distanceKm
  }))
}

/**
 * Why a race has no page, in a rider's terms. The two reasons read
 * differently: either the organiser hasn't announced it, or they have and it
 * is run on a course the public catalog doesn't contain (ZRL's unlisted
 * "exclusive" routes), which is a course nothing can be ranked on.
 *
 * `isOnUnknownCourse` tells the two apart, the same test a hub series box
 * names such a race by, and it asks `isRacePublishable`, which is what
 * actually decides there is no page.
 */
export function noRacePageReason(race: EventRace): string {
  return isOnUnknownCourse(race)
    ? 'this course isn\'t in our route data, so there is nothing to rank on it'
    : 'the organiser hasn\'t published the details yet'
}

/** The way to a race's page, opened on one Category group: the first, which the page starts on, keeps the link clean. */
export function racePageLink(seasonSlug: string, raceSlug: string, groupIndex = 0): string {
  return `/events/${seasonSlug}/${raceSlug}${groupIndex ? `?group=${groupIndex}` : ''}`
}

/**
 * One tile of a choice drawn side by side: a Stage's short or long race, on
 * the events pages and on both race pages, or one Category group of a race
 * whose groups ride different courses or laps. A race with nothing to choose
 * is one tile.
 */
export interface RaceTile {
  key: string
  /** `Short` or `Long`, or the group: `A/B`. */
  title: string
  /** `Stage 1 short race`, which the link is named by away from its stage's heading. */
  name: string
  /** The race's page, opened on this group for a group's tile; absent while the race has none. */
  to?: string
  /**
   * Why the tile has no ranking: the race has no page, or its group's course
   * isn't known, and then `to` still leads to the race's page.
   */
  reason?: string
  courses: RaceCourseLine[]
  /** A whole race's `19.6 km`, or `26.6–35.4 km` where its groups differ - absent unless every course's distance is known, and on a group's own tile. */
  distance?: string
  powerups?: string
  shape?: Silhouette
}

/** How far a race or group is, over all its courses: one figure, or the shortest to the longest. */
function distanceLabel(courses: RaceCourseLine[]): string | undefined {
  const distances = courses.flatMap(course => course.distanceKm ?? [])
  if (!distances.length || distances.length < courses.length) return undefined
  const shortest = Math.min(...distances)
  const longest = formatDistance(Math.max(...distances))
  return formatDistance(shortest) === longest ? longest : `${shortest.toFixed(1)}–${longest}`
}

/** What a tile says of a whole race, whatever it is titled. */
function wholeRaceTile(race: EventRaceWithRoute, seasonSlug: string): Omit<RaceTile, 'title' | 'name'> {
  const courses = raceCourseLines(race)
  return {
    key: race.slug,
    ...(isRacePublishable(race) ? { to: racePageLink(seasonSlug, race.slug) } : { reason: noRacePageReason(race) }),
    courses,
    distance: distanceLabel(courses),
    powerups: powerupsLabel(race.powerups),
    shape: race.silhouette
  }
}

/**
 * The tiles of one Stage's races, in the order they are handed in
 * (`stageRaces` and the hub's rows put the short one first). One builder for
 * every place the pair is drawn, so the choice looks the same wherever a
 * rider meets it.
 */
export function stageTiles(races: EventRaceWithRoute[], seasonSlug: string): RaceTile[] {
  return races.map(race => ({
    ...wholeRaceTile(race, seasonSlug),
    title: race.length === 'long' ? 'Long' : 'Short',
    name: raceDisplayName(race)
  }))
}

/**
 * The one tile of a race that isn't split into a choice, saying every course
 * it is run on. `name` is what its link is called.
 */
export function raceTile(race: EventRaceWithRoute, seasonSlug: string, name: string): RaceTile {
  return {
    ...wholeRaceTile(race, seasonSlug),
    title: race.categories.map(formatCategoryGroup).join(' and ') || 'Details to come',
    name
  }
}

/** Whether a race is drawn as its Category groups' tiles: it has a page, and its groups ride different courses or laps. */
export function isSplitByGroup(race: EventRace): boolean {
  return race.categories.length > 1 && isRacePublishable(race)
}

/**
 * The tiles of one race's Category groups, in the organiser's order, each with
 * its own group's PowerUps (`groupPowerups`). `name` is the race as its links
 * are called, which each tile's group is added to.
 */
export function groupTiles(race: EventRaceWithRoute, seasonSlug: string, name = raceDisplayName(race)): RaceTile[] {
  // Said on every tile or none: the same route over 4 and 3 laps is the split.
  const saysLaps = race.categories.some(group => group.laps > 1)
  return race.categories.map((group, index) => {
    const label = formatCategoryGroup(group)
    const laps = saysLaps ? `${group.laps} lap${group.laps === 1 ? '' : 's'}` : undefined
    return {
      key: `${race.slug}/${index}`,
      title: label,
      name: `${name}, ${label}`,
      ...(isRacePublishable(race) ? { to: racePageLink(seasonSlug, race.slug, index) } : {}),
      ...(!group.routeSlug ? { reason: noRacePageReason({ ...race, categories: [group] }) } : {}),
      courses: raceCourseLines({ ...race, categories: [group] })
        .map(line => ({ ...line, figures: [laps, line.figures].filter(Boolean).join(' · ') || undefined })),
      powerups: powerupsLabel(groupPowerups(race, group)),
      shape: group.silhouette
    }
  })
}

/** Whether a race's details were taken from ZwiftInsider, which the race page then credits. */
export function isFromZwiftInsider(race: Pick<EventRace, 'sourceUrl'>): boolean {
  return Boolean(race.sourceUrl) && /^(www\.)?zwiftinsider\.com$/.test(new URL(race.sourceUrl!).hostname)
}

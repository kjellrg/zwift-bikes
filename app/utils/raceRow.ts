import type { EventRaceWithRoute } from '../../shared/types/events'
import type { Silhouette } from '#shared/utils/silhouette'
import { formatCategoryGroup, isOnUnknownCourse, isRacePublishable, powerupsLabel, raceDisplayName, type EventRace } from '#shared/utils/events'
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
 * Each figure is the organiser's own first and this site's computed total
 * second, taken separately, so a rider reads the numbers they were told to
 * expect wherever they were told any.
 */
export function raceCourseLines(race: EventRaceWithRoute): RaceCourseLine[] {
  const byLine = new Map<string, { labels: string[], place: string, figures?: string }>()
  for (const group of race.categories) {
    const distanceKm = group.officialDistanceKm ?? group.computed?.distanceKm
    const elevationM = group.officialElevationM ?? group.computed?.elevationM
    const place = [group.routeName ?? group.route?.name ?? 'Route to come', group.route?.worldName].filter(Boolean).join(', ')
    const figures = [
      distanceKm ? formatDistance(distanceKm) : undefined,
      elevationM !== undefined ? formatElevation(elevationM) : undefined
    ].filter(Boolean).join(' / ') || undefined
    const key = `${place}#${figures ?? ''}`
    const entry = byLine.get(key) ?? { labels: [], place, figures }
    entry.labels.push(formatCategoryGroup(group))
    byLine.set(key, entry)
  }
  const lines = [...byLine.values()]
  return lines.map(line => ({
    key: line.labels.join(', '),
    label: lines.length > 1 ? line.labels.join(', ') : undefined,
    place: line.place,
    figures: line.figures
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

/** One race of a Stage as its tile draws it, on the events pages and on both race pages. */
export interface StageTile {
  key: string
  /** `Short` or `Long`: the choice the pair puts to the rider. */
  title: string
  /** `Stage 1 short race`, which the link is named by away from its stage's heading. */
  name: string
  /** The race's page; absent while it has none, and `reason` then says why. */
  to?: string
  reason?: string
  courses: RaceCourseLine[]
  powerups?: string
  shape?: Silhouette
}

/**
 * The tiles of one Stage's races, in the order they are handed in
 * (`stageRaces` and the hub's rows put the short one first). One builder for
 * every place the pair is drawn, so the choice looks the same wherever a
 * rider meets it.
 */
export function stageTiles(races: EventRaceWithRoute[], seasonSlug: string): StageTile[] {
  return races.map(race => ({
    key: race.slug,
    title: race.length === 'long' ? 'Long' : 'Short',
    name: raceDisplayName(race),
    ...(isRacePublishable(race) ? { to: `/events/${seasonSlug}/${race.slug}` } : { reason: noRacePageReason(race) }),
    courses: raceCourseLines(race),
    powerups: powerupsLabel(race.powerups),
    shape: race.silhouette
  }))
}

/** Whether a race's details were taken from ZwiftInsider, which the race page then credits. */
export function isFromZwiftInsider(race: Pick<EventRace, 'sourceUrl'>): boolean {
  return Boolean(race.sourceUrl) && /^(www\.)?zwiftinsider\.com$/.test(new URL(race.sourceUrl!).hostname)
}

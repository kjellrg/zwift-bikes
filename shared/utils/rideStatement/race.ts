import type { RecommendRide } from '../../types/recommendRide'
import {
  categoryGroup,
  formatCategoryGroup,
  getRoundForRace,
  groupPowerups,
  hasBeenRun,
  hasSplitCourses,
  isRacePublishable,
  POWERUP_LABELS,
  powerupsLabel,
  raceContextLabel,
  raceDisplayName,
  raceRouteNames,
  stageRaces,
  type EventRace,
  type EventSeason,
  type RaceCategoryGroup,
  type RaceFormat
} from '../events'
import { formatRaceDate, formatRaceDateRange } from '../raceDates'
import { raceFormatRules, type RaceFormatRules } from '../raceRules'
import { rideRulesForFormat, type Ride } from '../recommendQuery'
import { climbCountFact, distanceLabel, namedClimbCounts, surfaceCoverageNote, surfaceSplit, type RideFact } from '../rideFacts'
import { runRaceNotice, type RunRaceNotice } from '../runRaceNotice'
import { formatDistance, formatElevation } from '../units'
import type { RideStatementBase } from './types'

/** A race with a page: one whose organiser has published its format. */
export type RaceWithFormat = EventRace & { format: RaceFormat }

export interface RaceStatementInputs {
  season: EventSeason
  race: RaceWithFormat
  /** The Category group selected - the page's own selection. */
  groupIndex: number
  /**
   * The selected group's Ride resolved against its course, once looked up -
   * the one the Course hero draws; absent for a group racing a route the
   * catalog does not have. A Ride on a course that is not the group's (a
   * lookup still answering for the group selected before) is no Ride.
   */
  resolvedRide: RecommendRide | undefined
  /** The day the page is rendered or read on, as `hasBeenRun` takes it. */
  today: string
  siteUrl: string
}

/** One Category group's course as the organiser publishes it, for the per-group table. */
export interface RaceGroupCourse {
  label: string
  /**
   * The course's published name, or "TBC". Always published where the group
   * has a route (the validator warns otherwise), and never joined to the
   * catalog: this module reaches the race page's client bundle, which must
   * stay free of `shared/utils/catalog` (see `events.ts`).
   */
  routeName: string
  /** Set where the catalog has the route. */
  routeSlug: string | undefined
  laps: number
  /** The organiser's figures as printed, "-" where none is published. */
  distance: string
  elevation: string
}

/** One scoring segment, merged across the organiser's FAL and FTS lists. */
export interface ScoringRow {
  name: string
  /** Set where this site has a page for the segment. */
  slug?: string
  /** How often it is scored by finishing order through it (FAL), and by elapsed time across it (FTS). */
  fal: number
  fts: number
  /** Where each pass falls along the ride, in km, in ride order; empty where the route data does not say. */
  positionsKm: number[]
}

export interface RaceStatement extends RideStatementBase {
  kind: 'race'
  rules: RaceFormatRules
  /**
   * The TT rule as the Fact row notes it. A barred rule is left to the answer
   * and the Rider card, so it is noted only for a group with neither: one with
   * no catalog route.
   */
  ttNote: string | undefined
  /**
   * The organiser's Assigned bike as a rule, with the one assumption ranking
   * it takes: Zwift does not publish which upgrade stage a forced frame is
   * ridden at, so the rider's own stage for it stands in. Absent when the
   * race assigns none.
   */
  assignedBikeLine: string | undefined
  /** The selected Category group, by its organiser's name for it ("A/B"). */
  groupLabel: string
  /** The selected group's course, whether or not the catalog has it. */
  routeName: string
  /** Every course the race's groups ride, joined: "Makuri 40 & Urumaze". */
  routeNamesLabel: string
  /** Each group's course: "A/B on Makuri 40, C/D on Urumaze". */
  routeNamesByCategory: string
  /** Whether the groups differ in route or laps - what earns the per-group course table its place. */
  coursesDiffer: boolean
  /** Every Category group's course, laps and published figures, in the organiser's order. */
  groups: RaceGroupCourse[]
  /** What that table holds, as its caption says it. */
  groupsCaption: string
  /** The race day, or its window. */
  dateLabel: string
  /** The Rider card's fixed lap count, and why it is fixed. */
  fixedLaps: { label: string, reason: string }
  /** Beneath the Fact row, where the surfaces are not mapped. */
  coverageNote: string | undefined
  /** Where the organiser's published figures disagree with the course, both are given. */
  officialFiguresNote: string | undefined
  /** Where the points are, for the selected group. */
  scoring: {
    rows: ScoringRow[]
    /** The published segments and where each is met, in one line; says so where there are none to name. */
    locations: string
    /** Why the rows are in the organiser's order rather than ride order, and what that stars - see `scoringRows`. Absent in ride order. */
    orderNote: string | undefined
    /** The scoring segments that have a page here, starred on the Course hero. */
    starredSlugs: string[]
    /** The organiser has yet to publish them - a different thing from listing none. */
    tbd: boolean
    /** Whether there is anything to say about scoring at all: a scratch race scores nothing along the way. */
    shown: boolean
  }
  /** "PowerUps: Feather, Aero." - absent where the organiser has published nothing about them. */
  powerupsLine: string | undefined
  /**
   * The other race of its Stage, where the stage holds a short and a long
   * one: what it is, and its page when it has one. Absent for a race that is
   * alone in its week.
   */
  otherRace: {
    name: string
    /** Site-relative; absent while the race has no page. */
    to: string | undefined
    /** "Tropic Rush, 42.9 km / 333 m, No PowerUps" - as the organiser publishes it. */
    summary: string
  } | undefined
  /** Whether the race has been run on `today`. */
  hasRun: boolean
  /** What the page says above its title once it has been run. */
  runNotice: RunRaceNotice | undefined
  /** The share card's own text (`EventCard`), or none once the race has been run. */
  shareCard: {
    props: { series: string, title: string, course: string, date: string }
    /** Whether the card names rank 1's setup - not when the groups ride different routes. */
    namesSetup: boolean
    alt: string
  } | undefined
}

/**
 * The Ride a Category group races: its course and laps and every rule the
 * Race format fixes. No Ride for a group on a route the catalog does not
 * have, which nothing can be ranked for. `seasonSlug` names the race where
 * the group repeats a point-to-point route (`repeatsRoute`), the one case the
 * Ride has to say which race it is.
 */
export function raceRide(seasonSlug: string, race: RaceWithFormat, groupIndex: number): Ride | undefined {
  const group = categoryGroup(race, groupIndex)
  if (!group?.routeSlug) return undefined
  return {
    course: {
      kind: 'route',
      slug: group.routeSlug,
      ...(group.repeatsRoute ? { repeat: { race: `${seasonSlug}/${race.slug}`, laps: group.laps } } : {})
    },
    laps: group.laps,
    ...rideRulesForFormat(race.format),
    ...(race.assignedBike ? { assignedBike: race.assignedBike } : {})
  }
}

/**
 * Whether the organiser's published distance or elevation disagrees with the
 * site's own totals for the course (lead-in plus laps of real route data):
 * by 0.15 km or 5 m or more. One absolute rule for the page, its twin and
 * the events validator, which warns on it.
 */
export function officialFiguresDiffer(
  group: Pick<RaceCategoryGroup, 'officialDistanceKm' | 'officialElevationM'>,
  totals: { distanceKm: number, elevationM: number }
): boolean {
  const distanceOff = group.officialDistanceKm !== undefined && Math.abs(group.officialDistanceKm - totals.distanceKm) >= 0.15
  const elevationOff = group.officialElevationM !== undefined && Math.abs(group.officialElevationM - totals.elevationM) >= 5
  return distanceOff || elevationOff
}

/**
 * The scoring segments of one group, in ride order where that is known.
 *
 * ZRL usually scores the same sprint both ways, so the two published lists
 * are merged into one row per segment rather than printed twice. Each row's
 * passes come from the same lap-expanded occurrences the profile and the
 * climb and sprint cards use, so a "2x" in the table and two starred markers
 * on the profile are the same two passes.
 *
 * A points race is ridden in course order, not in the order the organiser
 * listed the segments, so the rows are in the order the rider meets them.
 * That order is only known when every row has a position: if any row lacks
 * one, the whole table keeps the organiser's published order.
 */
export function scoringRows(group: RaceCategoryGroup | undefined, ride: Pick<RecommendRide, 'climbs' | 'sprints'> | undefined): ScoringRow[] {
  if (!group) return []
  const rows = new Map<string, Omit<ScoringRow, 'positionsKm'>>()
  const add = (list: RaceCategoryGroup['falSegments'], key: 'fal' | 'fts') => {
    for (const segment of list ?? []) {
      const row = rows.get(segment.name) ?? { name: segment.name, slug: segment.slug, fal: 0, fts: 0 }
      row[key] += segment.times ?? 1
      row.slug ??= segment.slug
      rows.set(segment.name, row)
    }
  }
  add(group.falSegments, 'fal')
  add(group.ftsSegments, 'fts')

  const positions = new Map<string, number[]>()
  if (ride) {
    // The resolved Ride's passes, so a starred position is where the Course
    // hero draws the band and the ranking cuts the Climb time.
    for (const occurrence of [...ride.sprints, ...ride.climbs]) {
      positions.set(occurrence.slug, [...positions.get(occurrence.slug) ?? [], occurrence.rideFromKm])
    }
  }
  const placed = [...rows.values()]
    .map(row => ({ ...row, positionsKm: row.slug ? [...positions.get(row.slug) ?? []].sort((a, b) => a - b) : [] }))
  return placed.every(row => row.positionsKm.length)
    ? placed.sort((a, b) => a.positionsKm[0]! - b.positionsKm[0]!)
    : placed
}

/**
 * A race page's Ride statement, for the selected Category group. Everything
 * a route page cannot know is here: the format's rules, the group's laps,
 * where the points are, the PowerUps and what the organiser published. The
 * title and descriptions name every course the race's groups ride, so they
 * read the same whichever group is selected - a split race would otherwise
 * advertise only A/B's course.
 */
export function raceStatement({ season, race, groupIndex, resolvedRide, today, siteUrl }: RaceStatementInputs): RaceStatement {
  const group = categoryGroup(race, groupIndex)
  const ride = resolvedRide && group?.routeSlug === resolvedRide.route.slug ? resolvedRide : undefined
  const course = ride?.route
  const laps = group?.laps ?? 1
  const rules = raceFormatRules(rideRulesForFormat(race.format))!
  const round = getRoundForRace(season, race)
  const raceHeading = raceDisplayName(race)
  // Named under its round ("ZRacing 2026 - August: Makuri Madness Stage 4"):
  // the round name is what riders search for.
  const raceTitle = `${raceContextLabel(season, round)} ${raceHeading}`
  const groupLabel = formatCategoryGroup(group ?? { cats: [] })
  const routeName = group?.routeName ?? course?.name ?? 'Route TBC'
  const routeNamesLabel = raceRouteNames(race).join(' & ') || 'Route TBC'
  const routeNamesByCategory = race.categories
    .map(entry => `${formatCategoryGroup(entry)} on ${entry.routeName ?? 'a route to be confirmed'}`)
    .join(', ')
  const coursesDiffer = hasSplitCourses(race)
  const raceDate = formatRaceDate(race.date)
  const dateLabel = race.endDate ? formatRaceDateRange(race.date, race.endDate) : raceDate
  const hasRun = hasBeenRun(race, today)

  const totals = ride?.totals
  const distanceKm = totals?.distanceKm ?? group?.officialDistanceKm
  const elevationM = totals?.elevationM ?? group?.officialElevationM
  const climbs = course ? climbCountFact(namedClimbCounts(course.terrain)) : undefined
  const facts: RideFact[] = [
    ...(distanceKm !== undefined ? [{ value: formatDistance(distanceKm), label: distanceLabel({ leadInKm: totals?.leadInDistanceKm ?? 0 }) }] : []),
    ...(elevationM !== undefined ? [{ value: formatElevation(elevationM), label: 'of climbing' }] : []),
    { value: String(laps), label: laps === 1 ? 'lap' : 'laps' },
    ...(course ? [{ value: `${course.terrain.climbRatio.toFixed(1)} m/km`, label: 'climb ratio' }] : []),
    ...(climbs ? [climbs] : [])
  ]

  // Both are shown when they differ rather than quietly picking one: the
  // official figure is what riders see in the event listing, and the site's
  // is what the physics runs on. ZwiftInsider's ZRacing figures run ~2 km
  // over route data, consistent with an event-pen lead-in.
  const published = group && [
    group.officialDistanceKm !== undefined ? formatDistance(group.officialDistanceKm) : undefined,
    group.officialElevationM !== undefined ? formatElevation(group.officialElevationM) : undefined
  ].filter(Boolean).join(' / ')
  const officialFiguresNote = group && totals && officialFiguresDiffer(group, totals)
    ? `${season.organizer} publishes this race as ${published}; the figures above are this site's own totals from the route's lead-in and lap data, which is what the physics runs on.`
    : undefined

  const rows = scoringRows(group, ride)
  const positioned = rows.filter(row => row.positionsKm.length).length
  const orderNote = positioned === rows.length
    ? undefined
    : `Segments are in the order ${season.organizer} publishes them${positioned ? '; only the passes with a known position are starred on the course profile' : ''}.`
  const tbd = Boolean(group?.scoringSegmentsTbd)
  const named = rows.map(row => row.positionsKm.length ? `${row.name} at ${row.positionsKm.map(km => formatDistance(km)).join(', ')}` : row.name).join('; ')
  const locations = tbd ? 'Segments to be announced.' : named || 'No intermediate segments listed.'
  // A points race with nothing listed is a real, published state, worth
  // saying out loud rather than an empty table that looks like a failure.
  const scoresWithoutSegments = (race.format === 'points' || race.format === 'rot') && !rows.length

  // Curated fact only: absent PowerUp data is nothing to say; `allowed: []`
  // is explicitly none.
  const powerups = groupPowerups(race, group)
  const powerupsLine = powerups
    ? `PowerUps: ${powerups.allowed.length ? powerups.allowed.map(powerup => POWERUP_LABELS[powerup]).join(', ') : 'none'}${powerups.note ? ` - ${powerups.note.replace(/\.$/, '')}` : ''}.`
    : undefined

  const other = round && stageRaces(round.races, race).find(entry => entry.slug !== race.slug)
  const otherGroup = other && categoryGroup(other)

  // One setup on the card would be wrong for most readers where the groups
  // ride different ROUTES - narrower than `coursesDiffer`, which also splits
  // on lap count: the same route over more laps is the same terrain mix.
  const cardRouteCount = new Set(race.categories.map(entry => entry.routeSlug ?? entry.routeName ?? '')).size

  return {
    kind: 'race',
    // The course and world only, as a route's: the answer's scope line states
    // the Category group's lap count (issue #291).
    rideName: course ? `${course.name} in ${course.worldName}` : routeName,
    question: `What bike should I ride for ${raceTitle}?`,
    title: `Fastest bike for ${raceTitle}: ${routeNamesLabel} (${rules.label}) | ZwiftBikes`,
    description: coursesDiffer
      ? `${raceTitle}: ${rules.label} on ${raceDate} – ${routeNamesByCategory}. Lap counts per category, TT bike rules, and the best legal bike and wheel combo for each course.`
      : `${raceTitle}: ${rules.label} on ${routeNamesLabel}, ${raceDate}. Lap counts per category, TT bike rules, and the best legal bike and wheel combo.`,
    ogTitle: `Fastest bike for ${raceHeading} – ${routeNamesLabel}`,
    ogDescription: coursesDiffer
      ? `The fastest legal bike and wheel combo for ${raceTitle} – ${routeNamesByCategory}.`
      : `The fastest legal bike and wheel combo for ${raceTitle} on ${routeNamesLabel}.`,
    heading: {
      name: `${raceHeading}: ${routeName}`,
      crumbs: [
        { label: 'Events', to: '/events' },
        { label: `${season.seriesName} ${season.label}`, to: `/events/${season.slug}` },
        { label: rules.label },
        { label: dateLabel }
      ]
    },
    // The deepest trail on the site: a race under its season under the events
    // hub. None for a group with no catalog route, which ranks nothing to
    // answer for.
    breadcrumbs: course
      ? [
          { name: 'Home', item: siteUrl },
          { name: 'Events', item: `${siteUrl}/events` },
          { name: `${season.seriesName} ${season.label}`, item: `${siteUrl}/events/${season.slug}` },
          { name: raceHeading, item: `${siteUrl}/events/${season.slug}/${race.slug}` }
        ]
      : undefined,
    reportItem: `${raceTitle}${course ? ` (${course.name})` : ''}`,
    reportSubject: course ? groupLabel : undefined,
    facts,
    surface: surfaceSplit(course?.surface.composition),
    rules,
    ttNote: rules.ttAllowedNote ?? (group?.routeSlug ? undefined : rules.ttBarredReason),
    assignedBikeLine: race.assignedBike
      ? `Assigned bike: ${race.assignedBike.name}. Equipment is fixed by ${season.organizer} for this race. Zwift doesn't publish the upgrade stage an assigned bike is ridden at, so it is timed at your garage's stage for it, or your default for bikes you don't own.`
      : undefined,
    groupLabel,
    routeName,
    routeNamesLabel,
    routeNamesByCategory,
    coursesDiffer,
    groups: race.categories.map(entry => ({
      label: formatCategoryGroup(entry),
      routeName: entry.routeName ?? 'TBC',
      routeSlug: entry.routeSlug,
      laps: entry.laps,
      distance: entry.officialDistanceKm !== undefined ? formatDistance(entry.officialDistanceKm) : '-',
      elevation: entry.officialElevationM !== undefined ? formatElevation(entry.officialElevationM) : '-'
    })),
    groupsCaption: 'Course, laps and published figures for each category group in this race',
    dateLabel,
    fixedLaps: {
      label: `${laps} lap${laps === 1 ? '' : 's'}`,
      reason: group && race.categories.length > 1 ? `Set by the ${groupLabel} race group` : 'Set by the race'
    },
    coverageNote: course ? surfaceCoverageNote(course.surface) : undefined,
    officialFiguresNote,
    scoring: {
      rows,
      locations,
      orderNote,
      starredSlugs: [...new Set(rows.map(row => row.slug).filter((slug): slug is string => Boolean(slug)))],
      tbd,
      shown: rows.length > 0 || scoresWithoutSegments || tbd
    },
    powerupsLine,
    otherRace: other && {
      name: raceDisplayName(other),
      to: isRacePublishable(other) ? `/events/${season.slug}/${other.slug}` : undefined,
      summary: [
        otherGroup?.routeName ?? 'Route TBC',
        otherGroup && [
          otherGroup.officialDistanceKm !== undefined ? formatDistance(otherGroup.officialDistanceKm) : undefined,
          otherGroup.officialElevationM !== undefined ? formatElevation(otherGroup.officialElevationM) : undefined
        ].filter(Boolean).join(' / '),
        powerupsLabel(groupPowerups(other, otherGroup))
      ].filter(Boolean).join(', ')
    },
    hasRun,
    runNotice: hasRun ? runRaceNotice(season, race, today) : undefined,
    // A card is only generated for a prerendered page, and a run race's page
    // is not: it shares the site's own card instead.
    shareCard: hasRun
      ? undefined
      : {
          props: { series: raceContextLabel(season, round), title: raceHeading, course: `${routeNamesLabel} · ${rules.label}`, date: raceDate },
          namesSetup: cardRouteCount <= 1,
          alt: `${raceTitle} on ${routeNamesLabel}: date, format and the fastest legal bike and wheel setup`
        }
  }
}

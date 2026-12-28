import { formatDuration } from '#shared/utils/duration'
import {
  formatCategoryGroup,
  isRacePublishable,
  raceDisplayName,
  raceRouteNames,
  roundsLeftToRun,
  type EventRace,
  type EventSeason,
  type RaceCategory,
  type RaceCategoryGroup
} from '#shared/utils/events'
import type { Ride } from '#shared/utils/recommendQuery'
import { raceRide } from '#shared/utils/rideStatement'
import { noRacePageReason, racePageLink } from './raceRow'

/**
 * The rules of Fastest bike for every race (see `CONTEXT.md`) that need no
 * Nuxt: which races it covers, which Category group of each the rider rides,
 * and what the answers add up to. `useSeasonBikes` fetches them.
 */

/** A Category group the rider can ride a whole season as. */
export interface SeasonGroup {
  /** What the choice is stored as: the curated label, or the categories as `A/B`. */
  key: string
  /** The group's name as shown (`formatCategoryGroup`). */
  label: string
  cats: readonly RaceCategory[]
}

/** One race of the season: the Ride to rank for this rider, or why there is none. */
export type RaceEntry = {
  slug: string
  /** "Stage 1 short race", "Round 1 Week 2". */
  name: string
  /** The course the rider's group rides, or every group's where theirs is not known. */
  routeName: string
  hasPage: boolean
  /** The rider's Category group, as the race page counts them; absent where it is not known. */
  groupIndex?: number
} & (
  | { ride: Ride, reason?: undefined }
  | { ride?: undefined, reason: string }
)

/** Every race the Season has still to run, in calendar order. */
export function racesToRank(season: Pick<EventSeason, 'rounds'>, today: string): EventRace[] {
  return roundsLeftToRun(season.rounds, today).flatMap(round => round.races)
}

/** A group's `SeasonGroup.key`. Riders have it stored, so it doesn't follow how the group is named. */
const seasonGroupKey = (group: Pick<RaceCategoryGroup, 'cats' | 'label'>) => group.label ?? group.cats.join('/')

/** The groups to pick among: those of the rankable races that split their riders. */
export function groupChoices(races: EventRace[]): SeasonGroup[] {
  const split = races.filter(race => isRacePublishable(race) && race.categories.length > 1)
  const groups = new Map<string, SeasonGroup>()
  for (const group of split.flatMap(race => race.categories)) {
    const key = seasonGroupKey(group)
    if (!groups.has(key)) groups.set(key, { key, label: formatCategoryGroup(group), cats: group.cats })
  }
  return [...groups.values()]
}

/** The rider's group in one race: the one sharing a category with their choice. */
function riderGroupIndex(categories: RaceCategoryGroup[], choice: SeasonGroup): number {
  return categories.findIndex(group => seasonGroupKey(group) === choice.key
    || group.cats.some(cat => choice.cats.includes(cat)))
}

function raceEntry(seasonSlug: string, race: EventRace, choice: SeasonGroup | undefined): RaceEntry {
  const base = {
    slug: race.slug,
    name: raceDisplayName(race),
    routeName: raceRouteNames(race).join(' & ') || 'Route to come',
    hasPage: isRacePublishable(race)
  }
  if (!isRacePublishable(race)) return { ...base, reason: noRacePageReason(race) }
  let index = 0
  if (race.categories.length > 1) {
    if (!choice) return { ...base, reason: 'pick your category group first' }
    index = riderGroupIndex(race.categories, choice)
    if (index < 0) return { ...base, reason: `no ${choice.label} group in this race` }
  }
  const group = race.categories[index]!
  const own = { ...base, routeName: group.routeName ?? base.routeName, groupIndex: index }
  const ride = raceRide(seasonSlug, race, index)
  // A group on a course outside the catalog, in a race whose other group can be ranked.
  return ride ? { ...own, ride } : { ...own, reason: noRacePageReason({ ...race, categories: [group] }) }
}

/** Each race with the Ride this rider would be ranked for. A group is never guessed. */
export function raceEntries(seasonSlug: string, races: EventRace[], choice: SeasonGroup | undefined): RaceEntry[] {
  return races.map(race => raceEntry(seasonSlug, race, choice))
}

/** The way to a race's page, opened on the rider's Category group where that is not the one the page starts on. */
export function raceLink(seasonSlug: string, { slug, hasPage, groupIndex }: RaceEntry): string | undefined {
  return hasPage ? racePageLink(seasonSlug, slug, groupIndex) : undefined
}

/** Rank 1 of one race's Ranking. */
export interface RaceAnswer {
  frameName: string
  wheelName?: string
  finishTimeSec: number
}

/** What asking for one race came to. Neither field set: the ranking answered and nothing matched. */
export interface RaceResult {
  answer?: RaceAnswer
  failed?: boolean
}

/** What a race's card and table row say: a setup and time, or why there is none. */
export interface BikeLine {
  bike?: string
  /** Absent for a frame with its own fixed wheels. */
  wheels?: string
  time?: string
  /** The organiser assigns the bike, so it was not the rider's to choose. */
  assigned?: boolean
  note?: string
  /** See `raceLink`. */
  to?: string
  /** The rider's Category group in this race, as `RaceEntry.groupIndex`. */
  group?: number
}

export function bikeLine(entry: RaceEntry, result: RaceResult | undefined, running: boolean): BikeLine {
  if (!entry.ride) return { note: `Not included – ${entry.reason}.` }
  if (result?.answer) {
    const { frameName, wheelName, finishTimeSec } = result.answer
    return { bike: frameName, wheels: wheelName, time: formatDuration(finishTimeSec), assigned: Boolean(entry.ride.assignedBike) }
  }
  if (result?.failed) return { note: 'Couldn\'t rank this race.' }
  if (result) return { note: 'No setup matches your filters.' }
  return { note: running ? 'Ranking…' : 'Not ranked yet.' }
}

export const setupName = (line: BikeLine) => [line.bike, line.wheels].filter(Boolean).join(', ')

/** A line as one phrase, for the name of the link it sits in. */
function bikeLinePhrase(line: BikeLine): string {
  return line.bike ? `Your fastest: ${setupName(line)}, ${line.time}` : line.note ?? ''
}

/** What a race's link is called: its own label, then the rider's line where there is one. */
export function bikeLinkName(label: string, line: BikeLine | undefined): string {
  return [label, line && bikeLinePhrase(line)].filter(Boolean).join('. ')
}

export interface CoverageSummary {
  /** How few frames cover the races the rider chooses a frame for. */
  frames?: string
  /** The races an organiser assigns the bike for. */
  assigned?: string
}

const COUNT_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten']

export function coverageSummary(entries: RaceEntry[], answers: Readonly<Record<string, RaceAnswer | undefined>>): CoverageSummary {
  const rankable = entries.filter(entry => entry.ride)
  const chosen = rankable.filter(entry => !entry.ride!.assignedBike)
  const counts = new Map<string, number>()
  let ranked = 0
  for (const entry of chosen) {
    const answer = answers[entry.slug]
    if (!answer) continue
    ranked++
    counts.set(answer.frameName, (counts.get(answer.frameName) ?? 0) + 1)
  }

  const summary: CoverageSummary = {}
  if (ranked) {
    const covered = ranked < chosen.length
      ? `${ranked} of ${chosen.length} races`
      : chosen.length === 1 ? 'the one race' : `all ${chosen.length} races`
    // Stable, so frames used equally often stay in calendar order.
    const frames = [...counts].sort(([, a], [, b]) => b - a)
      .map(([name, count]) => chosen.length === 1 ? name : `${name} (${count})`)
    summary.frames = `${COUNT_WORDS[counts.size] ?? counts.size} frame${counts.size === 1 ? ' covers' : 's cover'} ${covered}: ${frames.join(', ')}.`
  }

  const assignedCount = rankable.length - chosen.length
  if (assignedCount) {
    const more = chosen.length ? ' more' : ''
    summary.assigned = `${assignedCount}${more} race${assignedCount === 1 ? ' is' : 's are'} on an assigned bike, which you don't need to own.`
  }
  return summary
}

/** The results as plain text, to paste into a chat or a note: a list rather than columns, which a proportional font would pull apart. */
export function resultsText({ title, rider, rows, summary, url }: {
  title: string
  rider: string
  rows: readonly { name: string, routeName: string, line: BikeLine }[]
  summary: CoverageSummary
  url: string
}): string {
  const races = rows.flatMap(({ name, routeName, line }) => [
    `${name} (${routeName})`,
    line.bike ? `  ${setupName(line)} – ${line.time}${line.assigned ? ' (assigned bike)' : ''}` : `  ${line.note}`
  ])
  const covered = [summary.frames, summary.assigned].filter(Boolean)
  return [
    `${title} – fastest bike for every race`,
    rider,
    '',
    ...races,
    ...(covered.length ? ['', ...covered] : []),
    '',
    url
  ].join('\n')
}

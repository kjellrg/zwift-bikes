import { groupByStage, groupRoundsByAnnouncement, hasBeenRun, hasUnnamedOnlyRound, isOnUnknownCourse, isRacePublishable, raceEndDate, raceNameInRound, raceWhen, roundState, sortRacesByDate, stageKey, stageRaces, type EventRace, type EventRound, type EventSeason, type RaceWhen } from '#shared/utils/events'
import { formatRaceDateShort } from '#shared/utils/raceDates'

/** A race on the events hub's list, with the season it links under and the tag its row carries. */
export interface HubRace<Race> {
  seasonSlug: string
  tag: string
  /** The theme of the monthly round the race is in ("Tour of Watopia"), when its round has one. */
  theme?: string
  race: Race
}

/** One of the hub's date groups, with the races in it by date. */
export interface HubRaceGroup<Race> {
  when: RaceWhen
  title: string
  races: HubRace<Race>[]
  /** The same races as the page draws them: a Stage's short and long race together, every other race alone. */
  rows: HubRace<Race>[][]
}

const GROUP_TITLES: Record<RaceWhen, string> = {
  'on-now': 'On now',
  'next-7-days': 'Next 7 days',
  'later': 'Later'
}

/**
 * The events hub's list: every Race still to run across the Seasons handed
 * in, as one list by date, grouped on now, in the next seven days and later
 * (`raceWhen`). A group with nothing in it is left out.
 *
 * Only races with a page (`isRacePublishable`): the hub is the way to a
 * ranking, and a race without one has nothing to go to. The series boxes
 * under the list say what the organisers have yet to announce, and which
 * races we can't rank. The exception is a Stage with a short and a long race
 * where only one has a page: both are listed, since the one alone would read
 * as a stage with no other race in it.
 *
 * Generic over the race shape, so the hub can hand in the calendars joined
 * to their routes and get those races back to draw.
 */
export function hubRaceGroups<Race extends EventRace>(
  seasons: { slug: string, seriesTag: string, rounds: { name?: string, races: Race[] }[] }[],
  today: string
): HubRaceGroup<Race>[] {
  const listed = seasons.flatMap(season => season.rounds.flatMap(round => round.races
    .filter(race => !race.hidden && stageRaces(round.races, race).some(isRacePublishable) && raceWhen(race, today))
    .map(race => ({ seasonSlug: season.slug, tag: season.seriesTag, theme: monthlyRoundName(round.name)?.theme, race, date: race.date, length: race.length }))))
  const byDate = sortRacesByDate(listed)
  return (Object.keys(GROUP_TITLES) as RaceWhen[])
    .map((when) => {
      const races = byDate.filter(entry => raceWhen(entry.race, today) === when).map(({ seasonSlug, tag, theme, race }) => ({ seasonSlug, tag, theme, race }))
      const rows = groupByStage(races, ({ seasonSlug, race }) => stageKey(race) && `${seasonSlug}/${stageKey(race)}`)
      return { when, title: GROUP_TITLES[when], races, rows }
    })
    .filter(group => group.races.length > 0)
}

/** Whole UTC days from one ISO date to another. */
function daysFrom(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** `Mon`, pinned to en-GB and UTC as every race date is (see `formatRaceDate`). */
function weekday(isoDate: string): string {
  return new Date(`${isoDate}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' })
}

/**
 * The line under a hub row's date that says how far off the race is from
 * `today`: "today", "tomorrow" or "in 5 days" for a one-day race; "ends Sun"
 * for a race over several days that is on now, and "starts Mon" for one
 * still to come. Such a race gets a weekday only within the coming week,
 * where it can mean one day alone, and a count of days further out. Nothing
 * for a race that has been run.
 *
 * The hub shows it only once the page is on the rider's screen: the served
 * HTML is the build's, and "tomorrow" would be wrong the day after.
 */
export function relativeRaceDay(race: Pick<EventRace, 'date' | 'endDate'>, today: string): string | undefined {
  if (hasBeenRun(race, today)) return undefined
  const end = raceEndDate(race)
  const multiDay = end !== race.date
  const inDays = (days: number, date: string) => days === 1 ? 'tomorrow' : days < 7 && multiDay ? weekday(date) : `in ${days} days`

  if (race.date <= today) {
    if (!multiDay) return 'today'
    const days = daysFrom(today, end)
    return `ends ${days === 0 ? 'today' : inDays(days, end)}`
  }
  const days = daysFrom(today, race.date)
  return multiDay ? `starts ${inDays(days, race.date)}` : inDays(days, race.date)
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/**
 * A monthly series' round name read as its month and theme. It names its
 * rounds "September: Zwift Racing Powered by DURA-ACE" (see
 * `docs/events-data.md`), and a month whose theme is not out yet by the month
 * alone ("October"). Undefined for any other name.
 */
function monthlyRoundName(name: string | undefined): { month: number, theme?: string } | undefined {
  const parts = name ? /^(\w+)(?:: (.+))?$/.exec(name) : null
  const month = parts ? MONTHS.indexOf(parts[1]!) : -1
  return month >= 0 ? { month, theme: parts![2] } : undefined
}

/**
 * A Round as a sentence starts on it, and whether the verb after it is
 * plural. Riders know a monthly series' rounds as that month's stages, not as
 * round 9; the rest go by number and name.
 */
function roundSubject(round: Pick<EventRound, 'number' | 'name'>): { subject: string, plural: boolean, month?: number } {
  const monthly = monthlyRoundName(round.name)
  if (monthly) {
    const stages = `${MONTHS[monthly.month]}'s stages`
    return { subject: monthly.theme ? `${stages}, ${monthly.theme},` : stages, plural: true, month: monthly.month }
  }
  return { subject: round.name ? `Round ${round.number}, ${round.name},` : `Round ${round.number}`, plural: false }
}

/**
 * The line for a month a monthly series has put on its calendar and nothing
 * else: no theme, no races. Its dates are ours, the month's, not the
 * organiser's, so the line says what is missing rather than when the month
 * starts - and says it the same on any day, since a round with no races is
 * still to come however far into its month we are.
 */
function unthemedMonthLine(round: EventRound, organizer: string): string | undefined {
  const monthly = monthlyRoundName(round.name)
  if (!monthly || monthly.theme || round.races.some(race => !race.hidden)) return undefined
  return `${organizer} hasn't announced ${MONTHS[monthly.month]}'s theme yet.`
}

/** `A`, `A and B`, `A, B and C`. */
function joinNames(names: string[]): string {
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? ''
}

/**
 * What a round's races still to run say about it that the list above does
 * not: which of them we can't rank, and which the organiser hasn't announced.
 *
 * A race on a course that isn't in our route data (`isOnUnknownCourse`, the
 * test a season page's row gives its reason by) is said to be that, as the
 * row says it: usually one of WTRL's own "exclusive" routes, but it may be a
 * public route our catalog lacks, which is no fault of the series. Anything
 * else without a page is still to be announced.
 */
function roundNotes(round: EventRound, left: EventRace[], organizer: string): string[] {
  if (!left.length || groupRoundsByAnnouncement([round]).unannounced.length) return [`${organizer} hasn't announced its routes yet.`]
  const unpublished = left.filter(race => !isRacePublishable(race))
  const unrankable = unpublished.filter(isOnUnknownCourse)
  const unannounced = unpublished.filter(race => !unrankable.includes(race))
  const notes: string[] = []
  if (unrankable.length === 1) {
    const race = unrankable[0]!
    const last = round.races.filter(r => !r.hidden).at(-1) === race
    notes.push(`${last ? 'Its last race' : raceNameInRound(race)} is on a course that isn't in our route data, so we can't rank it.`)
  } else if (unrankable.length) {
    notes.push(`${joinNames(unrankable.map(raceNameInRound))} are on courses that aren't in our route data, so we can't rank them.`)
  }
  if (unannounced.length) notes.push(`${organizer} hasn't announced ${joinNames(unannounced.map(raceNameInRound))} yet.`)
  return notes
}

/**
 * The lines a series box on the events hub says about its Season on `today`:
 * the round a rider is in and when it ends - or, between rounds, the next one
 * and when it starts - with whatever in it we can't rank or the organiser
 * hasn't announced; then what comes after it, the next round and whether its
 * routes are out, or that nothing past the calendar's last day has been
 * announced yet. Nothing once the season has been run. A tour that is one
 * round (`hasUnnamedOnlyRound`) is spoken of as itself, and has nothing after
 * it to be waiting on.
 *
 * Read off the calendar module alone, so a box says the same whether or not
 * the hub's fetch of the rows has come back. Rounds go by their dates, which
 * the files do not promise to be in order.
 */
export function seriesStatusLines(season: EventSeason, today: string): string[] {
  const rounds = season.rounds
    .filter(round => roundState(round, today) !== 'past')
    .map(round => ({ round, left: round.races.filter(race => !race.hidden && !hasBeenRun(race, today)) }))
    .sort((a, b) => a.round.startDate.localeCompare(b.round.startDate))
  const current = rounds.find(entry => entry.left.length) ?? rounds[0]
  if (!current) return []
  const next = rounds[rounds.indexOf(current) + 1]

  const { organizer } = season
  const now = roundSubject(current.round)
  const ongoing = roundState(current.round, today) === 'ongoing'
  if (hasUnnamedOnlyRound(season.rounds)) {
    return [[
      ongoing ? `Runs until ${formatRaceDateShort(current.round.endDate)}.` : `Starts ${formatRaceDateShort(current.round.startDate)}.`,
      ...roundNotes(current.round, current.left, organizer)
    ].join(' ')]
  }
  const unthemedNow = unthemedMonthLine(current.round, organizer)
  const currentLine = unthemedNow ?? [
    ongoing
      ? `${now.subject} ${now.plural ? 'run' : 'runs'} until ${formatRaceDateShort(current.round.endDate)}.`
      : `${now.subject} ${now.plural ? 'start' : 'starts'} ${formatRaceDateShort(current.round.startDate)}.`,
    ...roundNotes(current.round, current.left, organizer)
  ].join(' ')

  if (next) {
    const unthemed = unthemedMonthLine(next.round, organizer)
    if (unthemed) return [currentLine, unthemed]
    const after = roundSubject(next.round)
    const notes = roundNotes(next.round, next.left, organizer)
    return [currentLine, [
      `${after.subject} ${after.plural ? 'start' : 'starts'} ${formatRaceDateShort(next.round.startDate)}.`,
      ...(notes.length ? notes : ['Its races are listed above.'])
    ].join(' ')]
  }
  // A last month still waiting on its theme has said what is missing; the
  // month after it belongs to next year's season.
  if (unthemedNow) return [currentLine]
  const lastDay = rounds.map(entry => entry.round.endDate).sort().at(-1)!
  return [currentLine, now.month !== undefined
    ? `${organizer} hasn't announced ${MONTHS[(now.month + 1) % 12]}'s theme yet.`
    : `${organizer} hasn't announced anything after ${formatRaceDateShort(lastDay)} yet.`]
}

const COUNT_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

/** The events hub's headline, lede and meta text. */
export interface HubCopy {
  headline: string
  lede: string
  description: string
  ogTitle: string
  ogAlt: string
}

/**
 * What the events hub says it covers, built from the Seasons on the calendar
 * so that a new series names itself: the site covers the series it has
 * curated, not every Zwift race, and its headline and meta text used to
 * claim the lot. Each series is named once, by its tag where space is short
 * and in full in the lede, in the order the seasons come in.
 */
export function hubCopy(seasons: Pick<EventSeason, 'seriesSlug' | 'seriesName' | 'seriesTag'>[]): HubCopy {
  const series = [...new Map(seasons.map(season => [season.seriesSlug, season])).values()]
  const tags = joinNames(series.map(season => season.seriesTag))
  const names = joinNames(series.map(season => season.seriesName))
  return {
    headline: `The fastest bike for ${tags} races`,
    lede: `We cover ${COUNT_WORDS[series.length] ?? series.length} series, ${names}, and work out the bike and wheels our physics model makes fastest for each of their races.`,
    description: `Race dates, routes and the fastest bike and wheel combo for each ${names} race.`,
    ogTitle: `${tags} race calendars`,
    ogAlt: `ZwiftBikes – the fastest bike and wheelset for ${tags} races`
  }
}

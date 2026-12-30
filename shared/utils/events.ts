import { z } from 'zod'
import { seasonData } from '../data/events'
import type { DraftMode } from './physics/draft'
import { MAX_LAPS } from './routeLaps'

/**
 * Schema and accessors for the hand-curated racing calendar in
 * `shared/data/events/`.
 *
 * Seasons live as plain JSON, one file per season, validated here through zod
 * once at module init - a broken data file fails the build (the registry is
 * imported by `nuxt.config.ts` for the prerender list) with a path-precise
 * message rather than surfacing as an undefined somewhere in a page.
 *
 * There is no public API for any of this - organisers publish calendars on
 * their own sites and ZwiftInsider writes them up - so every season file is
 * hand-curated from those sources and carries a `sourceUrl` per race for
 * attribution. `docs/events-data.md` walks through the workflow;
 * `scripts/events/validate-events.mjs` checks everything zod can't (route
 * slugs against zwift-data, dates against round ranges, published figures
 * against computed totals).
 *
 * IMPORTANT: everything reachable from this module must stay free of
 * `shared/utils/catalog` (and therefore of `routeSurfaces.generated.json`,
 * ~2 MB). Races reference a route by `routeSlug` string alone; the join to
 * real route data happens server-side in `server/api/events/[season].get.ts`.
 * That is the same reason the route pages fetch `/api/routes/[slug]` rather
 * than importing the catalog directly.
 */

// Shape AND calendar validity: the regex alone let `2026-02-30` through, and
// nothing downstream constructs a Date until the page formats it - as
// "Invalid Date". A round trip through `Date` rejects impossible days.
const isoDate = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'expected an ISO date (YYYY-MM-DD)')
  .refine(value => new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), 'not a real calendar date')

/**
 * The formats run across the covered series (ZRL's four; ZRacing stages are
 * scratch races - GC is by best finishing time). This drives the equipment
 * rules rather than being stored alongside them: TT frames are only legal
 * (and only draft) in a team time trial, and are disabled by Zwift itself for
 * points and scratch races - see `ttBikesAllowed`.
 *
 * `rot` is WTRL's Race of Truth, new for 2026/27: scored exactly like a points
 * race (FAL and FTS at published segments) but ridden with **drafting turned
 * off** and TT frames banned, so it is neither a points race nor a TTT for
 * equipment purposes - see `draftingAllowed`.
 */
export const raceFormatSchema = z.enum(['ttt', 'points', 'scratch', 'rot'])

/**
 * Every format, for the surfaces that have to enumerate them: the segment
 * page's "Ridden as" control and the `?rules=` values a link may carry. In the
 * schema's own order, which is not a display order - a control that wants one
 * says so where it builds its options.
 */
export const RACE_FORMATS = raceFormatSchema.options

/**
 * Zwift's lettered racing pens (E is ZRacing legacy / women's E). Not every
 * series uses them - ZRacing 2026 entries are racing-score ranges (Women-Only,
 * Range 1, Range 2, Advanced), which a group models with `label` instead.
 */
export const raceCategorySchema = z.enum(['A', 'B', 'C', 'D', 'E'])

/**
 * Which of a Stage's two races one is, where an organiser runs a short and a
 * long race over the same days (see **Stage** in `CONTEXT.md`).
 */
export const raceLengthSchema = z.enum(['short', 'long'])

/** Zwift's race powerups, as spelled in event listings. */
export const powerupSchema = z.enum(['feather', 'aero', 'draft', 'ghost', 'anvil', 'steamroller', 'burrito'])

/**
 * Which powerups the race allows. Absent entirely = the organiser hasn't
 * published powerup rules - the UI then renders nothing at all about
 * powerups, no placeholder. `allowed: []` = explicitly no powerups (a
 * curated fact, rendered as a "No powerups" badge).
 */
export const racePowerupsSchema = z.strictObject({
  allowed: z.array(powerupSchema),
  /** Placement/context detail as published, e.g. "PowerUps are disabled in TTTs". */
  note: z.string().optional()
})

/**
 * A segment where a points race awards points.
 *
 * ZRL scores two ways, and the same segment is often used for both: FAL
 * ("first across the line") ranks riders by finishing order through the
 * segment, FTS ("fastest through segment") by elapsed time across it.
 */
export const raceScoringSegmentSchema = z.strictObject({
  /** Name exactly as the organiser publishes it, e.g. `Village FWD Sprint`. */
  name: z.string().min(1),
  /**
   * `zwift-data` segment slug, and set **only when this site has a page for
   * it**, because that is what the race page turns into a link. The validator
   * enforces the rule in both directions - a slug that has no page is an
   * error, and a segment that gained one is flagged so the link can be added.
   */
  slug: z.string().optional(),
  /** How many times it is scored over the race. Defaults to once. */
  times: z.number().int().min(1).optional(),
  /** Curator-facing commentary (mapping reasoning, sources); never rendered. */
  curatorNote: z.string().optional()
})

/**
 * One category group's race. The route, the laps and the published figures
 * all belong to the group, not to the race: in ZRL 2026/27 Round 1, A/B and
 * C/D ride entirely different *routes* twice (Makuri 40 vs Urumaze in week 3)
 * and different lap counts elsewhere.
 *
 * When every category rides the same route over the same laps, that's one
 * group listing all cats - and the race page then shows no category selector
 * or comparison table at all, because there is nothing to compare.
 */
export const raceCategoryGroupSchema = z.strictObject({
  /** The lettered pens this applies to, e.g. `['A', 'B']`. Empty for series that don't use pens - then `label` is required. */
  cats: z.array(raceCategorySchema),
  /**
   * Display override for the group. Required when `cats` is empty (ZRacing's
   * score-range entries: "Women-Only, Range 1-2, Advanced"); when set it
   * replaces the `A/B`-style pen label everywhere the group is named.
   */
  label: z.string().optional(),
  /**
   * `zwift-data` route slug. Undefined when the organiser runs the group on a
   * route the public catalog doesn't contain - ZRL uses unlisted "exclusive"
   * routes - in which case the group is still shown with its published name
   * and figures, but can't be given a bike ranking.
   */
  routeSlug: z.string().optional(),
  /**
   * The course name exactly as the organiser publishes it.
   *
   * Always set, even when `routeSlug` resolves - it's what the slug was
   * mapped *from*, so it both documents the mapping and gives the page a
   * human name without joining to the catalog first (`zwift-data` has
   * shipped routes whose slug was a bare numeric id - Urumaze was
   * `4092230492` until 2.1 - which is not something to show a rider). The
   * validator compares the two and warns
   * when they diverge, which is how a mis-mapped slug gets caught.
   */
  routeName: z.string().optional(),
  // Capped at MAX_LAPS: the recommend API rejects lap counts above it, so a
  // race defined beyond the cap would break its own page's ranking fetch.
  laps: z.number().int().min(1).max(MAX_LAPS),
  /**
   * The organiser rides this point-to-point route `laps` times, as a custom
   * event distance. Only this race gets those laps: its pages and its requests
   * carry them (`routeAsRidden`), and the route itself stays at one. Set it
   * only with `laps` above 1 on a route that isn't lap-based - the validator
   * checks both (`groupLapsError`).
   */
  repeatsRoute: z.boolean().optional(),
  /**
   * Distance/elevation exactly as the organiser publishes them, for this
   * group. Display-only - see the note on the race page: the physics always
   * runs on the route's own geometry, never on these.
   */
  officialDistanceKm: z.number().positive().optional(),
  officialElevationM: z.number().min(0).optional(),
  /**
   * Where the points are. Only meaningful for a points race, and only as
   * published - an empty or absent list means the organiser lists no
   * intermediate scoring segments, not that we failed to find any.
   */
  falSegments: z.array(raceScoringSegmentSchema).optional(),
  ftsSegments: z.array(raceScoringSegmentSchema).optional(),
  /**
   * The organiser hasn't published the scoring segments for this group yet,
   * but is expected to.
   *
   * Distinct from an empty list, which asserts there are none. The page shows
   * "TBD" rather than "none listed", because telling a rider a points race
   * has no intermediate points is a factual claim, and one that would be
   * wrong the moment the organiser fills the column in.
   */
  scoringSegmentsTbd: z.boolean().optional(),
  /**
   * The group's own PowerUp rules, where it gets a different set from the
   * race's `powerups`, which it otherwise follows (`groupPowerups`).
   */
  powerups: racePowerupsSchema.optional(),
  /** Curator-facing commentary; never rendered. */
  curatorNote: z.string().optional()
}).refine(group => group.cats.length > 0 || Boolean(group.label), {
  message: 'a category group needs lettered cats or a display label'
})

export const eventRaceSchema = z.strictObject({
  /**
   * Stable within a season, and deliberately free of the route name: WTRL
   * has swapped a route after publishing a round, and a slug that encodes
   * the route would either go stale or need a redirect. The route name
   * carries the SEO weight in the title/h1 instead. Per-series conventions
   * (`round-{n}-week-{n}` for ZRL, `stage-{n}` for ZRacing) are generated by
   * the scaffolder and checked as a warning, not an error.
   */
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'expected a kebab-case slug'),
  round: z.number().int().min(1),
  week: z.number().int().min(1),
  /**
   * Set where a Stage holds a short and a long race, each on its own route
   * with its own PowerUps (Tour de Zwift). The two share `round` and `week`,
   * which is what pairs them; the validator checks that they share a window
   * too. Absent for a race that is alone in its week.
   */
  length: raceLengthSchema.optional(),
  /** ISO date (`YYYY-MM-DD`) of race day - or of the window's first day for week-long stages. */
  date: isoDate,
  /** Last day of the window, for stages that run over several days (ZRacing). A race is *past* once `endDate ?? date` is behind today. */
  endDate: isoDate.optional(),
  /**
   * Undefined while the organiser lists the format as TBC. Since the
   * equipment rules are derived from it, a race without a format can't be
   * given a page any more than one without a route can.
   */
  format: raceFormatSchema.optional(),
  /**
   * The one frame the organiser puts every rider on, by the catalog's exact
   * id and name (the validator checks both, and that a TT frame is not
   * assigned to a format that bars TT bikes). The race page and its markdown
   * twin then rank only this frame - see **Assigned bike** in `CONTEXT.md`.
   * Absent for an ordinary race, where the rider's own equipment is ranked.
   */
  assignedBike: z.strictObject({
    frameId: z.number().int().positive(),
    name: z.string().min(1)
  }).optional(),
  /**
   * One entry per category group. Empty while the round is unannounced.
   * The first entry is the race's primary group (A/B by convention), and is
   * what the page title, canonical route link and structured data are built
   * from.
   */
  categories: z.array(raceCategoryGroupSchema),
  powerups: racePowerupsSchema.optional(),
  /**
   * A short hand-written tactical note. Not optional in spirit: it is what
   * keeps a race page from being a template with a route name swapped in.
   */
  note: z.string().optional(),
  /** Curator-facing commentary; never rendered. */
  curatorNote: z.string().optional(),
  /** Organiser or ZwiftInsider page this race's details were taken from. */
  sourceUrl: z.url().optional(),
  /**
   * Retires a race without deleting it. A hidden race disappears from the
   * season calendar, loses its page (direct hits 404), and drops out of the
   * sitemap and the prerender list - but its details stay in the file as a
   * record of what was scheduled.
   */
  hidden: z.boolean().optional(),
  /** ISO date this entry's details were last edited - drives sitemap `lastmod`. */
  updatedAt: isoDate
})

export const eventRoundSchema = z.strictObject({
  number: z.number().int().min(1),
  /**
   * The organiser's own name for the round, e.g. "Fresh & Fast" - or the month
   * + theme for ZRacing ("August: Makuri Madness"), and the month alone
   * ("October") while Zwift has not themed it.
   */
  name: z.string().optional(),
  /**
   * ISO dates of the first and last race day in the round. A ZRacing month
   * with no races yet carries the month's own dates, starting after the month
   * before's last stage when that runs into it.
   */
  startDate: isoDate,
  endDate: isoDate,
  races: z.array(eventRaceSchema)
})

export const eventSeasonSchema = z.strictObject({
  /** URL slug, e.g. `zrl-2026-27`. */
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'expected a kebab-case slug'),
  /** Season label as the organiser writes it, e.g. `2026/27`. */
  label: z.string().min(1),
  seriesSlug: z.string().min(1),
  seriesName: z.string().min(1),
  /**
   * The series as a rider says it, short enough to set in front of a race's
   * name - `ZRL`, `ZRacing`. The events hub lists races from every season in
   * one list and tags each row with it, and names the series it covers by it
   * in its headline. Every season of a series carries the same one; the
   * validator checks that, and that no two series share one.
   */
  seriesTag: z.string().min(1),
  organizer: z.string().min(1),
  /** The organiser's own page for the series - we complement the original sources, so link back to them prominently. */
  organizerUrl: z.url().optional(),
  /** One-line description used for the season page's meta description. */
  description: z.string().min(1),
  /**
   * Current state of play in the organiser's own words - e.g. that a round's
   * routes are still unpublished. Shown at the top of the season page so a
   * calendar full of TBCs reads as "not announced yet" rather than as
   * missing data.
   */
  note: z.string().optional(),
  /** Curator-facing commentary; never rendered. */
  curatorNote: z.string().optional(),
  /** Where this season's data was curated from, and when each was last checked. */
  sources: z.array(z.strictObject({ url: z.url(), checkedAt: isoDate })).optional(),
  /**
   * Retires a whole season - it vanishes from the events hub, its season
   * page and every one of its race pages 404, and none of them appear in
   * the sitemap.
   */
  hidden: z.boolean().optional(),
  rounds: z.array(eventRoundSchema)
})

export type RaceFormat = z.infer<typeof raceFormatSchema>
export type RaceLength = z.infer<typeof raceLengthSchema>
export type RaceCategory = z.infer<typeof raceCategorySchema>
export type Powerup = z.infer<typeof powerupSchema>
export type RaceScoringSegment = z.infer<typeof raceScoringSegmentSchema>
export type RaceCategoryGroup = z.infer<typeof raceCategoryGroupSchema>
export type RacePowerups = z.infer<typeof racePowerupsSchema>
export type EventRace = z.infer<typeof eventRaceSchema>
export type EventRound = z.infer<typeof eventRoundSchema>
export type EventSeason = z.infer<typeof eventSeasonSchema>

/**
 * Zwift's race powerups, as spelled in event listings. Here beside `Powerup`
 * rather than in `app/utils/labels.ts`, where it used to live, so a race's
 * markdown twin lists its PowerUps in its page's words (issue #318).
 */
export const POWERUP_LABELS: Record<Powerup, string> = {
  feather: 'Feather',
  aero: 'Aero',
  draft: 'Draft',
  ghost: 'Ghost',
  anvil: 'Anvil',
  steamroller: 'Steamroller',
  burrito: 'Burrito'
}

/**
 * A race's PowerUp rules as a listing says them: "PowerUps: Draft, Aero" or
 * "No PowerUps". Undefined where the organiser has published nothing, which
 * is nothing to say rather than none.
 */
export function powerupsLabel(powerups: RacePowerups | undefined): string | undefined {
  if (!powerups) return undefined
  return powerups.allowed.length ? `PowerUps: ${powerups.allowed.map(powerup => POWERUP_LABELS[powerup]).join(', ')}` : 'No PowerUps'
}

/**
 * Validated once at module init. A schema violation throws here with the
 * season file and JSON path in the message - this module is imported by
 * `nuxt.config.ts`, so bad data can never survive to a built site.
 */
const seasons: EventSeason[] = seasonData.map((season) => {
  const parsed = eventSeasonSchema.safeParse(season)
  if (!parsed.success) {
    const slug = (season as { slug?: string })?.slug ?? '<unknown season>'
    const issues = parsed.error.issues
      .map(issue => `  ${slug}.${issue.path.join('.')}: ${issue.message}`)
      .join('\n')
    throw new Error(`Invalid event season data in shared/data/events:\n${issues}`)
  }
  return parsed.data
})

/**
 * Every season, hidden ones included. Only for tooling that has to check
 * data it isn't going to display - the validator still validates a retired
 * season, since `hidden` is a display decision and shouldn't be a way to
 * smuggle broken data past the build. Everything user-facing wants
 * `getSeasons()`.
 */
export function getAllSeasons(): EventSeason[] {
  return seasons
}

export function getSeasons(): EventSeason[] {
  return seasons.filter(season => !season.hidden)
}

export function getSeasonBySlug(slug: string): EventSeason | undefined {
  return getSeasons().find(season => season.slug === slug)
}

/** Every race in a season in calendar order, hidden ones included. */
export function getSeasonRaces(season: EventSeason): EventRace[] {
  return season.rounds.flatMap(round => round.races)
}

export function getRaceBySlug(seasonSlug: string, raceSlug: string): EventRace | undefined {
  const season = getSeasonBySlug(seasonSlug)
  if (!season) return undefined
  return getSeasonRaces(season).find(race => race.slug === raceSlug)
}

export function getRoundForRace(season: EventSeason, race: EventRace): EventRound | undefined {
  return season.rounds.find(round => round.races.some(r => r.slug === race.slug))
}

/**
 * A race earns its own page only once the organiser has published the route,
 * the format and the lap counts. Without a route there is nothing to
 * recommend a bike for; without a format the equipment rules
 * (`ttBikesAllowed`) are unknown; and without lap counts the distance shown
 * - and the geometry the physics runs on - would silently be one lap of a
 * route that's raced over six. Any of those missing means no page and no
 * sitemap entry, rather than a thin or wrong one.
 *
 * `hidden` is checked here too, so retiring a race takes it out of the
 * pages, the prerender list and the sitemap through the same single gate
 * rather than needing each of those to remember about it separately.
 *
 * At least *one* category group has to name a route the catalog knows. ZRL
 * sometimes runs a group on an unlisted "exclusive" route (Round 1 Week 6
 * for C/D), which can't be ranked - but the race still earns its page off
 * the groups that can be, and the odd one out is shown with its published
 * figures and an explanation.
 */
export function isRacePublishable(race: EventRace): race is EventRace & { format: NonNullable<EventRace['format']> } {
  return !race.hidden
    && Boolean(race.format)
    && race.categories.length > 0
    && race.categories.some(group => Boolean(group.routeSlug))
}

/**
 * Whether a race has no page because its course isn't in our route data,
 * rather than because the organiser has yet to announce it: it has a format
 * and a named course, and still no page (`isRacePublishable`). ZRL's unlisted
 * "exclusive" routes are the usual case, but a public route the catalog
 * lacks reads the same.
 *
 * Keyed on a named course rather than on `categories.length`, because a group
 * can exist with no course named at all, and calling that a course missing
 * from our data would blame us for a schedule the organiser hasn't published.
 * The one test both a season page's row and a hub series box give their
 * reason by, so the two cannot disagree.
 */
export function isOnUnknownCourse(race: EventRace): boolean {
  return !race.hidden
    && !isRacePublishable(race)
    && Boolean(race.format)
    && race.categories.some(group => Boolean(group.routeName))
}

export interface PublishableRace {
  season: EventSeason
  round: EventRound
  /** Has a format: `isRacePublishable` gives no page to a race without one. */
  race: EventRace & { format: RaceFormat }
  /** Site-absolute path of the race page. */
  path: string
}

/**
 * Every race that currently has a page, across all visible seasons, run or
 * not. What the sitemap (`server/utils/sitemapUrls.ts`), the prerender list
 * (`nuxt.config.ts`) and `/llms.txt` read, through `getIndexedRaces`, so they
 * can't drift - the same rule the route pages already follow.
 */
export function getPublishableRaces(): PublishableRace[] {
  return getSeasons().flatMap(season =>
    season.rounds.flatMap(round =>
      round.races
        .filter(isRacePublishable)
        .map(race => ({ season, round, race, path: `/events/${season.slug}/${race.slug}` }))
    )
  )
}

/**
 * The race pages the site puts forward to search engines on `today`: every
 * page that exists, less the races that have been run. A run race keeps its
 * page, so a link a rider shared still lands, but the page is marked noindex
 * and leaves the sitemap and the prerender list. Both read this, so they
 * cannot disagree, and it asks `hasBeenRun`, as the page's noindex does.
 *
 * Both are built once, at build time, so `today` is the build's day, and
 * production rebuilds every day just after 00:00 UTC (the schedule in
 * .github/workflows/cloudflare-deploy.yml). A race run between two builds
 * stays in both until the next one; its page is prerendered meanwhile, and
 * says it has been run from the rider's clock once loaded. Leaving the
 * prerender list is what hands a run race's page to the server, which
 * renders it on the real day, noindex included.
 */
export function getIndexedRaces(today: string): PublishableRace[] {
  return getPublishableRaces().filter(({ race }) => !hasBeenRun(race, today))
}

/**
 * The season pages the site puts forward on `today`: every visible season
 * less the seasons that have been run (`seasonHasBeenRun`), as
 * `getIndexedRaces` is for race pages and for the same reasons. A run season
 * keeps its page at its URL, where it says that it has finished and points to
 * the hub, but the page is noindex, and the sitemap and the prerender list
 * both read this, so neither lists it and the two cannot disagree. Off the
 * prerender list, its page is rendered by the server on the real day, which
 * is what puts the noindex in its served HTML and its header.
 *
 * `getSeasons()` keeps meaning every visible season, run or not: a season
 * page and the hub read that, and decide what has been run themselves.
 */
export function getIndexedSeasons(today: string): EventSeason[] {
  return getSeasons().filter(season => !seasonHasBeenRun(season, today))
}

/**
 * How a format is named wherever one is shown or written out. Here beside
 * `RaceFormat` rather than in `app/utils/labels.ts`, where it used to live,
 * for the reason `formatDuration` moved to `shared/utils/duration.ts`: the
 * server writes formats out too - the markdown race document names one in
 * its opening sentence - and server code cannot import from `app/`. The
 * colour map stays behind; a badge colour is the UI's business alone.
 */
export const RACE_FORMAT_LABELS: Record<RaceFormat, string> = {
  ttt: 'Team time trial',
  points: 'Points race',
  scratch: 'Scratch race',
  rot: 'Race of Truth'
}

/**
 * The format for use mid-sentence. Every other label lowercases into ordinary
 * prose ("this is a points race"); "Race of Truth" is a proper name and reads
 * as gibberish if it doesn't keep its capitals.
 */
export function raceFormatPhrase(format: RaceFormat): string {
  return format === 'rot' ? 'Race of Truth' : RACE_FORMAT_LABELS[format].toLowerCase()
}

/**
 * Zwift disables TT frames for points and scratch races and enables them
 * (with draft) for team time trials, so the format alone decides this - see
 * WTRL's ZRL rules. Unknown format is treated as "not allowed", matching the
 * majority case and the safer assumption for a rider packing a bike.
 *
 * A Race of Truth is the case that looks like it should be an exception and
 * isn't: drafting is off, which in Zwift is normally the TT bike's argument,
 * but WTRL bans TT frames in it outright, so it stays with the majority.
 *
 * Takes the format rather than the Race, because a Race format travels
 * without its race (see `CONTEXT.md`): a segment page can be told one through
 * `?rules=`, and the MCP tools through `raceFormat`. A caller that has no
 * format at all is not asking about a race and must not ask this - `undefined`
 * here means "a race whose format the organiser hasn't published", which is
 * the opposite answer from "not a race", where every frame is legal.
 */
export function ttBikesAllowed(format: RaceFormat | undefined): boolean {
  return format === 'ttt'
}

/**
 * Drafting is off only in WTRL's Race of Truth - every other covered format is
 * a draft-legal mass start, or a TTT where the whole point is the rotation.
 * Where it is off there is no draft to choose, so the ride is solo whatever
 * the rider asks for. Same `undefined` rule as `ttBikesAllowed` above.
 */
export function draftingAllowed(format: RaceFormat | undefined): boolean {
  return format !== 'rot'
}

/**
 * The draft a format is raced in: a team time trial in a paceline, a Race of
 * Truth alone, and every other format in the bunch of a mass start. What a
 * Ride told this format is ranked in unless the rider picks another draft for
 * it - see `rideDraftMode` in `recommendQuery.ts`.
 */
export function formatDraftMode(format: RaceFormat): DraftMode {
  if (!draftingAllowed(format)) return 'solo'
  return format === 'ttt' ? 'ttt' : 'race'
}

/**
 * The category group at `groupIndex`, falling back to the first one the
 * organiser lists (A/B by convention), which is the race's primary group -
 * the one the page title, the canonical route link and the structured data
 * are built from.
 */
export function categoryGroup(race: EventRace, groupIndex = 0): RaceCategoryGroup | undefined {
  return race.categories[groupIndex] ?? race.categories[0]
}

/** The lap count for a category group, defaulting to a single lap. */
export function lapsForCategoryGroup(race: EventRace, groupIndex = 0): number {
  return categoryGroup(race, groupIndex)?.laps ?? 1
}

/**
 * The Category group that races `routeSlug` over `laps` - the group a ranking
 * fetched for that course and lap count was for, where a selector has since
 * moved on. Groups that tie on both race identically, so the first of them
 * names the ranking as well as any. A group on a route the catalog doesn't
 * have is never matched: nothing was ranked for it.
 */
export function categoryGroupRacing(race: EventRace, routeSlug: string | undefined, laps: number | undefined): RaceCategoryGroup | undefined {
  if (!routeSlug) return undefined
  return race.categories.find(group => group.routeSlug === routeSlug && group.laps === laps)
}

/**
 * Every course the race's groups ride, by its published name, once each and
 * in the order the organiser lists the groups. What a race's page names in its
 * title and what its run notice counts ("this route" or "these routes"), so
 * the two cannot disagree about how many courses a race has.
 */
export function raceRouteNames(race: Pick<EventRace, 'categories'>): string[] {
  return [...new Set(race.categories.map(group => group.routeName).filter((name): name is string => Boolean(name)))]
}

/**
 * The race's primary route - the first group's, skipping any leading groups
 * on a route the catalog doesn't have, so a race whose A/B route is unlisted
 * still titles itself off a route that exists.
 */
export function primaryRouteSlug(race: EventRace): string | undefined {
  return race.categories.find(group => group.routeSlug)?.routeSlug
}

/**
 * True when the groups don't all ride the same course over the same laps -
 * week 2 (same route, different laps) and weeks 3/6 (different routes) of
 * ZRL 2026/27 Round 1, for instance. The season calendar uses this to show
 * the second course rather than silently listing only A/B's, and the race
 * page uses it to render the per-group comparison table.
 */
export function hasSplitCourses(race: EventRace): boolean {
  const courses = new Set(race.categories.map(group => `${group.routeSlug ?? group.routeName ?? ''}#${group.laps}`))
  return courses.size > 1
}

/**
 * How a group is named everywhere it's shown: the curated `label` when set
 * (score-range series), "All categories" for one group of all four, otherwise
 * `['A','B']` -> `'A/B'`, the way WTRL writes it.
 */
export function formatCategoryGroup(group: Pick<RaceCategoryGroup, 'cats' | 'label'>): string {
  // WTRL's four categories in one group read better as words than as `A/B/C/D`.
  return group.label ?? (group.cats.length >= 4 ? 'All categories' : group.cats.join('/'))
}

/** A Category group's PowerUp rules: its own where it gets a different set, else the race's. */
export function groupPowerups(
  race: Pick<EventRace, 'powerups'>,
  group: Pick<RaceCategoryGroup, 'powerups'> | undefined
): RacePowerups | undefined {
  return group?.powerups ?? race.powerups
}

/**
 * What is wrong with a group's lap count on its route, as the validator and the
 * scaffolder say it; undefined when nothing is. A point-to-point route is
 * ridden once unless the group says its organiser repeats it (`repeatsRoute`),
 * and the flag means nothing anywhere else.
 */
export function groupLapsError(
  group: Pick<RaceCategoryGroup, 'laps' | 'repeatsRoute'>,
  route: { slug: string, lap: boolean }
): string | undefined {
  if (group.repeatsRoute) {
    if (route.lap) return `sets repeatsRoute on "${route.slug}", which is a lap route - laps alone says how often it is ridden`
    if (group.laps === 1) return `sets repeatsRoute with 1 lap of "${route.slug}" - drop the flag, or give the lap count`
  } else if (!route.lap && group.laps > 1) {
    return `is set to ${group.laps} laps, but "${route.slug}" is a point-to-point route that is ridden once (set repeatsRoute if the organiser really rides it ${group.laps} times)`
  }
}

/** The race's last day - `date` itself for single-day races. */
export function raceEndDate(race: Pick<EventRace, 'date' | 'endDate'>): string {
  return race.endDate ?? race.date
}

/**
 * Whether a Race has been run: its last day is behind `today`, so a
 * week-long stage is still to run on every day of its window. The one
 * definition every events surface asks, so what a season page leaves out,
 * what the hub leaves out and what counts as the next race cannot disagree.
 *
 * `today` is an ISO date in UTC - see `isoDay` - and which clock it comes
 * from is the caller's business: the build's while a page is prerendered, the
 * rider's once it is on their screen (`useToday` in the app).
 */
export function hasBeenRun(race: Pick<EventRace, 'date' | 'endDate'>, today: string): boolean {
  return raceEndDate(race) < today
}

/** The UTC calendar day of an instant, as the ISO date every `today` here is. */
export function isoDay(now: Date): string {
  return now.toISOString().slice(0, 10)
}

/**
 * The day the server renders the events pages and the homepage's route order
 * on, and a race page's markdown twin: `pinned` when one is given, the real
 * UTC day of `now` otherwise. One function so a page (`useToday` in the app)
 * and a twin (the markdown middleware) read the dev pin the same way and
 * cannot disagree about which races have been run.
 *
 * The pin is `EVENTS_TODAY`, and it is each caller's to read, behind
 * `import.meta.dev`, so it is compiled out of a production build and no
 * deployed environment can set it. That is how the browser journeys hold the
 * dev server to one calendar day whatever the real date is. A pin that is not
 * an ISO date throws, rather than rendering on a day nobody meant.
 */
export function eventsRenderDay(pinned: string | undefined, now: Date = new Date()): string {
  if (!pinned) return isoDay(now)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(pinned)) throw new Error(`EVENTS_TODAY must be an ISO date (YYYY-MM-DD), got "${pinned}"`)
  return pinned
}

/** The ISO date `days` after `isoDate`, in UTC days, so no clock change moves it. */
export function addDays(isoDate: string, days: number): string {
  return isoDay(new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * 86_400_000))
}

/**
 * Where a Race falls from `today`, as the events hub groups its list:
 *
 * - `on-now`: its window holds today - a week-long stage mid-week, or a
 *   one-day race on its day;
 * - `next-7-days`: it starts on one of the seven days after today, so a race
 *   exactly a week out is in the coming week;
 * - `later`: it starts after that.
 *
 * Undefined once it has been run (`hasBeenRun`), which is the same rule
 * every other events surface leaves a race out by. Days are UTC days, and
 * `today` is the caller's, as for `hasBeenRun`.
 */
export type RaceWhen = 'on-now' | 'next-7-days' | 'later'

export function raceWhen(race: Pick<EventRace, 'date' | 'endDate'>, today: string): RaceWhen | undefined {
  if (hasBeenRun(race, today)) return undefined
  if (race.date <= today) return 'on-now'
  return race.date <= addDays(today, 7) ? 'next-7-days' : 'later'
}

/**
 * How a race is named in headings and structured data: `Stage 3` for
 * ZRacing-convention slugs, `Stage 3 short race` for one of a Stage's two,
 * `Round 1 Week 3` otherwise. Derived from the
 * slug rather than a per-series flag because the slug already IS the curated
 * per-series naming convention (see the scaffolder) - a second field saying
 * the same thing would just be one more thing to keep in sync.
 *
 * The optional word before `stage-` is the ZRacing month qualifier
 * (`september-stage-1`), which exists only to keep slugs unique across the
 * months of one season - riders still know the race as "Stage 1" of that
 * month, and the round's name supplies the month everywhere it's shown.
 */
export function raceDisplayName(race: EventRace): string {
  return raceStageName(race) ?? `Round ${race.round} Week ${race.week}`
}

/**
 * How a race is named in a list under its own round's heading: `Week 2`, since
 * "Round 1" is right above it, and `Stage 3` as everywhere else. Only there:
 * anything that names a race away from its round - its page, breadcrumbs,
 * share cards, structured data, the hub - wants `raceDisplayName`.
 */
export function raceNameInRound(race: EventRace): string {
  return raceStageName(race) ?? `Week ${race.week}`
}

function raceStageName(race: EventRace): string | undefined {
  const stage = stageName(race)
  return stage && race.length ? `${stage} ${race.length} race` : stage
}

/** The Stage a race is run in, `Stage 3`, whichever of its races this is. Undefined for a series that doesn't number stages. */
export function stageName(race: Pick<EventRace, 'slug'>): string | undefined {
  const stage = /^(?:[a-z]+-)?stage-(\d+)(?:-(?:short|long))?$/.exec(race.slug)
  return stage ? `Stage ${stage[1]}` : undefined
}

/**
 * What a race shares with the other race of its Stage, within one season:
 * its round and week. Undefined for a race that is alone in its week, so ZRL
 * and ZRacing races are never paired.
 */
export function stageKey(race: Pick<EventRace, 'round' | 'week' | 'length'>): string | undefined {
  return race.length ? `${race.round}-${race.week}` : undefined
}

/**
 * The races of `race`'s Stage out of `races`, short first: the short and the
 * long, or `race` alone. A retired race is on no calendar, so it pairs with
 * nothing.
 */
export function stageRaces<Race extends Pick<EventRace, 'round' | 'week' | 'length' | 'date' | 'hidden'>>(races: Race[], race: Race): Race[] {
  const key = stageKey(race)
  if (!key) return [race]
  return sortRacesByDate(races.filter(other => !other.hidden && stageKey(other) === key))
}

/**
 * A list of races as the events pages draw it: the races of one Stage
 * together, at the place of the first of them, and every other race on its
 * own. `keyOf` says which stage an item is in, so the hub, which mixes
 * seasons, can put the season in the key.
 */
export function groupByStage<Item>(items: Item[], keyOf: (item: Item) => string | undefined): Item[][] {
  const groups: Item[][] = []
  const byKey = new Map<string, Item[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = key === undefined ? undefined : byKey.get(key)
    if (group) {
      group.push(item)
      continue
    }
    const started = [item]
    groups.push(started)
    if (key !== undefined) byKey.set(key, started)
  }
  return groups
}

/**
 * The season-and-round context a race is named under everywhere it appears
 * outside its own season page: `ZRacing 2026 - August: Makuri Madness`, or
 * just `ZRL 2026/27` for a round without a curated name. The round's name is
 * what riders know a ZRacing month by (they enter "Makuri Madness", not
 * "ZRacing 2026 stage 4"), and it was only ever shown on the race page's own
 * eyebrow - the homepage teaser, page titles, OG cards, the season's
 * ItemList and the route page's "featured in" links all named the season
 * alone. One helper so the surfaces cannot drift again.
 */
export function raceContextLabel(season: Pick<EventSeason, 'seriesName' | 'label'>, round?: Pick<EventRound, 'name'>): string {
  const seasonLabel = `${season.seriesName} ${season.label}`
  return round?.name ? `${seasonLabel} – ${round.name}` : seasonLabel
}

/** By race day, and a Stage's short race before its long one, which is run over the same days. */
function compareRaceDays(a: Pick<EventRace, 'date' | 'length'>, b: Pick<EventRace, 'date' | 'length'>): number {
  return a.date.localeCompare(b.date) || Number(a.length === 'long') - Number(b.length === 'long')
}

/** Sorts by race day, for "next race" lookups. Returns a new array. */
export function sortRacesByDate<Race extends Pick<EventRace, 'date' | 'length'>>(races: Race[]): Race[] {
  return [...races].sort(compareRaceDays)
}

/**
 * Whether a season's one round is a round in the file only: a tour that runs
 * once, whose organiser neither numbers nor names a round. The events pages
 * then speak of the season, since "Round 1" is a name no rider knows it by.
 */
export function hasUnnamedOnlyRound(rounds: Pick<EventRound, 'name'>[]): boolean {
  return rounds.length === 1 && !rounds[0]!.name
}

/**
 * The day a Season's calendar opens - its earliest round's first day. Rounds
 * are curated in the order the organiser publishes them, which is *usually*
 * chronological and is not guaranteed to be, so this asks the dates rather
 * than the array.
 */
function seasonStartDate(season: EventSeason): string {
  return season.rounds.map(round => round.startDate).sort()[0] ?? ''
}

/**
 * Where a Round stands: still to come, on now, or run. `today` is an ISO date,
 * whose clock is the caller's to choose, as for `hasBeenRun`.
 *
 * Read off the Races, never the round's published window, so both ends of the
 * state come from one source: a window a curator opened early would otherwise
 * have a round reading as on now with its first race still days away.
 *
 * A round with no races at all is `upcoming` however long ago it was
 * announced. It is a window the organiser hasn't filled in - there is nothing
 * on it to be running or to have been run - and its dates are the only thing a
 * rider planning a season has to go on, so the season page keeps listing it.
 * Retired races count for neither end: a hidden race is not on the calendar,
 * so it can't start a round or hold one open.
 *
 * Everything on the events pages that asks where a round stands asks this -
 * which rounds a season page lists, and whether a series box on the hub says
 * a round runs or starts - so none can drift into its own idea of when a round
 * is on.
 */
export type RoundState = 'upcoming' | 'ongoing' | 'past'

export function roundState(round: Pick<EventRound, 'races'>, today: string): RoundState {
  const races = round.races.filter(race => !race.hidden)
  if (!races.length) return 'upcoming'
  if (races.every(race => hasBeenRun(race, today))) return 'past'
  return races.some(race => race.date <= today) ? 'ongoing' : 'upcoming'
}

/**
 * A Season's calendar as the events pages list it: what is still to be run,
 * and nothing that has been. A Round whose Races have all been run leaves
 * with them; the rest keep only their Races still to come. A round with no
 * races yet stays, for the reason `roundState` gives. Hidden races are left
 * out too, since they are on no calendar.
 *
 * Generic over the round shape so a season page can hand it the calendar
 * joined to its routes (`EventRoundWithRoutes`) and get that shape back. The
 * rounds handed in are not changed.
 */
export function roundsLeftToRun<Round extends Pick<EventRound, 'races'>>(rounds: Round[], today: string): Round[] {
  return rounds
    .filter(round => roundState(round, today) !== 'past')
    .map(round => ({ ...round, races: round.races.filter(race => !race.hidden && !hasBeenRun(race, today)) }))
}

/**
 * A Season's next race: the first by date of the Races still to run on its
 * calendar (`roundsLeftToRun`), so a week-long stage stays next through its
 * last day and a retired race is never next. Undefined once nothing is left to
 * run. The season page marks it in its list; a run race's page points to it.
 *
 * Generic over the round shape for the same reason `roundsLeftToRun` is.
 */
export function nextRaceToRun<Round extends Pick<EventRound, 'races'>>(rounds: Round[], today: string): Round['races'][number] | undefined {
  return sortRacesByDate(roundsLeftToRun(rounds, today).flatMap(round => round.races))[0]
}

/**
 * Whether the organiser has announced anything of a Race: its format, or any
 * of its Category groups. Not the same as having a page (`isRacePublishable`):
 * a race WTRL has put on a course outside the public catalog is announced in
 * full and still has nothing to rank.
 */
function isRaceAnnounced(race: Pick<EventRace, 'format' | 'categories'>): boolean {
  return Boolean(race.format) || race.categories.length > 0
}

/**
 * A season page's calendar, split into the Rounds with at least one Race
 * announced and the Rounds with none. A round of placeholders - WTRL puts a
 * whole round's dates on the calendar weeks before a single format or route -
 * says nothing race by race that it can't say once, so the page lists it on
 * one line, and a round with some races announced keeps a row per race, the
 * rest saying why they have no page yet. A round with no races on it at all
 * has nothing announced either, and a retired race announces nothing for its
 * round.
 *
 * Both keep the order they were handed in, and the rounds come back as they
 * were - generic for the same reason `roundsLeftToRun` is, which is what a
 * season page hands this.
 */
export function groupRoundsByAnnouncement<Round extends Pick<EventRound, 'races'>>(rounds: Round[]): { announced: Round[], unannounced: Round[] } {
  const isAnnounced = (round: Round) => round.races.some(race => !race.hidden && isRaceAnnounced(race))
  return {
    announced: rounds.filter(isAnnounced),
    unannounced: rounds.filter(round => !isAnnounced(round))
  }
}

/**
 * Whether a whole Season has been run: it has rounds, and every one of them
 * has been (`roundState`). A round the organiser hasn't filled in is still
 * ahead of the rider, so it keeps its season open; a season with no rounds
 * announced has not started, let alone finished.
 */
export function seasonHasBeenRun(season: Pick<EventSeason, 'rounds'>, today: string): boolean {
  return season.rounds.length > 0 && season.rounds.every(round => roundState(round, today) === 'past')
}

/**
 * Seasons newest first, which is the order the events hub puts its series
 * boxes in: the season that opened last leads. The files themselves are
 * written oldest first (a new season is appended), and `label` is the
 * organiser's own string - "2026/27", "2026" - so it sorts seasons no better
 * than the file order does. Returns a new array.
 */
export function sortSeasonsNewestFirst(seasons: EventSeason[]): EventSeason[] {
  return [...seasons].sort((a, b) => seasonStartDate(b).localeCompare(seasonStartDate(a)))
}

/**
 * Upcoming publishable races that run on the given route, soonest first -
 * the route page's "Featured in" cross-link. `today` is an ISO date and must
 * come from the client (the route pages are prerendered; resolving "today"
 * during render would bake the build date into the HTML).
 */
export function getUpcomingEventsForRoute(routeSlug: string, today: string): PublishableRace[] {
  return getPublishableRaces()
    .filter(({ race }) => !hasBeenRun(race, today)
      && race.categories.some(group => group.routeSlug === routeSlug))
    .sort((a, b) => compareRaceDays(a.race, b.race))
}

/** The next upcoming publishable race across all series, if any - the homepage teaser. Same client-only `today` rule as above. */
export function getNextUpcomingRace(today: string): PublishableRace | undefined {
  return getPublishableRaces()
    .filter(({ race }) => !hasBeenRun(race, today))
    .sort((a, b) => compareRaceDays(a.race, b.race))[0]
}

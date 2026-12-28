import { z } from 'zod'
import type { ClassifiedBikeFrame, RouteSummary, RouteWithMeta, SegmentSummary, Wheelset } from '../../../shared/types/catalog'
import type { RecommendRide } from '../../../shared/types/recommendRide'
import { getRouteBySlug, getRoutesWithMeta } from '../../../shared/utils/catalog'
import { courseCoverage, type CourseApproximation } from '../../../shared/utils/courseCoverage'
import type { RaceFormat } from '../../../shared/utils/events'
import { draftingAllowed, RACE_FORMATS, ttBikesAllowed } from '../../../shared/utils/events'
import { clampTttClimbWkg, clampTttRiders } from '../../../shared/utils/physics'
import { RECOMMEND_MAX_LIMIT, RECOMMEND_MAX_OFFSET } from '../../../shared/utils/recommendLimits'
import { rideLeadIn } from '../../../shared/utils/recommendRide'
import { clampLaps, computeRouteTotals, MAX_LAPS, MAX_TOTAL_DISTANCE_KM, maxLapsForRoute } from '../../../shared/utils/routeLaps'
import { getAllSegmentSummaries, getSegmentSummary } from '../../../shared/utils/routeSegments'
import { DEFAULT_UNOWNED_LEVEL, toUpgradeStage } from '../../../shared/utils/upgradeStage'
import { BIKE_CATEGORIES, recommendRouteQuerySchema, recommendSegmentQuerySchema } from '../apiQuerySchemas'
import type { CourseToRank, RankingFor, RecommendQueryToRank, RideForCourse } from '../rankRide'
import { rankRideForQuery, RIDER_STALLED_MESSAGE } from '../rankRide'
import type { RpcContext } from './protocol'
import {
  CONFIDENCE_NOTE,
  formatComboTable,
  formatPagination,
  formatSurface,
  formatRaceAssumption,
  formatRaceFormatAssumption,
  formatTttAssumption
} from './format'
import { getRiderProfile, parseRiderProfile, setRiderProfile, type RiderProfile } from './session'

interface ToolResult {
  content: { type: 'text', text: string }[]
  isError?: boolean
}

interface ToolDefinition {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  handler: (args: Record<string, unknown>, context: RpcContext) => Promise<ToolResult> | ToolResult
}

/** `get_route`'s "Elevation data" line, by the coverage rule's approximation. */
const ELEVATION_DATA: Record<CourseApproximation, string> = {
  'measured': 'real measured GPS profile',
  'named-climbs': 'named climbs plus synthesized remainder',
  'aggregate': 'synthesized from aggregate distance/elevation'
}

function text(body: string): ToolResult {
  return { content: [{ type: 'text', text: body }] }
}

function failure(body: string): ToolResult {
  return { content: [{ type: 'text', text: body }], isError: true }
}

/**
 * The catalog tools (`list_*`, `get_route`) reach the same HTTP endpoints the
 * web app uses, via Nitro's in-process `$fetch` (no network hop), so a filter
 * added to an endpoint is inherited here for free.
 *
 * The recommend tools do not: they rank through the Ride ranking module
 * (`server/utils/rankRide.ts`) in process, as the recommend endpoints do -
 * see `rankForTool`.
 */
async function fetchApi<T>(path: string, query: Record<string, unknown>): Promise<T> {
  return await $fetch<T>(path, { query })
}

function statusOf(error: unknown): number | undefined {
  return typeof error === 'object' && error !== null && 'statusCode' in error
    ? Number((error as { statusCode: unknown }).statusCode)
    : undefined
}

/**
 * The name to search for when a slug is unknown: its last long word, trimmed
 * and lower-cased the way the `/api/routes` and `/api/segments` listings read
 * a `search`. `undefined` where the listings would have refused it (over 200
 * characters), which ends in the plain "call list_*" answer as it always has.
 */
function suggestionTerm(slug: string): string | undefined {
  const term = slug.split('-').filter(word => word.length > 3).pop() ?? slug
  return term.length > 200 ? undefined : term.trim().toLowerCase()
}

/**
 * Turns an unknown slug into a short "did you mean" list instead of a bare
 * 404: the routes whose name contains the term, in the listing's name order.
 */
function suggestRoutes(slug: string): string {
  const term = suggestionTerm(slug)
  const routes = term === undefined
    ? []
    : getRoutesWithMeta().filter(route => route.name.toLowerCase().includes(term)).sort((a, b) => a.name.localeCompare(b.name))
  if (routes.length === 0) return 'Call `list_routes` to find the right slug.'
  return `Did you mean: ${routes.slice(0, 5).map(route => `\`${route.slug}\` (${route.name})`).join(', ')}?`
}

/** `suggestRoutes` for segments, in the segment listing's own order. */
function suggestSegments(slug: string): string {
  const term = suggestionTerm(slug)
  const segments = term === undefined
    ? []
    : getAllSegmentSummaries().filter(segment => segment.name.toLowerCase().includes(term))
  if (segments.length === 0) return 'Call `list_segments` to find the right slug.'
  return `Did you mean: ${segments.slice(0, 5).map(segment => `\`${segment.slug}\` (${segment.name})`).join(', ')}?`
}

const NO_PROFILE_MESSAGE = 'No rider profile is set for this session, so finish times cannot be predicted - and a ranking without them would be a much coarser guess.\n\n'
  + 'Ask the user for:\n'
  + '- their weight in kilograms\n'
  + '- their height in centimetres\n'
  + '- the sustained power they can hold for the length of this effort, in watts per kilogram (W/kg)\n\n'
  + 'Then call `set_rider_profile` once, or pass `weightKg`, `heightCm` and `wkg` directly to this tool. Do not guess these values: every predicted time scales directly with them.'

/**
 * Resolves the profile a recommend call should use. Inline arguments win over
 * the stored session profile, so a stateless caller never has to depend on
 * server-side session state surviving between requests (see `session.ts`).
 */
function resolveProfile(args: Record<string, unknown>, context: RpcContext): { profile: RiderProfile } | { error: string } {
  const hasInline = args.weightKg !== undefined || args.heightCm !== undefined || args.wkg !== undefined
  if (hasInline) {
    const parsed = parseRiderProfile(args)
    if ('error' in parsed) return { error: `${parsed.error}\n\nPass all three of \`weightKg\`, \`heightCm\` and \`wkg\` together, or set them once with \`set_rider_profile\`.` }
    return parsed
  }

  const stored = getRiderProfile(context.sessionId)
  if (stored) return { profile: stored }
  return { error: NO_PROFILE_MESSAGE }
}

/**
 * Whether this call ranks verified equipment only. Defaults to `true`: an
 * `estimated` score is a name/style heuristic, and presenting a finish time
 * built on one as a prediction overstates what is known. Opting out is one
 * argument away, and `VERIFIED_FILTER_NOTE` tells the model when it needs to.
 */
function isVerifiedOnly(args: Record<string, unknown>): boolean {
  return args.verifiedOnly !== false
}

/**
 * Carried on every verified-filtered response. Gravel and fun frames have no
 * bot-test data at all, so the default silently removes both categories
 * outright - a model that doesn't know that would report "no bikes match"
 * on an off-road route instead of widening the search.
 */
const VERIFIED_FILTER_NOTE = 'Ranking verified equipment only (real ZwiftInsider bot-test data). '
  + 'Pass `verifiedOnly: false` to include heuristic estimates - required for gravel and fun bikes, which have no bot-test data at all.'

/**
 * Returned instead of an empty table when the verified filter is what emptied
 * it. A bare "no results" would read as "no such bike exists" and end the
 * model's attempt; naming the retry keeps the answer one call away.
 */
function emptyVerifiedMessage(): string {
  return 'No verified frame/wheel combinations matched.\n\n'
    + `${VERIFIED_FILTER_NOTE}\n\n`
    + 'If the user asked about gravel, a fun bike, or a specific frame by name, retry this call with `verifiedOnly: false`.'
}

/**
 * The upgrade stage this call assumes. Normalized here as well as in the
 * recommend query schema - the duplication buys a header that reports the
 * stage actually used, rather than echoing an out-of-range number back at
 * the model.
 *
 * Rounded as well as clamped, for the same reason: stages are whole numbers,
 * so `upgradeLevel: 3.5` used to render "All bikes assumed at upgrade stage
 * 3.5" - a stage that does not exist - while the classifier ranked every
 * frame at 4. A header whose whole job is to report the assumption must not
 * report one that was never used.
 */
function upgradeLevelFor(args: Record<string, unknown>): number {
  const level = Number(args.upgradeLevel)
  return Number.isFinite(level) ? toUpgradeStage(level) : DEFAULT_UNOWNED_LEVEL
}

/**
 * The Race format this call is ridden under, or an error naming what the
 * argument accepts. Absent is a real answer - "not a race", every frame legal
 * - and not a missing one.
 *
 * Validated here rather than passed on, because unlike every other argument
 * this one never reaches the recommend query schema that would reject it: it
 * is translated into `excludeTT` and a draft mode, so a typo would silently
 * produce a ranking under no rules at all - exactly the silent wrongness
 * issue #225 is about.
 */
function resolveRaceFormat(args: Record<string, unknown>): { format?: RaceFormat } | { error: string } {
  const value = args.raceFormat
  if (value === undefined || value === null) return {}
  if (typeof value !== 'string' || !(RACE_FORMATS as readonly string[]).includes(value)) {
    return { error: `Invalid arguments: raceFormat must be one of ${RACE_FORMATS.join(', ')}. Omit it when the ride is not a race.` }
  }
  const format = value as RaceFormat
  // Said rather than answered with an empty table: "no TT bikes are fast
  // enough" and "TT bikes are illegal here" are different answers, and the
  // second is the one a model would otherwise have to guess at. The website
  // substitutes instead, because there the category is a STORED preference the
  // rider never chose for this race; here both arrived in one call.
  if (args.category === 'tt' && !ttBikesAllowed(format)) {
    return { error: `Invalid arguments: raceFormat "${format}" bars TT frames, so category "tt" leaves nothing legal to rank. Drop category to rank every category this format allows, or drop raceFormat to rank the whole catalog.` }
  }
  return { format }
}

/**
 * The recommend query both tools ask in, in the API's own terms - the same
 * keys and values the recommend endpoints are called with over HTTP, so the
 * tools validate, default and clamp exactly as those endpoints do: it is
 * parsed with the endpoints' own schema and ranked through
 * `rankRideForQuery`, never turned into ranking options by hand.
 */
function recommendQuery(args: Record<string, unknown>, profile: RiderProfile, raceFormat?: RaceFormat): Record<string, unknown> {
  // The format WINS over `draftMode`: a Race of Truth has no draft at all, so
  // a paceline or bunch saving there would be minutes fast and could reorder
  // the list. The header says so - see `formatRaceFormatAssumption` - because
  // an override a model cannot see is one it will confidently misreport.
  // Any other format is deliberately NOT read as a draft mode. The race page
  // does read it as one (`rideDraftMode`), but it shows the rider the draft
  // beside the time; here the draft is the caller's to pass, and a rider
  // asking about race equipment may want the solo baseline.
  const requested = args.draftMode === 'ttt' ? 'ttt' : args.draftMode === 'race' ? 'race' : undefined
  const draftMode = raceFormat !== undefined && !draftingAllowed(raceFormat) ? undefined : requested
  return {
    weightKg: profile.weightKg,
    heightCm: profile.heightCm,
    // The MCP contract stays W/kg (how riders state their power in chat);
    // the recommend query takes absolute watts and, since issue #186, only
    // that - it would ignore a `wkg` key rather than convert it.
    powerW: Math.round(profile.wkg * profile.weightKg),
    // Falls back to the shared constant, not a local 0: the assumed stage
    // changes which frame wins, so an adapter picking its own default would
    // answer the same question differently from the site.
    defaultUnownedLevel: upgradeLevelFor(args),
    // One row per frame, carrying that frame's fastest wheelset for this
    // route. The web UI can afford to show a frame's top few wheelsets side by
    // side; in a chat answer those extra rows push distinct *bikes* off the
    // page, which is the thing actually being asked about. Applied after
    // ranking, so nothing is removed from consideration - and skipped
    // entirely while searching, where every real match should surface.
    maxWheelsetsPerFrame: 1,
    category: typeof args.category === 'string' ? args.category : undefined,
    // Sent explicitly either way rather than relying on the schema's default,
    // so this adapter's behaviour can't drift if that default changes.
    verifiedOnly: isVerifiedOnly(args) ? 'true' : 'false',
    search: typeof args.search === 'string' && args.search ? args.search : undefined,
    // Clamped before parsing - the same courtesy `upgradeLevel` gets above.
    // The schema refuses out-of-range values, and a model asking for
    // limit 20 deserves the first 9 results, not an error to retry from.
    limit: Number.isFinite(Number(args.limit)) ? Math.min(RECOMMEND_MAX_LIMIT, Math.max(1, Math.floor(Number(args.limit)))) : RECOMMEND_MAX_LIMIT,
    offset: Number.isFinite(Number(args.offset)) ? Math.min(RECOMMEND_MAX_OFFSET, Math.max(0, Math.floor(Number(args.offset)))) : 0,
    // A LEGALITY filter, not a display trim, and `category` cannot express it:
    // a points race allows road AND gravel frames, just never TT. The
    // derivation lives in `ttBikesAllowed`, shared with the site's own pages.
    excludeTT: raceFormat !== undefined && !ttBikesAllowed(raceFormat) ? 'true' : undefined,
    // Omitted entirely in solo mode, matching the web pages - a solo request is
    // byte-identical to one from before draft mode existed. Race mode sends the
    // mode and nothing else; it has no parameters.
    draftMode,
    tttRiders: draftMode === 'ttt' && Number.isFinite(Number(args.tttRiders)) ? clampTttRiders(Number(args.tttRiders)) : undefined,
    tttClimbWkg: draftMode === 'ttt' && Number.isFinite(Number(args.tttClimbWkg)) ? clampTttClimbWkg(Number(args.tttClimbWkg)) : undefined
  }
}

/**
 * Parses a tool's recommend query with the endpoint's schema. A value the
 * schema refuses is the same `Invalid arguments` tool error, with the same
 * per-parameter text, that the endpoint's 400 used to come back as.
 */
function parseRecommendQuery<S extends typeof recommendRouteQuerySchema | typeof recommendSegmentQuerySchema>(
  schema: S,
  query: Record<string, unknown>
): { query: z.output<S> } | { failure: ToolResult } {
  const parsed = schema.safeParse(query)
  return parsed.success
    ? { query: parsed.data as z.output<S> }
    : { failure: failure(`Invalid arguments: ${z.prettifyError(parsed.error)}`) }
}

/**
 * Ranks a resolved course for the tool's parsed query through the Ride
 * ranking module (`rankRideForQuery`, the call the recommend endpoints
 * make), which checks the recommend kill switch and owns the cache. Its two refusals come back as
 * tool errors carrying the site's own wording:
 *
 * - **paused**: the site's maintenance message, plus the "try again" a model
 *   needs (the site's refetch toast adds its own line for the same reason);
 * - **stall**: the recommend endpoints' 422 text and the simulator's account
 *   of where the rider stopped - a fact about the rider and the course that
 *   the model can act on, not a fault in this server.
 */
async function rankForTool<C extends CourseToRank>(course: C, query: RecommendQueryToRank, context: RpcContext): Promise<{ ranking: RankingFor<RideForCourse<C>> } | { failure: ToolResult }> {
  const outcome = await rankRideForQuery(course, query, context)
  switch (outcome.status) {
    case 'paused':
      return { failure: failure(`${outcome.message} Try again later.`) }
    case 'stall':
      return { failure: failure(`${RIDER_STALLED_MESSAGE}: ${outcome.message}.`) }
    case 'answer':
      return { ranking: outcome.ranking }
  }
}

/** Shared filter/paging properties on both recommend tools' input schemas. */
const RECOMMEND_FILTER_PROPERTIES = {
  weightKg: { type: 'number', description: 'Rider weight in kilograms. Only needed to override (or stand in for) the session profile set by `set_rider_profile`.' },
  heightCm: { type: 'number', description: 'Rider height in centimetres (100-220). Affects aerodynamic drag. Pass together with weightKg and wkg.' },
  wkg: { type: 'number', description: 'Sustained power in watts per kilogram for an effort of this length. Pass together with weightKg and heightCm.' },
  upgradeLevel: { type: 'number', description: `Assume every bike is at this Zwift upgrade stage: a whole number 0-5 (0 = stock, just unlocked; 5 = fully upgraded), defaulting to ${DEFAULT_UNOWNED_LEVEL}. Stages are whole - anything in between is rounded to the nearest, and the response header reports the stage actually used. Frames upgrade along different per-stage schemes, so this changes which bike wins, not just the times - pass 0 if the user is asking about bikes as they come out of the drop shop.` },
  category: { type: 'string', enum: [...BIKE_CATEGORIES], description: 'Restrict to one Zwift garage category. Note Zwift only lets gravel frames take gravel/mountain wheels and road/TT frames take road wheels, so this also changes which wheelsets appear.' },
  verifiedOnly: { type: 'boolean', description: 'Defaults to true: rank only frames and wheels whose performance comes from real ZwiftInsider bot-test data. Set to false to also include heuristic estimates - necessary for gravel and fun bikes, which have no bot-test data and are therefore absent by default, and worth doing if the user asks about a specific bike that returns no results.' },
  search: { type: 'string', description: 'Only include combos whose frame or wheelset name matches this text. Use to answer "how fast would MY bike be" without ranking the whole catalog.' },
  limit: { type: 'number', description: 'How many combos to return, 1-9. Defaults to 9.' },
  offset: { type: 'number', description: 'Skip this many ranks, for paging past the first page of results. Capped at 100 - deeper ranks are not reachable through this tool; narrow with `search` or filters instead.' },
  draftMode: { type: 'string', enum: ['solo', 'ttt', 'race'], description: 'Defaults to solo (a lone rider, no draft - how ZwiftInsider\'s bot tests ride). "ttt" models a rotating Team Time Trial paceline. The rider\'s wkg still means their OWN average over a full rotation (what they can sustain), and the group rides at the speed that combined effort produces - roughly the speed of a solo rider at 1.38x their power for an 8-rider team. The response gains a physics.ttt block with the pull/last-wheel watts and a simulated "saves vs riding this alone at the same effort" comparison. "race" models a mass-start bunch (any points/scratch race, group ride or crit) using one draft saving calibrated against thirteen real ZwiftPower race fields - it takes NO further parameters, and the rider\'s wkg still means their own MECHANICAL AVERAGE power for the whole race, not their normalised power (feeding NP in overstates the prediction by ~2%). It estimates a TYPICAL MID-PACK finish time, not a win, a breakaway or a solo effort off the front; a real bunch spreads about +/-1-2% around it. The response gains a physics.race block with the applied saving and the same "saves vs riding solo" comparison.' },
  tttRiders: { type: 'number', description: 'TTT mode only: riders in the rotation, 2-8. Defaults to 8. Bigger teams are faster for the same per-rider effort, because each rider spends a smaller share of the time on the front.' },
  tttClimbWkg: { type: 'number', description: 'TTT mode only, optional: the team\'s average W/kg on stretches slow enough that the rotation stops - estimated solo speed under ~21 km/h for 2.5+ minutes, where the paceline breaks up (2-9). Applied instead of the rider\'s flat-effort wkg on those stretches. Omit to ride climbs at the same wkg.' },
  raceFormat: { type: 'string', enum: [...RACE_FORMATS], description: 'The race format this ride is raced under, when it is a race at all - omit it otherwise, and the whole catalog is ranked. It fixes what may be started on: "points", "scratch" and "rot" (WTRL\'s Race of Truth) all BAR TT frames, so none are ranked, while "ttt" (a team time trial) is the one format where Zwift enables them and gives them draft. "rot" also has no draft at all, so it is always ranked solo and OVERRIDES draftMode - the response header says when that happened. Note "ttt" does NOT imply draftMode "ttt": pass that separately if the rider wants paceline times rather than the solo baseline. Pass this whenever the user says what they are racing, so the ranking only contains bikes they can legally start on.' }
} as const

/** How `recommend_for_route`'s totals say what they cover, by `RecommendRide.leadIn`. */
const TOTALS_LEAD_IN: Record<RecommendRide['leadIn'], string> = {
  'included': 'lead-in included',
  'left-out': 'lead-in left out',
  'none': 'no lead-in'
}

const TOOLS: ToolDefinition[] = [
  {
    name: 'set_rider_profile',
    title: 'Set rider profile',
    description: 'Store the rider\'s weight, height and sustained power for this session so bike recommendations can be ranked by predicted finish time. '
      + 'Call this as soon as the user gives you those three values, before calling recommend_for_route or recommend_for_segment. '
      + 'If the user has not given them, ask - do not guess, and do not convert from units you are unsure about.',
    inputSchema: {
      type: 'object',
      properties: {
        weightKg: { type: 'number', description: 'Rider weight in kilograms (not pounds).' },
        heightCm: { type: 'number', description: 'Rider height in centimetres, between 100 and 220 (not inches).' },
        wkg: { type: 'number', description: 'Sustained power in watts per kilogram - e.g. 3.2, not 240. If the user gives absolute watts, divide by their weight in kg.' }
      },
      required: ['weightKg', 'heightCm', 'wkg'],
      additionalProperties: false
    },
    handler: (args, context) => {
      const parsed = parseRiderProfile(args)
      if ('error' in parsed) return failure(parsed.error)

      if (!context.sessionId) {
        return failure('This request carried no MCP session, so the profile cannot be stored. '
          + 'Pass `weightKg`, `heightCm` and `wkg` directly to `recommend_for_route` / `recommend_for_segment` instead.')
      }

      setRiderProfile(context.sessionId, parsed.profile)
      const { weightKg, heightCm, wkg } = parsed.profile
      return text(`Rider profile set: ${weightKg} kg, ${heightCm} cm, ${wkg} W/kg (${Math.round(weightKg * wkg)} W). `
        + 'It will be used by every recommendation for the rest of this session.')
    }
  },

  {
    name: 'get_rider_profile',
    title: 'Get rider profile',
    description: 'Read back the rider profile stored for this session. Call this before asking the user for their weight, height and power again - they may already have provided them.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    handler: (_args, context) => {
      const profile = getRiderProfile(context.sessionId)
      if (!profile) return text('No rider profile is set for this session. Ask the user for their weight (kg), height (cm) and sustained power (W/kg), then call `set_rider_profile`.')
      return text(`Rider profile: ${profile.weightKg} kg, ${profile.heightCm} cm, ${profile.wkg} W/kg (${Math.round(profile.weightKg * profile.wkg)} W).`)
    }
  },

  {
    name: 'list_routes',
    title: 'List Zwift routes',
    description: 'Search Zwift routes and return their slugs, distance, elevation and surface mix. '
      + 'Call this to turn a route name the user typed into the slug that recommend_for_route needs, or to find routes matching a description (e.g. long climbs in Watopia, routes with gravel).',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Match against the route name.' },
        world: { type: 'string', description: 'Restrict to one world slug, e.g. "watopia", "france", "london".' },
        surface: { type: 'string', enum: ['gravel', 'cobble'], description: 'Only routes that include this surface type.' },
        minDistance: { type: 'number', description: 'Minimum lap distance in km.' },
        maxDistance: { type: 'number', description: 'Maximum lap distance in km.' },
        minElevation: { type: 'number', description: 'Minimum lap elevation gain in m.' },
        maxElevation: { type: 'number', description: 'Maximum lap elevation gain in m.' },
        limit: { type: 'number', description: 'How many routes to return. Defaults to 40.' }
      },
      additionalProperties: false
    },
    handler: async (args) => {
      const limit = Number.isFinite(Number(args.limit)) ? Math.min(100, Math.max(1, Number(args.limit))) : 40
      const { routes } = await fetchApi<{ routes: RouteSummary[] }>('/api/routes', {
        search: args.search,
        world: args.world,
        surface: args.surface,
        minDistance: args.minDistance,
        maxDistance: args.maxDistance,
        minElevation: args.minElevation,
        maxElevation: args.maxElevation
      })

      if (routes.length === 0) return text('No routes matched those filters.')

      const rows = routes.slice(0, limit).map(route =>
        `| \`${route.slug}\` | ${route.name} | ${route.worldName} | ${route.distance} km | ${route.elevation} m | ${route.terrain.category} | ${formatSurface(route.surface)} |`)

      const truncated = routes.length > limit ? `\n\n${routes.length - limit} more matched; narrow the search or raise \`limit\`.` : ''
      return text([
        `${routes.length} route(s) matched.`,
        '',
        '| Slug | Name | World | Distance/lap | Elevation/lap | Terrain | Surface |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        ...rows
      ].join('\n') + truncated)
    }
  },

  {
    name: 'get_route',
    title: 'Get route detail',
    description: 'Full detail for one route: distance, elevation, lead-in, whether it can be lapped, its named climbs and sprints, and its measured surface composition. '
      + 'Call this when the user asks what a route is like, or to check how many laps make sense before calling recommend_for_route.',
    inputSchema: {
      type: 'object',
      properties: { route: { type: 'string', description: 'Route slug, e.g. "watopia-big-foot-hills". Use list_routes to find it.' } },
      required: ['route'],
      additionalProperties: false
    },
    handler: async (args) => {
      const slug = String(args.route ?? '')
      let route: RouteWithMeta
      try {
        route = await fetchApi<RouteWithMeta>(`/api/routes/${encodeURIComponent(slug)}`, {})
      } catch (error) {
        if (statusOf(error) === 404) return failure(`No route with slug "${slug}". ${suggestRoutes(slug)}`)
        throw error
      }

      const lines = [
        `# ${route.name} (${route.worldName})`,
        '',
        `- Slug: \`${route.slug}\``,
        `- Lap: ${route.distance} km, ${route.elevation} m`,
        route.leadInDistance ? `- Lead-in (ridden once): ${route.leadInDistance} km, ${route.leadInElevation ?? 0} m` : undefined,
        `- Lappable: ${route.lap ? `yes, up to ${maxLapsForRoute(route)} laps` : 'no - point to point, ridden once'}`,
        `- Terrain: ${route.terrain.category} (${Math.round(route.terrain.climbRatio)} m/km)`,
        `- Surface: ${formatSurface(route.surface)}`,
        `- Event only: ${route.eventOnly ? 'yes' : 'no'}`,
        // Which of the three geometry sources the physics model will get - the
        // same coverage rule (`courseCoverage`) `recommend_for_route` reports
        // back in its header.
        `- Elevation data: ${ELEVATION_DATA[courseCoverage(route).approximation]}`
      ].filter(Boolean)

      if (route.terrain.climbs.length > 0) {
        lines.push('', '## Named climbs', '', '| Climb | Length | Elevation | Avg grade | Category |', '| --- | --- | --- | --- | --- |')
        for (const climb of route.terrain.climbs) {
          lines.push(`| ${climb.name} | ${climb.lengthKm.toFixed(1)} km | ${Math.round(climb.elevationM)} m | ${climb.avgGradePercent.toFixed(1)}% | ${climb.climbType ?? '-'} |`)
        }
      }

      return text(lines.join('\n'))
    }
  },

  {
    name: 'list_segments',
    title: 'List Zwift segments',
    description: 'Search the named climbs and sprints that can be ranked individually (e.g. Alpe du Zwift, Box Hill, the Fuego Flats sprint). '
      + 'Call this to find the slug recommend_for_segment needs when the user asks about one climb or sprint rather than a whole route.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Match against the segment name.' },
        world: { type: 'string', description: 'Restrict to one world slug, e.g. "watopia".' },
        limit: { type: 'number', description: 'How many segments to return. Defaults to 40.' }
      },
      additionalProperties: false
    },
    handler: async (args) => {
      const limit = Number.isFinite(Number(args.limit)) ? Math.min(100, Math.max(1, Number(args.limit))) : 40
      const { segments } = await fetchApi<{ segments: SegmentSummary[] }>('/api/segments', { search: args.search, world: args.world })

      if (segments.length === 0) return text('No segments matched those filters.')

      const rows = segments.slice(0, limit).map(segment =>
        `| \`${segment.slug}\` | ${segment.name} | ${segment.type} | ${segment.worldName} | ${segment.lengthKm.toFixed(1)} km | ${Math.round(segment.measuredElevationM ?? segment.elevationM)} m | ${(segment.measuredAvgGradePercent ?? segment.avgGradePercent).toFixed(1)}% |`)

      const truncated = segments.length > limit ? `\n\n${segments.length - limit} more matched; narrow the search or raise \`limit\`.` : ''
      return text([
        `${segments.length} segment(s) matched.`,
        '',
        '| Slug | Name | Type | World | Length | Elevation | Avg grade |',
        '| --- | --- | --- | --- | --- | --- | --- |',
        ...rows
      ].join('\n') + truncated)
    }
  },

  {
    name: 'list_bikes',
    title: 'List bike frames',
    description: 'Search the Zwift bike frame catalog, with each frame\'s category and its aero/climb/gravel/cobble scores. '
      + 'Call this to check whether a bike the user names exists in Zwift and how it is classified. For "which bike is fastest", use recommend_for_route instead - these scores are a coarse proxy, not a predicted time.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Match against the frame name.' },
        category: { type: 'string', enum: [...BIKE_CATEGORIES], description: 'Restrict to one Zwift garage category.' },
        limit: { type: 'number', description: 'How many frames to return. Defaults to 40.' }
      },
      additionalProperties: false
    },
    handler: async (args) => {
      const limit = Number.isFinite(Number(args.limit)) ? Math.min(100, Math.max(1, Number(args.limit))) : 40
      const { frames } = await fetchApi<{ frames: ClassifiedBikeFrame[] }>('/api/bikes', { search: args.search, category: args.category })

      if (frames.length === 0) return text('No frames matched those filters.')

      const rows = frames.slice(0, limit).map(frame =>
        `| ${frame.name} | ${frame.category}${frame.style ? ` / ${frame.style}` : ''} | ${frame.scores.aero} | ${frame.scores.climb} | ${frame.confidence} |`)

      const truncated = frames.length > limit ? `\n\n${frames.length - limit} more matched; narrow the search or raise \`limit\`.` : ''
      return text([
        `${frames.length} frame(s) matched. Scores are 0-100 and relative within the catalog, not times.`,
        '',
        '| Frame | Category | Aero | Climb | Data |',
        '| --- | --- | --- | --- | --- |',
        ...rows,
        '',
        CONFIDENCE_NOTE
      ].join('\n') + truncated)
    }
  },

  {
    name: 'list_wheelsets',
    title: 'List wheelsets',
    description: 'Search the Zwift wheelset catalog, with each wheelset\'s rolling-resistance class. '
      + 'Note Zwift decides gravel and cobble rolling resistance purely from this class, never from the frame, and gravel frames can only take gravel/mountain wheels.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Match against the wheelset name.' },
        limit: { type: 'number', description: 'How many wheelsets to return. Defaults to 40.' }
      },
      additionalProperties: false
    },
    handler: async (args) => {
      const limit = Number.isFinite(Number(args.limit)) ? Math.min(100, Math.max(1, Number(args.limit))) : 40
      const { wheelsets } = await fetchApi<{ wheelsets: Wheelset[] }>('/api/wheelsets', { search: args.search })

      if (wheelsets.length === 0) return text('No wheelsets matched that search.')

      const rows = wheelsets.slice(0, limit).map(wheelset =>
        `| ${wheelset.name} | ${wheelset.crrClass} | ${wheelset.scores.aero} | ${wheelset.scores.climb} | ${wheelset.confidence} |`)

      const truncated = wheelsets.length > limit ? `\n\n${wheelsets.length - limit} more matched; narrow the search or raise \`limit\`.` : ''
      return text([
        `${wheelsets.length} wheelset(s) matched. Scores are 0-100 and relative within the catalog, not times.`,
        '',
        '| Wheelset | Crr class | Aero | Climb | Data |',
        '| --- | --- | --- | --- | --- |',
        ...rows,
        '',
        CONFIDENCE_NOTE
      ].join('\n') + truncated)
    }
  },

  {
    name: 'recommend_for_route',
    title: 'Recommend bikes for a route',
    description: 'Rank Zwift bike frame + wheelset combinations by predicted finish time on a whole route, for a specific rider. '
      + 'This is the main tool - call it whenever the user asks which bike is fastest, or how much time a bike would save, on a named route. '
      + 'Needs a rider profile: either call set_rider_profile first, or pass weightKg, heightCm and wkg here. '
      + 'If the ride is a race, pass raceFormat: points races, scratch races and WTRL\'s Race of Truth all bar TT frames, so without it the ranking can recommend a bike the rider cannot start on. '
      + 'The ride includes the route\'s lead-in (the stretch from the start pen to the start line, ridden once) unless includeLeadIn is false - set that only when the user explicitly asks to leave the lead-in out.',
    inputSchema: {
      type: 'object',
      properties: {
        route: { type: 'string', description: 'Route slug, e.g. "watopia-big-foot-hills". Use list_routes to find it.' },
        includeLeadIn: { type: 'boolean', description: 'Defaults to true: the ride starts from the start pen, so the route\'s lead-in is ridden once before the first lap. Set to false only when the user explicitly asks to leave the lead-in out, to rank the laps alone; the totals and the finish times then cover the laps only. Does nothing on a route with no lead-in (get_route reports it).' },
        laps: { type: 'number', description: `How many laps to ride, 1-${MAX_LAPS}. Defaults to 1, is forced to 1 on point-to-point routes, and is capped so the total ride stays within ${MAX_TOTAL_DISTANCE_KM} km (get_route reports each route's own maximum).` },
        ...RECOMMEND_FILTER_PROPERTIES
      },
      required: ['route'],
      additionalProperties: false
    },
    handler: async (args, context) => {
      const slug = String(args.route ?? '')
      const resolved = resolveProfile(args, context)
      if ('error' in resolved) return failure(resolved.error)
      const raceFormat = resolveRaceFormat(args)
      if ('error' in raceFormat) return failure(raceFormat.error)

      // Resolved first so an unknown slug fails with a suggestion before any
      // ranking work, and so the header can report the lap count and totals
      // the ranking will actually use - `RouteSummary` in the Ranking carries
      // no `lap` flag, and a point-to-point route is forced to 1 lap.
      const route = getRouteBySlug(slug)
      if (!route) return failure(`No route with slug "${slug}". ${suggestRoutes(slug)}`)

      const laps = route.lap ? clampLaps(route, Number(args.laps)) : 1
      const leadIn = rideLeadIn(route, args.includeLeadIn !== false)
      const totals = computeRouteTotals(route, laps, leadIn !== 'left-out')
      const parsed = parseRecommendQuery(recommendRouteQuerySchema, {
        ...recommendQuery(args, resolved.profile, raceFormat.format),
        laps,
        includeLeadIn: leadIn === 'left-out' ? 'false' : undefined
      })
      if ('failure' in parsed) return parsed.failure
      const { query } = parsed
      const ranked = await rankForTool({ kind: 'route', route }, query, context)
      if ('failure' in ranked) return ranked.failure

      const { combos, physics, pagination } = ranked.ranking
      const verifiedOnly = isVerifiedOnly(args)
      if (combos.length === 0 && verifiedOnly) return failure(emptyVerifiedMessage())

      const lapNote = laps === 1 && !route.lap ? '1 lap (point-to-point route)' : `${laps} lap(s)`

      const header = [
        `# Fastest bikes on ${route.name} (${route.worldName})`,
        '',
        `- ${lapNote}: ${totals.distanceKm.toFixed(1)} km, ${Math.round(totals.elevationM)} m total (${TOTALS_LEAD_IN[leadIn]})`,
        `- Surface: ${formatSurface(route.surface)}`,
        formatRaceFormatAssumption(raceFormat.format, args.draftMode),
        verifiedOnly ? '- Verified equipment only' : '- Including heuristic estimates',
        physics ? `- Rider: ${physics.rider.weightKg} kg, ${physics.rider.heightCm} cm, ${(physics.rider.powerW / physics.rider.weightKg).toFixed(2)} W/kg (${physics.rider.powerW} W)` : undefined,
        physics ? `- Physics: ${physics.mode}, geometry ${physics.geometry}` : undefined,
        formatTttAssumption(physics),
        formatRaceAssumption(physics),
        `- All bikes assumed at upgrade stage ${upgradeLevelFor(args)}${upgradeLevelFor(args) === 5 ? ' (fully upgraded)' : upgradeLevelFor(args) === 0 ? ' (stock)' : ''}`,
        '- One row per bike, paired with its fastest wheelset for this route; a frame sold in several paints is one row, the other paints named beside it'
      ].filter(Boolean)

      return text([
        ...header,
        '',
        formatComboTable(combos, pagination.offset + 1),
        '',
        formatPagination(pagination),
        CONFIDENCE_NOTE,
        verifiedOnly ? VERIFIED_FILTER_NOTE : '',
        physics ? `\n${physics.note}` : ''
      ].join('\n'))
    }
  },

  {
    name: 'recommend_for_segment',
    title: 'Recommend bikes for a segment',
    description: 'Rank Zwift bike frame + wheelset combinations by predicted time on a single named climb or sprint, for a specific rider. '
      + 'Use this instead of recommend_for_route when the user asks about one segment (e.g. "fastest bike up Alpe du Zwift"). '
      + 'The segment is simulated after a flat run-up so it starts at realistic speed rather than from a standstill. '
      + 'Needs a rider profile: either call set_rider_profile first, or pass weightKg, heightCm and wkg here. '
      + 'If the segment is scored inside a race - a points sprint, a KOM in a scratch race - pass raceFormat, so the ranking only contains bikes that race allows.',
    inputSchema: {
      type: 'object',
      properties: {
        segment: { type: 'string', description: 'Segment slug, e.g. "alpe-du-zwift". Use list_segments to find it.' },
        ...RECOMMEND_FILTER_PROPERTIES
      },
      required: ['segment'],
      additionalProperties: false
    },
    handler: async (args, context) => {
      const slug = String(args.segment ?? '')
      const resolved = resolveProfile(args, context)
      if ('error' in resolved) return failure(resolved.error)
      const raceFormat = resolveRaceFormat(args)
      if ('error' in raceFormat) return failure(raceFormat.error)

      const found = getSegmentSummary(slug)
      if (!found) return failure(`No segment with slug "${slug}". ${suggestSegments(slug)}`)

      const parsed = parseRecommendQuery(recommendSegmentQuerySchema, recommendQuery(args, resolved.profile, raceFormat.format))
      if ('failure' in parsed) return parsed.failure
      const { query } = parsed
      const ranked = await rankForTool({ kind: 'segment', segment: found }, query, context)
      if ('failure' in ranked) return ranked.failure

      const { segment, combos, physics, pagination } = ranked.ranking
      const verifiedOnly = isVerifiedOnly(args)
      if (combos.length === 0 && verifiedOnly) return failure(emptyVerifiedMessage())

      const header = [
        `# Fastest bikes on ${segment.name} (${segment.worldName})`,
        '',
        `- ${segment.type}: ${segment.lengthKm.toFixed(1)} km, ${Math.round(segment.measuredElevationM ?? segment.elevationM)} m, ${(segment.measuredAvgGradePercent ?? segment.avgGradePercent).toFixed(1)}% avg${segment.climbType ? `, category ${segment.climbType}` : ''}`,
        formatRaceFormatAssumption(raceFormat.format, args.draftMode),
        verifiedOnly ? '- Verified equipment only' : '- Including heuristic estimates',
        physics ? `- Rider: ${physics.rider.weightKg} kg, ${physics.rider.heightCm} cm, ${(physics.rider.powerW / physics.rider.weightKg).toFixed(2)} W/kg (${physics.rider.powerW} W)` : undefined,
        formatTttAssumption(physics),
        formatRaceAssumption(physics),
        `- All bikes assumed at upgrade stage ${upgradeLevelFor(args)}${upgradeLevelFor(args) === 5 ? ' (fully upgraded)' : upgradeLevelFor(args) === 0 ? ' (stock)' : ''}`,
        '- One row per bike, paired with its fastest wheelset for this route; a frame sold in several paints is one row, the other paints named beside it'
      ].filter(Boolean)

      return text([
        ...header,
        '',
        formatComboTable(combos, pagination.offset + 1),
        '',
        formatPagination(pagination),
        CONFIDENCE_NOTE,
        verifiedOnly ? VERIFIED_FILTER_NOTE : '',
        physics ? `\n${physics.note}` : ''
      ].join('\n'))
    }
  }
]

export function listTools(): Omit<ToolDefinition, 'handler'>[] {
  return TOOLS.map(({ handler, ...definition }) => definition)
}

export async function callTool(name: string, args: Record<string, unknown>, context: RpcContext): Promise<ToolResult> {
  const tool = TOOLS.find(candidate => candidate.name === name)
  if (!tool) return failure(`Unknown tool "${name}". Call \`tools/list\` for the available tools.`)
  try {
    return await tool.handler(args, context)
  } catch (error) {
    // The catalog endpoints validate their query params with zod and 400 on a
    // bad value (see `server/utils/apiQuerySchemas.ts`). Surfaced as a normal
    // tool failure carrying zod's message - which names the parameter and
    // what it accepts - rather than bubbling up into the JSON-RPC layer's
    // "internal error, a bug in this server" response.
    if (statusOf(error) === 400) {
      // For a $fetch error, `data` is the endpoint's parsed error body, whose
      // `message` carries the per-parameter zod text; the error's own
      // `message` is just ofetch's "[GET] <url>: 400" wrapper.
      const body = (error as { data?: { message?: string } }).data
      const message = body?.message || (error instanceof Error && error.message) || 'check enum values and numeric ranges'
      return failure(`Invalid arguments: ${message}`)
    }
    throw error
  }
}

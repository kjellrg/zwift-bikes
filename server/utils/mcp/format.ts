import type { ComboScore, RouteClimb, SurfaceEstimate } from '../../../shared/types/catalog'
import type { RaceFormat } from '../../../shared/utils/events'
import { formatDuration, formatDurationGap } from '../../../shared/utils/duration'
import { RECOMMEND_MAX_OFFSET } from '../../../shared/utils/recommendLimits'
import type { RouteRanking, RouteRankingPhysics, SegmentRankingPhysics } from '../rankRide'

/**
 * The Ranking the recommend tools format is the Ride ranking module's own
 * (`RouteRanking` / `SegmentRanking` in `server/utils/rankRide.ts`), read
 * straight off the module rather than declared again here: the tools call it
 * in process, so a change to the Ranking is a type error in this file, not a
 * silent reshaping of what the model is told.
 */
type RankingPhysics = RouteRankingPhysics | SegmentRankingPhysics
type RankingPagination = RouteRanking['pagination']

/**
 * Gap to the fastest combo on the page, formatted exactly as the rider-facing
 * pages format it - two decimals under a minute. That precision is the point:
 * closely matched combos are routinely separated by hundredths of a second,
 * and rounding them to whole seconds collapses genuinely different combos onto
 * one label, which is what makes a ranking look arbitrary (issue #61).
 */
function formatGap(seconds: number): string {
  return formatDurationGap(seconds, '—')
}

export function formatSurface(surface: SurfaceEstimate): string {
  const parts = [
    surface.road > 0 ? `${Math.round(surface.road)}% road` : undefined,
    surface.gravel > 0 ? `${Math.round(surface.gravel)}% gravel` : undefined,
    surface.cobble > 0 ? `${Math.round(surface.cobble)}% cobbles` : undefined
  ].filter(Boolean)
  return `${parts.join(', ') || 'unknown'} (${surface.confidence})`
}

/** A route's named climbs as a markdown table. A climb can be listed twice, so a pass in the lead-in says so. */
export function formatClimbTable(climbs: RouteClimb[]): string {
  return [
    '| Climb | Length | Elevation | Avg grade | Category |',
    '| --- | --- | --- | --- | --- |',
    ...climbs.map(climb =>
      `| ${climb.name}${climb.perLap ? '' : ' (lead-in)'} | ${climb.lengthKm.toFixed(1)} km | ${Math.round(climb.elevationM)} m | ${climb.avgGradePercent.toFixed(1)}% | ${climb.climbType ?? '-'} |`)
  ].join('\n')
}

/**
 * Renders the ranked combos as a markdown table.
 *
 * `confidence` is deliberately a column and not a footnote: it is the
 * difference between a number traceable to a real ZwiftInsider bot test
 * (`measured`) and one derived from a name/style heuristic (`estimated`), and
 * a model relaying a prediction to a rider needs to be able to say which it
 * has. It mirrors the "verified" badge the web UI shows for the same reason.
 */
export function formatComboTable(combos: ComboScore[], startRank: number): string {
  if (combos.length === 0) return '_No bike/wheel combinations matched those filters._'

  const hasTimes = combos.some(combo => combo.finishTimeSec !== undefined)
  const best = hasTimes ? Math.min(...combos.map(c => c.finishTimeSec ?? Infinity)) : 0
  // Only worth a column when this route actually has non-tarmac sections.
  const hasSurfaceCost = combos.some(combo => (combo.surfaceTimePenaltySec ?? 0) > 0)

  const header = ['#', 'Frame', 'Stage', 'Wheelset', hasTimes ? 'Time' : 'Score', hasTimes ? 'Gap' : '', hasSurfaceCost ? 'Off-road cost' : '', 'Data'].filter(Boolean)
  const rows = combos.map((combo, index) => {
    // Frames with integrated, non-swappable wheels come back without a
    // wheelset at all - see `hasFixedWheels` in `classifyBikeFrame.ts`.
    const wheelset = combo.wheelset?.name ?? '_fixed wheels_'
    // A combo is only as trustworthy as its weaker half.
    const confidence = combo.wheelset && combo.wheelset.confidence === 'estimated' ? 'estimated' : combo.frame.confidence

    // A frame's Colourways share its row, so every paint it is sold in is
    // named in the table - a reader asking about any of them finds it.
    const otherPaints = combo.frame.otherPaints
      ? ` (same frame in ${combo.frame.otherPaints.length === 1 ? 'another paint' : 'other paints'}: ${combo.frame.otherPaints.join(', ')})`
      : ''
    const cells = [
      String(startRank + index),
      `${combo.frame.name}${otherPaints}`,
      String(combo.frame.level),
      wheelset,
      hasTimes ? formatDuration(combo.finishTimeSec!) : String(combo.score)
    ]
    if (hasTimes) cells.push(formatGap((combo.finishTimeSec ?? 0) - best))
    if (hasSurfaceCost) cells.push(`${Math.round(combo.surfaceTimePenaltySec ?? 0)}s`)
    cells.push(confidence)
    return `| ${cells.join(' | ')} |`
  })

  return [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows
  ].join('\n')
}

export function formatPagination(pagination: RankingPagination, total?: number): string {
  const first = pagination.offset + 1
  const last = pagination.offset + pagination.returned
  // `hasMore` is false where the next page would be past the offset cap, so a
  // model is never sent round it. A list that long may have been cut there, so
  // say what is possible instead of nothing.
  const suffix = pagination.hasMore
    ? ' More are available - call again with a higher `offset`.'
    : pagination.offset + pagination.limit > RECOMMEND_MAX_OFFSET
      ? ` \`offset\` stops at ${RECOMMEND_MAX_OFFSET} - narrow with \`search\` or filters to reach anything ranked past this.`
      : ''
  const of = total === undefined ? '' : ` of ${total}`
  return `Showing ranks ${first}-${last}${of}.${suffix}`
}

/**
 * The one caveat every consumer of a prediction needs, kept to one line so it
 * can be appended to each recommendation without swamping the table.
 */
export const CONFIDENCE_NOTE = '`measured` = frame/wheel performance solved from real ZwiftInsider bot-test data; `estimated` = name/style heuristic, treat as a rough guide.'

/**
 * The TTT assumption line for the recommend tools' headers - present only
 * when the request ran in TTT draft mode. Spells out the rotation-average
 * semantics compactly; the endpoint's own `physics.note` carries the full
 * explanation.
 */
export function formatTttAssumption(physics: RankingPhysics | undefined): string | undefined {
  const ttt = physics?.ttt
  if (!ttt) return undefined
  const parts = [`- TTT draft mode: ${ttt.riders}-rider paceline; the rider's ${ttt.riderPowerW} W is their own rotation average, swinging between ~${ttt.frontPullPowerW} W on the front and ~${ttt.lastWheelPowerW} W in the last wheel`]
  if (ttt.climbWkg !== undefined) parts.push(`long climbs at ${ttt.climbWkg} W/kg`)
  if (typeof ttt.tttSavedSec === 'number') {
    parts.push(ttt.tttSavedSec >= 0
      ? `saves ~${formatDuration(Math.abs(ttt.tttSavedSec))} vs riding solo`
      : `~${formatDuration(Math.abs(ttt.tttSavedSec))} SLOWER than riding solo`)
  }
  return parts.join('; ')
}

/**
 * The race-mode assumption line for the recommend tools' headers - present only
 * when the request ran in race draft mode. States the mid-pack framing
 * explicitly, because the one thing a model must not do with this number is
 * present it as a winning or breakaway time.
 */
export function formatRaceAssumption(physics: RankingPhysics | undefined): string | undefined {
  const race = physics?.race
  if (!race) return undefined
  const parts = [`- Race draft mode: a typical mid-pack finish in a mass-start bunch (NOT a win or a breakaway); the rider's ${race.riderPowerW} W is their own race average, and the prediction applies the field-calibrated ~${race.savingPct}% flat-speed power saving`]
  if (typeof race.raceSavedSec === 'number') {
    parts.push(race.raceSavedSec >= 0
      ? `saves ~${formatDuration(Math.abs(race.raceSavedSec))} vs riding solo`
      : `~${formatDuration(Math.abs(race.raceSavedSec))} SLOWER than riding solo`)
  }
  return parts.join('; ')
}

/**
 * What a Race format did to a recommend call, said out loud in the header.
 *
 * The format WINS over `draftMode`, and a model that cannot see the override
 * will confidently misreport the answer - so every line names both the rule
 * and its consequence (issue #225). `requestedDraftMode` is what the caller
 * asked for, only so the Race of Truth line can say what was taken away.
 *
 * Wording of its own rather than the site's `raceFormatRules`: this is a header
 * for a model deciding what to say next, not a sentence under a ranking. The
 * rules themselves still come from `ttBikesAllowed` / `draftingAllowed`.
 */
const RACE_FORMAT_NOTES: Record<RaceFormat, string> = {
  ttt: '- Race format: team time trial - Zwift enables TT frames and gives them draft here, so they are ranked below. Drafting is whatever was asked for; a TTT format does NOT imply ttt draft mode, and a rider asking about TTT equipment may want the solo baseline.',
  points: '- Race format: points race - Zwift disables TT frames for points and scratch races, so none are ranked below. Everything listed is a bike the rider can actually start on.',
  scratch: '- Race format: scratch race - Zwift disables TT frames for points and scratch races, so none are ranked below. Everything listed is a bike the rider can actually start on.',
  rot: '- Race format: WTRL Race of Truth - WTRL bans TT frames outright, so none are ranked below, and the format has no draft at all, so every time below is ridden solo.'
}

export function formatRaceFormatAssumption(format: RaceFormat | undefined, requestedDraftMode: unknown): string | undefined {
  if (!format) return undefined
  // Only the Race of Truth can take something away, so only it has a tail.
  const overridden = format === 'rot' && (requestedDraftMode === 'ttt' || requestedDraftMode === 'race')
    ? ` The requested "${String(requestedDraftMode)}" draft mode was overridden by the format.`
    : ''
  return `${RACE_FORMAT_NOTES[format]}${overridden}`
}

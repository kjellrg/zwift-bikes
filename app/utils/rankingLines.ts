import type { ComboScore } from '#shared/types/catalog'
import type { CloseCount } from '#shared/types/rideNotes'
import { formatGapSeconds } from '#shared/utils/duration'
import { RECOMMEND_MAX_LIMIT } from '#shared/utils/recommendLimits'

/** The two lines under the Ranking table's heading: how many frames are close to the fastest, and what the times assume. */

export interface RankingLinesInput {
  /** The rows on screen, rank 1 first. */
  combos: readonly ComboScore[]
  /** Whether the ranking has rows that are not loaded. */
  hasMore: boolean
  fastestTimeSec: number | undefined
  closeCount: CloseCount | undefined
  /** The applied Directed search. */
  search: string
  /** Whether the Ride has an Assigned bike. */
  assigned: boolean
  /** The applied "My garage only". */
  garageOnly: boolean
  /** Whether the applied Garage holds a frame. */
  ownsFrames: boolean
  /** The applied Upgrade stage of frames outside the Garage. */
  unownedStage: number
}

export interface RankingLines {
  close?: string
  about: string
}

function closeLine({ combos, hasMore, fastestTimeSec, closeCount, search, assigned }: RankingLinesInput): string | undefined {
  if (assigned || combos.length < 2) return undefined
  if (search) return 'Gaps are measured to the fastest match.'
  if (!closeCount || fastestTimeSec === undefined) return undefined
  const { frames, withinSec, more } = closeCount
  const within = `within ${withinSec} seconds`
  if (more) {
    // Rounded down, as the count is not the whole of it - see `CloseCount`.
    const atLeast = frames < 10 ? frames : Math.floor(frames / 10) * 10
    return atLeast < 2 ? undefined : `At least ${atLeast} frames finish ${within} of the fastest.`
  }
  if (frames < 2) {
    const second = combos[1]!.finishTimeSec
    if (second === undefined) return undefined
    const gap = second - fastestTimeSec
    // A gap that one decimal would print as the limit itself takes two.
    const behind = Number(gap.toFixed(1)) <= withinSec ? `${gap.toFixed(2)} s` : formatGapSeconds(gap)
    return `No other frame finishes ${within} of the fastest. The second is ${behind} behind.`
  }
  // "All" only of a ranking that arrived whole, so that Show more never
  // changes the sentence: one with rows past the first page says "The".
  const all = !hasMore && combos.length <= RECOMMEND_MAX_LIMIT && frames === combos.length
  return `${all ? 'All' : 'The'} ${frames} ${all ? '' : 'fastest '}frames finish ${within} of each other.`
}

/** Which Upgrade stage the times assume. Garage fallback (see `CONTEXT.md`): with no owned frame, every frame is ranked. */
function stageSentence({ garageOnly, ownsFrames, unownedStage }: RankingLinesInput): string {
  if (!ownsFrames) return `All are timed at upgrade stage ${unownedStage}.`
  if (garageOnly) return 'Your frames are timed at their own stage.'
  return `Frames you don't own are timed at stage ${unownedStage}, yours at their own stage.`
}

export function rankingLines(input: RankingLinesInput): RankingLines {
  const { combos, assigned, fastestTimeSec } = input
  // Built-in wheels, or a Garage with one pair, leave a row no others to show.
  const otherWheels = combos.some(combo => (combo.wheelOptions ?? 1) > 1)
  const about = [
    !assigned && fastestTimeSec !== undefined && stageSentence(input),
    `Open a row for ${otherWheels ? 'other wheels, upgrades' : 'its upgrades'} and the numbers behind it.`
  ].filter(Boolean).join(' ')
  return { close: closeLine(input), about }
}

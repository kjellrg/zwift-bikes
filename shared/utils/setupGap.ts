/** The words and splits of a Setup comparison (see `CONTEXT.md`). B is always told relative to A. */

const UNDER_SEC = 0.1

const ZOOM_MIN_PAD_M = 250

/** The stretch a gap chart zoomed on an effort shows: the effort, with road either side to see the gap arrive and settle. */
export function effortWindow(effort: { fromM: number, toM: number }, totalM: number): { fromM: number, toM: number } {
  const pad = Math.max(ZOOM_MIN_PAD_M, (effort.toM - effort.fromM) / 2)
  return { fromM: Math.max(0, effort.fromM - pad), toM: Math.min(totalM, effort.toM + pad) }
}

/** Where the gap is made: on the Target effort, against the rest of the Ride. Told to the tenth the two figures show. */
export function gapTakeaway(targetGapSec: number, finishGapSec: number, effortName: string): string {
  // `toFixed` rounds as the figures above the sentence do.
  const tenths = (seconds: number) => Math.round(Number(seconds.toFixed(1)) * 10)
  const target = tenths(targetGapSec)
  const rest = tenths(finishGapSec) - target
  const part = (value: number) => value === 0 ? 'is level' : `${value < 0 ? 'gains' : 'loses'} ${(Math.abs(value) / 10).toFixed(1)} s`
  const joiner = Math.sign(target) === Math.sign(rest) ? 'and' : 'but'
  return `B ${part(target)} on ${effortName} ${joiner} ${part(rest)} on the rest of the ride.`
}

export function formatSetupGap(gapSec: number): string {
  if (gapSec === 0) return 'equal'
  const size = Math.abs(gapSec)
  const amount = size < UNDER_SEC - 1e-9 ? 'under 0.1 s' : `${size.toFixed(1)} s`
  return `${amount} ${gapSec < 0 ? 'faster' : 'slower'}`
}

/** The Start, the Finish and every given end, sorted; positions within a centimetre are one. */
export function splitBoundaries(totalM: number, stretches: readonly { fromM: number, toM: number }[]): number[] {
  const inner = stretches.flatMap(stretch => [stretch.fromM, stretch.toM])
    .filter(atM => atM > 0.01 && atM < totalM - 0.01)
    .sort((a, b) => a - b)
  const kept: number[] = [0]
  for (const atM of inner) if (atM - kept[kept.length - 1]! > 0.01) kept.push(atM)
  return [...kept, totalM]
}

export interface SplitRow {
  fromM: number
  toM: number
  /** How the gap changed over this stretch: B's time for it minus A's. */
  gapSec: number
}

/** `elapsedA` and `elapsedB` are cumulative, at each of `boundariesM`. */
export function splitGaps(boundariesM: readonly number[], elapsedA: readonly number[], elapsedB: readonly number[]): SplitRow[] {
  return boundariesM.slice(1).map((toM, i) => ({
    fromM: boundariesM[i]!,
    toM,
    gapSec: (elapsedB[i + 1]! - elapsedA[i + 1]!) - (elapsedB[i]! - elapsedA[i]!)
  }))
}

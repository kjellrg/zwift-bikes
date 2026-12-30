/** The words and splits of a Setup comparison (see `CONTEXT.md`). B is always told relative to A. */

const UNDER_SEC = 0.1

const ZOOM_MIN_PAD_M = 250

/** The stretch a gap chart zoomed on an effort shows: the effort, with road either side to see the gap arrive and settle. */
export function effortWindow(effort: { fromM: number, toM: number }, totalM: number): { fromM: number, toM: number } {
  const pad = Math.max(ZOOM_MIN_PAD_M, (effort.toM - effort.fromM) / 2)
  return { fromM: Math.max(0, effort.fromM - pad), toM: Math.min(totalM, effort.toM + pad) }
}

const isUnder = (seconds: number) => Math.abs(seconds) < UNDER_SEC - 1e-9

const amount = (seconds: number) => isUnder(seconds) ? 'under 0.1 s' : `${Math.abs(seconds).toFixed(1)} s`

/** Where the gap is made: on the Target effort, against the rest of the Ride. */
export function gapTakeaway(targetGapSec: number, finishGapSec: number, effortName: string): string {
  // The rest is what is left of the two figures as shown; one under 0.1 s shows no tenth, so it counts as it is.
  const shown = (seconds: number) => isUnder(seconds) ? seconds : Number(seconds.toFixed(1))
  const target = shown(targetGapSec)
  const rest = shown(finishGapSec) - target
  const part = (value: number) => value === 0 ? 'is level' : `${value < 0 ? 'gains' : 'loses'} ${amount(value)}`
  const joiner = Math.sign(target) === Math.sign(rest) ? 'and' : 'but'
  return `B ${part(target)} on ${effortName} ${joiner} ${part(rest)} on the rest of the ride.`
}

export function formatSetupGap(gapSec: number): string {
  if (gapSec === 0) return 'equal'
  return `${amount(gapSec)} ${gapSec < 0 ? 'faster' : 'slower'}`
}

/** A gap as a signed number, to the tenth; `trim` drops a ".0" where room is short. */
export function signedSeconds(seconds: number, trim = false): string {
  const size = Math.abs(seconds).toFixed(1)
  const sign = Number(size) === 0 ? '' : seconds > 0 ? '+' : '−'
  return `${sign}${trim ? Number(size) : size} s`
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

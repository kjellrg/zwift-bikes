/**
 * The Ranking's shared seconds axis: every row plots a dot at its gap to the
 * fastest, on one scale that is set once per Applied Ranking (see
 * `RideRanking`). The scale is the first page's largest gap, or the Garage
 * row's where that is larger, rounded up to a nice step. It is never narrower
 * than ten seconds, so that gaps of fractions of a second look as small as
 * they are.
 */

const NICE_STEPS_SEC = [10, 20, 30, 60, 90, 120, 300, 600, 1200, 1800, 3600]

/** The smallest nice scale that holds `largestGapSec`; the narrowest when there is no gap to hold. */
export function gapAxisMax(largestGapSec: number): number {
  if (!(largestGapSec > 0)) return NICE_STEPS_SEC[0]!
  const step = NICE_STEPS_SEC.find(candidate => candidate >= largestGapSec)
  return step ?? Math.ceil(largestGapSec / 3600) * 3600
}

/** A tick as the column header prints it: `0 s`, `90 s`, `2 min`. */
export function gapAxisTickLabel(seconds: number): string {
  return seconds >= 60 && seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`
}

/**
 * Where a gap sits on the axis: 0..1 of the scale, and whether it is past it.
 * A row past the scale (one a later page brought in) is pinned to the right
 * edge and drawn as an open marker; its gap number carries the value.
 */
export function gapAxisPosition(gapSec: number, max: number): { position: number, beyond: boolean } {
  if (!(max > 0) || gapSec <= 0) return { position: 0, beyond: false }
  return { position: Math.min(1, gapSec / max), beyond: gapSec > max }
}

/** A row's place on the axis in words, from its printed gap (`+0.32 s`, or `fastest`). */
export function gapAxisValueText(gap: string, max: number, beyond = false): string {
  if (gap === 'fastest') return gap
  const scale = gapAxisTickLabel(max)
  return beyond ? `beyond the ${scale} scale` : `${gap.replace('+', '')} behind, on a ${scale} scale`
}

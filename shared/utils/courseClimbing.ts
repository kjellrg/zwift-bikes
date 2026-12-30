import { EPSILON, edgesBetween, elevationAt, windowGrade, type ElevationEdge } from './courseElevation'

/** Sustained climbs and steep ramps found in measured elevation, in Ride metres. */

export const SUSTAINED_MIN_M = 500
export const SUSTAINED_MIN_PERCENT = 3
/**
 * A ramp is looked for over 100-300 m, in 25 m steps: a window resolves only
 * across samples no further apart than itself, so each stretch of road needs
 * the narrowest width its own sampling supports (the 68 m pitch 1.6 km from the
 * end of Greater London 8 sits beside a 128 m gap, and shows at 150 m).
 */
export const RAMP_WINDOWS_M = [100, 125, 150, 175, 200, 225, 250, 275, 300] as const
export const RAMP_MIN_PERCENT = 6

export interface Stretch {
  fromM: number
  toM: number
  elevationM: number
  gradePercent: number
}

interface Interval { fromM: number, toM: number }

/** The net rise between two measured positions on an unbroken stretch. */
function rise(edges: ElevationEdge[], { fromM, toM }: Interval): number {
  const inside = edgesBetween(edges, fromM, toM)
  return elevationAt(inside[inside.length - 1]!, toM) - elevationAt(inside[0]!, fromM)
}

const grade = (edges: ElevationEdge[], interval: Interval) => rise(edges, interval) / (interval.toM - interval.fromM) * 100

/**
 * The starts whose `windowM` window averages at least `percent`, as the union
 * of those windows. The grade is linear in the start between the points where
 * either end of the window meets a sample, so each piece is solved exactly.
 */
function qualifyingWindows(edges: ElevationEdge[], windowM: number, percent: number): Interval[] {
  const starts = [...new Set(edges.flatMap(e => [e.fromM, e.toM, e.fromM - windowM, e.toM - windowM]))].sort((a, b) => a - b)
  const found: Interval[] = []
  for (let i = 1; i < starts.length; i++) {
    const a = starts[i - 1]!
    const b = starts[i]!
    if (b - a <= EPSILON) continue
    const s1 = a + (b - a) / 4
    const s2 = b - (b - a) / 4
    const g1 = windowGrade(edges, s1, s1 + windowM)
    const g2 = windowGrade(edges, s2, s2 + windowM)
    if (!('gradePercent' in g1) || !('gradePercent' in g2)) continue
    const slope = (g2.gradePercent - g1.gradePercent) / (s2 - s1)
    const atA = g1.gradePercent + slope * (a - s1)
    const atB = g1.gradePercent + slope * (b - s1)
    const least = percent - EPSILON
    if (Math.max(atA, atB) < least) continue
    const crossing = () => a + (least - atA) / slope
    found.push({ fromM: atA >= least ? a : crossing(), toM: (atB >= least ? b : crossing()) + windowM })
  }
  return found
}

/** Takes the flat and downhill ends off a union of windows. */
function trim(edges: ElevationEdge[], interval: Interval, belowPercent: number): Interval {
  const climbing = edgesBetween(edges, interval.fromM, interval.toM)
    .filter(e => (e.toElevationM - e.fromElevationM) / (e.toM - e.fromM) * 100 >= belowPercent)
  if (!climbing.length) return interval
  return { fromM: Math.max(interval.fromM, climbing[0]!.fromM), toM: Math.min(interval.toM, climbing[climbing.length - 1]!.toM) }
}

/**
 * Two neighbouring samples are a measured window of their own length: a 138 m
 * gap at 6.5% is a ramp (the finish of The 6 Train Reverse), and a 2 km gap at
 * 7% a climb, though neither resolves a shorter window inside it.
 */
function qualifyingGaps(edges: ElevationEdge[], minM: number, maxM: number, percent: number): Interval[] {
  return edges.filter((edge) => {
    const lengthM = edge.toM - edge.fromM
    return lengthM >= minM - EPSILON && lengthM <= maxM + EPSILON && grade(edges, edge) >= percent - EPSILON
  }).map(({ fromM, toM }) => ({ fromM, toM }))
}

function stretches(edges: ElevationEdge[], windowsM: readonly number[], maxGapM: number, percent: number, trimPercent: number): Stretch[] {
  const windowM = windowsM[0]!
  const found = [...windowsM.flatMap(w => qualifyingWindows(edges, w, percent)), ...qualifyingGaps(edges, windowM, maxGapM, percent)]
  const merged: Interval[] = []
  for (const next of found.sort((a, b) => a.fromM - b.fromM)) {
    const previous = merged[merged.length - 1]
    const union = previous && next.fromM <= previous.toM + EPSILON
      ? { fromM: previous.fromM, toM: Math.max(previous.toM, next.toM) }
      : undefined
    if (union && grade(edges, union) >= percent - EPSILON) merged[merged.length - 1] = union
    else merged.push({ ...next })
  }
  const out: Stretch[] = []
  for (const interval of merged) {
    let kept = trim(edges, interval, trimPercent)
    if (kept.toM - kept.fromM < windowM - EPSILON) {
      // A climb shorter than the window is not sustained; a ramp keeps the window that found it.
      if (windowM >= SUSTAINED_MIN_M) continue
      kept = interval
    }
    const previous = out[out.length - 1]
    if (previous && kept.fromM < previous.toM - EPSILON) continue
    out.push({ ...kept, elevationM: rise(edges, kept), gradePercent: grade(edges, kept) })
  }
  return out
}

export function sustainedClimbs(edges: ElevationEdge[]): Stretch[] {
  return stretches(edges, [SUSTAINED_MIN_M], Infinity, SUSTAINED_MIN_PERCENT, 1)
}

export function steepRamps(edges: ElevationEdge[]): Stretch[] {
  return stretches(edges, RAMP_WINDOWS_M, RAMP_WINDOWS_M.at(-1)!, RAMP_MIN_PERCENT, RAMP_MIN_PERCENT - EPSILON)
}

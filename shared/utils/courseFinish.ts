import { EPSILON, elevationAt, windowGrade, type ElevationEdge, type Unresolved } from './courseElevation'
import { distanceText, gradeText } from './courseWording'

/** The Finish (see `CONTEXT.md`), from measured elevation at the line. */

export const FINISH_PROFILE_M = 5000
export const FINISH_WINDOWS_M = [1000, 500, 300, 100] as const
/** At or above this, up or down, the approach or the line is not flat. */
export const FINISH_SLOPE_PERCENT = 2

export type FinishShape = 'uphill' | 'flat' | 'downhill'

export interface FinishWindow {
  lengthM: number
  /** Unrounded; absent when `unavailable` says why. */
  gradePercent?: number
  unavailable?: Unresolved | 'ride-too-short'
  text: string
}

export interface FinishGrade {
  gradePercent: number
  shape: FinishShape
}

export interface FinishFacts {
  /** The distance the profile is asked to cover: the last 5 km, or the whole Ride. */
  spanM: number
  /** Unbroken measured stretches of it, in ride order. Elevation is relative to the end of its own stretch. */
  profile: { toGoM: number, elevationM: number }[][]
  windows: FinishWindow[]
  /** The last kilometre before the final 100 m. */
  approach?: FinishGrade
  /** The shortest supported window at the line. */
  line?: FinishGrade & { spanM: number }
  /** The window the finish's wording states; absent where it describes approach and line, or nothing is measured. */
  headlineWindowM?: number
}

const UNAVAILABLE_TEXT = {
  'ride-too-short': 'the Ride is shorter than this',
  'not-measured': 'elevation is not measured',
  'coarse-samples': 'elevation samples are too far apart'
}

function classify(gradePercent: number): FinishGrade {
  const shape = gradePercent >= FINISH_SLOPE_PERCENT - EPSILON ? 'uphill' : gradePercent <= -FINISH_SLOPE_PERCENT + EPSILON ? 'downhill' : 'flat'
  return { gradePercent, shape }
}

function finishProfile(edges: ElevationEdge[], totalM: number, spanM: number): FinishFacts['profile'] {
  const startM = totalM - spanM
  const stretches: { atM: number, elevationM: number }[][] = []
  let endM: number | undefined
  for (const edge of edges) {
    // A long edge is still measured road, simplified to a straight line, so it is drawn.
    if (edge.toM <= startM + EPSILON) continue
    const fromM = Math.max(edge.fromM, startM)
    if (endM === undefined || fromM - endM > EPSILON) stretches.push([{ atM: fromM, elevationM: elevationAt(edge, fromM) }])
    stretches[stretches.length - 1]!.push({ atM: edge.toM, elevationM: edge.toElevationM })
    endM = edge.toM
  }
  return stretches.map((points) => {
    const baseM = points[points.length - 1]!.elevationM
    return points.map(point => ({ toGoM: totalM - point.atM, elevationM: point.elevationM - baseM }))
  })
}

export function finishFacts(edges: ElevationEdge[], totalM: number): FinishFacts {
  const windows: FinishWindow[] = FINISH_WINDOWS_M.map((lengthM) => {
    const result = lengthM > totalM + EPSILON ? { unavailable: 'ride-too-short' as const } : windowGrade(edges, totalM - lengthM, totalM)
    const value = 'gradePercent' in result ? gradeText(result.gradePercent) : `unavailable (${UNAVAILABLE_TEXT[result.unavailable]})`
    return { lengthM, ...result, text: `Last ${distanceText(lengthM)}: ${value}` }
  })

  const shortest = [...windows].reverse().find(window => window.gradePercent !== undefined)
  const line = shortest && { ...classify(shortest.gradePercent!), spanM: shortest.lengthM }
  const before = totalM >= 1000 ? windowGrade(edges, totalM - 1000, totalM - 100) : undefined
  const approach = before && 'gradePercent' in before ? classify(before.gradePercent) : undefined

  const spanM = Math.min(FINISH_PROFILE_M, totalM)
  const described = approach && line?.spanM === 100 ? { approach, line } : undefined
  const headlineWindowM = described ? undefined : shortest?.lengthM

  return { spanM, profile: finishProfile(edges, totalM, spanM), windows, approach, line, headlineWindowM }
}

export interface FinishLabel {
  name: string
  detail: string
  /** The last 300 m, beside a described approach and line. */
  when?: string
}

const capital = (shape: FinishShape) => `${shape[0]!.toUpperCase()}${shape.slice(1)}`

/** The finish in words. "Flat" and "uphill" are only said of an approach and a line that are both measured closely enough. */
export function finishLabel({ approach, line, windows, headlineWindowM }: FinishFacts): FinishLabel {
  if (approach && line && headlineWindowM === undefined) {
    const last300 = windows.find(window => window.lengthM === 300 && window.gradePercent !== undefined)
    return { name: `${capital(line.shape)} finish`, detail: `${capital(approach.shape)} approach`, when: last300?.text }
  }
  const stated = windows.find(window => window.lengthM === headlineWindowM)
  return { name: 'Finish', detail: stated?.text ?? 'Gradient not measured' }
}

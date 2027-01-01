import type { RecommendRide } from '../types/recommendRide'
import { edgesBetween, measuredEdges, EPSILON, type ElevationEdge } from './courseElevation'
import { sectionPasses, type SectionEffort, type SectionPass } from './courseKeySections'
import { finishFacts } from './courseFinish'
import { distanceText, EFFORT_LABEL, gradeText } from './courseWording'

/**
 * The Target efforts of a route or race Ride (see `CONTEXT.md`): single
 * passes, in that Ride's own metres. Pure and client-safe - the picker and the
 * server resolve the same ids from their own copy of the Ride.
 */

export type TargetKind = 'climb' | 'sprint' | 'section' | 'finish'

export interface EffortName {
  /** `Itza KOM`, `Final 300 m`. */
  name: string
  /** The name as it reads mid-sentence: `Itza KOM`, `the final 300 m`, `the climb steep ramp`. */
  inSentence: string
}

export interface TargetEffort extends EffortName {
  /** Lap-relative, so it survives a change that keeps the same pass. */
  id: string
  kind: TargetKind
  /** `Lead-in` or `Lap 2`; empty where neither needs saying. */
  lapText: string
  /** Distance range from the start. */
  rangeText: string
  /** Its gradient, or each effort's where several are ridden together; empty where none is known. */
  gradeText: string
  /** Name, gradient, Lead-in or lap, and distance range from the start. */
  label: string
  fromM: number
  toM: number
  /** Why it cannot be timed; absent when it can. */
  unavailable?: string
}

export const FINISH_TARGETS_M = [1000, 500, 300] as const
export const DEFAULT_FINISH_TARGET = 'f:300'

/** Section and climb ranges closer than this at both ends are the same stretch of road. */
const SAME_STRETCH_M = 50

const NOT_MEASURED = 'No measured elevation here'

const km = (metres: number) => (metres / 1000).toFixed(1)

function covered(edges: ElevationEdge[], fromM: number, toM: number): boolean {
  const inside = edgesBetween(edges, fromM, toM)
  if (!inside.length || inside[0]!.fromM > fromM + 1 || inside[inside.length - 1]!.toM < toM - 1) return false
  return inside.every((edge, i) => i === 0 || edge.fromM - inside[i - 1]!.toM <= 1)
}

/** Which lap a position is on, or the Lead-in, and how far into it. */
function place(ride: RecommendRide, atM: number) {
  const leadInM = (ride.route.leadInDistance ?? 0) * 1000
  if (atM < leadInM - EPSILON) return { lap: 'L', offsetM: atM }
  const lapM = ride.route.distance * 1000
  const lap = Math.min(ride.laps - 1, Math.floor((atM - leadInM + EPSILON) / lapM))
  return { lap: String(lap + 1), offsetM: atM - leadInM - lap * lapM }
}

function occurrenceText(ride: RecommendRide, lap: string): string {
  if (lap === 'L') return 'Lead-in'
  return ride.laps > 1 ? `Lap ${lap}` : ''
}

/** The name of efforts ridden together; one that opens with no name of its own reads with "the". */
export function sectionName(efforts: readonly SectionEffort[]): EffortName {
  // Two efforts inside one named climb share its name, which is said once.
  const said = efforts.filter((effort, i) => !effort.name || efforts.findIndex(other => other.name === effort.name) === i)
  const name = said.map(effort => effort.name ?? EFFORT_LABEL[effort.kind]).join(' + ')
  const spoken = said.map(effort => effort.name ?? EFFORT_LABEL[effort.kind].toLowerCase()).join(' + ')
  return { name, inSentence: efforts[0]!.name ? spoken : `the ${spoken}` }
}

export function targetEfforts(ride: RecommendRide): TargetEffort[] {
  const totalM = ride.totals.distanceKm * 1000
  const edges = measuredEdges(ride.route, ride.laps)
  const ids = new Set<string>()
  const efforts: TargetEffort[] = []

  const add = (kind: TargetKind, key: string, { name, inSentence }: EffortName, lap: string, fromM: number, toM: number, grades: (number | undefined)[], unavailable?: string) => {
    let id = key
    for (let n = 2; ids.has(id); n++) id = `${key}:${n}`
    ids.add(id)
    const lapText = occurrenceText(ride, lap)
    const rangeText = `${km(fromM)}–${km(toM)} km`
    const grade = grades.filter(percent => percent !== undefined).map(gradeText).join(', ')
    const label = [name, grade, lapText, rangeText].filter(Boolean).join(' · ')
    efforts.push({ id, kind, name, inSentence, lapText, rangeText, gradeText: grade, label, fromM, toM: Math.min(toM, totalM), ...(unavailable ? { unavailable } : {}) })
  }

  const occurrences = [
    ...ride.climbs.map(occurrence => ({ occurrence, kind: 'climb' as const, noun: 'climb' })),
    ...ride.sprints.map(occurrence => ({ occurrence, kind: 'sprint' as const, noun: 'sprint' }))
  ]
  for (const { occurrence, kind, noun } of occurrences) {
    const fromM = occurrence.rideFromKm * 1000
    const toM = occurrence.rideToKm * 1000
    const lap = occurrence.perLap ? String(occurrence.lapNumber ?? 1) : 'L'
    const cut = occurrence.rideToKm - occurrence.rideFromKm < occurrence.toKm - occurrence.fromKm - 0.001
    // A named climb is modelled from its published facts even where the lap
    // is not measured; a sprint has no shape of its own to model.
    const modelled = kind === 'climb' ? ride.coverage.approximation !== 'aggregate' : covered(edges, fromM, toM)
    add(kind, `${kind[0]}:${occurrence.slug}:${lap}`, { name: occurrence.name, inSentence: occurrence.name }, lap, fromM, toM,
      [occurrence.avgGradePercent],
      cut ? `The Ride ends before this ${noun} does` : modelled ? undefined : NOT_MEASURED)
  }

  const named = [...efforts]
  const repeats = (fromM: number, toM: number) => named.some(effort => Math.abs(effort.fromM - fromM) < SAME_STRETCH_M && Math.abs(effort.toM - toM) < SAME_STRETCH_M)
  const addSection = (named: EffortName, fromM: number, toM: number, ...grades: (number | undefined)[]) => {
    if (repeats(fromM, toM)) return
    const { lap, offsetM } = place(ride, fromM)
    add('section', `k:${lap}:${Math.round(offsetM)}-${Math.round(offsetM + toM - fromM)}`, named, lap, fromM, toM, grades)
  }
  const addPass = (pass: SectionPass) => {
    if (pass.efforts.length > 1) addSection(sectionName(pass.efforts), pass.fromM, pass.toM, ...pass.efforts.map(effort => effort.gradePercent))
    for (const effort of pass.efforts) {
      const own = sectionName([effort])
      addSection(own, effort.fromM, effort.toM, effort.gradePercent)
      if (effort.steep) addSection({ name: `${own.name} steep ramp`, inSentence: `${own.inSentence} steep ramp` }, effort.steep.fromM, effort.steep.toM, effort.steep.gradePercent)
    }
  }
  sectionPasses(ride, edges, totalM).forEach(addPass)

  const { windows } = finishFacts(edges, totalM)
  for (const lengthM of FINISH_TARGETS_M) {
    if (lengthM > totalM) continue
    const fromM = totalM - lengthM
    const { lap } = place(ride, fromM)
    const length = distanceText(lengthM)
    add('finish', `f:${lengthM}`, { name: `Final ${length}`, inSentence: `the final ${length}` }, lap, fromM, totalM,
      [windows.find(window => window.lengthM === lengthM)?.gradePercent],
      covered(edges, fromM, totalM) ? undefined : NOT_MEASURED)
  }
  return efforts
}

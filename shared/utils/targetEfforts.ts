import type { RecommendRide } from '../types/recommendRide'
import { edgesBetween, measuredEdges, EPSILON, type ElevationEdge } from './courseElevation'
import { sectionPasses, type SectionEffort, type SectionPass } from './courseKeySections'
import { distanceText } from './courseWording'

/**
 * The Target efforts of a route or race Ride (see `CONTEXT.md`): single
 * passes, in that Ride's own metres. Pure and client-safe - the picker and the
 * server resolve the same ids from their own copy of the Ride.
 */

export type TargetKind = 'climb' | 'sprint' | 'section' | 'finish'

export interface TargetEffort {
  /** Lap-relative, so it survives a change that keeps the same pass. */
  id: string
  kind: TargetKind
  /** `Itza KOM`, `Final 300 m`. */
  name: string
  /** Name, Lead-in or lap, and distance range from the start. */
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

export function targetEfforts(ride: RecommendRide): TargetEffort[] {
  const totalM = ride.totals.distanceKm * 1000
  const edges = measuredEdges(ride.route, ride.laps)
  const ids = new Set<string>()
  const efforts: TargetEffort[] = []

  const add = (kind: TargetKind, key: string, name: string, lap: string, fromM: number, toM: number, unavailable?: string) => {
    let id = key
    for (let n = 2; ids.has(id); n++) id = `${key}:${n}`
    ids.add(id)
    const label = [name, occurrenceText(ride, lap), `${km(fromM)}–${km(toM)} km`].filter(Boolean).join(' · ')
    efforts.push({ id, kind, name, label, fromM, toM: Math.min(toM, totalM), ...(unavailable ? { unavailable } : {}) })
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
    add(kind, `${kind[0]}:${occurrence.slug}:${lap}`, occurrence.name, lap, fromM, toM,
      cut ? `The Ride ends before this ${noun} does` : modelled ? undefined : NOT_MEASURED)
  }

  const named = [...efforts]
  const repeats = (fromM: number, toM: number) => named.some(effort => Math.abs(effort.fromM - fromM) < SAME_STRETCH_M && Math.abs(effort.toM - toM) < SAME_STRETCH_M)
  const addSection = (name: string, fromM: number, toM: number) => {
    if (repeats(fromM, toM)) return
    const { lap, offsetM } = place(ride, fromM)
    add('section', `k:${lap}:${Math.round(offsetM)}-${Math.round(offsetM + toM - fromM)}`, name, lap, fromM, toM)
  }
  const nameOf = (effort: SectionEffort) => effort.name ?? { climb: 'Climb', ramp: 'Ramp', gravel: 'Gravel' }[effort.kind]
  const addPass = (pass: SectionPass) => {
    if (pass.efforts.length > 1) addSection(pass.efforts.map(nameOf).join(' + '), pass.fromM, pass.toM)
    for (const effort of pass.efforts) {
      addSection(nameOf(effort), effort.fromM, effort.toM)
      if (effort.steep) addSection(`${nameOf(effort)} steep ramp`, effort.steep.fromM, effort.steep.toM)
    }
  }
  sectionPasses(ride, edges, totalM).forEach(addPass)

  for (const lengthM of FINISH_TARGETS_M) {
    if (lengthM > totalM) continue
    const fromM = totalM - lengthM
    const { lap } = place(ride, fromM)
    add('finish', `f:${lengthM}`, `Final ${distanceText(lengthM)}`, lap, fromM, totalM,
      covered(edges, fromM, totalM) ? undefined : NOT_MEASURED)
  }
  return efforts
}

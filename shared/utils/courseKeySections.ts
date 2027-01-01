import type { RecommendRide } from '../types/recommendRide'
import { RAMP_MIN_PERCENT, RAMP_WINDOWS_M, SUSTAINED_MIN_M, SUSTAINED_MIN_PERCENT, steepRamps, sustainedClimbs, type Stretch } from './courseClimbing'
import { EPSILON, type ElevationEdge } from './courseElevation'
import { distanceText, EFFORT_LABEL, gradeText } from './courseWording'

/** The Key sections of a Ride (see `CONTEXT.md`). */

export const LATE_M = 5000
export const CLOSE_EFFORTS_M = 1000
export const GRAVEL_MIN_M = 500
export const MAX_KEY_SECTIONS = 3

/** The catalog types most of Zwift's gravel, such as the Jungle's, as `dirt`. */
const GRAVEL_SURFACES = new Set(['gravel', 'dirt'])

export type EffortKind = 'climb' | 'ramp' | 'gravel'
export type KeySectionKind = EffortKind | 'efforts'

export interface SectionEffort {
  kind: EffortKind
  /** A named climb's own name. */
  name?: string
  /** `published` facts of a named climb, `measured` elevation, or positioned `surface`. */
  evidence: 'published' | 'measured' | 'surface'
  fromM: number
  toM: number
  elevationM?: number
  gradePercent?: number
  /** The steepest measured ramp merged into a climb. */
  steep?: Stretch
}

export interface SectionPass {
  fromM: number
  toM: number
  /** 1-indexed; unset in the Lead-in and on a one-lap Ride. */
  lap?: number
  efforts: SectionEffort[]
  /** The road between each effort and the next. */
  gapsM: number[]
}

export interface KeySection {
  /** Shared by every pass of the section, for the text and for a profile marker. */
  number: number
  kind: KeySectionKind
  /** In ride order. */
  passes: SectionPass[]
  /** From the end of the last pass to the Finish. */
  distanceToGoM: number
  late: boolean
}

/** An effort as found: `borrowed` marks a name lent for display only, which is no part of its identity. */
interface Found extends SectionEffort {
  borrowed?: boolean
}

interface Placed extends Found {
  id: string
}

export const overlapM = (a: { fromM: number, toM: number }, b: { fromM: number, toM: number }) => Math.max(0, Math.min(a.toM, b.toM) - Math.max(a.fromM, b.fromM))

/** Which lap a position falls on, counting from 0, or -1 in the Lead-in. */
function lapIndex(ride: RecommendRide, atM: number): number {
  const leadInM = (ride.route.leadInDistance ?? 0) * 1000
  if (atM < leadInM - EPSILON) return -1
  return Math.min(ride.laps - 1, Math.floor((atM - leadInM + EPSILON) / (ride.route.distance * 1000)))
}

/** Gives the passes of one stretch of road on different laps the same id. */
function identify(ride: RecommendRide, efforts: Found[]): Placed[] {
  const lapM = ride.route.distance * 1000
  const seen: { id: string, kind: EffortKind, lap: number, fromM: number, toM: number }[] = []
  return efforts.map((effort, i) => {
    const lap = lapIndex(ride, effort.fromM)
    const offsetM = lap < 0 ? 0 : (ride.route.leadInDistance ?? 0) * 1000 + lap * lapM
    const at = { fromM: effort.fromM - offsetM, toM: effort.toM - offsetM }
    const same = lap < 0
      ? undefined
      : seen.find(other => other.kind === effort.kind && other.lap !== lap && overlapM(other, at) >= Math.min(other.toM - other.fromM, at.toM - at.fromM) / 2)
    const id = same?.id ?? `${effort.kind}:${i}`
    if (lap >= 0) seen.push({ id, kind: effort.kind, lap, ...at })
    return { ...effort, id: effort.name && !effort.borrowed ? `named:${effort.name}` : id }
  })
}

function namedEfforts(ride: RecommendRide, totalM: number): Found[] {
  return ride.climbs.flatMap((climb) => {
    const fromM = climb.rideFromKm * 1000
    const toM = Math.min(climb.rideToKm * 1000, totalM)
    const lengthM = toM - fromM
    const sustained = lengthM >= SUSTAINED_MIN_M - EPSILON && climb.avgGradePercent >= SUSTAINED_MIN_PERCENT - EPSILON
    const steep = lengthM >= RAMP_WINDOWS_M[0] - EPSILON && climb.avgGradePercent >= RAMP_MIN_PERCENT - EPSILON
    if (!sustained && !steep) return []
    return [{
      kind: sustained ? 'climb' as const : 'ramp' as const,
      name: climb.name,
      evidence: 'published' as const,
      fromM,
      toM,
      elevationM: climb.elevationM * lengthM / (climb.lengthKm * 1000),
      gradePercent: climb.avgGradePercent
    }]
  })
}

/** Named climbs, then what measured elevation adds to them, each effort once. */
function climbingEfforts(ride: RecommendRide, edges: ElevationEdge[], totalM: number): Found[] {
  const hostOf = ({ fromM, toM }: Stretch) => ride.climbs.find(climb => overlapM({ fromM: climb.rideFromKm * 1000, toM: climb.rideToKm * 1000 }, { fromM, toM }) >= (toM - fromM) / 2)
  let efforts = namedEfforts(ride, totalM)
  for (const found of sustainedClimbs(edges)) {
    const lengthM = found.toM - found.fromM
    const overlapping = efforts.filter(effort => overlapM(effort, found) >= Math.min(lengthM, effort.toM - effort.fromM) / 2)
    if (overlapping.some(effort => overlapM(effort, found) >= lengthM / 2)) continue
    // A named climb that is a small part of a longer measured one names it.
    efforts = efforts.filter(effort => !overlapping.includes(effort))
    // One lying inside a named climb takes its name too, for display alone.
    const named = overlapping[0]?.name
    const lent = named ? undefined : hostOf(found)?.name
    efforts.push({ kind: 'climb', name: named ?? lent, borrowed: named ? overlapping[0]!.borrowed : Boolean(lent), evidence: 'measured', ...found })
  }
  for (const ramp of steepRamps(edges)) {
    const host = efforts.find(effort => overlapM(effort, ramp) >= (ramp.toM - ramp.fromM) / 2)
    if (!host) {
      // A named climb too gentle or short on its published facts still names its ramp, which is what groups its passes.
      efforts.push({ kind: 'ramp', name: hostOf(ramp)?.name, evidence: 'measured', ...ramp })
    } else if (ramp.gradePercent > (host.steep?.gradePercent ?? host.gradePercent!)) host.steep = ramp
  }
  return efforts.sort((a, b) => a.fromM - b.fromM || a.toM - b.toM)
}

/** Unbroken runs of gravel, only where surfaces are known by position. */
function gravelEfforts(ride: RecommendRide, totalM: number): SectionEffort[] {
  const leadInM = (ride.route.leadInDistance ?? 0) * 1000
  const lapM = ride.route.distance * 1000
  const runs: { fromM: number, toM: number }[] = []
  const append = (startM: number, lengthM: number, segments: RecommendRide['route']['surface']['segments']) => {
    for (const segment of segments ?? []) {
      if (!GRAVEL_SURFACES.has(segment.type)) continue
      const fromM = startM + segment.fromKm * 1000
      const toM = Math.min(startM + Math.min(segment.toKm * 1000, lengthM), totalM)
      if (toM <= fromM) continue
      const previous = runs[runs.length - 1]
      // Trace rescaling leaves boundaries within float noise, or a metre, of each other.
      if (previous && fromM - previous.toM <= 1) previous.toM = toM
      else runs.push({ fromM, toM })
    }
  }
  if (leadInM > 0) append(0, leadInM, ride.route.surface.leadInSegments)
  for (let lap = 0; lap < ride.laps; lap++) append(leadInM + lap * lapM, lapM, ride.route.surface.segments)
  return runs
    .filter(run => run.toM - run.fromM >= GRAVEL_MIN_M - EPSILON)
    .map(run => ({ kind: 'gravel', evidence: 'surface', ...run }))
}

/** Joins different climbs and ramps at most `CLOSE_EFFORTS_M` apart; a repeat of one starts a new group. */
function closeGroups(efforts: Placed[]): Placed[][] {
  const groups: Placed[][] = []
  let endM = -Infinity
  for (const effort of efforts) {
    const group = groups[groups.length - 1]
    if (group && effort.fromM - endM <= CLOSE_EFFORTS_M + EPSILON && !group.some(other => other.id === effort.id)) {
      group.push(effort)
      endM = Math.max(endM, effort.toM)
    } else {
      groups.push([effort])
      endM = effort.toM
    }
  }
  return groups
}

/**
 * The feature whose passes a group counts as: its biggest repeated effort,
 * whatever else is close on that pass, or else the group as a whole.
 */
function featureKeys(groups: Placed[][]): string[] {
  const seen = new Map<string, { passes: number, elevationM: number }>()
  for (const effort of groups.flat()) {
    const feature = seen.get(effort.id) ?? { passes: 0, elevationM: 0 }
    seen.set(effort.id, { passes: feature.passes + 1, elevationM: Math.max(feature.elevationM, effort.elevationM ?? 0) })
  }
  return groups.map((group) => {
    const repeated = group.map(effort => effort.id)
      .filter(id => seen.get(id)!.passes > 1)
      .sort((a, b) => seen.get(b)!.elevationM - seen.get(a)!.elevationM)
    return repeated[0] ?? group.map(effort => effort.id).join('+')
  })
}

function toPass(ride: RecommendRide, group: Placed[]): SectionPass {
  const lap = lapIndex(ride, group[0]!.fromM)
  let endM = group[0]!.toM
  const gapsM = group.slice(1).map((effort) => {
    const gapM = Math.max(0, effort.fromM - endM)
    endM = Math.max(endM, effort.toM)
    return gapM
  })
  return {
    fromM: group[0]!.fromM,
    toM: endM,
    lap: ride.laps > 1 && lap >= 0 ? lap + 1 : undefined,
    efforts: group.map(({ id, borrowed, ...effort }) => effort),
    gapsM
  }
}

function effortText(effort: SectionEffort): string {
  const length = distanceText(effort.toM - effort.fromM)
  const label = effort.name ?? EFFORT_LABEL[effort.kind]
  const shape = effort.gradePercent === undefined ? length : `${length} at ${gradeText(effort.gradePercent)}`
  const steep = effort.steep ? `, ramp ${gradeText(effort.steep.gradePercent)} over ${distanceText(effort.steep.toM - effort.steep.fromM)}` : ''
  return `${label} · ${shape}${steep}`
}

/** Where a stretch ends, as the distance then left to ride. */
export function toGoText(distanceToGoM: number): string {
  return distanceToGoM < 5 ? 'at the line' : `${distanceText(distanceToGoM)} to go`
}

/** One pass's own efforts and the road between them; passes of a section can differ. */
export function passText(pass: SectionPass): string {
  return pass.efforts.map((effort, i) => {
    if (i === 0) return effortText(effort)
    const gapM = pass.gapsM[i - 1]!
    return `${gapM < 5 ? 'straight into' : `then after ${distanceText(gapM)}:`} ${effortText(effort)}`
  }).join(' · ')
}

type Candidate = Omit<KeySection, 'number'>

const climbGain = (section: Candidate) => Math.max(0, ...section.passes.flatMap(p => p.efforts).filter(e => e.kind === 'climb').map(e => e.elevationM!))

/** `candidates` are in course order, which breaks every tie the finish does not. */
function select(candidates: Candidate[]): Candidate[] {
  const picked: Candidate[] = []
  const pick = (section: Candidate | undefined) => {
    if (section && !picked.includes(section) && picked.length < MAX_KEY_SECTIONS) picked.push(section)
  }
  const nearest = (a: Candidate, b: Candidate) => a.late && b.late ? a.distanceToGoM - b.distanceToGoM : 0
  pick(candidates.filter(c => c.late).sort(nearest)[0])
  pick(candidates.filter(c => climbGain(c) > 0).sort((a, b) => climbGain(b) - climbGain(a) || nearest(a, b))[0])
  while (picked.length < Math.min(MAX_KEY_SECTIONS, candidates.length)) {
    const rest = candidates.filter(c => !picked.includes(c))
    pick(rest.find(c => picked.every(p => p.kind !== c.kind)) ?? rest[0])
  }
  return picked
}

function sectionGroups(ride: RecommendRide, edges: ElevationEdge[], totalM: number): Placed[][] {
  return [
    ...closeGroups(identify(ride, climbingEfforts(ride, edges, totalM))),
    ...identify(ride, gravelEfforts(ride, totalM)).map(effort => [effort])
  ].sort((a, b) => a[0]!.fromM - b[0]!.fromM)
}

/** Every single pass of every section, not only those of the shortlisted Key sections. */
export function sectionPasses(ride: RecommendRide, edges: ElevationEdge[], totalM: number): SectionPass[] {
  return sectionGroups(ride, edges, totalM).map(group => toPass(ride, group))
}

export function keySections(ride: RecommendRide, edges: ElevationEdge[], totalM: number): KeySection[] {
  const groups = sectionGroups(ride, edges, totalM)

  const byFeature = new Map<string, SectionPass[]>()
  const keys = featureKeys(groups)
  for (const [i, group] of groups.entries()) {
    const key = keys[i]!
    byFeature.set(key, [...byFeature.get(key) ?? [], toPass(ride, group)])
  }
  const candidates: Candidate[] = [...byFeature.values()].map((passes) => {
    const last = passes[passes.length - 1]!
    const distanceToGoM = Math.max(0, totalM - last.toM)
    const kind = last.efforts.length > 1 ? 'efforts' : last.efforts[0]!.kind
    return { kind, passes, distanceToGoM, late: distanceToGoM <= LATE_M + EPSILON }
  })

  return select(candidates)
    .sort((a, b) => a.passes[0]!.fromM - b.passes[0]!.fromM)
    .map((section, i) => ({ number: i + 1, ...section }))
}

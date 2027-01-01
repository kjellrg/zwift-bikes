import type { CourseFacts } from '#shared/utils/courseFacts'
import { EPSILON, type ElevationEdge } from '#shared/utils/courseElevation'
import { finishLabel } from '#shared/utils/courseFinish'
import { passText, toGoText, type SectionEffort, type SectionPass } from '#shared/utils/courseKeySections'
import { distanceText, EFFORT_LABEL, gradeText } from '#shared/utils/courseWording'
import { DEFAULT_FINISH_TARGET, sectionName } from '#shared/utils/targetEfforts'
import type { CompareShortcut } from './compareShortcut'
import { gradeStep, type GradeStep } from './gradeSteps'

/**
 * What a ranking page's course section says on its profile and in its Key
 * sections list, from the Ride's course facts. Pure.
 */

const lengthOf = (effort: { fromM: number, toM: number }) => effort.toM - effort.fromM

const shapeText = (effort: SectionEffort) => effort.gradePercent === undefined
  ? distanceText(lengthOf(effort))
  : `${distanceText(lengthOf(effort))} at ${gradeText(effort.gradePercent)}`

const steepest = (efforts: SectionEffort[]) => {
  const grades = efforts.flatMap(effort => [effort.gradePercent, effort.steep?.gradePercent]).filter(grade => grade !== undefined)
  return grades.length ? Math.max(...grades) : undefined
}

function countName(efforts: SectionEffort[]): string {
  const kinds = new Set(efforts.map(effort => effort.kind))
  const noun = kinds.size > 1 ? 'climbs and ramps' : kinds.has('ramp') ? 'ramps' : 'climbs'
  return `${efforts.length} ${noun}`
}

/** Two efforts told apart by a name or a kind, each in its own words: "Climb" and "Yorkshire KOM Rev.". */
function pairNames({ efforts }: SectionPass): string[] | undefined {
  const [first, second] = efforts
  if (efforts.length !== 2 || (first!.name && second!.name)) return undefined
  if (!first!.name && !second!.name && first!.kind === second!.kind) return undefined
  return efforts.map((effort, i) => effort.name ?? (i ? EFFORT_LABEL[effort.kind].toLowerCase() : EFFORT_LABEL[effort.kind]))
}

/** `enclosingClimb` names the climbing of a Ride that lies wholly inside one. */
export function passName(pass: SectionPass, enclosingClimb?: string): string {
  const { efforts } = pass
  const [first] = efforts
  if (enclosingClimb && first!.kind !== 'gravel') return enclosingClimb
  if (efforts.length === 1) return first!.name ?? EFFORT_LABEL[first!.kind]
  if (efforts.length > 2) return countName(efforts)
  const pair = pairNames(pass)
  if (pair) return pair.join(' and ')
  return first!.name && first!.name === efforts[1]!.name ? first!.name : countName(efforts)
}

export function passFigures({ efforts }: SectionPass): string {
  const [first] = efforts
  if (efforts.length === 1) {
    const { steep } = first!
    return steep ? `${shapeText(first!)}, ${distanceText(lengthOf(steep))} at ${gradeText(steep.gradePercent)}` : shapeText(first!)
  }
  if (efforts.length === 2) return efforts.map(shapeText).join(', ')
  const total = distanceText(efforts.reduce((sum, effort) => sum + lengthOf(effort), 0))
  const grade = steepest(efforts)
  return grade === undefined ? total : `${total}, up to ${gradeText(grade)}`
}

/** A pass by name and gradient, each gradient beside what it belongs to. */
function chipName(pass: SectionPass, enclosingClimb?: string): string {
  const { efforts } = pass
  const withGrade = (name: string, grade: string) => grade ? `${name} ${grade}` : name
  const gradeOf = ({ gradePercent }: SectionEffort) => gradePercent === undefined ? '' : gradeText(gradePercent)
  const pair = enclosingClimb ? undefined : pairNames(pass)
  if (pair) return pair.map((name, i) => withGrade(name, gradeOf(efforts[i]!))).join(' and ')
  const name = passName(pass, enclosingClimb)
  if (efforts.length <= 2) return withGrade(name, efforts.map(gradeOf).filter(Boolean).join(', '))
  const grade = steepest(efforts)
  return withGrade(name, grade === undefined ? '' : `up to ${gradeText(grade)}`)
}

export interface ProfileLabel {
  number: number
  name: string
  detail: string
  when: string
  /** The middle of the pass it points at, as a fraction of the Ride. */
  at: number
}

/** One label per Key section, at its last pass. */
export function sectionLabels({ keySections, totalM, enclosingClimb }: CourseFacts): ProfileLabel[] {
  return keySections.map(({ number, passes }) => {
    const pass = passes[passes.length - 1]!
    const times = passes.length > 1 ? `, ${passes.length} times` : ''
    const toGo = toGoText(totalM - pass.toM)
    return {
      number,
      name: `${passName(pass, enclosingClimb)}${times}`,
      detail: passFigures(pass),
      when: `${times ? 'Last one ends' : 'Ends'} ${toGo}`,
      at: (pass.fromM + pass.toM) / 2 / totalM
    }
  }).sort((a, b) => a.at - b.at)
}

export interface KeyEntry {
  /** The Key section's number; absent on the Finish. */
  number?: number
  key: string
  name: string
  lines: string[]
  /** What the compare chip reads: no two alike. */
  chip: string
  /** The compare button's accessible name, which contains the chip. */
  label: string
  to: CompareShortcut
}

/** The Key sections list: every pass under its section's number, then the Finish. */
export function keyEntries({ keySections, finish, totalM, enclosingClimb }: CourseFacts): KeyEntry[] {
  const passes = keySections.flatMap(section => section.passes.map((pass) => {
    const toGo = toGoText(totalM - pass.toM)
    const repeat = section.passes.length === 1 ? '' : pass.lap ? `, lap ${pass.lap}` : `, ${toGo}`
    const chip = `${chipName(pass, enclosingClimb)}${repeat}`
    return { section, pass, toGo, chip, saysToGo: Boolean(repeat) && !pass.lap }
  }))
  const entries: KeyEntry[] = passes.map(({ section, pass, toGo, chip: plain, saysToGo }) => {
    const ambiguous = !saysToGo && passes.filter(other => other.chip === plain).length > 1
    const chip = ambiguous ? `${plain}, ${toGo}` : plain
    return {
      number: section.number,
      key: `${section.number}-${pass.fromM}`,
      name: passName(pass, enclosingClimb),
      lines: [
        pass.efforts.length > 1 ? passText(pass) : passFigures(pass),
        `Ends ${toGo}${pass.lap ? ` · Lap ${pass.lap}` : ''}`
      ],
      chip,
      label: `Compare setups on ${chip}${saysToGo || ambiguous ? '' : `, ends ${toGo}`}`,
      to: { fromM: pass.fromM, toM: pass.toM, name: sectionName(pass.efforts).name }
    }
  })
  const { name, detail, when } = finishLabel(finish)
  const last300 = finish.windows.find(window => window.lengthM === 300)?.gradePercent
  const chip = `Final ${distanceText(Math.min(300, totalM))}${last300 === undefined ? '' : ` ${gradeText(last300)}`}`
  return [...entries, {
    key: 'finish',
    name,
    lines: [detail, ...(when ? [when] : [])],
    chip,
    label: `Compare setups on ${chip}`,
    to: { id: DEFAULT_FINISH_TARGET }
  }]
}

/** A stretch of one colour under the line, as fractions of the Ride. */
interface BandPiece {
  from: number
  to: number
  step: GradeStep
}

/**
 * The road under the passes, cut at the elevation samples, neighbours of one
 * step merged. Road that two passes share is cut once. Measured road takes its
 * own gradient; unmeasured road its effort's stated one.
 */
export function bandPieces(passes: SectionPass[], edges: ElevationEdge[], totalM: number): BandPiece[] {
  const stated = passes.flatMap(pass => pass.efforts).flatMap(effort => [...(effort.steep ? [effort.steep] : []), effort])
  const inside = edges.filter(edge => passes.some(pass => edge.toM > pass.fromM && edge.fromM < pass.toM))
  const cuts = [...new Set([...passes, ...inside, ...stated].flatMap(({ fromM, toM }) => [fromM, toM]))]
    .sort((a, b) => a - b)
  const pieces: BandPiece[] = []
  for (let i = 1; i < cuts.length; i++) {
    const fromM = cuts[i - 1]!
    const toM = cuts[i]!
    if (toM - fromM <= EPSILON) continue
    const middle = (fromM + toM) / 2
    const covers = (stretch: { fromM: number, toM: number }) => stretch.fromM <= middle && stretch.toM >= middle
    if (!passes.some(covers)) continue
    const edge = inside.find(covers)
    const percent = edge
      ? (edge.toElevationM - edge.fromElevationM) / (edge.toM - edge.fromM) * 100
      : stated.find(stretch => covers(stretch) && stretch.gradePercent !== undefined)?.gradePercent
    const step = percent === undefined ? 0 : gradeStep(percent)
    const previous = pieces[pieces.length - 1]
    if (previous && previous.step === step && Math.abs(previous.to * totalM - fromM) <= 1) previous.to = toM / totalM
    else pieces.push({ from: fromM / totalM, to: toM / totalM, step })
  }
  return pieces
}

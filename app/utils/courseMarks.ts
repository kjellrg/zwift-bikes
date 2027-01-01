import type { CourseFacts } from '#shared/utils/courseFacts'
import { EPSILON, type ElevationEdge } from '#shared/utils/courseElevation'
import type { FinishFacts, FinishShape } from '#shared/utils/courseFinish'
import { passText, toGoText, type SectionEffort, type SectionPass } from '#shared/utils/courseKeySections'
import { distanceText, EFFORT_LABEL, gradeText } from '#shared/utils/courseWording'
import { DEFAULT_FINISH_TARGET } from '#shared/utils/targetEfforts'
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

export function passName({ efforts }: SectionPass): string {
  const [first] = efforts
  if (efforts.length === 1) return first!.name ?? EFFORT_LABEL[first!.kind]
  if (efforts.length > 2) return countName(efforts)
  const named = efforts.flatMap(effort => effort.name ?? [])
  if (named.length === 2 && named[0] === named[1]) return named[0]!
  return named.length === 1 ? `${named[0]} +1` : countName(efforts)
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

/** The gradient a compare chip adds to its name. */
export function passGrades({ efforts }: SectionPass): string {
  if (efforts.length > 2) {
    const grade = steepest(efforts)
    return grade === undefined ? '' : `up to ${gradeText(grade)}`
  }
  return efforts.flatMap(effort => effort.gradePercent === undefined ? [] : [gradeText(effort.gradePercent)]).join(', ')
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
export function sectionLabels({ keySections, totalM }: CourseFacts): ProfileLabel[] {
  return keySections.map(({ number, passes }) => {
    const pass = passes[passes.length - 1]!
    const times = passes.length > 1 ? `, ${passes.length} times` : ''
    const toGo = toGoText(totalM - pass.toM)
    return {
      number,
      name: `${passName(pass)}${times}`,
      detail: passFigures(pass),
      when: `${times ? 'Last one ends' : 'Ends'} ${toGo}`,
      at: (pass.fromM + pass.toM) / 2 / totalM
    }
  }).sort((a, b) => a.at - b.at)
}

export interface FinishLabel {
  name: string
  detail: string
  /** The last 300 m, beside a described approach and line. */
  when?: string
}

const capital = (shape: FinishShape) => `${shape[0]!.toUpperCase()}${shape.slice(1)}`

/** "Flat" and "uphill" are only said where the headline describes approach and line - see `courseFinish.ts`. */
export function finishLabel({ approach, line, windows, headlineWindowM }: FinishFacts): FinishLabel {
  if (approach && line && headlineWindowM === undefined) {
    const last300 = windows.find(window => window.lengthM === 300 && window.gradePercent !== undefined)
    return { name: `${capital(line.shape)} finish`, detail: `${capital(approach.shape)} approach`, when: last300?.text }
  }
  const headline = windows.find(window => window.lengthM === headlineWindowM)
  return { name: 'Finish', detail: headline?.text ?? 'Gradient not measured' }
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
  to: { fromM: number, toM: number } | { id: string }
}

/** The Key sections list: every pass under its section's number, then the Finish. */
export function keyEntries({ keySections, finish, totalM }: CourseFacts): KeyEntry[] {
  const passes = keySections.flatMap(section => section.passes.map((pass) => {
    const toGo = toGoText(totalM - pass.toM)
    const repeat = section.passes.length === 1 ? '' : pass.lap ? `, lap ${pass.lap}` : `, ${toGo}`
    const grades = passGrades(pass)
    return { section, pass, toGo, chip: `${passName(pass)}${grades ? ` ${grades}` : ''}${repeat}` }
  }))
  const entries: KeyEntry[] = passes.map(({ section, pass, toGo, chip: plain }) => {
    const chip = passes.filter(other => other.chip === plain).length > 1 && !plain.endsWith(toGo) ? `${plain}, ${toGo}` : plain
    return {
      number: section.number,
      key: `${section.number}-${pass.fromM}`,
      name: passName(pass),
      lines: [
        pass.efforts.length > 1 ? passText(pass) : passFigures(pass),
        `Ends ${toGo}${pass.lap ? ` · Lap ${pass.lap}` : ''}`
      ],
      chip,
      label: `Compare setups on ${chip}${chip.endsWith(toGo) ? '' : `, ends ${toGo}`}`,
      to: { fromM: pass.fromM, toM: pass.toM }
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
export interface BandPiece {
  from: number
  to: number
  step: GradeStep
}

/**
 * A pass cut at the elevation samples, neighbours of one step merged. Measured
 * road takes its own gradient; unmeasured road its effort's stated one.
 */
export function bandPieces(pass: SectionPass, edges: ElevationEdge[], totalM: number): BandPiece[] {
  const stated = pass.efforts.flatMap(effort => [...(effort.steep ? [effort.steep] : []), effort])
  const inside = edges.filter(edge => edge.toM > pass.fromM && edge.fromM < pass.toM)
  const cuts = [...new Set([pass.fromM, pass.toM, ...[...inside, ...stated].flatMap(({ fromM, toM }) => [fromM, toM])])]
    .filter(atM => atM >= pass.fromM - EPSILON && atM <= pass.toM + EPSILON)
    .sort((a, b) => a - b)
  const pieces: BandPiece[] = []
  for (let i = 1; i < cuts.length; i++) {
    const fromM = cuts[i - 1]!
    const toM = cuts[i]!
    if (toM - fromM <= EPSILON) continue
    const middle = (fromM + toM) / 2
    const covers = (stretch: { fromM: number, toM: number }) => stretch.fromM <= middle && stretch.toM >= middle
    const edge = inside.find(covers)
    const percent = edge
      ? (edge.toElevationM - edge.fromElevationM) / (edge.toM - edge.fromM) * 100
      : stated.find(covers)?.gradePercent
    const step = percent === undefined ? 0 : gradeStep(percent)
    const previous = pieces[pieces.length - 1]
    if (previous && previous.step === step) previous.to = toM / totalM
    else pieces.push({ from: fromM / totalM, to: toM / totalM, step })
  }
  return pieces
}

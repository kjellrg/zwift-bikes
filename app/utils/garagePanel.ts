import type { ComboScore } from '#shared/types/catalog'
import { formatDuration } from '#shared/utils/duration'
import type { GarageComparison, GarageSide, GarageComparisonSetup, GarageComparisonSplit } from '#shared/types/garageComparison'

/** The Garage panel: what it says about the Garage comparison, and when it shows. */

type Part = GarageComparisonSplit['parts'][number]['part']

export const stageText = (setup: GarageComparisonSetup) => setup.upgradeStage === undefined ? '' : `stage ${setup.upgradeStage}`
export const fullySupplied = (setup: GarageComparisonSetup) => setup.frameSource === 'supplied' && setup.wheelSource === 'built-in'
export const suppliedFrame = (setup: GarageComparisonSetup) =>
  setup.frameSource === 'supplied' && !fullySupplied(setup) ? ' (frame supplied by the organiser)' : ''

export function setupLabel(setup: GarageComparisonSetup): string {
  const stage = stageText(setup)
  const wheels = setup.wheelsetName ? ` + ${setup.wheelsetName}` : ''
  return `${setup.frameName}${stage && ` (${stage})`}${suppliedFrame(setup)}${wheels}${fullySupplied(setup) ? ' (supplied by the organiser)' : ''}`
}

const INCONSISTENT_TEXT = 'Comparison is inconsistent: a setup here timed faster than the best, so no time or gap is shown.'
const NO_ELIGIBLE_TEXT = 'Nothing here is eligible for this ride.'

function missingText(missing: Extract<GarageSide, { status: 'missing-parts' }>['missing']): string {
  return `Missing ${missing.map(part => part === 'frame' ? 'a frame' : 'wheels').join(' and ')} to compare.`
}

/** A length of time in display units: tenths of a second below a minute, whole seconds from a minute up. */
export const amount = (units: number, perSec: number) => perSec === 10
  ? `${(units / 10).toFixed(1)} s`
  : units < 60 ? `${units} s` : formatDuration(units)

/**
 * The gap and its parts as displayed: in one unit, with the parts rounded by
 * largest remainder so that they add up to the gap as shown.
 */
export function roundedSplit(gapSec: number, parts: GarageComparisonSplit['parts']) {
  const perSec = Math.round(Math.abs(gapSec) * 10) < 600 ? 10 : 1
  const total = Math.round(gapSec * perSec)
  const rounded = parts.map(({ part, sec }) => ({ part, exact: sec * perSec, units: Math.floor(sec * perSec) }))
  let left = total - rounded.reduce((sum, row) => sum + row.units, 0)
  for (const row of [...rounded].sort((a, b) => (b.exact - b.units) - (a.exact - a.units))) {
    if (left <= 0) break
    row.units++
    left--
  }
  return { perSec, total, parts: rounded.map(({ part, units }) => ({ part, units })) }
}

export interface GapSegment {
  part: Part
  label: string
  text: string
  /** The segment's share of the bar. */
  weight: number
}

export interface SplitText {
  /** The bar and its labels, in the order counted: the parts that add time, sized against each other. */
  segments?: GapSegment[]
  sentence?: string
  order?: string
}

const joinSteps = (steps: string[]) => steps.length < 2
  ? steps.join('')
  : `${steps.slice(0, -1).join(', ')}, then ${steps.at(-1)}`

export interface SplitTextInput {
  gapSec: number
  split: GarageComparisonSplit
  /** Whether either setup's wheels are part of its frame. */
  builtIn: boolean
  /** What to call the Garage's frame. */
  bike: string
  /** Whether the setup shown is the fastest one outside the Garage. */
  showsFastestOutside?: boolean
}

/** The words of a split. */
export function splitText({ gapSec, split, builtIn, bike, showsFastestOutside }: SplitTextInput): SplitText {
  const { perSec, parts } = roundedSplit(gapSec, split.parts)
  const shown = parts.filter(row => row.units !== 0)
  if (!shown.length) return {}

  const names: Record<Part, { label: string, cost: string, whole: string }> = {
    wheels: { label: 'Wheels', cost: 'Wheels cost', whole: 'the wheels' },
    upgrades: { label: 'Upgrades', cost: 'Upgrades cost', whole: 'the upgrades' },
    frame: builtIn
      ? { label: 'Frame and wheels', cost: 'The frame and its wheels cost', whole: 'the frame and its wheels' }
      : { label: 'Frame', cost: 'The frame costs', whole: 'the frame' }
  }
  const stage = `stage ${split.upgradeStage}`

  const added = shown.filter(row => row.units > 0)
  const segments = added.map(row => ({ part: row.part, label: names[row.part].label, text: amount(row.units, perSec), weight: row.units }))

  // Of the parts counted, only the order of two or more needs stating.
  const order = added.length < 2
    ? undefined
    : `Counted in order: ${joinSteps(added.map(row => row.part === 'upgrades' ? `upgrades to ${stage}` : row.part === 'frame' ? names.frame.label.toLowerCase() : 'wheels'))}.`

  // Only the frame part can be negative: every other is left out unless faster.
  const ahead = shown.find(row => row.part === 'frame' && row.units < 0)
  if (ahead) {
    // The fastest setup outside the Garage already counts the rider's own frame
    // at the top stage, so this is only two timings disagreeing: nothing to say.
    if (showsFastestOutside) return { segments, order }
    const total = (rows: typeof shown) => amount(Math.abs(rows.reduce((sum, row) => sum + row.units, 0)), perSec)
    const changes = [
      added.some(row => row.part === 'wheels') ? 'with better wheels' : undefined,
      added.some(row => row.part === 'upgrades') ? `at ${stage}` : undefined
    ].filter(Boolean).join(' and ')
    const subject = changes ? `${changes}, ${bike}` : bike
    // First against the rider's own best, which is what the bar adds up to, then
    // against the fastest setup, which is why that is more than the gap.
    return {
      segments,
      sentence: `${subject[0]!.toUpperCase()}${subject.slice(1)} would be ${total(added)} faster than your fastest setup today. That beats the fastest setup by ${total([ahead])}.`,
      order
    }
  }

  if (shown.length === 1) return { segments, sentence: `All of it is ${names[shown[0]!.part].whole}.` }

  const largest = shown.reduce((a, b) => b.units > a.units ? b : a)
  return {
    segments,
    sentence: `${names[largest.part].cost} you the most here.`,
    order
  }
}

/** `24.3 s slower`, `1:05 faster`, or that there is nothing to tell apart. */
export function gapText(gapSec: number, direction: 'slower' | 'faster'): string {
  const size = Math.abs(gapSec)
  if (size < 0.05) return `less than 0.05 s ${direction}`
  const { total, perSec } = roundedSplit(size, [])
  return `${amount(total, perSec)} ${direction}`
}

/** A ranked row, as a Garage comparison setup is matched against it. */
export interface RecommendedSetup {
  frameId: number
  /** Absent with built-in wheels. */
  wheelKey?: string
  finishTimeSec?: number
  /** Absent for a frame with no stages. */
  upgradeStage?: number
}

export const rankedSetup = (combo: ComboScore): RecommendedSetup => ({
  frameId: combo.frame.id,
  wheelKey: combo.frame.hasFixedWheels ? undefined : combo.wheelset?.key,
  finishTimeSec: combo.finishTimeSec,
  upgradeStage: combo.frame.upgradeCurve ? combo.frame.level : undefined
})

export const isShown = (recommended: RecommendedSetup, setup: GarageComparisonSetup) => recommended.frameId === setup.frameId
  // The same bike at another stage is another setup.
  && recommended.upgradeStage === setup.upgradeStage
  // Colourways of one wheel share a time, and either may stand for it.
  && (recommended.wheelKey === setup.wheelKey || Math.abs((recommended.finishTimeSec ?? NaN) - setup.finishTimeSec) < 0.005)

export interface GaragePanelInput {
  comparison?: GarageComparison
  recommended?: RecommendedSetup
  /** Whether the Applied Ranking is held to the Garage ("My garage only"). */
  garageOnly: boolean
  /** Whether the Garage holds a frame or wheels. */
  hasEquipment: boolean
  /** Whether the Ride has an Assigned bike. */
  assigned: boolean
  /** Whether a request that could bring the comparison is still to be answered. */
  waiting: boolean
}

export type GaragePanelView
  = | { kind: 'prompt' }
    | { kind: 'missing', text: string }
    | { kind: 'note', text: string }
    | { kind: 'pending' }
    | {
      kind: 'gap'
      heading: string
      time: string
      gap: string
      frame: string
      wheels: string
      /** What the gap is measured against, where that is not the setup beside it. */
      against?: string
      split: SplitText
      /** The pair the Setup comparison opens on, each `frameId:wheelKey`. */
      pins: { a: string, b: string }
    }

const pin = ({ frameId, wheelKey }: GarageComparisonSetup) => `${frameId}:${wheelKey ?? ''}`

/** What the Garage panel says; undefined where it has no place on the page. */
export function garagePanel({ comparison, recommended, garageOnly, hasEquipment, assigned, waiting }: GaragePanelInput): GaragePanelView | undefined {
  if (!recommended) return undefined
  if (!comparison) {
    if (!hasEquipment && !assigned) return { kind: 'prompt' }
    return waiting ? { kind: 'pending' } : { kind: 'note', text: 'Your garage couldn\'t be compared on this ride.' }
  }
  const { best, garage } = comparison
  if (!best) return undefined
  if (garage.status === 'empty') return { kind: 'prompt' }
  if (garage.status === 'missing-parts') return { kind: 'missing', text: missingText(garage.missing) }
  if (garage.status === 'no-eligible') return { kind: 'note', text: NO_ELIGIBLE_TEXT }

  const { setup, gapSec, sameAsBest, split } = garage
  // Nothing to compare: the Garage already holds the fastest setup. Under "My
  // garage only" the other side is timed at stage 5, which can be slower than
  // a stage the rider has, so being ahead of it is holding the fastest too.
  if (sameAsBest || (garageOnly && gapSec <= 0)) return undefined
  if (gapSec < 0) return { kind: 'note', text: INCONSISTENT_TEXT }

  // "My garage only" puts the Garage's own best in the Recommendation, so the
  // panel has the other side of the gap to show. A search can put it there too,
  // and that turns nothing round.
  const showsFastestOutside = garageOnly && !isShown(recommended, best) && isShown(recommended, setup)
  const shown = showsFastestOutside ? best : setup
  const builtIn = best.wheelSource === 'built-in' || setup.wheelSource === 'built-in'
  const stage = stageText(shown)
  return {
    kind: 'gap',
    heading: showsFastestOutside ? 'Fastest outside your garage' : 'Best in your garage',
    time: formatDuration(shown.finishTimeSec),
    gap: showsFastestOutside ? `${gapText(gapSec, 'faster')} than your fastest setup` : gapText(gapSec, 'slower'),
    frame: `${shown.frameName}${stage && `, ${stage}`}${suppliedFrame(shown)}`,
    wheels: shown.wheelsetName ? `${shown.wheelsetName} wheels` : 'Its own built-in wheels',
    against: showsFastestOutside || isShown(recommended, best) ? undefined : `Measured against the fastest setup: ${setupLabel(best)}.`,
    split: split && gapSec >= 0.05
      ? splitText({ gapSec, split, builtIn, bike: `${setup.frameSource === 'supplied' ? 'the' : 'your'} ${setup.frameName}`, showsFastestOutside })
      : {},
    pins: { a: pin(best), b: pin(setup) }
  }
}

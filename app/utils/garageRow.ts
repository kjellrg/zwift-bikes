import type { ComboScore } from '#shared/types/catalog'
import type { GarageComparison } from '#shared/types/garageComparison'
import { formatDuration } from '#shared/utils/duration'
import { comboKey } from './comparison'
import { amount, fullySupplied, isSameSetup, rankedSetup, roundedSplit, stageText, suppliedFrame } from './garagePanel'

/** The Garage row: where the rider's own fastest setup stands in the Ranking table - see `CONTEXT.md`. */

export interface GarageRowInput {
  comparison: GarageComparison | undefined
  /** The rows on screen. */
  combos: readonly ComboScore[]
  fastestTimeSec: number | undefined
  /** The applied Directed search. */
  search: string
  /** Whether the Applied Ranking is held to the Garage ("My garage only"). */
  garageOnly: boolean
}

export type GarageRow
  /** The setup is one of the rows on screen, which is marked. */
  = | { kind: 'marked', key: string, gapSec: number }
  /** It is not, so it is shown on a row of its own, after the ranked ones. */
    | { kind: 'extra', frame: string, detail: string, gapSec: number, gap: string, time: string }

/** `+24.3 s`, `+1:07`, as the Garage panel rounds it; hundredths where tenths would read nothing. */
function rowGap(gapSec: number): string {
  const hundredths = Math.round(gapSec * 100)
  if (hundredths <= 0) return 'fastest'
  const { total, perSec } = roundedSplit(gapSec, [])
  const text = total === 0 ? `${(hundredths / 100).toFixed(2)} s` : amount(total, perSec)
  return `+${text.replace(/ s$/, '\u2009s')}`
}

export function garageRow({ comparison, combos, fastestTimeSec, search, garageOnly }: GarageRowInput): GarageRow | undefined {
  const garage = comparison?.garage
  // A search ranks matches only, and "My garage only" ranks the Garage itself.
  if (garage?.status !== 'available' || search || garageOnly || fastestTimeSec === undefined) return undefined
  const { setup, sameAsBest } = garage
  // A negative gap is the comparison disagreeing with itself - see the panel.
  if (!sameAsBest && garage.gapSec < 0) return undefined

  const marked = combos.find(combo => isSameSetup(rankedSetup(combo), setup))
  if (marked?.finishTimeSec !== undefined) {
    // An organiser's complete setup is nothing of the rider's to point out.
    return fullySupplied(setup) ? undefined : { kind: 'marked', key: comboKey(marked), gapSec: marked.finishTimeSec - fastestTimeSec }
  }

  const gapSec = setup.finishTimeSec - fastestTimeSec
  if (gapSec < 0) return undefined
  const note = fullySupplied(setup) ? ' (supplied by the organiser)' : suppliedFrame(setup)
  return {
    kind: 'extra',
    frame: setup.frameName,
    detail: `${[setup.wheelsetName, stageText(setup)].filter(Boolean).join(', ')}${note}`.trim(),
    gapSec,
    gap: rowGap(gapSec),
    time: formatDuration(setup.finishTimeSec)
  }
}

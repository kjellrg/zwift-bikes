import type { ComboScore } from '#shared/types/catalog'
import type { GarageComparison } from '#shared/types/garageComparison'
import { formatDuration } from '#shared/utils/duration'
import { comboKey } from './comparison'
import { fullySupplied, isSameSetup, rankedSetup, stageText, suppliedFrame } from './garagePanel'
import { formatGapText } from './labels'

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
  /** It is not, so it has a row of its own, by its time: `at` rows on screen come before it. */
    | { kind: 'extra', at: number, frame: string, detail: string, gapSec: number, gap: string, time: string }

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
  const slower = combos.findIndex(combo => combo.finishTimeSec !== undefined && combo.finishTimeSec > setup.finishTimeSec)
  return {
    kind: 'extra',
    at: slower === -1 ? combos.length : slower,
    frame: setup.frameName,
    detail: `${[setup.wheelsetName, stageText(setup)].filter(Boolean).join(', ')}${note}`.trim(),
    gapSec,
    gap: formatGapText(gapSec),
    time: formatDuration(setup.finishTimeSec)
  }
}

import type { ComboScore } from '../../shared/types/catalog'

/**
 * Times every combo with the cheap estimate and orders them fastest first: the
 * step the Ranking, its `fastestOverall` note and the Briefing comparison all
 * take before anything is simulated. Returns copies.
 */
export function orderByEstimate(combos: ComboScore[], estimate: (combo: ComboScore) => number): (ComboScore & { finishTimeSec: number })[] {
  return combos
    .map(combo => ({ ...combo, finishTimeSec: estimate(combo) }))
    .sort((a, b) => a.finishTimeSec - b.finishTimeSec)
}

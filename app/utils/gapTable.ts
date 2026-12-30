/** The rows of a Setup comparison's section table: the timed splits, named. */

import type { SectionPass } from '#shared/utils/courseKeySections'
import type { SplitRow } from '#shared/utils/setupGap'
import { sectionName, type TargetEffort } from '#shared/utils/targetEfforts'

/** No row is shorter than this, the chosen effort's apart. */
const MIN_ROW_M = 50

export interface GapRow extends SplitRow {
  /** The gap at the end of the stretch. */
  total: number
  chosen: boolean
  name: string
}

interface Stretch extends SplitRow {
  total: number
  chosen: boolean
  /** The effort or Key section it is part of; unset on the road between them. */
  feature?: { name: string, inSentence: string }
  /** Which side of the chosen effort, where that cuts a Key section. */
  part?: 'first part' | 'last part'
  lap?: string
}

type Range = { fromM: number, toM: number }

const within = (stretch: Range, range: Range) => stretch.fromM >= range.fromM - 0.5 && stretch.toM <= range.toM + 0.5

function describe(row: Range, effort: TargetEffort, passes: readonly SectionPass[]): Pick<Stretch, 'chosen' | 'feature' | 'part' | 'lap'> {
  if (within(row, effort)) return { chosen: true, feature: effort, lap: effort.lapText || undefined }
  const pass = passes.find(pass => within(row, pass))
  if (!pass) return { chosen: false }
  const cut = Math.min(pass.toM, effort.toM) - Math.max(pass.fromM, effort.fromM) >= MIN_ROW_M
  return {
    chosen: false,
    feature: sectionName(pass.efforts),
    part: cut ? (row.fromM < effort.fromM ? 'first part' : 'last part') : undefined,
    lap: pass.lap ? `Lap ${pass.lap}` : undefined
  }
}

/** Joins each sliver to a neighbour. The chosen effort takes none into its own figure, only into its running total. */
function withoutSlivers(stretches: readonly Stretch[]): Stretch[] {
  const kept: Stretch[] = []
  /** Slivers waiting for the stretch after them. */
  let held: Stretch | undefined
  const join = (first: Stretch, last: Stretch) => ({ toM: last.toM, gapSec: first.gapSec + last.gapSec, total: last.total })
  for (const stretch of stretches) {
    const previous = kept.at(-1)
    if (!stretch.chosen && stretch.toM - stretch.fromM < MIN_ROW_M) {
      if (previous && !previous.chosen) Object.assign(previous, join(previous, stretch))
      else held = held ? { ...held, ...join(held, stretch) } : stretch
      continue
    }
    kept.push(held && !stretch.chosen ? { ...stretch, fromM: held.fromM, gapSec: held.gapSec + stretch.gapSec } : stretch)
    held = undefined
  }
  const last = kept.at(-1)
  if (held && last) last.total = held.total
  return kept
}

export function gapRows(splits: readonly SplitRow[], effort: TargetEffort, passes: readonly SectionPass[]): GapRow[] {
  const stretches: Stretch[] = []
  let total = 0
  for (const split of splits) {
    total += split.gapSec
    const stretch: Stretch = { ...split, total, ...describe(split, effort, passes) }
    const last = stretches.at(-1)
    // The chosen effort is one row, however many Key sections cut it.
    if (stretch.chosen && last?.chosen) Object.assign(last, { toM: stretch.toM, gapSec: last.gapSec + stretch.gapSec, total })
    else stretches.push(stretch)
  }

  return withoutSlivers(stretches).map(({ fromM, toM, gapSec, total, chosen, feature, part, lap }, i, shown) => {
    const next = shown[i + 1]?.feature?.inSentence
    const road = next ? `${i ? 'Approach' : 'Start'} to ${next}` : 'Run to the finish'
    const named = feature && [part ? `${feature.name} (${part})` : feature.name, lap].filter(Boolean).join(' · ')
    return { fromM, toM, gapSec, total, chosen, name: named ?? road }
  })
}

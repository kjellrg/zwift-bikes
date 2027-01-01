import type { TargetEffort } from '#shared/utils/targetEfforts'

/** A shortcut into the Setup comparison, resolved to a Target effort on the Applied Ride. */
export type CompareShortcut
  = { id: string }
    | { fromM: number, toM: number, name: string }
    | { climbSlug: string, fromKm: number }

const SAME_STRETCH_M = 50

/**
 * The Target effort a shortcut means. Efforts can share a stretch - a climb
 * and the gravel on it - so the one of the shortcut's name wins, then the one
 * nearest its range.
 */
export function findTarget(efforts: TargetEffort[], to: CompareShortcut): TargetEffort | undefined {
  if ('id' in to) return efforts.find(effort => effort.id === to.id)
  if ('climbSlug' in to) return efforts.find(effort => effort.kind === 'climb' && effort.id.startsWith(`c:${to.climbSlug}:`) && Math.abs(effort.fromM - to.fromKm * 1000) < SAME_STRETCH_M)
  const off = (effort: TargetEffort) => Math.max(Math.abs(effort.fromM - to.fromM), Math.abs(effort.toM - to.toM))
  return efforts
    .filter(effort => off(effort) < SAME_STRETCH_M)
    .sort((a, b) => Number(a.name !== to.name) - Number(b.name !== to.name) || off(a) - off(b))[0]
}

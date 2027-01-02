import type { ClassifiedBikeFrame, Wheelset } from '../../types/catalog'
import { equipmentPhysics } from './equipment'

/** A frame+wheelset pairing, as the recommend endpoints hold them. */
export interface OrderableCombo {
  frame: ClassifiedBikeFrame
  wheelset?: Wheelset
}

/** Disc or regular. A set's disc-ness is its rear wheel's (see `Wheelset.rear`). */
export type WheelKind = 'disc' | 'regular'

export function wheelKind(wheelset: Wheelset): WheelKind {
  return wheelset.rear.category === 'disc' ? 'disc' : 'regular'
}

/**
 * What the simulator actually sees of a combo. Physically identical combos -
 * cosmetic re-skins, colourways, and any frame whose wheels are fixed -
 * share one, so one timing answers for all of them.
 */
export function comboPhysicsKey(combo: OrderableCombo): string {
  const { cdaM2, bikeMassKg, crrDelta } = equipmentPhysics(combo.frame, combo.wheelset)
  return `${cdaM2}|${bikeMassKg}|${crrDelta ?? 0}|${combo.wheelset?.crrClass ?? 'road'}`
}

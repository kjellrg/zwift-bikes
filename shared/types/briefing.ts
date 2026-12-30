/**
 * The Briefing comparison (see `CONTEXT.md`) as the route recommend endpoint
 * answers it, when asked with `briefing=true`.
 */

/** One setup of the comparison, timed on the Applied Ride. */
export interface BriefingSetup {
  frameId: number
  frameName: string
  /** Absent on a frame with built-in wheels. */
  wheelsetName?: string
  /** Absent on a frame with no per-stage numbers. */
  upgradeStage?: number
  /** Unrounded, s. */
  finishTimeSec: number
  /** `supplied` is the Ride's Assigned bike, whether or not the rider owns it too. */
  frameSource: 'owned' | 'supplied' | 'unowned'
  wheelSource: 'owned' | 'built-in' | 'unowned'
}

export type BriefingGarage
  = | {
    status: 'available'
    setup: BriefingSetup
    /** Garage time minus baseline in seconds. A negative gap signals inconsistent results. */
    gapSec: number
    /** `setup` and `best` are the same setup: show it once. */
    sameAsBest: boolean
  }
  /** Nothing in the Garage, and the event supplies no complete setup. */
  | { status: 'empty' }
  /** A part the rider has to select has nothing in the Garage at all. */
  | { status: 'missing-parts', missing: ('frame' | 'wheels')[] }
  /** The Garage has both parts, but no combination the Ride and filters allow. */
  | { status: 'no-eligible' }

export interface BriefingComparison {
  /** The fastest setup the Ride and the equipment filters allow; `null` when they allow none. */
  best: BriefingSetup | null
  garage: BriefingGarage
}

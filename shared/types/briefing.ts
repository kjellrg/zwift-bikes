/**
 * The Briefing comparison (see `CONTEXT.md`) as the route recommend endpoint
 * and segment recommend endpoints answer it, when asked with `compareGarage=true`.
 */

/** One setup of the comparison, timed on the Applied Ride. */
export interface BriefingSetup {
  frameId: number
  frameName: string
  /** Absent on a frame with built-in wheels. */
  wheelsetName?: string
  /** `Wheelset.key`; absent with built-in wheels. */
  wheelKey?: string
  /** Absent on a frame with no per-stage numbers. */
  upgradeStage?: number
  /** Unrounded, s. */
  finishTimeSec: number
  /** `supplied` is the Ride's Assigned bike, whether or not the rider owns it too. */
  frameSource: 'owned' | 'supplied' | 'unowned'
  wheelSource: 'owned' | 'built-in' | 'unowned'
}

/**
 * The gap cut into what closing it takes, counted in this order: the Garage
 * frame on better wheels, then upgraded, then the best frame. Each part is
 * timed on top of the one before, so they sum to `gapSec`.
 */
export interface BriefingSplit {
  /** In the order counted; only the parts that can differ. Signed and unrounded, s. */
  parts: { part: 'wheels' | 'upgrades' | 'frame', sec: number }[]
  /** The wheels the wheels part was measured with; absent without that part. */
  wheelsetName?: string
  /** The stage the upgrades part goes up to; absent without that part. */
  upgradeStage?: number
}

export type BriefingGarage
  = | {
    status: 'available'
    setup: BriefingSetup
    /** Garage time minus baseline in seconds. A negative gap signals inconsistent results. */
    gapSec: number
    /** `setup` and `best` are the same setup: show it once. */
    sameAsBest: boolean
    /** Absent when there is no gap to split, or a rider stalls in one of its timings. */
    split?: BriefingSplit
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

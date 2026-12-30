import type { SplitRow } from '../utils/setupGap'
import type { BikeCategory, ClassifiedBikeFrame, Wheelset } from './catalog'
import type { PhysicsRider, RouteGeometry } from './physics'
import type { Draft } from '../utils/physics/draft'
import type { WheelKind } from '../utils/physics/simulatedOrdering'

/**
 * What `/api/recommend/compare/:slug` answers: the Setup comparison of two
 * setups over one Target effort (see `CONTEXT.md`). B is always told
 * relative to A, so a negative gap means B is quicker.
 */

export type CompareSide = 'a' | 'b'

export type EquipmentSource = 'supplied' | 'owned' | 'unowned'

export interface CompareFrameOption {
  frameId: number
  frameName: string
  category: BikeCategory
  upgradeStage?: number
  fixedWheels: boolean
  source: EquipmentSource
}

export interface CompareWheelOption {
  key: string
  name: string
  crrClass: 'road' | 'gravel' | 'mountain'
  kind: WheelKind
  owned: boolean
}

export interface CompareOptions {
  frames: CompareFrameOption[]
  wheels: CompareWheelOption[]
  /** The Ranking's Directed search, which only matching pairings answer. */
  search?: string
  /** "My garage only" was asked for, but the Garage holds none of these, so all are offered. */
  garageFallback: { frames: boolean, wheels: boolean }
}

export interface CompareSetup {
  /** `frameId:wheelKey`, the wheel key empty for built-in wheels. */
  id: string
  frameId: number
  frameName: string
  wheelsetName?: string
  upgradeStage?: number
  frameSource: EquipmentSource
  wheelSource: 'owned' | 'unowned' | 'built-in'
  /** From the Start, s. */
  finishSec: number
  /** Over the Target effort alone, s. */
  targetSec: number
}

export interface CompareResult {
  status: 'ok'
  mode: 'suggested' | 'manual'
  options: CompareOptions
  a: CompareSetup
  b: CompareSetup
  targetGapSec: number
  finishGapSec: number
  /** How the gap builds up, stretch by stretch; the rows sum to `finishGapSec`. */
  rows: SplitRow[]
  /** The cumulative gap along the Ride, for the chart. */
  points: { atM: number, gapSec: number }[]
}

export interface CompareProblem {
  status: 'problem'
  problem: 'target-unavailable' | 'too-few' | 'invalid-setup' | 'not-timeable'
  options: CompareOptions
  /** The manual sides that cannot be used. */
  sides?: CompareSide[]
}

/** Everything the browser needs to time every eligible setup over the Target effort. */
export interface TargetSearch {
  geometry: RouteGeometry
  rider: PhysicsRider
  draft: Draft
  fromM: number
  toM: number
  frames: ClassifiedBikeFrame[]
  wheelsets: Wheelset[]
  search?: string
  /** The whole-Ride winner, `frameId:wheelKey`. */
  incumbent: string
}

/**
 * A suggested comparison asked for without `fastest`: time the search, then
 * ask again naming the quickest setup in `fastest`.
 */
export interface CompareSearch {
  status: 'search'
  options: CompareOptions
  search: TargetSearch
}

export type CompareResponse = CompareResult | CompareProblem | CompareSearch

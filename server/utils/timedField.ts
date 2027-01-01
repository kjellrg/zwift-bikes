import type { ComboScore } from '../../shared/types/catalog'
import type { ComboTiming } from '../../shared/types/recommendRide'
import { comboPhysicsKey, wheelKind } from '../../shared/utils/physics/simulatedOrdering'
import type { OrderableCombo, WheelKind } from '../../shared/utils/physics/simulatedOrdering'
import { RECOMMEND_MAX_LIMIT } from '../../shared/utils/recommendLimits'
import { capWheelsetsPerFrame, searchCombos } from '../../shared/utils/scoring'

/**
 * How far past the requested page the field is re-ordered by real simulated
 * time. The pool arrives ordered by `estimateFinishTimeSec`, which disagrees
 * with the simulator about more than a constant offset: the estimate applies
 * the route's average grade uniformly, charging a rider for climbing every
 * metre of a rolling loop without ever giving the descent back, so it
 * overweights bike mass. Measured against simulating everything, the true
 * first three pages were never deeper than rank 90 in the estimate's
 * ordering (worst case: Canopies and Coastlines filtered to road frames);
 * every other route/category tested sat between 27 and 51. 45 past the page
 * covers the first page everywhere tested with room to spare, and the margin
 * travels with the page as a rider pages deeper.
 *
 * Cost note: this margin is deliberately flat, and on very long routes it is
 * the dominant cost of a request - roughly 2.5s for a page of Zwift Gran
 * Fondo (97.5km) versus ~50ms on a 2km circuit, since simulation cost scales
 * with route duration. That's an accepted trade: the short routes people
 * actually ride most are cheap, and getting the order right matters more than
 * the tail latency of the longest route in the game.
 *
 * If that tail ever does need fixing, the lever is to key this on route
 * length rather than lowering it across the board. How deep the estimate has
 * to be searched does NOT track route length - it tracks how tightly packed
 * the field is. Gran Fondo's combos are 10-210s apart, so a margin of 18 was
 * measured to still be inversion-free there (~1.6s); Canopies' are fractions
 * of a second apart, and the same 18 put a 1.6s inversion back on page one.
 */
const SIMULATED_ORDER_MARGIN = 45

/**
 * The same idea as `SIMULATED_ORDER_MARGIN`, but for the fastest of every
 * setup - the "a bike outside your category is faster" line - which has to
 * identify exactly ONE combo rather than order a whole displayed page.
 *
 * Much smaller than the page margin, for two reasons. The estimate only
 * mis-orders badly across a mixed field (its uniform-average-grade
 * approximation misprices mass, which bites hardest when comparing bikes with
 * very different weights); the out-of-category pool is usually a single
 * category, so it arrives nearly correctly ordered. And nothing downstream
 * paginates it - a combo that loses the top spot is simply not mentioned.
 *
 * Measured over 14 routes spanning flat/rolling/mountainous and mixed
 * surfaces, windows of 46, 16, 6 and 3 all selected the identical combo, so
 * no divergence was observed anywhere near this value. 15 keeps a wide margin
 * over that while cutting the block's cost from roughly 85% of a request's
 * simulation budget to under a third of it - which matters because the route
 * pages are prerendered, so this is build time on ~150 pages.
 */
const FASTEST_OVERALL_ORDER_MARGIN = 15

/**
 * The same idea again, for Wheel alternatives - the list a result card opens
 * onto, showing the other wheels that fit that one frame.
 *
 * Small for the same reason `FASTEST_OVERALL_ORDER_MARGIN` is: the estimate's
 * headline weakness is mispricing MASS across a mixed field (it charges the
 * route's average grade uniformly and never gives the descent back), and this
 * pool is one frame paired with every wheel that fits it - the frame mass, the
 * frame's CdA and the whole route are identical down the list, so what is left
 * varying is a couple of hundred grams of wheel and its aero and Crr. That
 * arrives very nearly in the right order.
 *
 * It also has to stay small because this cost is paid interactively, on a
 * click, rather than at build time: 6 rows plus this margin is ~21 route
 * integrations, against the 54 a first page already costs.
 *
 * "Very nearly" is not "exactly". Until #261 the Wheel alternatives request
 * capped its pool to the page BEFORE ordering it, so this margin never took
 * effect and six wheels were all it ever simulated - and on Duchy Estate, ridden solo, that
 * left both of the frame's two fastest discs (true 3rd and 4th) off the list.
 */
const WHEEL_OPTIONS_ORDER_MARGIN = 15

/**
 * How many of a frame's wheels get their finish time confirmed by the
 * simulator before the frame's single row is drawn.
 *
 * On a one-row-per-frame page the wheel that represents a frame is chosen by
 * `capWheelsetsPerFrame`, which runs on the ESTIMATE's order - before anything
 * has been simulated. The estimate picks the frame's genuinely fastest wheel
 * only about seven times in ten. Measured over 112 frame x route x draft-mode
 * cases (Achterbahn, Tempus Fugit, Road to Sky and Greater London Flat, solo
 * and race, 14 road and TT frames each), the simulator's best wheel sat at
 * estimate rank 1 in 70.5% of them, rank 2 in 25.0%, rank 3 in 2.7% and rank 4
 * in 1.8% - never deeper, and the worst pick cost 1.69s over a 99-minute ride.
 *
 * That was survivable while a frame got three rows and the page sort could
 * promote the best of them. With one row it is not: the card names one wheel
 * while the wheel list it opens ranks another first, which is exactly how this
 * was found. 5 clears the measured worst case by one.
 *
 * The cost is bounded by the PAGE, not by how deep a rider has paged - at most
 * `limit x (depth - 1)` extra integrations, and none at all for a frame whose
 * wheels are fixed or whose candidates tie.
 */
const WHEEL_PICK_CONFIRM_DEPTH = 5

/**
 * How many wheels of each kind - disc and regular - are simulated to find
 * that kind's fastest on one frame. Measured over 54 rides (27 routes, solo
 * and race), the top two of each kind by the estimate held the simulator's
 * fastest in all 54, for 0 to 2 integrations beyond what a page already
 * spends (issue #261).
 */
const WHEEL_KIND_DEPTH = 2

/**
 * How far past the Close count's limit a row below the page may be and still
 * have its wheel confirmed before it is counted out: its wheel is only the
 * estimate's pick.
 *
 * This and `CLOSE_COUNT_TAIL` were measured 2027-01-01 against paging to the
 * end of 670 rankings (every route on the default filters; every segment on
 * those and on all categories with unverified and Halo equipment; 75 kg,
 * 175 cm, 225 W, sprints also at 600 W). Confirming nothing left 20 counts
 * given as exact that were short, by up to 5; half a second leaves 3, by 1 to 3
 * (Harrogate Circuit, 9 for 12), for 7% more simulations on a route. Two
 * seconds leaves none for 26% more, which a first page is not worth: a short
 * count is still true of the frames it counts.
 */
const CLOSE_COUNT_CONFIRM_SEC = 0.5

/**
 * How many rows at the end of the simulated window, in the estimate's order,
 * are looked at to tell whether frames past it may be within the limit too.
 * In the same measurement 9 and 22 left exact counts one or two short
 * (Breakaway Brae, unverified equipment) that 23 did not.
 */
const CLOSE_COUNT_TAIL = 23

type Setup = Pick<ComboScore, 'frame' | 'wheelset'>

/** One Ride under one draft. Setups with the same physics (`comboPhysicsKey`) share a time. */
export interface RideClock {
  /** From an earlier timing of the same physics, else simulated now. Throws `RouteSimulationStallError`. */
  timingOf: (setup: Setup) => ComboTiming
  /** Simulated now, whatever is already known. */
  retime: (setup: Setup) => ComboTiming
  isTimed: (setup: Setup) => boolean
  /** How many more setups may be simulated (Infinity without a limit). */
  readonly left: number
}

export function rideClock(time: (setup: Setup) => ComboTiming, limit = Infinity): RideClock {
  const timings = new Map<string, ComboTiming>()
  let spent = 0
  const retime = (setup: Setup) => {
    spent++
    const timing = time(setup)
    timings.set(comboPhysicsKey(setup), timing)
    return timing
  }
  return {
    timingOf: setup => timings.get(comboPhysicsKey(setup)) ?? retime(setup),
    retime,
    isTimed: setup => timings.has(comboPhysicsKey(setup)),
    get left() {
      return Math.max(0, limit - spent)
    }
  }
}

/**
 * What one row of a Timed field is: a frame on one of its `rowsPerFrame`
 * wheels; with a search, every matching setup, frame-name matches first;
 * `setups`, every distinct one (Wheel alternatives); `wheels`, one frame's
 * wheels.
 */
export type FieldShape = { rowsPerFrame?: number } | { search: string } | 'setups' | 'wheels'

export interface TimedRow {
  combo: ComboScore
  seconds: number
}

export interface TimedField {
  /** In finish order. Writes each row's time to its `finishTimeSec`. */
  rows: (offset: number, limit: number) => TimedRow[]
  /** Rows in the whole field. */
  readonly size: number
  /** Every row's setup, in finish order as far as `rows` has timed it. Runs nothing. */
  inOrder: () => readonly ComboScore[]
  /** The fastest setup, or nothing when none is quicker than `quickerThanSec`. */
  fastest: (quickerThanSec?: number) => TimedRow | undefined
  /** A part of the field, on the same clock. */
  only: (keep: (combo: ComboScore) => boolean, shape?: FieldShape) => TimedField
  /**
   * How many frames finish within `withinSec` of `ofSec`, over the first page:
   * `rows(0, …)` comes first. Moves no row and changes no time.
   */
  framesWithin: (withinSec: number, ofSec: number) => { frames: number, more: boolean }
}

// The estimate, until `rows` writes a row's simulated time over it.
const valueOf = (combo: ComboScore) => combo.finishTimeSec!

/**
 * All the setups considered for one Ride, in finish order. `combos` arrive
 * ordered by the estimate, each carrying it as `finishTimeSec`.
 */
export function timedField(clock: RideClock, combos: ComboScore[], shape: FieldShape): TimedField {
  const search = typeof shape === 'object' && 'search' in shape ? shape.search : undefined
  const rowsPerFrame = typeof shape === 'object' && 'rowsPerFrame' in shape ? shape.rowsPerFrame : undefined
  const simulate = (combo: ComboScore) => clock.retime(combo).finishSec

  // `capWheelsetsPerFrame` must never run before `search` gets to look at the
  // full pool - see its doc comment. For `setups` the cap is the simulated
  // window - never the page, which would leave the window nothing past the
  // page to find (#261) - and still collapses colourways of one wheel.
  const listed = (depth: number) => search !== undefined
    ? searchCombos(combos, search)
    : capWheelsetsPerFrame(combos, valueOf, typeof shape === 'string' ? depth : rowsPerFrame)

  // What the last `rows` call left behind.
  let read: {
    order: ComboScore[]
    simulatedSec: Map<ComboScore, number>
    page: TimedRow[]
    below: ComboScore[]
    tail: ComboScore[]
    depth: number
  } | undefined

  function rows(offset: number, limit: number): TimedRow[] {
    const depth = offset + limit + (typeof shape === 'string' ? WHEEL_OPTIONS_ORDER_MARGIN : SIMULATED_ORDER_MARGIN)
    const pool = listed(depth)
    // Read before the window is re-ordered - see `CLOSE_COUNT_TAIL`.
    const tail = pool.slice(Math.max(0, depth - CLOSE_COUNT_TAIL), depth)
    const { ordered, simulatedSec } = orderBySimulatedTime(pool, depth, simulate)
    const page = ordered.slice(offset, offset + limit)

    // Wheel alternatives always include the frame's fastest disc and fastest
    // regular wheels (see `CONTEXT.md`), found the way the Wheel close call
    // finds them, so any wheel that sentence names is on the row it opens. A
    // kind missing from the first page takes the place of the slowest row that
    // is not itself a kind's fastest; the fastest row - the one the Equipment
    // drawer draws its curve for - is never the one given up.
    if (typeof shape === 'string' && offset === 0 && page.length > 1) {
      const fastestOfKind = [...fastestWheelOfEachKind(combos, page[0]!.frame.id,
        combo => simulatedSec.get(combo) ?? simulate(combo)).values()]
      const isKindFastest = (combo: ComboScore) => fastestOfKind.some(fastest => fastest.combo === combo)
      for (const { combo, seconds } of fastestOfKind) {
        if (page.includes(combo)) continue
        const replaceable = page.findLastIndex(row => !isKindFastest(row))
        if (replaceable < 1) continue
        simulatedSec.set(combo, seconds)
        page[replaceable] = combo
      }
    }

    for (const combo of page) combo.finishTimeSec = simulatedSec.get(combo)!

    // The wheel representing a frame on a one-row-per-frame page was chosen by
    // the cap from the ESTIMATE's order (see `WHEEL_PICK_CONFIRM_DEPTH`).
    // Confined to one row per frame because that is the only shape where a
    // frame HAS a single representative - at a wider cap the swap could
    // collide with a sibling row. A search lists individual wheel matches, so
    // swapping a row's wheel could replace the very match that was typed.
    if (rowsPerFrame === 1) {
      const picks = confirmWheelPicks(page, combos, valueOf, candidate => simulatedSec.get(candidate) ?? simulate(candidate))
      for (const [index, pick] of picks.entries()) {
        pick.combo.finishTimeSec = pick.seconds
        page[index] = pick.combo
      }
    }

    page.sort((a, b) => a.finishTimeSec! - b.finishTimeSec!)
    const timed = page.map(combo => ({ combo, seconds: combo.finishTimeSec! }))
    read = { order: ordered, simulatedSec, page: timed, below: ordered.slice(offset + limit, depth), tail, depth }
    return timed
  }

  function fastestOfPool(): TimedRow | undefined {
    if (shape === 'wheels') {
      if (!combos.length) return undefined
      return [...fastestWheelOfEachKind(combos, combos[0]!.frame.id, combo => clock.timingOf(combo).finishSec).values()]
        .reduce<TimedRow | undefined>((best, row) => (!best || row.seconds < best.seconds ? row : best), undefined)
    }
    if (shape === 'setups' || search !== undefined) {
      // A searched Ranking keeps every match, so its rank 1 is found without the one-wheel-per-frame cap.
      const { ordered, simulatedSec } = search === undefined
        ? orderBySimulatedTime(combos, 1 + FASTEST_OVERALL_ORDER_MARGIN, simulate)
        : orderBySimulatedTime(searchCombos(combos, search), RECOMMEND_MAX_LIMIT + SIMULATED_ORDER_MARGIN, simulate)
      return ordered[0] && { combo: ordered[0], seconds: simulatedSec.get(ordered[0])! }
    }
    if (!combos.length) return undefined
    // Found the way the Ranking finds its rank 1 with one row per frame - same
    // window, same wheel confirmation - so the two agree, and every
    // integration they share is run once.
    const time = (combo: ComboScore) => clock.timingOf(combo).finishSec
    const { ordered, simulatedSec } = orderBySimulatedTime(
      capWheelsetsPerFrame(combos, valueOf, 1),
      RECOMMEND_MAX_LIMIT + SIMULATED_ORDER_MARGIN,
      time
    )
    const page = ordered.slice(0, RECOMMEND_MAX_LIMIT)
    return confirmWheelPicks(page, combos, combo => simulatedSec.get(combo)!, candidate => simulatedSec.get(candidate) ?? time(candidate))
      .reduce((best, pick) => (pick.seconds < best.seconds ? pick : best))
  }

  function framesWithin(withinSec: number, ofSec: number) {
    if (!read) throw new Error('framesWithin needs the first page: call rows(0, …) before it')
    const { order, simulatedSec, page, below, tail, depth } = read
    // Rounded to hundredths as a row's gap is, so a row reading +2.00 s is in.
    const isWithin = (seconds: number, limitSec = withinSec) =>
      Math.round((seconds - ofSec) * 100) <= limitSec * 100
    const justOutside = below.filter(combo => !isWithin(simulatedSec.get(combo)!)
      && isWithin(simulatedSec.get(combo)!, withinSec + CLOSE_COUNT_CONFIRM_SEC))
    const confirmed = confirmWheelPicks(justOutside, combos, combo => simulatedSec.get(combo)!,
      candidate => simulatedSec.get(candidate) ?? simulate(candidate))
    const timed = [
      ...page,
      ...below.filter(combo => !justOutside.includes(combo)).map(combo => ({ combo, seconds: simulatedSec.get(combo)! })),
      ...confirmed
    ]
    // One row is one frame here, whichever wheels it was confirmed on.
    const within = new Set(timed.filter(row => isWithin(row.seconds)).map(row => row.combo.frame.id))
    return { frames: within.size, more: order.length > depth && tail.some(combo => within.has(combo.frame.id)) }
  }

  return {
    rows,
    get size() {
      return (read?.order ?? listed(Infinity)).length
    },
    inOrder: () => read?.order ?? listed(Infinity),
    fastest(quickerThanSec) {
      const best = fastestOfPool()
      return best && (quickerThanSec === undefined || best.seconds < quickerThanSec) ? best : undefined
    },
    only: (keep, partShape = shape) => timedField(clock, combos.filter(keep), partShape),
    framesWithin
  }
}

/**
 * Re-orders the head of `combos` by real simulated finish time, returning the
 * new ordering along with every time it computed so the same combo is not
 * simulated twice.
 *
 * Why a window rather than the whole pool: the endpoints display simulated
 * times but paginate a pool of ~11k candidates, and simulating all of them
 * costs seconds. Ordering the pool by the cheap estimate while displaying
 * simulated times is what let a combo the simulator ranks 2nd sit on page
 * two, showing up under "Show more matches" faster than bikes above it.
 *
 * Fitting a cheap surrogate to the simulator was tried first and is not good
 * enough: within a single bike category the whole field can be ~3s apart, and
 * no fit over CdA/mass resolves that. Only real simulations do, so the window
 * is simulated for real - and the combos on the page are in it, so the page
 * costs nothing extra.
 *
 * Combos past the window keep their incoming order. They are far enough down
 * that no rider reaches them before the margin has moved with the page.
 */
function orderBySimulatedTime<T extends OrderableCombo>(
  combos: T[],
  windowSize: number,
  simulateSeconds: (combo: T) => number
): { ordered: T[], simulatedSec: Map<T, number> } {
  // Physically identical candidates (cosmetic re-skins, colourways, and any
  // frame whose wheels are fixed) simulate to the same time, so one run
  // covers all of them.
  const byPhysics = new Map<string, number>()
  const simulatedSec = new Map<T, number>()

  const head = combos.slice(0, Math.max(0, windowSize))
  for (const combo of head) {
    const physicsKey = comboPhysicsKey(combo)
    let seconds = byPhysics.get(physicsKey)
    if (seconds === undefined) {
      seconds = simulateSeconds(combo)
      byPhysics.set(physicsKey, seconds)
    }
    simulatedSec.set(combo, seconds)
  }

  head.sort((a, b) => simulatedSec.get(a)! - simulatedSec.get(b)!)
  return { ordered: [...head, ...combos.slice(head.length)], simulatedSec }
}

/**
 * The fastest disc and the fastest regular wheels on one frame: the first
 * `WHEEL_KIND_DEPTH` distinct-value candidates of each kind in `pool` are
 * timed and the quickest of each kind wins. A kind the frame cannot take - a
 * fixed-wheel frame takes neither - is simply absent.
 */
function fastestWheelOfEachKind(
  pool: ComboScore[],
  frameId: number,
  time: (combo: ComboScore) => number
): Map<WheelKind, TimedRow> {
  const candidates = new Map<WheelKind, ComboScore[]>()
  for (const combo of pool) {
    if (combo.frame.id !== frameId || !combo.wheelset) continue
    const kind = wheelKind(combo.wheelset)
    const listed = candidates.get(kind) ?? []
    if (listed.length >= WHEEL_KIND_DEPTH) continue
    if (listed.some(other => valueOf(other) === valueOf(combo))) continue
    listed.push(combo)
    candidates.set(kind, listed)
  }

  const fastest = new Map<WheelKind, TimedRow>()
  for (const [kind, combos] of candidates) {
    for (const combo of combos) {
      const seconds = time(combo)
      const best = fastest.get(kind)
      if (!best || seconds < best.seconds) fastest.set(kind, { combo, seconds })
    }
  }
  return fastest
}

/**
 * Which wheel should represent each frame on a one-row-per-frame page, decided
 * by the simulator. For every row of `page`, the frame's first
 * `WHEEL_PICK_CONFIRM_DEPTH` distinct-value candidates in `pool` are timed and
 * the quickest wins. Candidates that tie collapse the same way
 * `capWheelsetsPerFrame` collapses them - a tied wheel is the same answer
 * under another name.
 */
function confirmWheelPicks(
  page: ComboScore[],
  pool: ComboScore[],
  currentSec: (row: ComboScore) => number,
  time: (combo: ComboScore) => number
): TimedRow[] {
  const pageFrameIds = new Set(page.map(row => row.frame.id))
  const candidatesByFrame = new Map<number, ComboScore[]>()
  for (const candidate of pool) {
    if (!pageFrameIds.has(candidate.frame.id)) continue
    const listed = candidatesByFrame.get(candidate.frame.id) ?? []
    if (listed.length >= WHEEL_PICK_CONFIRM_DEPTH) continue
    if (listed.some(other => valueOf(other) === valueOf(candidate))) continue
    listed.push(candidate)
    candidatesByFrame.set(candidate.frame.id, listed)
  }

  return page.map((row) => {
    let best = row
    let seconds = currentSec(row)
    for (const candidate of candidatesByFrame.get(row.frame.id) ?? []) {
      if (candidate.wheelset?.key === row.wheelset?.key) continue
      const candidateSec = time(candidate)
      if (candidateSec >= seconds) continue
      best = candidate
      seconds = candidateSec
    }
    return { combo: best, seconds }
  })
}

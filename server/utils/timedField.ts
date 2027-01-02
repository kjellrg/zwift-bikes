import type { ComboScore } from '../../shared/types/catalog'
import type { ComboTiming } from '../../shared/types/recommendRide'
import { equipmentPhysics, RouteSimulationStallError } from '../../shared/utils/physics'
import { matchesSearch, MAX_WHEELSETS_PER_FRAME } from '../../shared/utils/scoring'
import { fitSurface, spreadPoints, type FitPoint } from './timedFieldFit'

/**
 * The Timed field (see `CONTEXT.md`): all the setups considered for one Ride,
 * in finish order. Simulating all of them costs seconds, so a few spread over
 * the field are simulated, a curve is fitted through them, and only the setups
 * that curve says can reach what was asked for are simulated after that. Every
 * time given out is a simulated one; a prediction only orders.
 */

/** Rows in one canonical page - see `pageEntries`. */
const PAGE = 9
/** Setups simulated to fit one rolling-resistance group. */
const SEEDS = 9
/** A group with no more distinct setups than this is simply simulated. */
const SIMULATE_WHOLE_GROUP = SEEDS + 2
/**
 * How far from a boundary, as a share of the time there, a prediction may be
 * and still have to be settled by simulating.
 */
const FRAME_MARGIN = 0.0005
/** The same between the wheels of one frame: which of them to simulate. */
const WHEEL_MARGIN = 0.001
/** The same for a setup that may be the fastest of a part of the field. */
const FASTEST_MARGIN = 0.001
/** The same for a frame that may or may not be within a count's reach. */
const COUNT_MARGIN = 0.001
/** At most this many wheels past the n asked for are simulated on a frame. */
const EXTRA_WHEELS = 3
/**
 * How many of an entry's wheels are simulated to put it on one side of a
 * boundary past the first block of two pages: fewer than its rows check, to
 * hold down what a deep page costs. It can still cost more than the first
 * page, but does not grow with the offset. The first block, which decides the
 * first page, checks them all, and so do the rows of any page shown.
 */
const LATER_SPLIT_WHEELS = 2

type Setup = Pick<ComboScore, 'frame' | 'wheelset'>

export interface RideClock {
  /** From an earlier timing of the same physics, else simulated now. Throws RouteSimulationStallError. */
  timingOf(setup: Setup): ComboTiming
  /** How many more setups may be simulated (Infinity without a limit). */
  readonly left: number
  /** This clock and its timings, without the limit: for what is asked for separately. */
  unlimited(): RideClock
}

/** One distinct physics, and what the clock has learnt about it. */
interface Slot extends FitPoint {
  crr: string
  timing?: ComboTiming
  stall?: RouteSimulationStallError
}

/**
 * A slot for a setup's physics - what `comboPhysicsKey` names, without
 * building a string for each of a pool's thousands.
 */
type SlotOf = (setup: Setup) => Slot

const slotsByClock = new WeakMap<RideClock, SlotOf>()

function slots(): SlotOf {
  const byCda = new Map<number, Map<number, Slot[]>>()
  return ({ frame, wheelset }) => {
    const { cdaM2, bikeMassKg, crrDelta } = equipmentPhysics(frame, wheelset)
    const crrClass = wheelset?.crrClass ?? 'road'
    const crr = crrDelta ? `${crrClass}|${crrDelta}` : crrClass
    let byMass = byCda.get(cdaM2)
    if (!byMass) byCda.set(cdaM2, byMass = new Map())
    let same = byMass.get(bikeMassKg)
    if (!same) byMass.set(bikeMassKg, same = [])
    let slot = same.find(other => other.crr === crr)
    if (!slot) same.push(slot = { cdaM2, massKg: bikeMassKg, crr, timing: undefined, stall: undefined })
    return slot
  }
}

/**
 * Times setups on one Ride under one draft, each distinct physics once. The
 * Timed field never takes it past `limit`; a caller timing setups itself
 * looks at `left` first.
 */
export function rideClock(time: (setup: Setup) => ComboTiming, limit = Infinity): RideClock {
  return clockOver(time, slots(), limit)
}

function clockOver(time: (setup: Setup) => ComboTiming, slotOf: SlotOf, limit: number): RideClock {
  let used = 0
  const clock: RideClock = {
    timingOf(setup) {
      const slot = slotOf(setup)
      if (!slot.timing && !slot.stall) {
        used++
        try {
          slot.timing = time(setup)
        } catch (error) {
          if (!(error instanceof RouteSimulationStallError)) throw error
          slot.stall = error
        }
      }
      if (!slot.timing) throw slot.stall!
      return slot.timing
    },
    get left() {
      return Math.max(0, limit - used)
    },
    unlimited: () => clockOver(time, slotOf, Infinity)
  }
  slotsByClock.set(clock, slotOf)
  return clock
}

export interface TimedRow {
  combo: ComboScore
  seconds: number
}

export type FieldShape
  /** One row per frame and wheels: each frame's n fastest wheels. */
  = { rowsPerFrame: number }
    /** Every match of a Directed search: matches on the frame's name first, then on the wheels'. */
    | { search: string }
    /** Every distinct setup - one frame's Wheel alternatives. */
    | { everySetup: true }

export interface TimedField {
  /** Rows `offset` to `offset + limit` in finish order. */
  rows(offset: number, limit: number): TimedRow[]
  /** The number of rows in the whole field. */
  readonly size: number
  /** The fastest setup; with `quickerThanSec`, only one that beats it. */
  fastest(quickerThanSec?: number): TimedRow | undefined
  /** A part of the field, timed on the same clock and predicted by the same fit. */
  only(keep: (combo: ComboScore) => boolean, shape?: FieldShape): TimedField
  /**
   * How many frames finish no more than `withinSec` behind `ofSec`; `more`
   * when the clock ran out before every frame near that edge was settled.
   */
  framesWithin(withinSec: number, ofSec: number): { frames: number, more: boolean }
}

/** One distinct physics in this pool: every setup that has it finishes in the same time. */
interface Point {
  slot: Slot
  /** The first setup seen with it. */
  setup: ComboScore
  predicted: number
  /** Cannot finish, as far as the fit found. */
  leftOut: boolean
}

interface Candidate {
  combo: ComboScore
  point: Point
  /** Incoming order, which settles ties. */
  index: number
}

/** One row of the field: the `rank`-th fastest of its candidates. */
interface Entry {
  /** In predicted order. */
  candidates: Candidate[]
  rank: number
  predicted: number
  index: number
}

const byPrediction = (a: { predicted: number, index: number }, b: { predicted: number, index: number }) =>
  a.predicted - b.predicted || a.index - b.index
const byCandidatePrediction = (a: Candidate, b: Candidate) =>
  a.point.predicted - b.point.predicted || a.index - b.index

/** The pool once: its physics, and the fit every part of the field shares. */
function fieldModel(clock: RideClock, combos: readonly ComboScore[]) {
  const slotOf = slotsByClock.get(clock)!
  const points = new Map<Slot, Point>()
  const candidates: Candidate[] = combos.map((combo, index) => {
    const slot = slotOf(combo)
    let point = points.get(slot)
    if (!point) points.set(slot, point = { slot, setup: combo, predicted: 0, leftOut: false })
    return { combo, point, index }
  })

  const secondsOf = (point: Point): number | undefined => point.slot.timing?.finishSec

  let stall: RouteSimulationStallError | undefined
  /** The setup's time, simulated if need be while more than `reserve` are left. */
  function time(point: Point, reserve: number): number | undefined {
    if (!point.slot.timing && !point.slot.stall && clock.left <= reserve) return undefined
    try {
      return clock.timingOf(point.setup).finishSec
    } catch (error) {
      if (!(error instanceof RouteSimulationStallError)) throw error
      stall = error
      return undefined
    }
  }
  const stalled = (point: Point) => point.slot.stall !== undefined

  const heavier = (a: Point, b: Point) => (b.slot.massKg > a.slot.massKg ? b : a)

  /**
   * A stall is the rider losing the grade to weight: if the group's heaviest
   * setup finishes, all are taken to, and if not, the heaviest that does is
   * searched for and every heavier one is left out. The heaviest that
   * finishes is first in what is returned.
   */
  function finishers(group: Point[], reserve: number): Point[] {
    let heaviest = group.reduce(heavier)
    time(heaviest, reserve)
    let kept = group
    if (stalled(heaviest)) {
      const byMass = [...group].sort((a, b) => a.slot.massKg - b.slot.massKg)
      let low = -1
      let high = byMass.length - 1
      while (high - low > 1) {
        const middle = (low + high) >> 1
        time(byMass[middle]!, reserve)
        if (stalled(byMass[middle]!)) high = middle
        else low = middle
      }
      const limitKg = low < 0 ? -Infinity : byMass[low]!.slot.massKg
      kept = byMass.filter(point => point.slot.massKg <= limitKg && !stalled(point))
      if (!kept.length) return kept
      heaviest = kept.reduce(heavier)
    }
    return [heaviest, ...kept.filter(point => point !== heaviest)]
  }

  let fitted = false
  /** The clock had too little left to simulate every seed. */
  let starved = false
  /** `reserve` is what the caller's own rows will need from the clock. */
  function fit(reserve: number): void {
    if (fitted) return
    const groups = new Map<string, Point[]>()
    for (const point of points.values()) {
      const group = groups.get(point.slot.crr)
      if (group) group.push(point)
      else groups.set(point.slot.crr, [point])
    }
    // The largest first: its fit stands in for a group the clock had nothing left for.
    let fallback: ((point: FitPoint) => number) | undefined
    let finishing = 0
    for (const group of [...groups.values()].sort((a, b) => b.length - a.length)) {
      const whole = group.length <= SIMULATE_WHOLE_GROUP
      const kept = whole ? group : finishers(group, reserve)
      const seeds = whole || !kept.length
        ? kept
        : spreadPoints(kept.map(point => point.slot), kept[0]!.slot, SEEDS).map(slot => points.get(slot)!)
      const samples: { point: FitPoint, value: number }[] = []
      for (const seed of seeds) {
        const value = time(seed, reserve)
        if (value !== undefined) samples.push({ point: seed.slot, value })
        else if (!stalled(seed)) starved = true
      }
      const surface = samples.length ? fitSurface(samples) : fallback
      fallback ??= surface
      for (const point of group) point.leftOut = true
      for (const point of kept) {
        if (stalled(point)) continue
        point.leftOut = false
        point.predicted = (whole ? secondsOf(point) : undefined) ?? surface?.(point.slot) ?? 0
        finishing++
      }
    }
    if (!finishing && stall) throw stall
    fitted = true
  }

  return { candidates, fit, time, secondsOf, stalled, isStarved: () => starved, stallError: () => stall }
}

type Model = ReturnType<typeof fieldModel>

/** Each frame's `count` best-predicted distinct setups, in predicted order. */
function bestWheelsByFrame(candidates: readonly Candidate[], count: number): Candidate[][] {
  const frames = new Map<number, Candidate[]>()
  for (const candidate of candidates) {
    const id = candidate.combo.frame.id
    let best = frames.get(id)
    if (!best) frames.set(id, best = [])
    const { point } = candidate
    if (best.length === count && byCandidatePrediction(candidate, best[count - 1]!) >= 0) continue
    if (best.some(other => other.point === point)) continue
    let at = best.length
    while (at && byCandidatePrediction(candidate, best[at - 1]!) < 0) at--
    best.splice(at, 0, candidate)
    if (best.length > count) best.pop()
  }
  return [...frames.values()]
}

/**
 * The wheels of one frame worth simulating to know its `n` fastest: those
 * predicted no more than the margin behind the n-th best. It depends on
 * predictions alone, so every page resolves a frame the same way.
 */
function worthTiming(wheels: Candidate[], n: number): Candidate[] {
  const nth = wheels[Math.min(n, wheels.length) - 1]!.point.predicted
  const edge = nth + WHEEL_MARGIN * nth
  let count = Math.min(n, wheels.length)
  while (count < Math.min(n + EXTRA_WHEELS, wheels.length) && wheels[count]!.point.predicted <= edge) count++
  return wheels.slice(0, count)
}

const single = (candidate: Candidate): Entry =>
  ({ candidates: [candidate], rank: 0, predicted: candidate.point.predicted, index: candidate.index })

/** One entry for each of a frame's distinct setups. */
function distinctOnFrame(candidates: readonly Candidate[]): Entry[] {
  const seen = new Map<number, Set<Point>>()
  const entries: Entry[] = []
  for (const candidate of candidates) {
    let onFrame = seen.get(candidate.combo.frame.id)
    if (!onFrame) seen.set(candidate.combo.frame.id, onFrame = new Set())
    if (onFrame.has(candidate.point)) continue
    onFrame.add(candidate.point)
    entries.push(single(candidate))
  }
  return entries
}

/** The field's rows in predicted order, as the sequences that follow one another. */
function sequencesOf(candidates: readonly Candidate[], shape: FieldShape, wheels: () => Candidate[][]): Entry[][] {
  if ('rowsPerFrame' in shape) {
    const n = shape.rowsPerFrame
    const entries: Entry[] = []
    for (const onFrame of wheels()) {
      // The r-th row of a shared entry needs r simulations, so past the
      // default cap a page would run out of them: each setup is its own
      // entry, and the cap goes by prediction.
      if (n > MAX_WHEELSETS_PER_FRAME) {
        entries.push(...onFrame.slice(0, n).map(single))
        continue
      }
      const worth = worthTiming(onFrame, n)
      for (let rank = 0; rank < Math.min(n, onFrame.length); rank++) {
        const { point, index } = onFrame[rank]!
        entries.push({ candidates: worth, rank, predicted: point.predicted, index })
      }
    }
    return [entries.sort(byPrediction)]
  }
  if ('search' in shape) {
    const byName: Entry[] = []
    const byWheels: Entry[] = []
    for (const candidate of candidates) {
      const { frame, wheelset } = candidate.combo
      if (matchesSearch(shape.search, frame.name)) byName.push(single(candidate))
      else if (matchesSearch(shape.search, frame.name, wheelset?.name)) byWheels.push(single(candidate))
    }
    return [byName.sort(byPrediction), byWheels.sort(byPrediction)]
  }
  return [distinctOnFrame(candidates).sort(byPrediction)]
}

function fieldOf(model: Model, candidates: Candidate[], shape: FieldShape): TimedField {
  const { time, secondsOf, stalled } = model
  let built: Entry[][] | undefined
  let finishing: Candidate[] | undefined
  let byFrame: Candidate[][] | undefined

  /** The setups that can finish. */
  function able(): Candidate[] {
    model.fit(0)
    finishing ??= candidates.filter(candidate => !candidate.point.leftOut)
    // A part nothing of which can finish is the same answer as a whole field of it.
    const stall = model.stallError()
    if (stall && candidates.length && !finishing.length) throw stall
    return finishing
  }
  /** Enough of each frame's wheels for its rows, and for its best. */
  function wheels(): Candidate[][] {
    const rowsPerFrame = 'rowsPerFrame' in shape ? shape.rowsPerFrame : 1
    return byFrame ??= bestWheelsByFrame(able(), rowsPerFrame + EXTRA_WHEELS)
  }
  function sequences(reserve = 0): Entry[][] {
    model.fit(reserve)
    return built ??= sequencesOf(able(), shape, wheels)
  }
  /** The setups the field's rows are made of. */
  function setups(): Candidate[] {
    return 'search' in shape ? sequences().flat().map(entry => entry.candidates[0]!) : able()
  }

  /** An entry's candidates that have a time, fastest first, after simulating what is allowed. */
  function timed(entry: Entry, reserve: number): { candidate: Candidate, seconds: number }[] {
    const rows: { candidate: Candidate, seconds: number }[] = []
    for (const candidate of entry.candidates) {
      const seconds = time(candidate.point, reserve)
      if (seconds !== undefined) rows.push({ candidate, seconds })
    }
    return rows.sort((a, b) => a.seconds - b.seconds || a.candidate.index - b.candidate.index)
  }

  /**
   * What an entry is compared by: its time on the first `depth` of its
   * candidates, or its prediction where the limit leaves that unknown. It must
   * not use any other timing the clock happens to hold, or two pages could
   * compare the same entry differently. One that cannot finish goes last.
   */
  function standing(entry: Entry, depth: number, reserve: number): number {
    const seconds: number[] = []
    for (const { point } of entry.candidates.slice(0, Math.max(depth, entry.rank + 1))) {
      const value = time(point, reserve)
      if (value !== undefined) seconds.push(value)
      else if (!stalled(point)) return entry.predicted
    }
    return seconds.sort((a, b) => a - b)[entry.rank] ?? Infinity
  }

  /**
   * The `size` fastest of a block and the rest, simulating only the entries
   * predicted near the boundary between them; the others keep their side.
   */
  function split(block: Entry[], size: number, depth: number, reserve: number): [Entry[], Entry[]] {
    block.sort(byPrediction)
    if (block.length <= size) return [block, []]
    const boundary = (block[size - 1]!.predicted + block[size]!.predicted) / 2
    const margin = FRAME_MARGIN * boundary
    const contested = (entry: Entry) => Math.abs(entry.predicted - boundary) <= margin
    const low = block.slice(0, size)
    const high = block.slice(size)
    const places = low.filter(contested).length
    if (!places) return [low, high]
    const compared = block.filter(contested)
      .map(entry => ({ entry, seconds: standing(entry, depth, reserve) }))
      .sort((a, b) => a.seconds - b.seconds || byPrediction(a.entry, b.entry))
      .map(({ entry }) => entry)
    return [
      [...low.filter(entry => !contested(entry)), ...compared.slice(0, places)],
      [...high.filter(entry => !contested(entry)), ...compared.slice(places)]
    ]
  }

  /**
   * The entries of one canonical page. The order must be one any page can work
   * out on its own without simulating the whole field, and must list every
   * entry once however wrong the prediction is. So it is a fixed permutation
   * of the predicted order: sort blocks of two pages by time, then sort blocks
   * of two pages again, shifted by one. Both sorts are only ever needed as a
   * split at the middle.
   */
  function pageEntries(sequence: Entry[], page: number, reserve: number): Entry[] {
    const half = (block: number) => split(sequence.slice(block * 2 * PAGE, (block + 1) * 2 * PAGE), PAGE,
      block ? LATER_SPLIT_WHEELS : Infinity, reserve)
    if (page === 0) return half(0)[0]
    const block = Math.floor((page - 1) / 2)
    const joined = [...half(block)[1], ...half(block + 1)[0]]
    return split(joined, PAGE, LATER_SPLIT_WHEELS, reserve)[(page - 1) % 2]!
  }

  function rows(offset: number, limit: number): TimedRow[] {
    const all = sequences(limit)
    // The canonical pages that hold any of the rows asked for.
    const wanted: { entries: Entry[], from: number, to: number }[] = []
    let start = 0
    for (const sequence of all) {
      const from = Math.max(0, offset - start)
      const to = Math.min(sequence.length, offset + limit - start)
      for (let page = Math.floor(from / PAGE); page * PAGE < to; page++) {
        wanted.push({
          entries: pageEntries(sequence, page, limit),
          from: Math.max(0, from - page * PAGE),
          to: Math.min(PAGE, to - page * PAGE)
        })
      }
      start += sequence.length
    }
    // The rows come first: every one of them has a time before any of them
    // has the rest of its wheels checked.
    const entries = wanted.flatMap(page => page.entries)
    for (const entry of entries) {
      let have = 0
      for (const candidate of entry.candidates) {
        if (have > entry.rank) break
        if (time(candidate.point, 0) !== undefined) have++
      }
    }
    for (const entry of entries) timed(entry, 0)

    return wanted.flatMap(({ entries, from, to }) => entries
      .map((entry) => {
        const row = timed(entry, 0)[entry.rank]
        return { entry, row, seconds: row?.seconds ?? Infinity }
      })
      .sort((a, b) => a.seconds - b.seconds || byPrediction(a.entry, b.entry))
      .slice(from, to)
      .flatMap(({ row }) => row ? [{ combo: row.candidate.combo, seconds: row.seconds }] : []))
  }

  function fastest(quickerThanSec = Infinity): TimedRow | undefined {
    let best: TimedRow | undefined
    const toBeat = () => best?.seconds ?? quickerThanSec
    const take = (candidate: Candidate, seconds: number | undefined) => {
      if (seconds !== undefined && seconds < toBeat()) best = { combo: candidate.combo, seconds }
    }
    const all = setups()
    for (const candidate of all) take(candidate, secondsOf(candidate.point))
    const canBeat = ({ point }: Candidate) => point.predicted - FASTEST_MARGIN * point.predicted < toBeat()
    for (const candidate of all.filter(canBeat).sort(byCandidatePrediction)) {
      if (!canBeat(candidate)) break
      take(candidate, time(candidate.point, 0))
    }
    return best
  }

  /** How far the prediction is off among the fastest setups that have a time. */
  function errorAtFront(all: Candidate[]): number {
    const timedPoints = new Set<Point>()
    for (const { point } of all) if (secondsOf(point) !== undefined) timedPoints.add(point)
    const errors = [...timedPoints]
      .sort((a, b) => a.predicted - b.predicted)
      .slice(0, PAGE)
      .map(point => secondsOf(point)! - point.predicted)
      .sort((a, b) => a - b)
    return errors[errors.length >> 1] ?? 0
  }

  function framesWithin(withinSec: number, ofSec: number): { frames: number, more: boolean } {
    const all = setups()
    const correction = errorAtFront(all)
    const edge = ofSec + withinSec
    const margin = COUNT_MARGIN * edge
    // Rounded to hundredths as a row's gap is, so a row reading +2.00 s is in.
    const isWithin = (seconds: number | undefined) =>
      seconds !== undefined && Math.round((seconds - ofSec) * 100) <= Math.round(withinSec * 100)
    // Frames a timing already puts inside, whichever wheels it was.
    const inside = new Set<number>()
    for (const { combo, point } of all) if (isWithin(secondsOf(point))) inside.add(combo.frame.id)
    // Predictions from a fit the limit cut short cannot be counted on.
    let more = model.isStarved()
    const byBest = [...('search' in shape ? bestWheelsByFrame(all, 1 + EXTRA_WHEELS) : wheels())]
      .sort((a, b) => byCandidatePrediction(a[0]!, b[0]!))
    let frames = 0
    for (const onFrame of byBest) {
      const { id } = onFrame[0]!.combo.frame
      const predicted = onFrame[0]!.point.predicted + correction
      if (inside.has(id) || predicted < edge - margin) {
        frames++
      } else if (predicted <= edge + margin) {
        for (const { point } of worthTiming(onFrame, 1)) {
          const seconds = time(point, 0)
          if (seconds === undefined && !stalled(point)) more = true
          if (!isWithin(seconds)) continue
          frames++
          break
        }
      }
    }
    return { frames, more }
  }

  return {
    rows,
    get size() {
      return sequences().reduce((sum, sequence) => sum + sequence.length, 0)
    },
    fastest,
    only: (keep, part = shape) => fieldOf(model, candidates.filter(candidate => keep(candidate.combo)), part),
    framesWithin
  }
}

/**
 * The setups of one Ride's pool, in finish order. Setups that tie keep the
 * order they came in. Nothing is simulated until something is asked for.
 */
export function timedField(clock: RideClock, combos: readonly ComboScore[], shape: FieldShape): TimedField {
  const model = fieldModel(clock, combos)
  return fieldOf(model, model.candidates, shape)
}

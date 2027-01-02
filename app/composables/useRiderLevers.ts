import { ref } from 'vue'
import { clampTttClimbWkg, TTT_MAX_CLIMB_WKG, TTT_MAX_RIDERS, TTT_MIN_CLIMB_WKG, TTT_MIN_RIDERS } from '#shared/utils/physics/draft'
import { HEIGHT_CM_RANGE, POWER_W_RANGE, SPRINT_POWER_W_RANGE, WEIGHT_KG_RANGE } from '#shared/utils/riderBounds'
import { sliderValue } from '../utils/sliderValue'
import { useRiderProfile } from './useRiderProfile'

/** A slider for one of the rider's own values (see **Lever** in `CONTEXT.md`). */
export interface Lever {
  readonly min: number
  readonly max: number
  readonly step: number
  /** What the slider and its label show: the value under the rider's hand, else the rider's own. */
  readonly shown: number
  move: (value: number | number[] | undefined) => void
  commit: () => void
}

export interface ClimbPaceLever extends Lever {
  /** No pace is stored and none is being set: climbs are ridden at the rider's normal power. */
  readonly notSet: boolean
  /** What the label reads, in W/kg. Can be below the slider's own range while not set. */
  readonly wkg: number
  /** What the label reads, in watts. */
  readonly watts: number
  /** Back to not set. */
  clear: () => void
}

/**
 * How the rider's levers behave, for the Rider card and the Profile alike.
 * `shown` is derived from the stored value, never copied from it, so both
 * agree at once, and a value that follows another is never written by doing so.
 */
export function useRiderLevers(): { weight: Lever, height: Lever, power: Lever, sprintPower: Lever, riders: Lever, climbPace: ClimbPaceLever } {
  const {
    weightKg, heightCm, powerW, sprintPowerW, tttRiders, tttClimbWkg,
    setWeightKg, setHeightCm, setPowerW, setSprintPowerW, setTttRiders, setTttClimbWkg
  } = useRiderProfile()

  function lever(range: { min: number, max: number, step: number }, own: () => number, set: (value: number) => void) {
    const moving = ref<number>()
    return {
      min: range.min,
      max: range.max,
      step: range.step,
      get shown() {
        return moving.value ?? own()
      },
      get isMoving() {
        return moving.value !== undefined
      },
      move(value: number | number[] | undefined) {
        const next = sliderValue(value, moving.value ?? own())
        // A slider that ends where it started commits nothing (`sliderCommit`),
        // so nothing else would let go of it.
        moving.value = next === own() ? undefined : next
      },
      commit() {
        if (moving.value === undefined) return
        set(moving.value)
        moving.value = undefined
      },
      drop() {
        moving.value = undefined
      }
    }
  }

  const weight = lever(WEIGHT_KG_RANGE, () => weightKg.value, setWeightKg)
  const height = lever(HEIGHT_CM_RANGE, () => heightCm.value, setHeightCm)
  const power = lever(POWER_W_RANGE, () => powerW.value, setPowerW)
  const sprintPower = lever(SPRINT_POWER_W_RANGE, () => sprintPowerW.value, setSprintPowerW)
  const riders = lever({ min: TTT_MIN_RIDERS, max: TTT_MAX_RIDERS, step: 1 }, () => tttRiders.value, setTttRiders)

  // Normal power, never sprint: the wrong quantity for a sustained climb.
  const ownWkg = () => powerW.value / weightKg.value
  const pace = lever(
    { min: TTT_MIN_CLIMB_WKG, max: TTT_MAX_CLIMB_WKG, step: 0.1 },
    () => tttClimbWkg.value ?? clampTttClimbWkg(ownWkg()) ?? TTT_MIN_CLIMB_WKG,
    setTttClimbWkg
  )
  const notSet = () => tttClimbWkg.value === undefined && !pace.isMoving
  const climbPace: ClimbPaceLever = {
    min: pace.min,
    max: pace.max,
    step: pace.step,
    move: pace.move,
    commit: pace.commit,
    get shown() {
      return pace.shown
    },
    get notSet() {
      return notSet()
    },
    // Unset, the rider's real figures, which the slider's range and step would round.
    get wkg() {
      return notSet() ? Math.round(ownWkg() * 10) / 10 : pace.shown
    },
    get watts() {
      return notSet() ? powerW.value : Math.round(pace.shown * weight.shown)
    },
    clear() {
      pace.drop()
      setTttClimbWkg(undefined)
    }
  }

  return { weight, height, power, sprintPower, riders, climbPace }
}

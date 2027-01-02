/** How long the keys have to be still before a slider's value is kept. */
export const SLIDER_SETTLE_MS = 300

type SliderValue = number | number[] | undefined

/**
 * Decides when the rider is done moving a slider, and calls `commit` then.
 *
 * - Moved by pointer: done on `release`, however long the pointer rests.
 * - Moved by keys: done after `SLIDER_SETTLE_MS` without a move, or on `leave`.
 *
 * A slider that ends where it started commits nothing. `settle` is called
 * either way, after any commit: nothing is being moved any more.
 */
export function sliderCommit(commit: () => void, settle: () => void = () => {}) {
  let pressed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  /** The value before the first uncommitted move, and after the last. */
  let waiting: { from: SliderValue, to: SliderValue } | undefined

  function finish() {
    clearTimeout(timer)
    const moved = waiting
    waiting = undefined
    if (!moved) return
    if (String(moved.from) !== String(moved.to)) commit()
    settle()
  }

  return {
    press() {
      pressed = true
      clearTimeout(timer)
    },
    move(from: SliderValue, to: SliderValue) {
      waiting = { from: waiting ? waiting.from : from, to }
      clearTimeout(timer)
      if (!pressed) timer = setTimeout(finish, SLIDER_SETTLE_MS)
    },
    release() {
      pressed = false
      finish()
    },
    /** The rider turned to something else. Mid-drag that is not being done. */
    leave() {
      if (!pressed) finish()
    },
    /** The slider is going away, so whatever is waiting is kept now. */
    finish
  }
}

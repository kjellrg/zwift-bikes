/** How long the keys have to be still before a slider's value is kept. */
export const SLIDER_SETTLE_MS = 300

/**
 * Runs `action` once things have been still for `ms`: every `arm` starts the
 * wait again, and `flush` runs a waiting action at once. With nothing waiting,
 * `flush` does nothing, so it can be called on every sign of being done.
 */
export function settle(action: () => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined
  function flush() {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
    action()
  }
  function arm() {
    clearTimeout(timer)
    timer = setTimeout(flush, ms)
  }
  return { arm, flush }
}

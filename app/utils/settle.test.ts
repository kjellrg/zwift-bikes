import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settle } from './settle'

describe('settle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs once, after the last of a run of changes has been still', () => {
    const action = vi.fn()
    const { arm } = settle(action, 300)
    for (let repeat = 0; repeat < 20; repeat++) {
      arm()
      vi.advanceTimersByTime(33)
    }
    expect(action).not.toHaveBeenCalled()
    vi.advanceTimersByTime(300)
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('runs a waiting action at once when flushed, and not again later', () => {
    const action = vi.fn()
    const { arm, flush } = settle(action, 300)
    arm()
    flush()
    expect(action).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    flush()
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('does nothing when flushed with nothing waiting', () => {
    const action = vi.fn()
    settle(action, 300).flush()
    expect(action).not.toHaveBeenCalled()
  })
})

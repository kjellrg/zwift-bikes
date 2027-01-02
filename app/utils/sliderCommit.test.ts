import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SLIDER_SETTLE_MS, sliderCommit } from './sliderCommit'

describe('sliderCommit', () => {
  const commit = vi.fn()
  let slider: ReturnType<typeof sliderCommit>
  beforeEach(() => {
    vi.useFakeTimers()
    commit.mockClear()
    slider = sliderCommit(commit)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('commits a run of key presses once, when the last has been still', () => {
    for (let value = 75; value < 95; value++) {
      slider.move(value, value + 1)
      vi.advanceTimersByTime(33)
    }
    expect(commit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(SLIDER_SETTLE_MS)
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('commits waiting keys at once when the rider leaves, and not again later', () => {
    slider.move(75, 76)
    slider.leave()
    expect(commit).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(SLIDER_SETTLE_MS * 2)
    slider.leave()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('commits a drag on release only, however long it rests or whatever is left meanwhile', () => {
    slider.press()
    slider.move(75, 80)
    vi.advanceTimersByTime(SLIDER_SETTLE_MS * 10)
    slider.leave()
    slider.move(80, 90)
    expect(commit).not.toHaveBeenCalled()
    slider.release()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('keeps a move the slider is taken away during', () => {
    slider.press()
    slider.move(75, 80)
    slider.finish()
    expect(commit).toHaveBeenCalledTimes(1)
  })

  it('commits nothing for a press without a move, or a move back to the start', () => {
    slider.press()
    slider.release()
    slider.press()
    slider.move([0, 120], [0, 100])
    slider.move([0, 100], [0, 120])
    slider.release()
    slider.move(75, 76)
    slider.move(76, 75)
    vi.advanceTimersByTime(SLIDER_SETTLE_MS)
    expect(commit).not.toHaveBeenCalled()
  })

  it('settles at the end of every move, after any commit', () => {
    const calls: string[] = []
    const slider = sliderCommit(() => calls.push('commit'), () => calls.push('settle'))
    slider.press()
    slider.move(75, 80)
    slider.release()
    expect(calls).toEqual(['commit', 'settle'])
    slider.press()
    slider.move(80, 85)
    slider.move(85, 80)
    expect(calls).toHaveLength(2)
    slider.release()
    expect(calls).toEqual(['commit', 'settle', 'settle'])
  })
})

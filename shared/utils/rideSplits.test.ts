import { describe, expect, it } from 'vitest'
import { getFrames, getRouteBySlug } from './catalog'
import { classifyBikeFrame } from './classifyBikeFrame'
import { resolveDraft, simulateRoute } from './physics'
import { rideForRoute } from './recommendRide'
import { getWheelsets } from './wheelsets'

const rider = { weightKg: 75, heightCm: 180, powerW: 250 }
const frame = classifyBikeFrame(getFrames().find(f => f.confidence === 'measured' && f.category === 'standard' && !f.hasFixedWheels)!, 5)
const wheelset = getWheelsets().find(w => w.confidence === 'measured' && w.crrClass === 'road')!

describe('timeSplits', () => {
  const ride = rideForRoute(getRouteBySlug('road-to-sky')!)
  const { timeCombo, timeSplits } = ride.prepare(simulateRoute, rider)
  const draft = resolveDraft({ mode: 'solo' }, ride.planGeometry(), rider)
  const setup = { frame, wheelset, draft }
  const totalM = ride.totals.distanceKm * 1000

  it('reads elapsed time at each position from the one timing the Ranking uses', () => {
    const { finishSec, elapsedSec } = timeSplits!(setup, [0, 5000, totalM])
    expect(finishSec).toBe(timeCombo!(setup).finishSec)
    expect(elapsedSec[0]).toBe(0)
    expect(elapsedSec[1]).toBeGreaterThan(0)
    expect(elapsedSec[2]).toBeCloseTo(finishSec, 6)
  })

  it('times a stretch at approach speed rather than from a standing start', () => {
    const [atStart, atEnd] = timeSplits!(setup, [300, 500]).elapsedSec
    const standing = simulateRoute({ rider, frame, wheelset, geometry: { ...ride.planGeometry(), totalDistanceM: 200 } }).elapsedSec
    expect(atEnd! - atStart!).toBeLessThan(standing)
  })

  it('stops at a target\'s end without changing the time to it', () => {
    const full = timeSplits!(setup, [5000, 8000]).elapsedSec
    const stopped = timeSplits!(setup, [5000, 8000], 8000).elapsedSec
    expect(stopped[0]).toBe(full[0])
    expect(stopped[1]).toBeCloseTo(full[1]!, 6)
  })
})

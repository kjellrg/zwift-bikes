import { describe, expect, it } from 'vitest'
import { getRouteBySlug } from '#shared/utils/catalog'
import { courseFacts } from '#shared/utils/courseFacts'
import { rideForRoute } from '#shared/utils/recommendRide'
import { targetEfforts } from '#shared/utils/targetEfforts'
import { findTarget } from './compareShortcut'
import { keyEntries } from './courseMarks'

describe('findTarget', () => {
  it('opens the gravel a chip names, not the climb on the same stretch', () => {
    const ride = rideForRoute(getRouteBySlug('mech-isle-mayhem')!, 1)
    const gravel = keyEntries(courseFacts(ride)).find(entry => entry.chip === 'Gravel, 13.4 km to go')!

    expect(findTarget(targetEfforts(ride), gravel.to)?.name).toBe('Gravel')
  })
})

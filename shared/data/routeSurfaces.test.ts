import { describe, expect, it } from 'vitest'
import { getRouteBySlug } from '../utils/catalog'
import generated from './routeSurfaces.generated.json'

describe('the measured route surfaces', () => {
  it('are keyed only by routes the catalog resolves, so no entry is dead weight (#326)', () => {
    const orphaned = Object.keys(generated).filter(slug => !getRouteBySlug(slug))
    expect(orphaned).toEqual([])
  })

  it('come from the Strava segment the catalog gives the route, so a release that moves it is not missed', () => {
    const stale = Object.entries(generated).flatMap(([slug, entry]) => {
      const id = getRouteBySlug(slug)?.stravaSegmentId
      return id !== undefined && id !== entry.stravaSegmentId ? [`${slug}: measured on ${entry.stravaSegmentId}, the catalog has ${id}`] : []
    })
    // A deliberate re-point (scripts/route-surfaces/README.md) gets listed here.
    expect(stale).toEqual([])
  })
})

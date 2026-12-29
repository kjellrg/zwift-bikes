import type { SupplementSegmentStravaId } from './segmentStravaIdSupplement'

/**
 * Entries the Strava id supplement held until zwift-data 2.3 shipped them, for
 * the tests that exercise an entry's lifecycle. Imported by tests only.
 */
export const PAVE_SPRINT_ENTRY: SupplementSegmentStravaId = { segment: 'pave-sprint', stravaSegmentId: 24710565, source: 'test' }
export const PRIME_ENTRY: SupplementSegmentStravaId = { segment: 'prime', stravaSegmentId: 38170270, source: 'test' }
export const CASTLE_PARK_SPRINT_ENTRY: SupplementSegmentStravaId = { segment: 'castle-park-sprint', stravaSegmentId: 38168855, source: 'test', measuredLengthM: 220 }

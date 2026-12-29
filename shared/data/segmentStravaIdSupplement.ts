/**
 * Strava segment ids, found by hand, for segments the `zwift-data` npm
 * package has none for - so no track in `zwift-data/streams`, and none of
 * their Host routes can be given a Placement (#274). The id twin of
 * `segmentHostSupplement.ts`, with the same lifecycle: once a package release
 * gives the slug a Strava id of its own (the same one or a different one -
 * either way a human decides which is right) or ships a track for it, the
 * package wins, and `segmentStravaIdSupplement.test.ts` fails naming the
 * entry, so it can be deleted.
 *
 * The list is empty since zwift-data 2.3, which ships all fifteen ids it held -
 * the same ids - with their tracks.
 *
 * An id is picked by hand on Strava, with the direction read from the
 * segment's name. A name can be wrong, as `zwift-data`'s own swapped Alley
 * Sprint and Breakaway Brae ids show (`HELD_SEGMENTS`), so every fetched
 * track's length is checked against the record's before it is used
 * (`supplementTrackLengthMismatch`).
 *
 * The tracks themselves live in `shared/data/segmentStreams.supplement.json`,
 * keyed by Strava id, fetched once by `npm run segment-streams:fetch` and
 * committed, so neither CI nor `npm run segment-placements:compute` ever
 * needs a Strava token. Keyed by id rather than slug, so moving an id to
 * another slug costs no refetch.
 *
 * ## Where the game's label is not the segment's length
 *
 * The length check compares a fetched track to the record's distance, which
 * is the game's label. A label can be wrong: Castle Park Sprint says 320 m in
 * both directions, and ZwiftInsider and the tracks say about 210-220 m. Such
 * an entry carries `measuredLengthM` with the evidence in its note, and the
 * check uses that instead.
 *
 * ## Not entered
 *
 * - **Country Sprint forward** (`country-sprint`) has no Strava segment: the
 *   maintainer found none, as it is too short for Strava. It is in
 *   `NO_STRAVA_SEGMENT`, so its hosts are reported unplaced for that reason
 *   rather than for a missing id.
 * - **The Clyde Kicker Reverse** is Strava segment 33636632, but neither
 *   `zwift-data` nor the game dictionary has that segment, so there is no slug
 *   to enter it under. Recorded here for when one of them adds it.
 */
export interface SupplementSegmentStravaId {
  /** The segment's `zwift-data` slug. */
  segment: string
  stravaSegmentId: number
  source: string
  note?: string
  /**
   * The length the Strava segment measures, in metres, where the record's
   * in-game length is known to be wrong - with the evidence in `note`. The
   * length check compares the fetched track to this instead of the record.
   */
  measuredLengthM?: number
}

export const SUPPLEMENT_SEGMENT_STRAVA_IDS: SupplementSegmentStravaId[] = []

/** Segments known to have no Strava segment at all, each with the reason; their hosts are reported unplaced with it. */
export interface NoStravaSegment {
  segment: string
  reason: string
}

export const NO_STRAVA_SEGMENT: NoStravaSegment[] = [
  { segment: 'country-sprint', reason: 'Country Sprint forward has no Strava segment - too short for Strava\'s minimum segment length, as ZwiftInsider\'s page for it also says (checked 2026-10-10) - so no track to place it by' }
]

/** The hand-found Strava id for this segment, if there is one. */
export function supplementStravaIdFor(segment: string): SupplementSegmentStravaId | undefined {
  return SUPPLEMENT_SEGMENT_STRAVA_IDS.find(entry => entry.segment === segment)
}

/** Why this segment has no Strava segment, if it is known to have none. */
export function noStravaSegmentReason(segment: string): string | undefined {
  return NO_STRAVA_SEGMENT.find(entry => entry.segment === segment)?.reason
}

/**
 * The entries the package has caught up with: the slug now has a Strava id
 * upstream (the same one or a different one - either way a human decides)
 * or `zwift-data/streams` ships a track for it. The package wins: each one
 * named here is to be deleted. `entries` is for tests, which exercise this
 * lifecycle with entries of their own while the list is empty.
 */
export function supplementIdsThePackageShips(
  packageSegments: ReadonlyArray<{ slug: string, stravaSegmentId?: number }>,
  packageStreamSlugs: Iterable<string>,
  entries: readonly SupplementSegmentStravaId[] = SUPPLEMENT_SEGMENT_STRAVA_IDS
): SupplementSegmentStravaId[] {
  const tracked = new Set(packageStreamSlugs)
  return entries.filter(entry =>
    tracked.has(entry.segment) || packageSegments.some(s => s.slug === entry.segment && s.stravaSegmentId !== undefined))
}

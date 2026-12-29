import type { BikeFrame } from 'zwift-data'

/**
 * Frames that are live in Zwift but haven't shipped in the `zwift-data` npm
 * package yet - the frame twin of `wheelSupplement.ts`. Same lifecycle:
 * `applyFrameSupplement` merges these into the catalog and an upstream
 * release that includes the frame wins automatically, at which point
 * `scripts/validate-speed-data.mjs` fails the build naming the entry to
 * delete (and the key to re-spell, if upstream's name differs). The one
 * exception is the permanent name overrides (see `SUPPLEMENT_FRAMES`).
 *
 * Where it differs from the wheel supplement is what "copied verbatim from
 * the game dictionary" can mean for a frame, because Zwift ships a frame's
 * dictionary record in stages:
 *
 * - **id / isTT / modelYear** are verbatim from the dictionary wherever it
 *   has a record for the frame.
 * - **name** is the dictionary's whenever it has a real one, except for the
 *   two pairs it gives one name (the Cervelo P5s and Factor Ones, below). A
 *   frame whose record is still a localization placeholder
 *   (`Factor LOC_ENTITLEMENT_CYCLING_BIKE_FACTOR_HANZO_NAME`), or that has
 *   no record at all, takes ZwiftInsider's spelling (its sheet and articles
 *   such as https://zwiftinsider.com/update-1-123-166757/), the only
 *   published human name - a PROVISIONAL key, chosen deliberately over
 *   hiding a measured frame until Zwift localizes it. Update 1.123's seven
 *   TT frames shipped that way and had all taken the dictionary's names by
 *   2026-10-09. The dictionary is the authority once it speaks: `npm run
 *   dictionary:check` fetches it and reports every entry whose id now
 *   carries a real name (or, for a provisional id, whose name now has a
 *   record), and the entry is then re-keyed to the dictionary's spelling.
 * - **id** is provisional for a frame with no dictionary record at all:
 *   `PROVISIONAL_FRAME_ID_BASE + n`. Zwift's ids are 32-bit signatures, so
 *   anything at or above 2^32 can never collide with a real one, and
 *   `isProvisionalFrameId` tells the validator and the check script which
 *   entries still need their real id. Garages key frames by id, so a rider
 *   who adds one of these loses that garage entry when the real id lands -
 *   accepted. (A wheel rename, by contrast, carries the garage over through
 *   `RENAMED_WHEELSET_KEYS` in `wheelSupplement.ts`.) None is in use now.
 *
 * Speed data for update 1.123's seven TT frames is measured (ZwiftInsider's
 * 300 W bot tests, sheet fetched 2026-10-06) and lives in
 * `TT_FRAME_SPEED_DATA` under these exact names. A frame nobody has measured
 * can be supplemented too (the Wilier Filante SLR ID2 We Ride Paris was,
 * until zwift-data 2.1 shipped it): it ranks as estimated, and its upgrade
 * scheme is marked `awaitingMeasurement`.
 *
 * The same list can also carry RENAMES: a frame the package already ships
 * under an older name that the dictionary has since changed (the S-Works
 * Tarmac SL9 and the Canyon Aeroad CFR - CANYON//SRAM were, until zwift-data
 * 2.1 caught up, and the S-Works Shiv Disc until 2.3). The entry keeps the
 * frame's id - which is what garages, the `owned` query and the wheel drill-down key on, so a rider's
 * garage entry survives the rename untouched - and only the name moves,
 * with the speed-data and scheme tables re-keyed in the same commit. The
 * dictionary is the authority on what the game calls a bike;
 * `dictionary:check` proves each rename is still what it says. The entry is
 * deleted once the package catches up (the validator says so). Neither holds
 * for the permanent overrides, which differ from the dictionary on purpose.
 */

/** First id that can never be a real Zwift signature (those are uint32). */
export const PROVISIONAL_FRAME_ID_BASE = 2 ** 32

export function isProvisionalFrameId(id: number): boolean {
  return id >= PROVISIONAL_FRAME_ID_BASE
}

/**
 * A frame that shipped before its localized string carries the raw
 * dictionary key as its name (`Factor LOC_ENTITLEMENT_CYCLING_BIKE_FACTOR_HANZO_NAME`,
 * id 3719018442, in zwift-data 2.1; 2.3 ships no such frame). It is an
 * upstream gap, not a bike the catalog can describe - `getFrames()` drops such names, and the merge below
 * lets a supplement entry stand in for one.
 */
export const UNLOCALIZED_FRAME_NAME = /\bLOC_[A-Z0-9_]+_NAME\b/

export const SUPPLEMENT_FRAMES: BikeFrame[] = [
  // Permanent name overrides, the one exception to supplements being temporary
  // and the package winning. All four names deliberately do NOT follow the
  // dictionary, and override the package's (zwift-data 2.3 ships the
  // dictionary's), so they stay for as long as the game keeps the shared
  // names. The dictionary gives the old and the
  // new bike of each pair one name, and name is the key of every speed-data and
  // scheme table, so a pair would share one row; to a rider, one bike with a
  // year beside one without is hard to tell apart. Each carries its model year.
  // The old bikes' names are ZwiftInsider's. `dictionary:check` accepts the
  // differences for these ids only (its ACCEPTED_GAPS).
  { id: 3932292289, name: 'Cervelo P5 2015', modelYear: 2015, isTT: true },
  { id: 1969226988, name: 'Cervelo P5 2026', modelYear: 2026, isTT: true },
  // "Factor One" and "Factor ONE" differ only by case.
  { id: 3469325930, name: 'Factor One 2020', modelYear: 2020, isTT: false },
  { id: 645692457, name: 'Factor ONE 2026', modelYear: 2026, isTT: false }
]

/**
 * Merges the supplement into the upstream catalog. An id is one frame: a
 * supplement entry sharing an upstream id REPLACES that record in place
 * (a placeholder stand-in, a rename or a permanent override on
 * `SUPPLEMENT_FRAMES` - in each the entry's name wins, and the id the garage
 * holds is unchanged). An entry
 * whose id is new is appended, unless its name already belongs to a
 * different upstream frame - name is the key of every speed-data and
 * scheme table, so that entry would attach the wrong data, and upstream
 * wins. The validator reports both the override and the collision.
 */
export function applyFrameSupplement(upstream: readonly BikeFrame[], supplement: readonly BikeFrame[]): BikeFrame[] {
  const overrides = new Map(supplement.map(f => [f.id, f]))
  const upstreamIds = new Set(upstream.map(f => f.id))
  const upstreamNames = new Set(upstream.map(f => f.name))
  return [
    ...upstream.map(f => overrides.get(f.id) ?? f),
    ...supplement.filter(f => !upstreamIds.has(f.id) && !upstreamNames.has(f.name))
  ]
}

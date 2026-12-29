#!/usr/bin/env node
// Validates every hand-typed equipment name in the speed-data tables and
// classifier special-case sets against the `zwift-data` catalog, and runs as
// an early step of `npm run build` (see package.json) - which is also what
// the husky pre-commit hook runs.
//
// Why this exists: a speed-data key that doesn't byte-for-byte match the
// catalog name doesn't error anywhere - the lookup just misses and the
// wheel/frame silently falls back to the estimated heuristic preset, losing
// its real measurement and its "verified" badge. Issue #70's Princeton key
// was exactly this: the catalog name ends in a non-breaking space (U+00A0),
// the committed key ended in a plain space, and the two render identically
// in every editor and diff. A typecheck can't see it; this script turns it
// into a one-line build failure pointing at the exact codepoint.
//
// Errors (exit 1):
//   - a `WHEEL_SPEED_DATA` key that isn't a `bikeFrontWheels` name
//   - a `FRAME_SPEED_DATA` / `TT_FRAME_SPEED_DATA` key that isn't a
//     `bikeFrames` name, or a TT key whose frame isn't TT-classified
//   - a `FRAME_UPGRADE_SCHEMES` key that isn't a `bikeFrames` name
//   - a `*GapSecByStage` curve that is missing its sibling, isn't 6 stages
//     long, or disagrees with its own row's `*0`/`*5` endpoint fields
//   - an `INTEGRATED_ONLY_WHEELS` name that isn't in both wheel catalogs
//   - a `wheelSupplement.ts` entry that zwift-data now ships (by id or
//     name) - the supplement only bridges the gap until upstream catches up
//     - or a withdrawal of an id zwift-data no longer ships
//   - two frames, or two front/rear wheels, under one name in the merged
//     catalog, unless `shared/utils/catalogNames.ts` knows the name is
//     shared on purpose (issue #272)
//   - an `at150W` / `onTtFrame` validation block that is incomplete, a
//     reference row whose 300 W or 150 W values are not the sheet's, or a
//     row whose 150 W block just repeats its 300 W values
//
// Wheel-name checks run against the zwift-data catalog MERGED with
// `wheelSupplement.ts` (renames and withdrawals applied), mirroring the runtime catalog in `getWheelsets()`.
//
// On a mismatch the closest catalog candidate (case/whitespace-insensitive)
// is printed with the codepoints of the differing span.
// The raw package's frames and wheels on purpose: the supplements are merged in
// below, and the check names an entry the package now ships.
// eslint-disable-next-line no-restricted-imports
import { bikeFrames, bikeFrontWheels, bikeRearWheels } from 'zwift-data'
import { loadSharedModule } from './route-surfaces/loadShared.mjs'

const { WHEEL_SPEED_DATA } = loadSharedModule('shared/data/wheelSpeedData.ts')
const { SUPPLEMENT_FRONT_WHEELS, SUPPLEMENT_REAR_WHEELS, WITHDRAWN_FRONT_WHEELS, WITHDRAWN_REAR_WHEELS, applyWheelSupplement } = loadSharedModule('shared/data/wheelSupplement.ts')
const { FRAME_SPEED_DATA, TT_FRAME_SPEED_DATA } = loadSharedModule('shared/data/frameSpeedData.ts')
const { FRAME_UPGRADE_SCHEMES } = loadSharedModule('shared/data/frameUpgradeSchemes.ts')
const { SUPPLEMENT_FRAMES, UNLOCALIZED_FRAME_NAME, applyFrameSupplement, isProvisionalFrameId } = loadSharedModule('shared/data/frameSupplement.ts')
const { KNOWN_SHARED_FRAME_NAMES, KNOWN_SHARED_WHEEL_NAMES, findNameClashes } = loadSharedModule('shared/utils/catalogNames.ts')

const errors = []

function normalize(name) {
  return name.toLowerCase().replace(/\s+/gu, ' ').trim()
}

function codepoints(s) {
  return [...s].map(c => 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join(' ')
}

/** The first span where the two strings' codepoints differ, for the error message. */
function diffSpan(a, b) {
  const as = [...a]
  const bs = [...b]
  let start = 0
  while (start < as.length && start < bs.length && as[start] === bs[start]) start++
  const from = Math.max(0, start - 3)
  const to = start + 4
  return `  key      ...${JSON.stringify(as.slice(from, to).join(''))} = ${codepoints(as.slice(from, to).join(''))}\n`
    + `  catalog  ...${JSON.stringify(bs.slice(from, to).join(''))} = ${codepoints(bs.slice(from, to).join(''))}`
}

function checkKeys(label, keys, catalogNames) {
  const exact = new Set(catalogNames)
  const byNormalized = new Map(catalogNames.map(n => [normalize(n), n]))
  for (const key of keys) {
    if (exact.has(key)) continue
    const nearMiss = byNormalized.get(normalize(key))
    if (nearMiss) {
      errors.push(`${label}: key ${JSON.stringify(key)} does not exactly match catalog name ${JSON.stringify(nearMiss)} - first differing span:\n${diffSpan(key, nearMiss)}`)
    } else {
      errors.push(`${label}: key ${JSON.stringify(key)} matches no ${label.includes('WHEEL') ? 'wheel' : 'frame'} in the zwift-data catalog (renamed or removed upstream?)`)
    }
  }
}

// The wheel catalog is zwift-data plus the supplement (wheels live in the
// game but not yet shipped upstream - see `shared/data/wheelSupplement.ts`),
// merged exactly the way `getWheelsets()` merges them at runtime.
const frontWheels = applyWheelSupplement(bikeFrontWheels, SUPPLEMENT_FRONT_WHEELS, WITHDRAWN_FRONT_WHEELS)
const rearWheels = applyWheelSupplement(bikeRearWheels, SUPPLEMENT_REAR_WHEELS, WITHDRAWN_REAR_WHEELS)
const frontWheelNames = frontWheels.map(w => w.name)
const rearWheelNames = new Set(rearWheels.map(w => w.name))
// `classifyWheel` looks rows up for front AND rear wheels, and some wheels
// are rear-only in the catalog (disc rears like "Zipp 808/Super9") - so the
// valid key domain is the union of both lists.
const anyWheelNames = [...new Set([...frontWheelNames, ...rearWheelNames])]

// Supplement staleness: the runtime merge silently prefers upstream on any
// name collision, so a zwift-data release can never break the app - but the
// moment upstream ships a supplemented wheel, its entry here is dead weight
// (and a *near-miss* name spelling would leave BOTH wheels in the catalog).
// Fail the build with the exact cleanup instruction instead of letting
// either state linger. An entry on an upstream id with a different name is
// a rename, legitimate until upstream ships the same name - warned, the way
// frame renames are, and proved by `npm run dictionary:check`.
for (const [label, supplement, upstream, withdrawnLabel, withdrawn] of [
  ['SUPPLEMENT_FRONT_WHEELS', SUPPLEMENT_FRONT_WHEELS, bikeFrontWheels, 'WITHDRAWN_FRONT_WHEELS', WITHDRAWN_FRONT_WHEELS],
  ['SUPPLEMENT_REAR_WHEELS', SUPPLEMENT_REAR_WHEELS, bikeRearWheels, 'WITHDRAWN_REAR_WHEELS', WITHDRAWN_REAR_WHEELS]
]) {
  const withdrawnIds = new Set(withdrawn.map(w => w.id))
  const current = upstream.filter(w => !withdrawnIds.has(w.id))
  const upstreamByNormalized = new Map(current.map(w => [normalize(w.name), w]))
  const upstreamById = new Map(current.map(w => [w.id, w]))
  for (const wheel of supplement) {
    const byId = upstreamById.get(wheel.id)
    const byName = upstreamByNormalized.get(normalize(wheel.name))
    if (byId) {
      if (byId.name === wheel.name) errors.push(`${label}: zwift-data now ships ${JSON.stringify(wheel.name)} (id ${wheel.id}) - delete its supplement entry`)
      else console.warn(`WARN: ${label}: ${JSON.stringify(wheel.name)} (id ${wheel.id}) overrides the upstream name ${JSON.stringify(byId.name)} - \`npm run dictionary:check\` confirms the game still agrees`)
      if (byName && byName.id !== wheel.id) errors.push(`${label}: ${JSON.stringify(wheel.name)} (id ${wheel.id}) is also the upstream name of id ${byName.id} - two wheels cannot share a name-keyed row`)
      continue
    }
    if (byName) {
      errors.push(`${label}: zwift-data now ships supplement entry ${JSON.stringify(wheel.name)} (id ${wheel.id}) under id ${byName.id}${byName.name === wheel.name ? '' : ` and the name ${JSON.stringify(byName.name)}`} - the merge drops the entry; delete it and re-key any speed data/garage identity on the upstream spelling - first differing span:\n${diffSpan(wheel.name, byName.name)}`)
    }
  }
  // A withdrawal is dead weight once upstream stops shipping the id.
  const upstreamIds = new Set(upstream.map(w => w.id))
  for (const wheel of withdrawn) {
    if (!upstreamIds.has(wheel.id)) errors.push(`${withdrawnLabel}: zwift-data no longer ships ${JSON.stringify(wheel.name)} (id ${wheel.id}) - delete the withdrawal`)
  }
}
// The frame catalog is zwift-data plus `frameSupplement.ts`, merged the way
// `getFrames()` merges them. An id is one frame, so a supplement entry on
// an upstream id is an override of that record's name (placeholder stand-in
// or rename): legitimate while the names differ - the game dictionary, not
// the package, decides what a bike is called, and `dictionary:check` is
// what proves the override (the permanent ones, see `frameSupplement.ts`,
// are accepted there instead) - and dead weight the moment upstream ships the
// same name. A new id under a name upstream already uses is dropped by the
// merge, so it fails here rather than silently attaching no data.
const frames = applyFrameSupplement(bikeFrames, SUPPLEMENT_FRAMES)
const frameNames = frames.map(f => f.name)
{
  const upstreamByNormalized = new Map(bikeFrames.map(f => [normalize(f.name), f]))
  const upstreamById = new Map(bikeFrames.map(f => [f.id, f]))
  for (const frame of SUPPLEMENT_FRAMES) {
    const byId = upstreamById.get(frame.id)
    const byName = upstreamByNormalized.get(normalize(frame.name))
    if (byId) {
      if (byId.name === frame.name) {
        errors.push(`SUPPLEMENT_FRAMES: upstream now ships ${JSON.stringify(frame.name)} - delete its supplement entry`)
      } else if (!UNLOCALIZED_FRAME_NAME.test(byId.name)) {
        console.warn(`WARN: SUPPLEMENT_FRAMES: ${JSON.stringify(frame.name)} (id ${frame.id}) overrides the upstream name ${JSON.stringify(byId.name)} - \`npm run dictionary:check\` compares it with the game (deliberate differences are in its ACCEPTED_GAPS)`)
      }
      if (byName && byName.id !== frame.id) errors.push(`SUPPLEMENT_FRAMES: ${JSON.stringify(frame.name)} (id ${frame.id}) is also the upstream name of id ${byName.id} - two frames cannot share a name-keyed row`)
      continue
    }
    if (byName) {
      errors.push(`SUPPLEMENT_FRAMES: ${JSON.stringify(frame.name)} (id ${frame.id}) matches upstream frame id ${byName.id}${byName.name === frame.name ? '' : ' by spelling'} - the merge drops the entry; take the upstream id or delete it - first differing span:\n${diffSpan(frame.name, byName.name)}`)
      continue
    }
    if (isProvisionalFrameId(frame.id)) console.warn(`WARN: SUPPLEMENT_FRAMES: ${JSON.stringify(frame.name)} has a provisional id - run \`npm run dictionary:check\` to see whether the game dictionary has a record for it yet`)
  }
}

// One name, one piece of equipment (issue #272). Every table here is keyed
// by name, so two catalog records under one name would both be ranked on
// one row - which is what zwift-data shipping both Shimano DURA-ACE
// generations under the same names would have done. Checked on the catalog
// as the app builds it: placeholders dropped, withdrawals applied.
const catalogFrames = frames.filter(f => !UNLOCALIZED_FRAME_NAME.test(f.name))
for (const [label, entries, known, fix, tables] of [
  ['frames', catalogFrames, KNOWN_SHARED_FRAME_NAMES, 'rename one through frameSupplement.ts', [['FRAME_SPEED_DATA', FRAME_SPEED_DATA], ['TT_FRAME_SPEED_DATA', TT_FRAME_SPEED_DATA], ['FRAME_UPGRADE_SCHEMES', FRAME_UPGRADE_SCHEMES]]],
  ['front wheels', frontWheels, KNOWN_SHARED_WHEEL_NAMES, 'rename one through wheelSupplement.ts, or withdraw the one the game no longer has', [['WHEEL_SPEED_DATA', WHEEL_SPEED_DATA]]],
  ['rear wheels', rearWheels, KNOWN_SHARED_WHEEL_NAMES, 'rename one through wheelSupplement.ts, or withdraw the one the game no longer has', [['WHEEL_SPEED_DATA', WHEEL_SPEED_DATA]]]
]) {
  // A name shared on purpose is let through, but a row it shares is said out
  // loud, so nobody mistakes one measurement for two.
  for (const { name, ids } of findNameClashes(entries).filter(clash => known.has(clash.name))) {
    const rows = tables.filter(([, table]) => name in table).map(([tableLabel]) => tableLabel)
    if (rows.length) console.warn(`WARN: catalog ${label}: the ${rows.join('/')} row ${JSON.stringify(name)} ranks ${ids.length} records (ids ${ids.join(', ')}) - shared on purpose, see shared/utils/catalogNames.ts`)
  }
  for (const { name, ids } of findNameClashes(entries, known)) {
    const rows = tables.filter(([, table]) => name in table).map(([tableLabel]) => tableLabel)
    errors.push(`catalog ${label}: ${ids.length} records share the name ${JSON.stringify(name)} (ids ${ids.join(', ')})${rows.length ? ` - the ${rows.join('/')} row ${JSON.stringify(name)} would rank every one of them on one measurement` : ''} - ${fix} (or, if they are one piece of equipment, list the name in shared/utils/catalogNames.ts)`)
  }
}

checkKeys('WHEEL_SPEED_DATA', Object.keys(WHEEL_SPEED_DATA), anyWheelNames)
checkKeys('FRAME_SPEED_DATA', Object.keys(FRAME_SPEED_DATA), frameNames)
checkKeys('TT_FRAME_SPEED_DATA', Object.keys(TT_FRAME_SPEED_DATA), frameNames)
checkKeys('FRAME_UPGRADE_SCHEMES', Object.keys(FRAME_UPGRADE_SCHEMES), frameNames)

// TT_FRAME_SPEED_DATA rows are measured against the "Zwift TT" baseline, so a
// road frame's row landing in the TT table (or vice versa) corrupts every
// score derived from it. `classifyBikeFrame` routes on `isTT` plus a name
// check - mirror the same test here.
const ttByName = new Map(frames.map(f => [f.name, f.isTT || /\btt\b/i.test(f.name)]))
for (const key of Object.keys(TT_FRAME_SPEED_DATA)) {
  if (ttByName.get(key) === false) errors.push(`TT_FRAME_SPEED_DATA: ${JSON.stringify(key)} is not a TT-classified frame - its row would never be read (only the tt branch reads this table)`)
}
for (const key of Object.keys(FRAME_SPEED_DATA)) {
  if (ttByName.get(key) === true) errors.push(`FRAME_SPEED_DATA: ${JSON.stringify(key)} is a TT-classified frame - its row would never be read (only the standard branch reads this table)`)
}

// Per-frame measured stage curves (`flatGapSecByStage`/`climbGapSecByStage`,
// imported by scripts/upgrade-levels/import-stage-curves.mjs) duplicate the
// `*0`/`*5` endpoints by design so the endpoint fields stay the single
// authoritative anchor. A curve whose endpoints drift from its row's fields
// means one of the two was edited by hand - fail the build rather than let
// levels 0/5 and 1-4 disagree about the same bike.
let stageCurveCount = 0
for (const [label, table] of [['FRAME_SPEED_DATA', FRAME_SPEED_DATA], ['TT_FRAME_SPEED_DATA', TT_FRAME_SPEED_DATA]]) {
  for (const [name, sample] of Object.entries(table)) {
    const pairs = [['flatGapSecByStage', sample.flatGapSec0, sample.flatGapSec5], ['climbGapSecByStage', sample.climbGapSec0, sample.climbGapSec5]]
    if (!sample.flatGapSecByStage !== !sample.climbGapSecByStage) {
      errors.push(`${label}: ${JSON.stringify(name)} has only one of flatGapSecByStage/climbGapSecByStage - the sheet always stage-tests both courses together`)
    }
    for (const [field, gap0, gap5] of pairs) {
      const curve = sample[field]
      if (!curve) continue
      stageCurveCount++
      if (curve.length !== 6) errors.push(`${label}: ${JSON.stringify(name)} ${field} has ${curve.length} stages, expected 6 (stage 0-5)`)
      if (curve[0] !== gap0) errors.push(`${label}: ${JSON.stringify(name)} ${field}[0] is ${curve[0]} but the row's stage-0 field says ${gap0}`)
      if (curve[curve.length - 1] !== gap5) errors.push(`${label}: ${JSON.stringify(name)} ${field}[5] is ${curve[curve.length - 1]} but the row's stage-5 field says ${gap5}`)
    }
  }
}

// Held-out validation blocks (`at150W` on frames and wheels, `onTtFrame` on
// wheels - imported by scripts/zwiftinsider/import-validation-gaps.mjs, read
// only by the golden tests in physics/equipment.test.ts). Two things can go
// wrong with them and neither shows up as a type error:
//   - a partial block (the importer writes all-or-nothing; a hand edit can
//     leave half a block behind)
//   - a 150 W number landing in a 300 W field, or the other way round - the
//     sheet's two power rows sit next to each other and look alike. The
//     reference rows are pinned to the sheet's values for both powers, and
//     no other row may carry the same tuple at both powers (a bike's gaps
//     are never power-invariant).
const REFERENCE_ROWS = [
  ['FRAME_SPEED_DATA', FRAME_SPEED_DATA['Zwift Carbon'], { flatGapSec0: 0, flatGapSec5: 26.5, climbGapSec0: 0, climbGapSec5: 36.9 }, { flatGapSec0: 0, flatGapSec5: 35.4, climbGapSec0: 0, climbGapSec5: 38.6 }],
  ['TT_FRAME_SPEED_DATA', TT_FRAME_SPEED_DATA['Zwift TT'], { flatGapSec0: 0, flatGapSec5: 45.6, climbGapSec0: 0, climbGapSec5: 26.6 }, { flatGapSec0: 0, flatGapSec5: 53.3, climbGapSec0: 0, climbGapSec5: 25.9 }],
  ['WHEEL_SPEED_DATA', WHEEL_SPEED_DATA['Zwift 32mm Carbon'], { flatGapSec: 0, climbGapSec: 0 }, { flatGapSec: 0, climbGapSec: 0 }]
]
for (const [label, sample, at300W, at150W] of REFERENCE_ROWS) {
  for (const [field, expected] of Object.entries(at300W)) {
    if (sample?.[field] !== expected) errors.push(`${label}: the reference row's 300 W ${field} is ${sample?.[field]}, the sheet says ${expected} - is a 150 W value in a 300 W field?`)
  }
  for (const [field, expected] of Object.entries(at150W)) {
    if (sample?.at150W?.[field] !== expected) errors.push(`${label}: the reference row's at150W.${field} is ${sample?.at150W?.[field]}, the sheet says ${expected} - is a 300 W value in the 150 W block?`)
  }
}
if (WHEEL_SPEED_DATA['Zwift 32mm Carbon']?.onTtFrame?.flatGapSec !== 0 || WHEEL_SPEED_DATA['Zwift 32mm Carbon']?.onTtFrame?.climbGapSec !== 0) {
  errors.push('WHEEL_SPEED_DATA: the reference wheel\'s onTtFrame block must read 0/0 - it IS the TT-frame baseline')
}

let validationBlockCount = 0
const tuple = (sample, fields) => fields.map(f => sample?.[f])
for (const [label, table, fields] of [
  ['FRAME_SPEED_DATA', FRAME_SPEED_DATA, ['flatGapSec0', 'flatGapSec5', 'climbGapSec0', 'climbGapSec5']],
  ['TT_FRAME_SPEED_DATA', TT_FRAME_SPEED_DATA, ['flatGapSec0', 'flatGapSec5', 'climbGapSec0', 'climbGapSec5']],
  ['WHEEL_SPEED_DATA', WHEEL_SPEED_DATA, ['flatGapSec', 'climbGapSec']]
]) {
  const isReference = name => name === 'Zwift Carbon' || name === 'Zwift TT' || name === 'Zwift 32mm Carbon'
  for (const [name, sample] of Object.entries(table)) {
    for (const block of ['at150W', 'onTtFrame']) {
      if (!(block in sample)) continue
      validationBlockCount++
      const values = tuple(sample[block], fields)
      if (values.some(v => typeof v !== 'number' || !Number.isFinite(v))) {
        errors.push(`${label}: ${JSON.stringify(name)} ${block} is incomplete (${JSON.stringify(sample[block])}) - the importer writes all ${fields.length} fields or nothing`)
      } else if (!isReference(name) && values.every((v, i) => v === sample[fields[i]])) {
        errors.push(`${label}: ${JSON.stringify(name)} ${block} repeats the row's 300 W values exactly - a bike's gaps are never power-invariant, so one of the two was pasted into the other`)
      }
    }
  }
}

// Classifier special-case sets (exported by their modules for exactly this
// check - a name here that drifts from the catalog silently stops
// special-casing anything).
const { FIXED_WHEEL_FRAMES, ROAD_HALO_FRAMES, PURCHASABLE_HALO_FRAMES } = loadSharedModule('shared/utils/classifyBikeFrame.ts')
const { INTEGRATED_ONLY_WHEELS } = loadSharedModule('shared/utils/wheelsets.ts')
const fixedWheelFrames = [...FIXED_WHEEL_FRAMES]
const roadHaloFrames = [...ROAD_HALO_FRAMES]
const purchasableHaloFrames = [...PURCHASABLE_HALO_FRAMES]
const integratedOnlyWheels = [...INTEGRATED_ONLY_WHEELS]

checkKeys('FIXED_WHEEL_FRAMES', fixedWheelFrames, frameNames)
checkKeys('ROAD_HALO_FRAMES', roadHaloFrames, frameNames)
checkKeys('PURCHASABLE_HALO_FRAMES', purchasableHaloFrames, frameNames)
checkKeys('INTEGRATED_ONLY_WHEELS (front)', integratedOnlyWheels, frontWheelNames)
for (const name of integratedOnlyWheels) {
  if (!rearWheelNames.has(name)) errors.push(`INTEGRATED_ONLY_WHEELS: ${JSON.stringify(name)} is not a bikeRearWheels name - the exclusion would only cover the front wheel`)
}

// A warning, not an error: an unlocalized placeholder name is an upstream
// gap (`getFrames()` drops it, see `UNLOCALIZED_FRAME_NAME`), and failing the
// build on it would block every deploy until zwift-data ships the string.
const supplementedIds = new Set(SUPPLEMENT_FRAMES.map(f => f.id))
for (const frame of bikeFrames) {
  if (UNLOCALIZED_FRAME_NAME.test(frame.name) && !supplementedIds.has(frame.id)) {
    console.warn(`WARN: zwift-data frame ${frame.id} has an unlocalized placeholder name ${JSON.stringify(frame.name)} - hidden from the catalog until upstream ships the real name`)
  }
}

if (errors.length) {
  console.error(`validate-speed-data: ${errors.length} error(s)\n`)
  for (const e of errors) console.error(`ERROR: ${e}\n`)
  process.exit(1)
}
console.log(`validate-speed-data: OK (${Object.keys(WHEEL_SPEED_DATA).length} wheel rows, ${Object.keys(FRAME_SPEED_DATA).length + Object.keys(TT_FRAME_SPEED_DATA).length} frame rows, ${stageCurveCount} stage curves, ${Object.keys(FRAME_UPGRADE_SCHEMES).length} schemes, ${validationBlockCount} validation blocks, ${fixedWheelFrames.length + roadHaloFrames.length + purchasableHaloFrames.length + integratedOnlyWheels.length} special-case names)`)

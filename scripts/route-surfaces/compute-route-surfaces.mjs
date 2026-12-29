#!/usr/bin/env node
// Computes real per-route surface data (% tarmac/gravel/cobbles/etc., AND
// exactly where each surface occurs along the route) for every zwift-data
// route, the same way zwiftmap.com does it: fetch the route's real GPS trace
// from Strava (via `route.stravaSegmentId`, which zwift-data already
// provides) and classify each point against the hand-mapped world surface
// polygons vendored in shared/data/zwiftmapSurfacePolygons.json (see
// extract-surface-polygons.mjs and /THIRD_PARTY_NOTICES.md). Position data
// (`segments`) lets the dynamic physics model use the real surface at each
// point instead of one blended value for the whole route.
//
// The same Strava request also fetches the route's real `altitude` stream
// (index-aligned with `distance`) and simplifies it into `elevationProfile` -
// see shared/utils/elevationGeometry.ts. This replaces the dynamic physics
// model's synthetic named-climb/rolling-lap elevation approximation
// (shared/utils/physics/routeGeometry.ts) with the route's actual measured
// shape wherever it's available.
//
// Writes shared/data/routeSurfaces.generated.json.
//
// Requires a Strava API access token with activity/segment read access:
//   1. Create an API app at https://www.strava.com/settings/api
//   2. Complete the OAuth flow for your own account (scope: read) to get an
//      access token - see https://developers.strava.com/docs/getting-started/#oauth
//   3. STRAVA_ACCESS_TOKEN=xxx node scripts/route-surfaces/compute-route-surfaces.mjs
//
// Re-run this (and commit the diff) whenever zwift-data adds new routes, or
// periodically to catch Zwift road-surface changes. Safe to interrupt and
// resume - already-computed routes in the existing output file are skipped
// unless --force is passed. Paced to stay under Strava's ~100 req/15min rate
// limit; on a 429 it backs off and retries rather than failing the run.
//
// To refetch specific routes only (a targeted fix, e.g. a bad altitude
// stream), pass --only with one or more slugs - implies --force for exactly
// those routes and touches nothing else:
//
//   STRAVA_ACCESS_TOKEN=xxx node scripts/route-surfaces/compute-route-surfaces.mjs --only tempus-fugit
//   STRAVA_ACCESS_TOKEN=xxx node scripts/route-surfaces/compute-route-surfaces.mjs --only tempus-fugit --only the-pretzel
//
// --from-streams takes each route's track from the recorded streams
// (`getRouteStream`: zwift-data's own, or the supplement's for a route it lacks)
// instead of fetching it - those streams ARE the route's Strava segment, so the
// result is the same without a token or a wait. Use it for a supplemented route
// (docs/supplements.md), whose track is already committed:
//
//   node scripts/route-surfaces/compute-route-surfaces.mjs --from-streams --only pacific-pursuit
//
// --dry-run lists the routes a run would fetch and exits - no token, no
// requests, nothing written.

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getRouteStream } from '../supplement/streams.mjs'
import { loadSharedModule } from './loadShared.mjs'
import { carryOverLeadIn, normalizeRouteSurfaceEntry } from './normalize.mjs'

const routes = loadSharedModule('shared/data/catalogSources.ts').getRoutes()
const { computeSurfaceProfile } = loadSharedModule('shared/utils/surfaceGeometry.ts')
const { computeElevationProfile } = loadSharedModule('shared/utils/elevationGeometry.ts')
const { eventLeadIn } = loadSharedModule('shared/data/routeEventLeadIns.ts')

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '../..')
const outPath = path.join(repoRoot, 'shared/data/routeSurfaces.generated.json')

const force = process.argv.includes('--force')
const dryRun = process.argv.includes('--dry-run')
const fromStreams = process.argv.includes('--from-streams')
const onlySlugs = new Set(process.argv.flatMap((arg, i) => (arg === '--only' && process.argv[i + 1] ? [process.argv[i + 1]] : [])))
const requestDelayMs = 9_500 // ~1 req/9.5s, comfortably under Strava's 100 req/15min

const existing = existsSync(outPath) ? JSON.parse(readFileSync(outPath, 'utf-8')) : {}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** The recorded track in the shape a Strava fetch returns, for `--from-streams`. */
function recordedStreams(slug) {
  const stream = getRouteStream(slug)
  if (!stream) throw new Error(`no recorded track for ${slug} in zwift-data/streams or the supplement`)
  return { latlng: stream.latlng, distance: stream.distance, altitude: stream.altitude.length ? stream.altitude : undefined }
}

async function fetchStreams(stravaSegmentId) {
  // `altitude` is the third (and last) stream type Strava's segment streams
  // endpoint supports, alongside `latlng`/`distance` - same request, no extra
  // rate-limit cost.
  const url = `https://www.strava.com/api/v3/segments/${stravaSegmentId}/streams?keys=latlng,distance,altitude&key_by_type=true`
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })

  if (res.status === 429) {
    const retryAfterSec = Number(res.headers.get('Retry-After')) || 60
    console.log(`  rate limited, waiting ${retryAfterSec}s...`)
    await sleep(retryAfterSec * 1000)
    return fetchStreams(stravaSegmentId)
  }
  if (!res.ok) throw new Error(`Strava API ${res.status}: ${await res.text()}`)

  const body = await res.json()
  const latlng = body.latlng?.data
  const distance = body.distance?.data
  const altitude = body.altitude?.data
  if (!latlng || !distance) throw new Error('Response missing latlng/distance stream')
  // A small number of segments lack an altitude stream - don't fail the
  // whole route over it, just skip the elevation profile for those.
  return { latlng, distance, altitude }
}

// #324: the catalog is cycling-only, so a running-only route's surfaces are never read.
const cyclingRoutes = routes.filter(r => r.sports.includes('cycling'))

const routesToProcess = cyclingRoutes.filter(r => r.slug && r.stravaSegmentId
  && (onlySlugs.size > 0 ? onlySlugs.has(r.slug) : (force || !existing[r.slug])))
console.log(`${routesToProcess.length} routes to process (${cyclingRoutes.length - routesToProcess.length} already done or skippable)\n`)

// A typoed --only slug (or a running-only route, or one with no
// stravaSegmentId in zwift-data - including the ~13 entries whose segment ids
// exist only in the generated file) would otherwise just silently fetch nothing.
for (const slug of onlySlugs) {
  if (!routesToProcess.some(r => r.slug === slug)) {
    console.warn(`WARNING: --only ${slug} matches no fetchable route (unknown slug, running-only, or no stravaSegmentId in zwift-data - see the README on hand-sourced segment ids).`)
  }
}

if (dryRun) {
  for (const route of routesToProcess) console.log(`  ${route.world}/${route.slug}`)
  process.exit(0)
}

const token = process.env.STRAVA_ACCESS_TOKEN
if (!token && !fromStreams) {
  console.error('Missing STRAVA_ACCESS_TOKEN - see the comment at the top of this script for setup.')
  process.exit(1)
}

/**
 * How far a trace's own length may stray from the official route distance
 * before it is worth a human looking at the segment. Runtime does not throw
 * such a route away - `shared/utils/traceScale.ts` stretches its surface
 * segments and elevation profile onto the official distance, the same factor
 * for both - but past a few percent the trace is probably not cut where the
 * route starts and ends, and a curated replacement segment id beats a
 * stretched one. Four routes are over this line as of 2026-09
 * (valley-to-mountaintop 8.3%, macaron 6.9%, makuri-madness 6.1%,
 * three-sisters-rev 4.6%); see issue #171.
 */
const TRACE_DRIFT_WARN_PERCENT = 3

/** How much longer (+) or shorter (-) than the official lap the trace behind `entry` ran, in percent. */
function traceDriftPercent(entry, officialKm) {
  const traceKm = entry?.segments?.[entry.segments.length - 1]?.toKm
  if (!traceKm || !officialKm) return undefined
  return ((traceKm - officialKm) / officialKm) * 100
}

const results = { ...existing }
let done = 0
for (const route of routesToProcess) {
  process.stdout.write(`[${++done}/${routesToProcess.length}] ${route.world}/${route.slug}... `)
  try {
    const { latlng, distance, altitude } = fromStreams ? recordedStreams(route.slug) : await fetchStreams(route.stravaSegmentId)
    const { composition, segments } = computeSurfaceProfile(route.world, latlng, distance)
    const elevationProfile = altitude ? computeElevationProfile(distance, altitude) : undefined
    // The community Strava segment may cover lead-in + lap instead of the lap
    // alone; normalize every fresh fetch to the lap-relative convention (see
    // normalize.mjs / issue #126) so regeneration can't reintroduce mixed
    // alignment. Uses the effective (event-override-corrected) lead-in, the
    // same one geometryForRouteLaps cuts the ride with.
    const leadInKm = eventLeadIn(route.slug, route.leadInDistance, route.leadInElevation).leadInDistance ?? 0
    const { entry: normalized, classification, profileDropped } = normalizeRouteSurfaceEntry({
      composition,
      segments,
      ...(elevationProfile ? { elevationProfile } : {}),
      generatedAt: new Date().toISOString(),
      stravaSegmentId: route.stravaSegmentId
    }, route.distance, leadInKm, route.elevation, route.lap)
    const entry = carryOverLeadIn(normalized, existing[route.slug], classification, leadInKm)
    results[route.slug] = entry
    const elevationNote = profileDropped
      ? ', ALTITUDE STREAM REJECTED (flat, or a lap that does not close) - elevation profile discarded (synthesis fallback applies)'
      : elevationProfile ? `, ${elevationProfile.length} elevation points` : ', no altitude stream'
    const alignmentNote = classification === 'ride-split' ? ', trace covered lead-in - split' : classification === 'ambiguous' ? ', ALIGNMENT AMBIGUOUS - check trace end vs lap distance' : ''
    const leadInNote = entry !== normalized ? ', kept the previously measured lead-in' : ''
    const drift = traceDriftPercent(entry, route.distance)
    const driftNote = drift !== undefined && Math.abs(drift) > TRACE_DRIFT_WARN_PERCENT
      ? `, TRACE ${drift > 0 ? 'LONGER' : 'SHORTER'} THAN OFFICIAL BY ${Math.abs(drift).toFixed(1)}% - positions are stretched onto the official distance at runtime`
      : ''
    console.log(Object.entries(entry.composition).map(([k, v]) => `${k} ${v.toFixed(1)}%`).join(', '), `(${entry.segments.length} segments${elevationNote}${alignmentNote}${leadInNote}${driftNote})`)
  } catch (err) {
    console.log(`FAILED: ${err.message}`)
  }

  writeFileSync(outPath, JSON.stringify(results, null, 1))
  if (done < routesToProcess.length && !fromStreams) await sleep(requestDelayMs)
}

console.log(`\nWrote ${outPath} (${Object.keys(results).length} routes total)`)

// `getGeneratedRouteSurface` is a lookup keyed on `route.slug`, so an entry
// whose key matches no route in the catalog is dead data - the route silently
// falls back to the heuristic estimate with nothing to indicate it used to
// have measured data. That happens whenever zwift-data renames a slug,
// including when it replaces a bare numeric id with a readable one. Cheap to
// check, and the only thing standing between a rename and a silent regression.
// Every entry in the file, not just the ones this run fetched: a drifting
// trace is a standing data-quality problem, and it should be visible on any
// run rather than only on the run that happened to refetch that route.
const drifting = cyclingRoutes
  .map(route => ({ slug: route.slug, drift: traceDriftPercent(results[route.slug], route.distance) }))
  .filter(row => row.drift !== undefined && Math.abs(row.drift) > TRACE_DRIFT_WARN_PERCENT)
  .sort((a, b) => Math.abs(b.drift) - Math.abs(a.drift))
if (drifting.length > 0) {
  console.warn(`\nWARNING: ${drifting.length} trace${drifting.length === 1 ? '' : 's'} disagree with the official route distance by more than ${TRACE_DRIFT_WARN_PERCENT}%:`)
  for (const { slug, drift } of drifting) console.warn(`  ${slug} ${drift > 0 ? '+' : ''}${drift.toFixed(1)}%`)
  console.warn('Runtime rescales them onto the official distance (traceScale.ts), but a better-cut Strava segment would beat a stretched one.')
}

const catalogSlugs = new Set(cyclingRoutes.map(r => r.slug))
const orphaned = Object.keys(results).filter(slug => !catalogSlugs.has(slug))
if (orphaned.length > 0) {
  console.warn(`\nWARNING: ${orphaned.length} entr${orphaned.length === 1 ? 'y' : 'ies'} match no cycling route in zwift-data and are being ignored at runtime:`)
  for (const slug of orphaned) console.warn(`  ${slug}`)
  console.warn('Re-key them to the current slug (and update any event-page references) or delete them.')
}

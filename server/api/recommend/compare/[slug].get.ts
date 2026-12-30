import type { CompareResponse } from '../../../../shared/types/compare'
import { getRouteBySlug } from '../../../../shared/utils/catalog'
import { RouteSimulationStallError } from '../../../../shared/utils/physics/simulator'
import { compareRouteQuerySchema, parseQuery, routeForRace } from '../../../utils/apiQuerySchemas'
import { canonical, RIDER_STALLED_MESSAGE } from '../../../utils/rankRide'
import { recommendCacheFor, recommendCacheKey } from '../../../utils/recommendCache'
import { compareSetups } from '../../../utils/setupComparison'
import { getSiteFlags, KILL_SWITCH_RETRY_AFTER_SEC, RECOMMEND_PAUSED_MESSAGE } from '../../../utils/siteFlags'

// The Setup comparison of a route Ride (see `server/utils/setupComparison.ts`).
// It sits under /api/recommend/ so the rate limit and the kill switch cover it.
export default defineEventHandler(async (event): Promise<CompareResponse> => {
  const slug = getRouterParam(event, 'slug')
  if (!slug) throw createError({ statusCode: 400, statusMessage: 'Missing route slug' })
  const route = getRouteBySlug(slug)
  if (!route) throw createError({ statusCode: 404, statusMessage: `Route "${slug}" not found` })
  const q = parseQuery(event, compareRouteQuerySchema)
  const ridden = routeForRace(route, q.race)

  // Before the cache is read, as in `rankRide`: a paused answer must not come from it.
  if ((await getSiteFlags(event)).killSwitches.recommend) {
    setResponseHeader(event, 'Retry-After', KILL_SWITCH_RETRY_AFTER_SEC)
    throw createError({ statusCode: 503, statusMessage: 'Service Unavailable', message: RECOMMEND_PAUSED_MESSAGE })
  }

  const cache = recommendCacheFor(event)
  const key = cache && recommendCacheKey(cache.buildSha, `compare/${encodeURIComponent(slug)}`, JSON.stringify(canonical(q)))
  const stored = cache && key ? await cache.read(key) : undefined
  if (stored !== undefined) {
    try {
      const response = JSON.parse(stored) as CompareResponse
      setResponseHeader(event, 'X-Recommend-Cache', 'hit')
      return response
    } catch {
      // A corrupt entry is a miss: computed again below, and overwritten.
    }
  }

  let response: CompareResponse
  try {
    response = compareSetups(ridden, q)
  } catch (err) {
    if (!(err instanceof RouteSimulationStallError)) throw err
    throw createError({ statusCode: 422, statusMessage: RIDER_STALLED_MESSAGE, message: err.message })
  }
  if (cache && key) {
    await cache.write(key, JSON.stringify(response))
    setResponseHeader(event, 'X-Recommend-Cache', 'miss')
  }
  return response
})

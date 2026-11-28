import { describe, expect, it } from 'vitest'
import { DEFAULT_UNOWNED_LEVEL } from '../../shared/utils/upgradeStage'
import { RIDER_BOUNDS } from '../../shared/utils/riderBounds'
import { bikesQuerySchema, recommendRouteQuerySchema, recommendSegmentQuerySchema, routeCardsQuerySchema, routesQuerySchema } from './apiQuerySchemas'

/**
 * The strict 400 contract from issue #45: wrong values of known parameters
 * reject; junk keys and empty strings do not. Tested at the schema level
 * (plain query objects, as `getQuery` would produce them) - `parseQuery` is a
 * thin h3 wrapper over exactly this.
 */

describe('recommend query defaults', () => {
  it('an empty query fills every documented default', () => {
    const parsed = recommendRouteQuerySchema.parse({})
    expect(parsed.limit).toBe(9)
    expect(parsed.offset).toBe(0)
    expect(parsed.verifiedOnly).toBe(true)
    expect(parsed.includeHalo).toBe(true)
    expect(parsed.ownedOnly).toBe(false)
    expect(parsed.excludeTT).toBe(false)
    expect(parsed.physics).toBe('dynamic')
    expect(parsed.draftMode).toBe('solo')
    expect(parsed.defaultUnownedLevel).toBe(DEFAULT_UNOWNED_LEVEL)
    expect(parsed.owned).toEqual({})
    expect(parsed.ownedWheels).toEqual(new Set())
  })

  it('treats empty strings as unset (browsers serialize unset controls as ?param=)', () => {
    const parsed = recommendRouteQuerySchema.parse({ search: '', category: '', limit: '', weightKg: '' })
    expect(parsed.search).toBeUndefined()
    expect(parsed.category).toBeUndefined()
    expect(parsed.limit).toBe(9)
  })

  it('accepts a frame id for the wheel-options drill-down, and leaves it unset otherwise', () => {
    expect(recommendRouteQuerySchema.parse({ wheelsForFrame: '1554559006' }).wheelsForFrame).toBe(1554559006)
    expect(recommendRouteQuerySchema.parse({}).wheelsForFrame).toBeUndefined()
    expect(recommendRouteQuerySchema.parse({ wheelsForFrame: '' }).wheelsForFrame).toBeUndefined()
  })

  it('normalizes search to trimmed lowercase', () => {
    expect(bikesQuerySchema.parse({ search: '  TarMAC ' }).search).toBe('tarmac')
  })

  // The segment endpoint takes the TT-frame bar too (issue #224): a segment
  // ridden under a race format is ridden under that format's equipment rules,
  // and the ranking has to be able to say so.
  it('takes the TT-frame bar on a segment as well as a route, off by default', () => {
    expect(recommendSegmentQuerySchema.parse({}).excludeTT).toBe(false)
    expect(recommendSegmentQuerySchema.parse({ excludeTT: 'true' }).excludeTT).toBe(true)
    expect(recommendRouteQuerySchema.parse({ excludeTT: 'true' }).excludeTT).toBe(true)
  })
})

describe('the lead-in choice', () => {
  it('is on a route only, included unless the caller says false', () => {
    expect(recommendRouteQuerySchema.parse({}).includeLeadIn).toBe(true)
    expect(recommendRouteQuerySchema.parse({ includeLeadIn: 'false' }).includeLeadIn).toBe(false)
    expect(() => recommendRouteQuerySchema.parse({ includeLeadIn: 'off' })).toThrow()
    expect(recommendSegmentQuerySchema.parse({ includeLeadIn: 'false' })).not.toHaveProperty('includeLeadIn')
  })
})

describe('wrong values reject rather than silently clamp', () => {
  it.each([
    ['unknown category', { category: 'roadster' }],
    ['limit above range', { limit: '50' }],
    ['offset above range', { offset: '5000' }],
    ['laps above range', { laps: '999' }],
    ['non-numeric number', { limit: 'nine' }],
    ['Infinity', { limit: 'Infinity' }],
    ['repeated parameter', { limit: ['1', '2'] }],
    ['non-boolean flag', { verifiedOnly: 'yes' }],
    ['weight below bound', { weightKg: String(RIDER_BOUNDS.weightKg.min - 1), heightCm: '183', powerW: '250' }],
    ['power below bound', { weightKg: '75', heightCm: '183', powerW: String(RIDER_BOUNDS.powerW.min - 1) }],
    ['power above bound', { weightKg: '75', heightCm: '183', powerW: String(RIDER_BOUNDS.powerW.max + 1) }],
    ['fractional frame id', { wheelsForFrame: '12.5' }],
    ['zero frame id', { wheelsForFrame: '0' }],
    ['non-numeric frame id', { wheelsForFrame: 'tarmac' }]
  ])('%s is a 400', (_label, query) => {
    expect(recommendRouteQuerySchema.safeParse(query).success).toBe(false)
  })

  it('unknown junk keys are ignored (shared links carry utm_* and fbclid)', () => {
    expect(recommendRouteQuerySchema.safeParse({ utm_source: 'x', fbclid: 'y' }).success).toBe(true)
    expect(routesQuerySchema.safeParse({ utm_source: 'x', world: 'watopia' }).success).toBe(true)
  })

  // The catalog is cycling-only since #324, so `/api/routes` dropped its
  // `sport` filter: an old link that still sends one gets every route.
  it('the retired sport parameter is ignored like any unknown key', () => {
    const result = routesQuerySchema.safeParse({ sport: 'running' })
    expect(result.success).toBe(true)
    expect(result.data).not.toHaveProperty('sport')
  })
})

describe('rider profile is all-or-nothing', () => {
  it('accepts a full profile and rejects a partial one', () => {
    const full = recommendRouteQuerySchema.safeParse({ weightKg: '75', heightCm: '183', powerW: '250' })
    expect(full.success).toBe(true)
    for (const partial of [{ weightKg: '75' }, { weightKg: '75', heightCm: '183' }, { powerW: '250' }]) {
      expect(recommendRouteQuerySchema.safeParse(partial).success, JSON.stringify(partial)).toBe(false)
    }
  })

  // The `wkg` alias is gone (issue #186). These schemas are `z.object` and
  // never `z.strictObject`, so `wkg` is now an unknown key: ignored, not
  // rejected. That silent swallow is the surprising half of the removal -
  // a caller who only sent `wkg` gets the partial-profile 400 rather than a
  // message naming `wkg`, and one who sent both just loses it.
  it('ignores the removed wkg alias rather than rejecting it', () => {
    const onlyWkg = recommendRouteQuerySchema.safeParse({ weightKg: '75', heightCm: '183', wkg: '3.2' })
    expect(onlyWkg.success).toBe(false)
    expect(onlyWkg.error?.issues[0]?.message).toContain('together')
    const alongside = recommendRouteQuerySchema.parse({ weightKg: '75', heightCm: '183', powerW: '250', wkg: '3.2' })
    expect(alongside.powerW).toBe(250)
    expect(alongside).not.toHaveProperty('wkg')
  })
})

describe('garage parameters', () => {
  it('rejects malformed owned JSON but clamps and rounds levels inside a valid shape', () => {
    expect(recommendRouteQuerySchema.safeParse({ owned: 'not json' }).success).toBe(false)
    expect(recommendRouteQuerySchema.safeParse({ owned: '[1,2]' }).success).toBe(false)
    expect(recommendRouteQuerySchema.safeParse({ owned: '{"6":"three"}' }).success).toBe(false)
    // Stale localStorage values must not permanently break a page: clamp 0-5,
    // round to whole stages.
    const parsed = recommendRouteQuerySchema.parse({ owned: '{"6":9.7,"7":-2,"8":3.4}' })
    expect(parsed.owned).toEqual({ 6: 5, 7: 0, 8: 3 })
  })

  it('parses ownedWheels as a set of keys and rejects non-arrays', () => {
    expect(recommendRouteQuerySchema.parse({ ownedWheels: '["Zipp 808","ENVE SES 7.8"]' }).ownedWheels).toEqual(new Set(['Zipp 808', 'ENVE SES 7.8']))
    expect(recommendRouteQuerySchema.safeParse({ ownedWheels: '{"a":1}' }).success).toBe(false)
    expect(recommendRouteQuerySchema.safeParse({ ownedWheels: '[1]' }).success).toBe(false)
  })

  it('reads a wheel the game renamed under its new key, so an old link or client keeps it (#272)', () => {
    expect(recommendRouteQuerySchema.parse({ ownedWheels: '["Roval Sprint CLX","Shimano C99/Disc","Zipp 808"]' }).ownedWheels)
      .toEqual(new Set(['Roval Rapide Sprint CLX', 'Shimano DURA-ACE C99 + Disc', 'Zipp 808']))
  })
})

describe('route cards query', () => {
  it('takes a route to relate to, and reads an empty one as none', () => {
    expect(routeCardsQuerySchema.parse({ relatedTo: 'tempus-fugit' }).relatedTo).toBe('tempus-fugit')
    expect(routeCardsQuerySchema.parse({ relatedTo: '' }).relatedTo).toBeUndefined()
    expect(routeCardsQuerySchema.parse({}).relatedTo).toBeUndefined()
  })

  it('rejects a slug longer than any route has', () => {
    expect(routeCardsQuerySchema.safeParse({ relatedTo: 'x'.repeat(201) }).success).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import type { RaceFormat } from '#shared/utils/events'
import type { DraftMode } from '#shared/utils/physics/draft'
import { draftChoiceFor, SHARED_VIEW_SEARCH_MAX_LENGTH, sharedViewFromQuery, sharedViewQueryPatch } from './sharedView'

/** A query reader over a plain object - what `useUrlState.param` is over a route. */
const query = (params: Record<string, string>) => (key: string) => params[key]

/** The two numeric selections: a route's lap picker counts from one, a race's category groups from zero. */
const LAPS = { key: 'laps', min: 1, max: 5 } as const
const GROUP = { key: 'group', min: 0, max: 1 } as const
/** The enum one: the Race format a segment page is ridden under, where absent means "not a race". */
const RULES = { key: 'rules', values: ['ttt', 'points', 'scratch', 'rot'] } as const

describe('sharedViewFromQuery', () => {
  it('applies a category the filter offers and drops one it does not', () => {
    expect(sharedViewFromQuery(query({ category: 'tt' }))).toEqual({ category: 'tt' })
    expect(sharedViewFromQuery(query({ category: 'mtb' }))).toEqual({})
  })

  it('applies a draft mode the profile offers and drops one it does not', () => {
    expect(sharedViewFromQuery(query({ draft: 'ttt' }))).toEqual({ draft: 'ttt' })
    expect(sharedViewFromQuery(query({ draft: 'peloton' }))).toEqual({})
  })

  it('applies a bike search, cut to the shared-view cap', () => {
    expect(sharedViewFromQuery(query({ bike: 'tarmac' }))).toEqual({ bike: 'tarmac' })
    const long = sharedViewFromQuery(query({ bike: 'x'.repeat(250) }))
    expect(long.bike).toHaveLength(SHARED_VIEW_SEARCH_MAX_LENGTH)
  })

  it('applies laps only on a page that carries them, clamped into the lap picker', () => {
    expect(sharedViewFromQuery(query({ laps: '3' }), LAPS)).toEqual({ selection: 3 })
    expect(sharedViewFromQuery(query({ laps: '9' }), LAPS)).toEqual({ selection: 5 })
    expect(sharedViewFromQuery(query({ laps: '0' }), LAPS)).toEqual({ selection: 1 })
    expect(sharedViewFromQuery(query({ laps: 'two' }), LAPS)).toEqual({})
    // A segment is ridden exactly once: its page has no lap picker to apply to.
    expect(sharedViewFromQuery(query({ laps: '3' }))).toEqual({})
  })

  it('applies a race format the enum knows and drops one it does not', () => {
    expect(sharedViewFromQuery(query({ rules: 'points' }), RULES)).toEqual({ selection: 'points' })
    expect(sharedViewFromQuery(query({ rules: 'ttt' }), RULES)).toEqual({ selection: 'ttt' })
    // Dropped rather than mapped to a neighbour, like the other enums: a link
    // carries what someone saw, and a format nobody could select is a typo.
    expect(sharedViewFromQuery(query({ rules: 'handicap' }), RULES)).toEqual({})
    expect(sharedViewFromQuery(query({ rules: '' }), RULES)).toEqual({})
    // Absent is "not a race", which is the value a clean link omits.
    expect(sharedViewFromQuery(query({}), RULES)).toEqual({})
    // A page with a numeric selection ignores the key entirely, and vice versa.
    expect(sharedViewFromQuery(query({ rules: 'points' }), LAPS)).toEqual({})
    expect(sharedViewFromQuery(query({ laps: '3' }), RULES)).toEqual({})
  })

  it('applies a category group from zero, and reads neither key on the other page', () => {
    expect(sharedViewFromQuery(query({ group: '1' }), GROUP)).toEqual({ selection: 1 })
    // Clamped to the group the race actually has, and never below the first one.
    expect(sharedViewFromQuery(query({ group: '7' }), GROUP)).toEqual({ selection: 1 })
    expect(sharedViewFromQuery(query({ group: '-2' }), GROUP)).toEqual({ selection: 0 })
    // Each page reads its own key only: a `?laps=` on a race is somebody else's param.
    expect(sharedViewFromQuery(query({ laps: '3' }), GROUP)).toEqual({})
    expect(sharedViewFromQuery(query({ group: '1' }), LAPS)).toEqual({})
  })
})

describe('draftChoiceFor', () => {
  it('is a choice only where it differs from the draft the format is raced in', () => {
    expect(draftChoiceFor('scratch', 'solo', true)).toEqual({ mode: 'solo', fromLink: true })
    expect(draftChoiceFor('ttt', 'race', false)).toEqual({ mode: 'race', fromLink: false })
    expect(draftChoiceFor('scratch', 'race', true)).toBeUndefined()
    expect(draftChoiceFor('ttt', 'ttt', false)).toBeUndefined()
  })

  it('is never one in a Race of Truth, which has no draft to choose', () => {
    for (const mode of ['solo', 'race', 'ttt'] as const) expect(draftChoiceFor('rot', mode, true)).toBeUndefined()
  })
})

describe('a route\'s lead-in in a link', () => {
  const OFFERED = true

  it('is left out only by ?leadin=off, on a page that offers the switch', () => {
    expect(sharedViewFromQuery(query({ leadin: 'off' }), LAPS, OFFERED)).toEqual({ includeLeadIn: false })
    expect(sharedViewFromQuery(query({ leadin: 'off', laps: '3' }), LAPS, OFFERED)).toEqual({ selection: 3, includeLeadIn: false })
    // Any other value is a view nobody could have chosen: the lead-in stays included.
    for (const value of ['on', 'false', '0', 'OFF', '']) expect(sharedViewFromQuery(query({ leadin: value }), LAPS, OFFERED)).toEqual({})
    // A race, a segment: no switch to apply it to.
    expect(sharedViewFromQuery(query({ leadin: 'off' }), GROUP)).toEqual({})
    expect(sharedViewFromQuery(query({ leadin: 'off' }))).toEqual({})
  })

  it('is written only when left out, so a clean link carries nothing, and round-trips', () => {
    const state = { selection: { key: 'laps', value: 1, min: 1 }, bike: '', category: 'standard', draft: 'solo' } as const
    expect(sharedViewQueryPatch({ ...state, includeLeadIn: true })).toEqual({ laps: undefined, leadin: undefined, bike: undefined, category: undefined, draft: undefined })
    const patch = sharedViewQueryPatch({ ...state, includeLeadIn: false })
    expect(patch.leadin).toBe('off')
    expect(sharedViewFromQuery(key => patch[key] as string | undefined, LAPS, OFFERED)).toEqual({ includeLeadIn: false })
  })

  it('leaves the key alone on a page that has no switch', () => {
    expect(sharedViewQueryPatch({ bike: '', category: 'standard', draft: 'solo' })).not.toHaveProperty('leadin')
  })
})

describe('sharedViewQueryPatch', () => {
  it('writes nothing for a default view, so its link stays clean', () => {
    expect(sharedViewQueryPatch({ selection: { key: 'laps', value: 1, min: 1 }, bike: '', category: 'standard', draft: 'solo' }))
      .toEqual({ laps: undefined, bike: undefined, category: undefined, draft: undefined })
  })

  it('writes every non-default value - the hard default, not the stored preference', () => {
    expect(sharedViewQueryPatch({ selection: { key: 'laps', value: 3, min: 1 }, bike: 'tarmac', category: 'tt', draft: 'ttt' }))
      .toEqual({ laps: 3, bike: 'tarmac', category: 'tt', draft: 'ttt' })
  })

  it('measures a selection against its own floor, so the first category group is the clean one', () => {
    expect(sharedViewQueryPatch({ selection: { key: 'group', value: 0, min: 0 }, bike: '', category: 'standard', draft: 'solo' }))
      .toEqual({ group: undefined, bike: undefined, category: undefined, draft: undefined })
    expect(sharedViewQueryPatch({ selection: { key: 'group', value: 1, min: 0 }, bike: '', category: 'standard', draft: 'solo' }))
      .toEqual({ group: 1, bike: undefined, category: undefined, draft: undefined })
  })

  it('writes a race format, and nothing at all for "not a race"', () => {
    expect(sharedViewQueryPatch({ selection: { key: 'rules', value: 'points' }, bike: '', category: 'standard', draft: 'solo' }))
      .toEqual({ rules: 'points', bike: undefined, category: undefined, draft: undefined })
    expect(sharedViewQueryPatch({ selection: { key: 'rules', value: undefined }, bike: '', category: 'standard', draft: 'solo' }))
      .toEqual({ rules: undefined, bike: undefined, category: undefined, draft: undefined })
  })

  it('round-trips a race format through a link', () => {
    const patch = sharedViewQueryPatch({ selection: { key: 'rules', value: 'rot' }, bike: 'tarmac', category: 'tt', draft: 'solo' })
    expect(sharedViewFromQuery(key => patch[key] as string | undefined, RULES))
      .toEqual({ selection: 'rot', bike: 'tarmac', category: 'tt' })
  })

  describe('on a ride told a race format', () => {
    const draftWritten = (raceFormat: RaceFormat | undefined, draft: DraftMode) =>
      sharedViewQueryPatch({ bike: '', category: 'standard', draft, raceFormat }).draft

    it('omits the format\'s own draft, so a race\'s clean link stays clean', () => {
      expect(draftWritten('scratch', 'race')).toBeUndefined()
      expect(draftWritten('points', 'race')).toBeUndefined()
      expect(draftWritten('ttt', 'ttt')).toBeUndefined()
      expect(draftWritten('rot', 'solo')).toBeUndefined()
    })

    it('writes any other draft, solo included, or a shared solo view would reopen in race draft', () => {
      expect(draftWritten('scratch', 'solo')).toBe('solo')
      expect(draftWritten('scratch', 'ttt')).toBe('ttt')
      expect(draftWritten('ttt', 'solo')).toBe('solo')
      expect(draftWritten('ttt', 'race')).toBe('race')
    })
  })

  it('leaves both selection keys alone on a page that carries neither', () => {
    expect(sharedViewQueryPatch({ bike: '', category: 'all', draft: 'solo' }))
      .toEqual({ bike: undefined, category: 'all', draft: undefined })
  })
})

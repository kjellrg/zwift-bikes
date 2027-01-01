import { describe, expect, it } from 'vitest'
import { buildRecommendQuery, DEFAULT_RIDER_INPUTS, type RiderInputs } from './recommendRequest'
import { answerKey, mergeSeasonBikesStores, parseSeasonBikesStore, withAnswer, type SeasonBikesStore } from './seasonBikesStore'

const answer = { frameName: 'Factor', wheelName: 'Cadex', finishTimeSec: 4002 }
const asked = { groupKey: 'C/D', signature: { a: 'request a' }, rider: { weightKg: 75, powerW: 225, stored: false } }
const store: SeasonBikesStore = {
  version: 'abc1234',
  answers: { 'request a': answer, 'request b': null },
  seasons: { zrl: { groupKey: 'C/D', asked } }
}
const stored = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown

describe('parseSeasonBikesStore', () => {
  it('reads back what the same build stored', () => {
    expect(parseSeasonBikesStore(stored(store), 'abc1234')).toEqual(store)
  })

  it('drops another build\'s answers, and keeps the rider\'s category group', () => {
    expect(parseSeasonBikesStore(stored(store), 'def5678'))
      .toEqual({ version: 'def5678', answers: {}, seasons: { zrl: { groupKey: 'C/D' } } })
  })

  it('drops what it cannot trust', () => {
    expect(parseSeasonBikesStore('nonsense', 'v')).toEqual({ version: 'v', answers: {}, seasons: {} })
    expect(parseSeasonBikesStore({
      version: 'v',
      answers: { good: answer, bad: { frameName: 'Factor' }, worse: 7 },
      seasons: { zrl: { groupKey: 7, asked: { signature: 'no', rider: {} } } }
    }, 'v')).toEqual({ version: 'v', answers: { good: answer }, seasons: { zrl: {} } })
  })

  it.each([
    ['a request that is not text', { signature: { a: 7 } }],
    ['no word on whose rider it was', { rider: { weightKg: 75, powerW: 225 } }],
    ['a garage it does not know', { rider: { ...asked.rider, garage: 'half' } }]
  ])('drops a last ask with %s', (_, broken) => {
    const seasons = { zrl: { asked: { ...asked, ...broken } } }
    expect(parseSeasonBikesStore({ version: 'v', answers: {}, seasons }, 'v').seasons).toEqual({ zrl: {} })
  })
})

describe('mergeSeasonBikesStores', () => {
  const other = { ...answer, frameName: 'Aethos' }
  const inStorage: SeasonBikesStore = {
    version: 'v',
    answers: { theirs: other, both: other },
    seasons: { zrl: { groupKey: 'A/B' }, tour: { groupKey: 'theirs' } }
  }
  const inMemory: SeasonBikesStore = {
    version: 'v',
    answers: { both: answer, mine: null },
    seasons: { zrl: { groupKey: 'C/D', asked }, tour: {} }
  }

  it('keeps the answers of both tabs, this season from this one and the others from storage', () => {
    expect(mergeSeasonBikesStores(inStorage, inMemory, 'zrl')).toEqual({
      version: 'v',
      answers: { theirs: other, both: answer, mine: null },
      seasons: { zrl: { groupKey: 'C/D', asked }, tour: { groupKey: 'theirs' } }
    })
  })

  it('keeps the newest answers where there are too many', () => {
    const full = Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`request ${index}`, null]))
    const { answers } = mergeSeasonBikesStores({ ...inStorage, answers: full }, inMemory, 'zrl')
    expect(Object.keys(answers)).toHaveLength(200)
    expect(answers).toHaveProperty(['mine'], null)
    expect(answers).not.toHaveProperty(['request 0'])
  })
})

describe('answerKey', () => {
  // As `useSeasonBikes` asks: without the Garage comparison it does not show.
  const key = (inputs: Partial<RiderInputs>) => {
    const { compareGarage: _compareGarage, ...query } = buildRecommendQuery({ ...DEFAULT_RIDER_INPUTS, ...inputs }, undefined)
    return answerKey('/api/recommend/loop', query)
  }

  it('does not depend on the order wheels were added to the garage', () => {
    expect(key({ myBikesOnly: true, ownedWheels: { a: true, b: true } }))
      .toBe(key({ myBikesOnly: true, ownedWheels: { b: true, a: true } }))
  })

  it('ignores owned wheels while the whole catalog is ranked', () => {
    expect(key({ ownedWheels: { a: true } })).toBe(key({}))
  })

  it('ignores "my garage only" on an empty garage', () => {
    expect(key({ myBikesOnly: true })).toBe(key({}))
  })

  it.each<[string, Partial<RiderInputs>]>([
    ['frames', { owned: { 6: 3 } }],
    ['wheels', { ownedWheels: { a: true } }]
  ])('tells a garage of %s ranked alone from the catalog', (_, garage) => {
    expect(key({ ...garage, myBikesOnly: true })).not.toBe(key(garage))
  })

  it('keeps the owned frames\' stages, which count either way', () => {
    expect(key({ owned: { 6: 3 } })).not.toBe(key({}))
  })
})

describe('withAnswer', () => {
  it('keeps only the newest answers, a repeated one counting as new', () => {
    let answers = {}
    for (let index = 0; index < 200; index++) answers = withAnswer(answers, `request ${index}`, null)
    answers = withAnswer(answers, 'request 0', answer)
    answers = withAnswer(answers, 'one more', null)
    expect(Object.keys(answers)).toHaveLength(200)
    expect(answers).toHaveProperty(['request 0'], answer)
    expect(answers).not.toHaveProperty(['request 1'])
  })
})

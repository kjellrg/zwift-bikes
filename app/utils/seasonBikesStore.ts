import { GARAGE_FALLBACK_SCOPES, type GarageFallback } from './garage'
import { serializeRecommendQuery, type RecommendQuery } from './recommendRequest'
import type { RaceAnswer } from './seasonBikes'
import { isRecord } from './storedSettings'

/**
 * What Fastest bike for every race keeps in the browser, so that a rider is
 * never asking twice for an answer they already have. Derived data rather than
 * a setting, so it is not part of a settings transfer.
 */
export const SEASON_BIKES_STORAGE_KEY = 'zwift-bikes:season-bikes'

/** Several riders' worth of every season, well inside what a browser stores. */
const MAX_ANSWERS = 200

/** Whose numbers a set of results shows. */
export interface AppliedRider {
  weightKg: number
  powerW: number
  /** Whether the rider was the visitor's own rather than the default one. */
  stored: boolean
  /** Set where only the garage was ranked. */
  garage?: GarageFallback
}

/** The last thing a rider asked for on one season. */
export interface Asked {
  groupKey?: string
  /** Race slug to the request asked for it, or why none was. */
  signature: Record<string, string>
  rider: AppliedRider
}

export interface SeasonBikesStore {
  /** The build the answers were computed by. */
  version: string
  /** By request; null where nothing matched. */
  answers: Record<string, RaceAnswer | null>
  seasons: Record<string, { groupKey?: string, asked?: Asked }>
}

export const emptySeasonBikesStore = (version: string): SeasonBikesStore => ({ version, answers: {}, seasons: {} })

/**
 * What an answer is stored under: the request, less whatever cannot change its
 * rank 1 (see `runRecommendPipeline`), so that the same question is not asked
 * twice. The order of owned wheels means nothing, they count only under "my
 * garage only", and that restricts nothing on an empty garage.
 */
export function answerKey(endpoint: string, query: RecommendQuery): string {
  const ownedOnly = query.owned || query.ownedWheels ? query.ownedOnly : undefined
  const ownedWheels = ownedOnly && query.ownedWheels
    ? JSON.stringify((JSON.parse(query.ownedWheels) as string[]).sort())
    : undefined
  return `${endpoint}\n${serializeRecommendQuery({ ...query, ownedOnly, ownedWheels, compareGarage: undefined })}`
}

function isAnswer(value: unknown): value is RaceAnswer {
  return isRecord(value)
    && typeof value.frameName === 'string'
    && typeof value.finishTimeSec === 'number'
    && (value.wheelName === undefined || typeof value.wheelName === 'string')
}

function isAsked(value: unknown): value is Asked {
  if (!isRecord(value) || !isRecord(value.signature) || !isRecord(value.rider)) return false
  const { weightKg, powerW, stored, garage } = value.rider
  return Object.values(value.signature).every(request => typeof request === 'string')
    && typeof weightKg === 'number'
    && typeof powerW === 'number'
    && typeof stored === 'boolean'
    && (garage === undefined || (typeof garage === 'string' && Object.hasOwn(GARAGE_FALLBACK_SCOPES, garage)))
}

/**
 * The stored record, keeping only what can be trusted. A record written by
 * another build keeps the rider's category group alone: its times may no
 * longer be the ones the race pages give.
 */
export function parseSeasonBikesStore(raw: unknown, version: string): SeasonBikesStore {
  const store = emptySeasonBikesStore(version)
  if (!isRecord(raw)) return store
  const sameBuild = raw.version === version
  if (sameBuild && isRecord(raw.answers)) {
    for (const [key, answer] of Object.entries(raw.answers)) {
      if (answer === null || isAnswer(answer)) store.answers[key] = answer
    }
  }
  for (const [slug, season] of Object.entries(isRecord(raw.seasons) ? raw.seasons : {})) {
    if (!isRecord(season)) continue
    store.seasons[slug] = {
      ...(typeof season.groupKey === 'string' ? { groupKey: season.groupKey } : {}),
      ...(sameBuild && isAsked(season.asked) ? { asked: season.asked } : {})
    }
  }
  return store
}

const newest = (answers: SeasonBikesStore['answers']) => Object.fromEntries(Object.entries(answers).slice(-MAX_ANSWERS))

/** The answers with one more, the oldest dropped once there are too many. */
export function withAnswer(answers: SeasonBikesStore['answers'], key: string, answer: RaceAnswer | null): SeasonBikesStore['answers'] {
  const kept = Object.entries(answers).filter(([candidate]) => candidate !== key)
  return newest(Object.fromEntries([...kept, [key, answer] as const]))
}

/**
 * What a tab writes over the record in storage, which another tab may have
 * added to since this one read it: the answers of both, this season as this
 * tab has it and every other as stored.
 */
export function mergeSeasonBikesStores(stored: SeasonBikesStore, memory: SeasonBikesStore, seasonSlug: string): SeasonBikesStore {
  const season = memory.seasons[seasonSlug]
  return {
    version: memory.version,
    // Spread order puts what only this tab has, such as the answer just in, last.
    answers: newest({ ...stored.answers, ...memory.answers }),
    seasons: { ...memory.seasons, ...stored.seasons, ...(season ? { [seasonSlug]: season } : {}) }
  }
}

import type { EventRace } from '#shared/utils/events'
import { garageFallback } from '../utils/garage'
import {
  buildRecommendQuery,
  recommendEndpoint,
  type RecommendQuery
} from '../utils/recommendRequest'
import {
  bikeLine,
  coverageSummary,
  groupChoices,
  raceEntries,
  raceLink,
  type RaceResult
} from '../utils/seasonBikes'
import {
  answerKey,
  emptySeasonBikesStore,
  mergeSeasonBikesStores,
  parseSeasonBikesStore,
  SEASON_BIKES_STORAGE_KEY,
  withAnswer,
  type AppliedRider,
  type SeasonBikesStore
} from '../utils/seasonBikesStore'
import { parseStoredJson, readStoredItem } from '../utils/storedSettings'
import type { RecommendResponse } from './useRecommendRequest'
import { useRiderInputs } from './useRiderInputs'

/** The recommend endpoints allow 30 requests a minute (`server/middleware/01.rate-limit.ts`), so a season's races are asked for a few at a time. */
const MAX_IN_FLIGHT = 3
const DEFAULT_RETRY_AFTER_SEC = 60

interface RaceRequest {
  endpoint: string
  query: RecommendQuery
  /** What two requests are compared by, and what an answer is stored under. */
  key: string
}

/**
 * Fastest bike for every race (see `CONTEXT.md`): each race's own request,
 * sent when the rider asks, and what came back. Answers are kept in the
 * browser (`seasonBikesStore.ts`), so only a request never answered before is
 * sent, and a rider coming back finds their results.
 */
export function useSeasonBikes(seasonSlug: string, races: () => EventRace[]) {
  /** The commit the site was built from: what was answered under another is dropped. */
  const version = useRuntimeConfig().public.buildSha
  const store = useState<SeasonBikesStore>('season-bikes-store', () => emptySeasonBikesStore(version))
  const loaded = useState('season-bikes-loaded', () => false)
  /** By request, for this visit only: a failure is asked again, never stored. */
  const failed = useState<Record<string, true>>('season-bikes-failed', () => ({}))
  /** When a throttled rider may ask again. One for every season, as the limit is. */
  const retryAt = useState<number | undefined>('season-bikes-retry-at', () => undefined)
  const { inputs, load } = useRiderInputs()
  const { hasStoredProfile } = useRiderProfile()

  const readStore = () => parseSeasonBikesStore(parseStoredJson(readStoredItem(SEASON_BIKES_STORAGE_KEY)), version)

  function persist() {
    if (!import.meta.client) return
    try {
      localStorage.setItem(SEASON_BIKES_STORAGE_KEY, JSON.stringify(mergeSeasonBikesStores(readStore(), store.value, seasonSlug)))
    } catch {
      // Full or refused storage: the results still stand for this visit.
    }
  }

  function loadStore() {
    if (!import.meta.client || loaded.value) return
    loaded.value = true
    store.value = readStore()
  }

  const season = computed(() => store.value.seasons[seasonSlug] ?? {})
  const choices = computed(() => groupChoices(races()))
  const choiceFor = (key: string | undefined) => choices.value.find(group => group.key === key)
  const groupKey = computed({
    get: () => season.value.groupKey,
    set: (key) => {
      store.value.seasons[seasonSlug] = { ...season.value, groupKey: key }
      persist()
    }
  })
  const needsGroup = computed(() => choices.value.length > 0 && !choiceFor(groupKey.value))
  const entries = computed(() => raceEntries(seasonSlug, races(), choiceFor(groupKey.value)))

  /** The race page's own request for each race - see `buildRecommendQuery` - so the two share an answer. */
  const requests = computed(() => {
    const byRace: Record<string, RaceRequest> = {}
    for (const { slug, ride } of entries.value) {
      if (!ride) continue
      const endpoint = recommendEndpoint(ride.course)
      // No Garage comparison: this page shows none, and it costs every race timings of its own.
      const { compareGarage: _compareGarage, ...query } = buildRecommendQuery(inputs.value, ride)
      byRace[slug] = { endpoint, query, key: answerKey(endpoint, query) }
    }
    return byRace
  })
  /** What the controls ask about each race: its request, or why there is none. */
  const signature = computed(() => Object.fromEntries(entries.value.map(entry =>
    [entry.slug, requests.value[entry.slug]?.key ?? entry.reason!])))
  const currentRider = computed<AppliedRider>(() => ({
    weightKg: inputs.value.weightKg,
    powerW: inputs.value.powerW,
    stored: hasStoredProfile.value,
    garage: inputs.value.myBikesOnly
      ? garageFallback({
          frames: Object.keys(inputs.value.owned).length > 0,
          wheels: Object.keys(inputs.value.ownedWheels).length > 0
        })
      : undefined
  }))

  const asked = computed(() => season.value.asked)
  const isAnswered = (key: string) => key in store.value.answers
  /** Every race the controls now ask about already has its answer. */
  const complete = computed(() => !needsGroup.value && Object.values(requests.value).every(request => isAnswered(request.key)))
  const differs = computed(() => entries.value.some(entry => asked.value?.signature[entry.slug] !== signature.value[entry.slug]))
  /** Whether something has moved that there is no answer for yet: the rider, garage, filters, group or calendar. */
  const isStale = computed(() => Boolean(asked.value) && !complete.value && differs.value)

  /** What is on screen: what the controls ask for, or, while that is not answered, what was last asked. */
  const shown = computed(() => {
    const last = asked.value
    if (!last) return undefined
    return isStale.value
      ? { entries: raceEntries(seasonSlug, races(), choiceFor(last.groupKey)), signature: last.signature, rider: last.rider }
      : { entries: entries.value, signature: signature.value, rider: currentRider.value }
  })
  const keyOf = (slug: string) => shown.value!.signature[slug]!
  const rankable = computed(() => shown.value?.entries.filter(entry => entry.ride) ?? [])
  const missingCount = computed(() => rankable.value.filter(entry => !isAnswered(keyOf(entry.slug))).length)

  function remember() {
    store.value.seasons[seasonSlug] = {
      groupKey: groupKey.value,
      asked: { groupKey: groupKey.value, signature: signature.value, rider: currentRider.value }
    }
    persist()
  }

  const running = ref(false)
  const waiting = ref(false)
  const announcement = ref('')
  let controller: AbortController | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined

  function armRetry() {
    clearTimeout(retryTimer)
    const waitMs = (retryAt.value ?? 0) - Date.now()
    waiting.value = waitMs > 0
    if (waitMs <= 0) return
    retryTimer = setTimeout(() => {
      waiting.value = false
      retryAt.value = undefined
    }, waitMs)
  }

  /** Asks about the races as the controls stand, sending only what has no answer yet. */
  async function find() {
    if (needsGroup.value) return
    remember()
    controller?.abort()
    controller = new AbortController()
    const { signal } = controller
    const all = Object.values(requests.value)
    const asking = all.filter(request => !isAnswered(request.key))
    const queue = [...asking]
    // A race being asked again reads "Ranking…", not its last failure.
    failed.value = Object.fromEntries(Object.entries(failed.value).filter(([key]) => !asking.some(request => request.key === key)))
    running.value = true
    announcement.value = `Ranking ${raceCount(asking.length)}.`
    let throttled = false

    async function worker() {
      while (queue.length && !throttled && !signal.aborted) {
        const request = queue.shift()!
        try {
          // `retry: 0`: ofetch would otherwise ask again at once after a 429.
          const data = await $fetch<RecommendResponse>(request.endpoint, { query: request.query, signal, retry: 0 })
          if (signal.aborted) return
          const top = data.combos[0]
          store.value.answers = withAnswer(store.value.answers, request.key, top?.finishTimeSec === undefined
            ? null
            : { frameName: top.frame.name, wheelName: top.wheelset?.name, finishTimeSec: top.finishTimeSec })
          persist()
        } catch (error) {
          if (signal.aborted) return
          const { statusCode, response } = error as { statusCode?: number, response?: Response }
          if (statusCode === 429) {
            // Left unanswered rather than failed: it was never ranked.
            throttled = true
            const seconds = Number(response?.headers.get('retry-after')) || DEFAULT_RETRY_AFTER_SEC
            retryAt.value = Date.now() + seconds * 1000
            armRetry()
          } else {
            failed.value = { ...failed.value, [request.key]: true }
          }
        }
      }
    }

    await Promise.all(Array.from({ length: MAX_IN_FLIGHT }, worker))
    if (signal.aborted) return
    running.value = false
    const unanswered = asking.filter(request => !isAnswered(request.key)).length
    announcement.value = unanswered
      ? `${all.length - unanswered} of ${raceCount(all.length)} ranked. ${throttled ? 'Too many requests.' : 'Some couldn\'t be ranked.'}`
      : `Done: ${raceCount(all.length)} ranked.`
  }

  const resultFor = (key: string): RaceResult | undefined => {
    if (isAnswered(key)) return { answer: store.value.answers[key] ?? undefined }
    return failed.value[key] ? { failed: true } : undefined
  }
  const rows = computed(() => shown.value?.entries.map(entry => ({
    slug: entry.slug,
    name: entry.name,
    routeName: entry.routeName,
    line: { ...bikeLine(entry, resultFor(keyOf(entry.slug)), running.value), to: raceLink(seasonSlug, entry), group: entry.groupIndex }
  })) ?? [])
  const lines = computed(() => Object.fromEntries(rows.value.map(row => [row.slug, row.line])))
  const summary = computed(() => coverageSummary(shown.value?.entries ?? [], Object.fromEntries(
    rankable.value.map(entry => [entry.slug, store.value.answers[keyOf(entry.slug)] ?? undefined]))))

  onMounted(() => {
    load()
    loadStore()
    armRetry()
    // Back on settings already answered for: those are now what was last asked.
    watch(() => Boolean(asked.value) && complete.value && differs.value, (movedToAnswered) => {
      if (movedToAnswered) remember()
    }, { immediate: true })
  })
  onScopeDispose(() => {
    controller?.abort()
    clearTimeout(retryTimer)
  })

  return {
    choices,
    groupKey,
    needsGroup,
    /** Whose numbers are shown: the ones on screen, or the ones that would be asked with. */
    rider: computed(() => shown.value?.rider ?? currentRider.value),
    /** The Category group of the same numbers; absent where there is none to choose or none chosen. */
    riderGroup: computed(() => choiceFor(isStale.value ? asked.value!.groupKey : groupKey.value)?.label),
    hasAsked: computed(() => Boolean(asked.value)),
    isStale,
    running,
    waiting,
    total: computed(() => rankable.value.length),
    missingCount,
    rows,
    lines,
    summary,
    announcement,
    find
  }
}

function raceCount(count: number): string {
  return `${count} race${count === 1 ? '' : 's'}`
}

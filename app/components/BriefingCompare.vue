<script setup lang="ts">
import type { CompareFrameOption, CompareResponse, CompareResult, CompareSetup, CompareSide, CompareWheelOption } from '#shared/types/compare'
import type { CourseFacts } from '#shared/utils/courseFacts'
import { isWheelsetCompatible, matchesSearch } from '#shared/utils/scoring'
import { formatSetupGap } from '#shared/utils/setupGap'
import { targetEfforts, type TargetEffort, type TargetKind } from '#shared/utils/targetEfforts'
import type { RecommendRequestState } from '../composables/useRecommendRequest'
import { setupComparisonKey, type CompareShortcut } from '../composables/useSetupComparison'
import { rideCourseKey, type Ride } from '../utils/recommendRequest'
import { searchTarget } from '../utils/searchTarget'

/**
 * The Setup comparison (see `CONTEXT.md`), inside the Briefing. Nothing is
 * timed until it is open and a Target effort is chosen. Everything it asks
 * for is the Applied Ranking's, so it never mixes inputs.
 */
const props = defineProps<{
  /** The live Ride. */
  ride: Ride
  facts: CourseFacts
  request: RecommendRequestState
}>()

const state = inject(setupComparisonKey)!
const { open, targetId, pins, shortcut, jumps } = state
const { appliedRide, appliedQuery, appliedRanking, isOutdated, refreshFailed } = props.request

const panelId = useId()
const effortId = useId()
const panel = useTemplateRef<HTMLElement>('panel')
const effortSelect = useTemplateRef<HTMLSelectElement>('effortSelect')

const resolved = useResolvedRide(() => appliedRide.value, () => appliedRanking.value.course)

/** The Applied Ride, once it is the Ride on the page and its ranking is current. */
const settled = computed(() => {
  if (!open.value || (isOutdated.value && !refreshFailed.value)) return undefined
  if (!appliedRide.value || rideCourseKey(appliedRide.value) !== rideCourseKey(props.ride)) return undefined
  return resolved.value
})
const targets = computed(() => settled.value ? targetEfforts(settled.value) : undefined)
/** The list outlives a refresh, so the picker does not empty under the rider. */
const offeredTargets = shallowRef<TargetEffort[]>([])
watch(targets, (next) => {
  if (next) offeredTargets.value = next
}, { immediate: true })
const target = computed(() => targets.value?.find(effort => effort.id === targetId.value && !effort.unavailable))

const GROUPS: { kind: TargetKind, label: string }[] = [
  { kind: 'climb', label: 'Climbs' },
  { kind: 'sprint', label: 'Sprints' },
  { kind: 'section', label: 'Sections and surfaces' },
  { kind: 'finish', label: 'Finish' }
]
const groups = computed(() => GROUPS
  .map(group => ({ ...group, efforts: offeredTargets.value.filter(effort => effort.kind === group.kind) }))
  .filter(group => group.efforts.length))

const notice = ref<string>()
const chooseTarget = (id: string) => {
  notice.value = undefined
  shortcut.value = undefined
  targetId.value = id || undefined
}

const SAME_STRETCH_M = 50
function matches(effort: TargetEffort, to: CompareShortcut) {
  if ('id' in to) return effort.id === to.id
  if ('climbSlug' in to) return effort.kind === 'climb' && effort.id.startsWith(`c:${to.climbSlug}:`) && Math.abs(effort.fromM - to.fromKm * 1000) < SAME_STRETCH_M
  return Math.abs(effort.fromM - to.fromM) < SAME_STRETCH_M && Math.abs(effort.toM - to.toM) < SAME_STRETCH_M
}

watch([targets, shortcut, targetId], () => {
  const efforts = targets.value
  if (!efforts) return
  const wanted = shortcut.value
  if (wanted) {
    const found = efforts.find(effort => matches(effort, wanted))
    shortcut.value = undefined
    notice.value = found?.unavailable ?? (found ? undefined : 'That effort cannot be timed on this ride. Choose another.')
    targetId.value = found && !found.unavailable ? found.id : undefined
    return
  }
  if (!targetId.value) return
  const chosen = efforts.find(effort => effort.id === targetId.value)
  if (chosen && !chosen.unavailable) return
  notice.value = chosen
    ? `${chosen.name} cannot be timed: ${chosen.unavailable}. Choose another effort.`
    : 'The effort you had chosen is not part of this ride. Choose another.'
  targetId.value = undefined
}, { immediate: true })

watch(jumps, async () => {
  await nextTick()
  panel.value?.scrollIntoView({ block: 'nearest' })
  effortSelect.value?.focus({ preventScroll: true })
})

const requestQuery = computed(() => {
  if (!target.value) return undefined
  const { briefing: _briefing, offset: _offset, limit: _limit, ...query } = appliedQuery.value as Record<string, unknown>
  return { ...query, target: target.value.id, ...pins.value }
})
const requestKey = computed(() => requestQuery.value && JSON.stringify([props.ride.course.slug, requestQuery.value]))

const answer = shallowRef<{ key: string, response?: CompareResponse, error?: string, cancelled?: boolean }>()
/** The last equipment answered for, which the selects are drawn from while the next is timed. */
const offered = shallowRef<CompareResponse>()
const progress = shallowRef<{ done: number, total: number }>()
/** The whole-Ride winner of the request being searched, known before its quickest rival. */
const incumbent = ref<string>()
/** Searches already finished, so going back to an effort does not repeat one. */
const searched = new Map<string, string>()
let running: AbortController | undefined

function stop() {
  running?.abort()
  running = undefined
  progress.value = undefined
}

async function load() {
  const key = requestKey.value
  const query = requestQuery.value
  stop()
  if (key && answer.value?.key === key && answer.value.response) return
  incumbent.value = undefined
  if (!key || !query) return
  const { signal } = running = new AbortController()
  answer.value = undefined
  const url = `/api/recommend/compare/${props.ride.course.slug}`
  const ask = (fastest?: string) => $fetch<CompareResponse>(url, { query: { ...query, fastest }, signal })
  try {
    let response = await ask(searched.get(key))
    if (response.status === 'search' && !signal.aborted) {
      offered.value = response
      incumbent.value = response.search.incumbent
      const fastest = await searchTarget(response.search, signal, (done, total) => {
        if (!signal.aborted) progress.value = { done, total }
      })
      searched.set(key, fastest)
      response = await ask(fastest)
    }
    if (signal.aborted) return
    if (response.status === 'search') throw new Error('The search answer was not accepted')
    offered.value = response
    answer.value = { key, response }
  } catch (error) {
    if (signal.aborted) return
    const stalled = (error as { statusCode?: number }).statusCode === 422
    answer.value = { key, error: stalled ? 'This rider cannot finish this ride with these setups.' : 'Could not time this comparison.' }
  }
  progress.value = undefined
}

function cancel() {
  const key = requestKey.value
  stop()
  if (key) answer.value = { key, cancelled: true }
}

watch(requestKey, load, { immediate: true })
onScopeDispose(stop)

const current = computed(() => answer.value && answer.value.key === requestKey.value ? answer.value : undefined)
const response = computed(() => current.value?.response)
const result = computed<CompareResult | undefined>(() => response.value?.status === 'ok' ? response.value : undefined)

/** A side's setup where the rider has not chosen one. */
const suggestedId = (side: CompareSide) => result.value?.[side].id ?? (side === 'a' ? incumbent.value : undefined)
const options = computed(() => target.value ? offered.value?.options : undefined)

const status = computed(() => {
  if (!open.value) return ''
  if (!targets.value) return refreshFailed.value ? 'Could not update the ride, so there is nothing to compare.' : 'Updating the ride…'
  if (!target.value) return ''
  return current.value ? '' : 'Comparing setups…'
})

const problem = computed(() => {
  const found = response.value
  if (found?.status !== 'problem') return undefined
  if (found.problem === 'too-few') return 'Fewer than two setups are eligible for this ride, so there is nothing to compare.'
  if (found.problem === 'target-unavailable') return 'This effort cannot be timed on this ride. Choose another.'
  const sides = found.sides?.map(side => side.toUpperCase()).join(' and ')
  if (found.problem === 'not-timeable') return `Setup ${sides} cannot finish this ride, so it cannot be timed.`
  const missing = found.sides?.filter(side => !pins.value?.[side]).map(side => side.toUpperCase())
  if (missing?.length) return `Setup ${missing.join(' and ')} is missing. Choose a replacement.`
  return `Setup ${sides} is not available on this ride under your search, filters, Garage and the race rules. Choose a replacement.`
})

const SIDES: CompareSide[] = ['a', 'b']

/** The chosen or suggested setup of a side, as `frameId` and `wheelKey`. */
function picked(side: CompareSide): { frameId?: number, wheelKey?: string } {
  const invalid = response.value?.status === 'problem' && response.value.sides?.includes(side) && response.value.problem === 'invalid-setup'
  if (invalid) return {}
  const id = pins.value ? pins.value[side] : suggestedId(side)
  if (!id) return {}
  const colon = id.indexOf(':')
  return { frameId: Number(id.slice(0, colon)), wheelKey: id.slice(colon + 1) }
}

const frameOf = (frameId: number | undefined): CompareFrameOption | undefined => options.value?.frames.find(frame => frame.frameId === frameId)
const wheelsFor = (frame: CompareFrameOption | undefined): CompareWheelOption[] =>
  frame && !frame.fixedWheels ? options.value!.wheels.filter(wheel => isWheelsetCompatible(frame, wheel) && matchesSearch(options.value!.search, frame.frameName, wheel.name)) : []

function pin(side: CompareSide, frameId: number, wheelKey?: string) {
  const frame = frameOf(frameId)
  if (!frame) return
  const wheels = wheelsFor(frame)
  const wheel = wheels.find(entry => entry.key === wheelKey) ?? wheels[0]
  const id = `${frameId}:${frame.fixedWheels ? '' : wheel?.key ?? ''}`
  const other = side === 'a' ? 'b' : 'a'
  // Where the other side has no setup yet, it starts from the same one. A side
  // a link left out stays empty until the rider chooses it.
  const otherId = pins.value ? pins.value[other] : suggestedId(other) ?? id
  pins.value = side === 'a' ? { a: id, b: otherId } : { a: otherId, b: id }
}

const frameLabel = (frame: CompareFrameOption) => frame.upgradeStage === undefined ? frame.frameName : `${frame.frameName} (stage ${frame.upgradeStage})`

const sideName = (side: CompareSide) => {
  if (pins.value) return side.toUpperCase()
  return side === 'a' ? 'A · Fastest overall' : 'B · Fastest on this effort'
}

function setupText(setup: CompareSetup) {
  const stage = setup.upgradeStage === undefined ? '' : ` (stage ${setup.upgradeStage})`
  return `${setup.frameName}${stage}${setup.wheelsetName ? ` + ${setup.wheelsetName}` : ''}`
}

function timeText(seconds: number) {
  const tenths = Math.round(seconds * 10)
  const hours = Math.floor(tenths / 36000)
  const minutes = Math.floor(tenths % 36000 / 600)
  const rest = (tenths % 600 / 10).toFixed(1).padStart(4, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

const gapSentence = (gapSec: number) => gapSec === 0 ? 'B is equal to A' : `B is ${formatSetupGap(gapSec)} than A`

const sameWinner = computed(() => result.value?.mode === 'suggested' && result.value.a.id === result.value.b.id)

const km = (metres: number) => (metres / 1000).toFixed(2)
function stretchName(fromM: number, toM: number) {
  const within = (range: { fromM: number, toM: number }) => fromM >= range.fromM - 0.5 && toM <= range.toM + 0.5
  const names = [
    target.value && within(target.value) ? target.value.name : undefined,
    ...props.facts.keySections.filter(section => section.passes.some(within)).map(section => `Key section ${section.number}`)
  ]
  return names.filter(Boolean).join(', ')
}

const rows = computed(() => {
  let total = 0
  return (result.value?.rows ?? []).map((row) => {
    total += row.gapSec
    return { ...row, total, name: stretchName(row.fromM, row.toM) }
  })
})

const WIDTH = 1000
const PROFILE_HEIGHT = 80
const GAP_HEIGHT = 120

const chart = computed(() => {
  const found = result.value
  const profile = settled.value?.profile()
  if (!found || !target.value) return undefined
  const totalM = found.points.at(-1)!.atM
  const x = (atM: number) => (atM / totalM * WIDTH).toFixed(1)
  const scale = Math.max(0.1, ...found.points.map(point => Math.abs(point.gapSec)))
  const y = (gapSec: number) => (GAP_HEIGHT / 2 - gapSec / scale * (GAP_HEIGHT / 2 - 6)).toFixed(1)
  const outline = profile?.points.map(point => `${(point.x * WIDTH).toFixed(1)},${(PROFILE_HEIGHT - 4 - point.y * (PROFILE_HEIGHT - 8)).toFixed(1)}`).join(' L')
  return {
    area: outline ? `M0,${PROFILE_HEIGHT} L${outline} L${WIDTH},${PROFILE_HEIGHT} Z` : undefined,
    line: `M${found.points.map(point => `${x(point.atM)},${y(point.gapSec)}`).join(' L')}`,
    targetX: x(target.value.fromM),
    targetWidth: ((target.value.toM - target.value.fromM) / totalM * WIDTH).toFixed(1),
    scale,
    totalKm: (totalM / 1000).toFixed(1),
    label: `Cumulative gap, B minus A, over ${(totalM / 1000).toFixed(1)} km. It ends with ${gapSentence(found.finishGapSec)}. The section table has the numbers.`
  }
})

const SELECT_CLASS = 'w-full min-w-0 rounded-md border border-default bg-default px-2 py-1.5 text-sm text-highlighted disabled:opacity-60'
const LINK_CLASS = 'cursor-pointer text-toned underline decoration-rule-strong hover:text-highlighted'
</script>

<template>
  <div
    ref="panel"
    class="mt-4 border-t border-default pt-3"
  >
    <h3>
      <button
        type="button"
        class="cursor-pointer font-semibold font-heading text-highlighted underline decoration-rule-strong"
        :aria-expanded="open"
        :aria-controls="panelId"
        @click="open = !open"
      >
        Compare setups
      </button>
    </h3>

    <div
      v-if="open"
      :id="panelId"
      class="mt-3 space-y-3"
    >
      <p class="text-muted">
        Two setups on one effort, and what the difference costs over the whole ride. This page's link keeps the effort and any setups you choose; suggested setups are worked out again for whoever opens it.
      </p>
      <div>
        <label
          :for="effortId"
          class="mb-1 block font-medium text-highlighted"
        >Effort</label>
        <select
          :id="effortId"
          ref="effortSelect"
          :class="SELECT_CLASS"
          :value="targetId ?? ''"
          @change="chooseTarget(($event.target as HTMLSelectElement).value)"
        >
          <option value="">
            Choose an effort…
          </option>
          <optgroup
            v-for="group in groups"
            :key="group.kind"
            :label="group.label"
          >
            <option
              v-for="effort in group.efforts"
              :key="effort.id"
              :value="effort.id"
              :disabled="Boolean(effort.unavailable)"
            >
              {{ effort.label }}{{ effort.unavailable ? ` (${effort.unavailable})` : '' }}
            </option>
          </optgroup>
        </select>
        <p
          v-if="notice"
          role="alert"
          class="mt-1 text-toned"
        >
          {{ notice }}
        </p>
      </div>

      <template v-if="options">
        <p
          v-if="options.garageFallback.frames || options.garageFallback.wheels"
          class="text-toned"
        >
          Your Garage has no {{ [options.garageFallback.frames ? 'bikes' : '', options.garageFallback.wheels ? 'wheels' : ''].filter(Boolean).join(' or ') }}, so all eligible ones are offered.
        </p>
        <div
          v-if="offered?.status !== 'problem' || offered.problem !== 'too-few'"
          class="grid gap-3 sm:grid-cols-2"
        >
          <fieldset
            v-for="side in SIDES"
            :key="side"
            class="min-w-0 space-y-1.5"
          >
            <legend class="mb-1 font-medium text-highlighted">
              {{ sideName(side) }}
            </legend>
            <select
              :class="SELECT_CLASS"
              :aria-label="`Setup ${side.toUpperCase()} frame`"
              :value="picked(side).frameId ?? ''"
              :disabled="options.frames.length === 1 && options.frames[0]!.source === 'supplied' && picked(side).frameId !== undefined"
              @change="pin(side, Number(($event.target as HTMLSelectElement).value), picked(side).wheelKey)"
            >
              <option
                value=""
                disabled
              >
                Choose a frame…
              </option>
              <option
                v-for="frame in options.frames"
                :key="frame.frameId"
                :value="frame.frameId"
              >
                {{ frameLabel(frame) }}{{ frame.source === 'supplied' ? ' · supplied by the organiser' : '' }}
              </option>
            </select>
            <select
              :class="SELECT_CLASS"
              :aria-label="`Setup ${side.toUpperCase()} wheels`"
              :value="picked(side).wheelKey ?? ''"
              :disabled="!wheelsFor(frameOf(picked(side).frameId)).length"
              @change="pin(side, picked(side).frameId!, ($event.target as HTMLSelectElement).value)"
            >
              <option
                v-if="frameOf(picked(side).frameId)?.fixedWheels"
                value=""
              >
                Built-in wheels
              </option>
              <option
                v-for="wheel in wheelsFor(frameOf(picked(side).frameId))"
                :key="wheel.key"
                :value="wheel.key"
              >
                {{ wheel.name }}
              </option>
            </select>
          </fieldset>
        </div>
      </template>

      <button
        v-if="pins"
        type="button"
        :class="LINK_CLASS"
        @click="pins = undefined"
      >
        Show fastest on this effort
      </button>

      <p
        role="status"
        class="text-muted"
      >
        {{ status }}
      </p>
      <div
        v-if="progress"
        class="space-y-1 text-toned"
      >
        <progress
          class="w-full"
          aria-label="Setups timed"
          :value="progress.done"
          :max="progress.total"
        />
        <p>
          {{ progress.done.toLocaleString('en') }} of {{ progress.total.toLocaleString('en') }} distinct setups timed on this effort. A long ride can take a few minutes.
          <button
            type="button"
            :class="LINK_CLASS"
            @click="cancel()"
          >
            Cancel search
          </button>
        </p>
      </div>
      <p
        v-if="current?.cancelled"
        class="text-toned"
      >
        Search cancelled, so no setup is named fastest on this effort.
        <button
          type="button"
          :class="LINK_CLASS"
          @click="load()"
        >
          Search again
        </button>
      </p>
      <p
        v-if="problem"
        class="text-toned"
      >
        {{ problem }}
      </p>
      <div
        v-if="current?.error"
        role="alert"
        class="text-toned"
      >
        {{ current.error }}
        <button
          type="button"
          :class="LINK_CLASS"
          @click="load()"
        >
          Try again
        </button>
      </div>

      <section
        v-if="result && target"
        aria-label="Comparison result"
        class="space-y-2"
      >
        <p class="font-medium text-highlighted">
          {{ target.label }}
        </p>
        <p
          v-if="sameWinner"
          class="text-toned"
        >
          {{ setupText(result.a) }} is the fastest over the whole ride and also on this effort. Change either setup above to compare it with another.
        </p>
        <template v-else>
          <dl class="space-y-1">
            <div
              v-for="side in SIDES"
              :key="side"
            >
              <dt class="inline font-medium text-highlighted">
                {{ sideName(side) }}:
              </dt>
              <dd class="inline text-toned">
                {{ setupText(result[side]) }} · effort {{ timeText(result[side].targetSec) }} · ride {{ timeText(result[side].finishSec) }}
              </dd>
            </div>
          </dl>
          <p class="text-highlighted">
            <span class="block">On this effort: {{ gapSentence(result.targetGapSec) }}.</span>
            <span class="block">Over the whole ride: {{ gapSentence(result.finishGapSec) }}.</span>
          </p>

          <details>
            <summary class="w-fit cursor-pointer text-toned underline decoration-rule-strong">
              Section table and gap chart
            </summary>
            <figure
              v-if="chart"
              class="mt-3"
            >
              <figcaption class="text-xs text-muted">
                Cumulative gap (B minus A) under the elevation profile. Above the middle line B is behind, below it B is ahead. Scale ±{{ chart.scale.toFixed(1) }} s. The shaded part is the chosen effort.
              </figcaption>
              <svg
                :viewBox="`0 0 ${WIDTH} ${PROFILE_HEIGHT + GAP_HEIGHT}`"
                preserveAspectRatio="none"
                class="mt-2 h-48 w-full"
                role="img"
                :aria-label="chart.label"
              >
                <rect
                  :x="chart.targetX"
                  y="0"
                  :width="chart.targetWidth"
                  :height="PROFILE_HEIGHT + GAP_HEIGHT"
                  fill="currentColor"
                  class="text-primary"
                  opacity="0.12"
                />
                <path
                  v-if="chart.area"
                  :d="chart.area"
                  fill="currentColor"
                  class="text-muted"
                  opacity="0.3"
                />
                <g :transform="`translate(0 ${PROFILE_HEIGHT})`">
                  <line
                    x1="0"
                    :x2="WIDTH"
                    :y1="GAP_HEIGHT / 2"
                    :y2="GAP_HEIGHT / 2"
                    class="stroke-rule-strong"
                    stroke-dasharray="4 4"
                    vector-effect="non-scaling-stroke"
                  />
                  <path
                    :d="chart.line"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    class="text-primary"
                    vector-effect="non-scaling-stroke"
                    data-gap-line
                  />
                </g>
              </svg>
              <p
                class="flex justify-between text-xs text-muted"
                aria-hidden="true"
              >
                <span>Start</span><span>{{ chart.totalKm }} km</span>
              </p>
            </figure>
            <div
              tabindex="0"
              role="region"
              aria-label="Section gaps"
              class="mt-3 max-h-80 overflow-auto"
            >
              <table class="w-full text-xs">
                <caption class="pb-1 text-left text-muted">
                  How the gap changes, stretch by stretch (B compared with A)
                </caption>
                <thead class="text-muted">
                  <tr class="border-b border-default">
                    <th
                      scope="col"
                      class="py-1 text-left font-medium"
                    >
                      Stretch (km)
                    </th>
                    <th
                      scope="col"
                      class="py-1 pl-2 text-right font-medium"
                    >
                      B here
                    </th>
                    <th
                      scope="col"
                      class="py-1 pl-2 text-right font-medium"
                    >
                      B so far
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="row in rows"
                    :key="row.fromM"
                    class="border-b border-default"
                  >
                    <th
                      scope="row"
                      class="py-1 text-left font-normal"
                    >
                      {{ km(row.fromM) }}–{{ km(row.toM) }}<span
                        v-if="row.name"
                        class="block text-muted"
                      >{{ row.name }}</span>
                    </th>
                    <td class="py-1 pl-2 text-right">
                      {{ formatSetupGap(row.gapSec) }}
                    </td>
                    <td class="py-1 pl-2 text-right">
                      {{ formatSetupGap(row.total) }}
                    </td>
                  </tr>
                </tbody>
                <tfoot class="font-medium text-highlighted">
                  <tr>
                    <th
                      scope="row"
                      class="py-1 text-left"
                    >
                      Chosen effort total
                    </th>
                    <td
                      colspan="2"
                      class="py-1 text-right"
                    >
                      {{ formatSetupGap(result.targetGapSec) }}
                    </td>
                  </tr>
                  <tr>
                    <th
                      scope="row"
                      class="py-1 text-left"
                    >
                      Whole ride
                    </th>
                    <td
                      colspan="2"
                      class="py-1 text-right"
                    >
                      {{ formatSetupGap(result.finishGapSec) }}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </details>
        </template>
        <p class="text-xs text-muted">
          Modelled times for one rider riding each setup from the start. They do not predict staying in the bunch, scoring points or winning.
        </p>
      </section>
    </div>
  </div>
</template>

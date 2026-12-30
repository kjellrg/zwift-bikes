<script setup lang="ts">
import type { CompareFrameOption, CompareResponse, CompareResult, CompareSetup, CompareSide, CompareWheelOption } from '#shared/types/compare'
import type { CourseFacts } from '#shared/utils/courseFacts'
import { distanceText } from '#shared/utils/courseWording'
import { isWheelsetCompatible, matchesSearch } from '#shared/utils/scoring'
import { effortWindow, formatSetupGap, gapTakeaway } from '#shared/utils/setupGap'
import { SILHOUETTE_MIN_SPAN_M } from '#shared/utils/silhouette'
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
  editing[side] = true
}

const frameLabel = (frame: CompareFrameOption) => frame.upgradeStage === undefined ? frame.frameName : `${frame.frameName} (stage ${frame.upgradeStage})`

const sideTitle = (side: CompareSide) => {
  if (pins.value) return 'Chosen setup'
  return side === 'a' ? 'Fastest overall' : 'Fastest on this effort'
}

/** The sides whose selects the rider has opened. */
const editing = reactive({ a: false, b: false })
/** A side with nothing to show has to be chosen, so its selects stay out. */
const mustChoose = (side: CompareSide) => Boolean(pins.value) && picked(side).frameId === undefined

/** What a side's card says of its setup. */
function card(side: CompareSide) {
  const { frameId, wheelKey } = picked(side)
  const frame = frameOf(frameId)
  if (!frame) {
    if (current.value?.cancelled) return { name: 'Not named', detail: 'The search was cancelled.' }
    return { name: current.value ? 'No setup' : 'Working it out…', detail: '' }
  }
  const wheels = frame.fixedWheels ? 'Built-in wheels' : options.value!.wheels.find(wheel => wheel.key === wheelKey)?.name
  const stage = frame.upgradeStage === undefined ? undefined : `Stage ${frame.upgradeStage}`
  const supplied = frame.source === 'supplied' ? 'Supplied by the organiser' : undefined
  return { name: frame.frameName, detail: [wheels, stage, supplied].filter(Boolean).join(' · ') }
}

function setupText(setup: CompareSetup) {
  const stage = setup.upgradeStage === undefined ? '' : ` (stage ${setup.upgradeStage})`
  return `${setup.frameName}${stage}${setup.wheelsetName ? ` + ${setup.wheelsetName}` : ''}`
}

const gapClass = (gapSec: number) => gapSec === 0 ? 'text-highlighted' : gapSec < 0 ? 'text-success' : 'text-error'

/** The effort on show in the picker, which outlives a refresh like its list. */
const shownTarget = computed(() => offeredTargets.value.find(effort => effort.id === targetId.value && !effort.unavailable))

const reset = () => {
  pins.value = undefined
  editing.a = editing.b = false
}

const gapSentence = (gapSec: number) => gapSec === 0 ? 'B is equal to A' : `B is ${formatSetupGap(gapSec)} than A`

const sameWinner = computed(() => result.value?.mode === 'suggested' && result.value.a.id === result.value.b.id)

const km = (metres: number) => (metres / 1000).toFixed(1)
const signedGap = (gapSec: number) => {
  const size = Math.abs(gapSec).toFixed(1)
  return `${size === '0.0' ? '' : gapSec > 0 ? '+' : '−'}${size} s`
}

interface Stretch {
  fromM: number
  toM: number
  gapSec: number
  chosen: boolean
  /** The effort or Key section it is part of; unset on the road between them. */
  feature?: string
  lap?: string
}

const EFFORT_NAMES = { climb: 'Climb', ramp: 'Ramp', gravel: 'Gravel' }
/** A name as it reads mid-sentence: an effort with none of its own is "the climb", a Finish "the final 300 m". */
const inSentence = (name: string) => Object.values(EFFORT_NAMES).includes(name) || name.startsWith('Final ') ? `the ${name.toLowerCase()}` : name
const within = (stretch: { fromM: number, toM: number }, range: { fromM: number, toM: number }) => stretch.fromM >= range.fromM - 0.5 && stretch.toM <= range.toM + 0.5

function nameStretch(row: { fromM: number, toM: number }): Pick<Stretch, 'chosen' | 'feature' | 'lap'> {
  const effort = target.value
  if (effort && within(row, effort)) {
    // A label is the name, the lap or Lead-in if it says one, and the range.
    const place = effort.label.slice(effort.name.length + 3).split(' · ')
    return { chosen: true, feature: effort.name, lap: place.length > 1 ? place[0] : undefined }
  }
  const pass = props.facts.keySections.flatMap(section => section.passes).find(pass => within(row, pass))
  return {
    chosen: false,
    feature: pass?.efforts.map(part => part.name ?? EFFORT_NAMES[part.kind]).join(' + '),
    lap: pass?.lap ? `Lap ${pass.lap}` : undefined
  }
}

const rows = computed(() => {
  const stretches: Stretch[] = []
  for (const row of result.value?.rows ?? []) {
    const stretch = { ...row, ...nameStretch(row) }
    const last = stretches.at(-1)
    // The chosen effort is one row, however many Key sections cut it.
    if (stretch.chosen && last?.chosen) {
      last.toM = stretch.toM
      last.gapSec += stretch.gapSec
    } else {
      stretches.push(stretch)
    }
  }
  let total = 0
  return stretches.map((stretch, i) => {
    total += stretch.gapSec
    const next = stretches[i + 1]?.feature
    const road = next ? `${i ? 'Approach' : 'Start'} to ${inSentence(next)}` : 'Run to the finish'
    return { ...stretch, total, name: stretch.feature ? [stretch.feature, stretch.lap].filter(Boolean).join(' · ') : road }
  })
})

// The chart's height in the SVG's units is also its height in pixels, so the
// HTML labels laid over the stretched SVG share its vertical positions.
const WIDTH = 1000
const HEIGHT = 200
const PROFILE_TOP = 16
const PROFILE_BOTTOM = 80
const PROFILE_FLOOR = 8
const GAP_TOP = 96
const GAP_BOTTOM = 192
const GAP_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600]
const KM_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100]

const signedSeconds = (seconds: number) => {
  const size = Number(Math.abs(seconds).toFixed(1))
  return `${size === 0 ? '' : seconds > 0 ? '+' : '−'}${size} s`
}

const range = ref<'ride' | 'effort'>('ride')
const RANGES = [{ value: 'ride', label: 'Whole ride' }, { value: 'effort', label: 'This effort' }] as const
const detailsOpen = ref(true)

const takeaway = computed(() => result.value && target.value
  ? gapTakeaway(result.value.targetGapSec, result.value.finishGapSec, inSentence(target.value.name))
  : '')

/** Elevation at `atM`, between the two profile points around it. */
function elevationAt(points: readonly { distanceM: number, elevationM: number }[], atM: number) {
  const after = points.findIndex(point => point.distanceM >= atM)
  if (after <= 0) return points.at(after)!.elevationM
  const a = points[after - 1]!
  const b = points[after]!
  return a.elevationM + (b.elevationM - a.elevationM) * ((atM - a.distanceM) / (b.distanceM - a.distanceM || 1))
}

const chart = computed(() => {
  const found = result.value
  const profile = settled.value?.profile()
  const effort = target.value
  if (!found || !effort) return undefined
  const totalM = found.points.at(-1)!.atM
  const zoomed = range.value === 'effort'
  const view = zoomed ? effortWindow(effort, totalM) : { fromM: 0, toM: totalM }
  const spanM = view.toM - view.fromM
  const percent = (atM: number) => (atM - view.fromM) / spanM * 100
  const x = (atM: number) => (percent(atM) * WIDTH / 100).toFixed(1)
  const shown = (atM: number) => atM >= view.fromM - 0.5 && atM <= view.toM + 0.5
  const points = found.points.filter(point => shown(point.atM))

  const gaps = points.map(point => point.gapSec)
  // The whole Ride is read against level terms; a zoom, against its own gaps.
  const low = Math.min(...gaps, ...(zoomed ? [] : [0]))
  const high = Math.max(...gaps, ...(zoomed ? [] : [0]))
  const step = GAP_STEPS.find(size => (high - low) / size <= 2.5) ?? GAP_STEPS.at(-1)!
  const bottom = Math.floor(low / step + 1e-6)
  const top = Math.max(bottom + 1, Math.ceil(high / step - 1e-6))
  const y = (gapSec: number) => GAP_BOTTOM - (gapSec / step - bottom) / (top - bottom) * (GAP_BOTTOM - GAP_TOP)

  const [fromKm, toKm, spanKm] = [view.fromM / 1000, view.toM / 1000, spanM / 1000]
  const kmStep = KM_STEPS.find(size => spanKm / size <= 6) ?? KM_STEPS.at(-1)!
  const firstTick = Math.ceil(fromKm / kmStep)
  const ticks = Array.from({ length: Math.floor(toKm / kmStep) - firstTick + 1 }, (_, i) => Number(((firstTick + i) * kmStep).toFixed(1)))
    .map(at => ({ at, percent: percent(at * 1000) }))
    // Clear of the edges when zoomed; of the total at the end of a whole Ride.
    .filter(tick => zoomed ? tick.percent > 6 && tick.percent < 94 : tick.percent < 88)

  const gapAt = (atM: number) => points.reduce((best, point) => Math.abs(point.atM - atM) < Math.abs(best.atM - atM) ? point : best).gapSec
  const dots = [effort.fromM, effort.toM, view.toM].map(atM => ({ left: `${percent(atM)}%`, top: `${y(gapAt(atM))}px` }))

  // The effort's name sits beside its shading, on whichever side has room; zoomed, the shading is wide enough to hold it.
  const effortLabel = zoomed
    ? { text: effort.name, style: { left: `${percent(effort.fromM)}%`, maxWidth: `${percent(effort.toM) - percent(effort.fromM)}%` } }
    : percent(effort.fromM) > 35
      ? { text: `${effort.name} →`, style: { right: `${100 - percent(effort.fromM)}%`, maxWidth: `${percent(effort.fromM)}%` } }
      : { text: `← ${effort.name}`, style: { left: `${percent(effort.toM)}%`, maxWidth: `${100 - percent(effort.toM)}%` } }

  let area: string | undefined
  if (profile?.points.length) {
    const road = [
      { distanceM: view.fromM, elevationM: elevationAt(profile.points, view.fromM) },
      ...profile.points.filter(point => point.distanceM > view.fromM && point.distanceM < view.toM),
      { distanceM: view.toM, elevationM: elevationAt(profile.points, view.toM) }
    ]
    const heights = road.map(point => point.elevationM)
    const floorM = Math.min(...heights)
    const riseM = Math.max(Math.max(...heights) - floorM, SILHOUETTE_MIN_SPAN_M)
    // The floor keeps flat road at the lowest point on show visible.
    const outline = road.map(point => `${x(point.distanceM)},${(PROFILE_BOTTOM - PROFILE_FLOOR - (point.elevationM - floorM) / riseM * (PROFILE_BOTTOM - PROFILE_FLOOR - PROFILE_TOP)).toFixed(1)}`).join(' L')
    area = `M0,${PROFILE_BOTTOM} L${outline} L${WIDTH},${PROFILE_BOTTOM} Z`
  }

  return {
    area,
    line: `M${points.map(point => `${x(point.atM)},${y(point.gapSec).toFixed(1)}`).join(' L')}`,
    targetX: x(effort.fromM),
    targetWidth: ((effort.toM - effort.fromM) / spanM * WIDTH).toFixed(1),
    yTicks: Array.from({ length: top - bottom + 1 }, (_, i) => (bottom + i) * step).map(gapSec => ({ label: signedSeconds(gapSec), y: y(gapSec) })),
    xTicks: [
      // A phone has room for every other tick, and none close to the total.
      ...ticks.map((tick, i) => ({ label: `${tick.at} km`, left: `${tick.percent}%`, class: [tick.percent ? '-translate-x-1/2' : '', i % 2 || (!zoomed && tick.percent > 80) ? 'max-sm:hidden' : ''] })),
      ...(zoomed ? [] : [{ label: `${Number(toKm.toFixed(1))} km`, left: '100%', class: ['-translate-x-1/2'] }])
    ],
    dots,
    end: { label: signedSeconds(gapAt(view.toM)), top: dots[2]!.top },
    effortLabel,
    label: zoomed
      ? `Cumulative gap, B minus A, around ${effort.name}, from ${km(view.fromM)} to ${km(view.toM)} km. The section table has the numbers.`
      : `Cumulative gap, B minus A, over ${spanKm.toFixed(1)} km. It ends with ${gapSentence(found.finishGapSec)}. The section table has the numbers.`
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
        class="flex w-full cursor-pointer items-center gap-3 rounded-lg border border-primary/50 bg-primary/10 px-4 py-3 text-left hover:border-primary"
        :aria-expanded="open"
        :aria-controls="panelId"
        :aria-labelledby="`${panelId}-title`"
        :aria-describedby="`${panelId}-about`"
        @click="open = !open"
      >
        <span class="min-w-0 flex-1">
          <span
            :id="`${panelId}-title`"
            class="block text-lg font-semibold font-heading text-highlighted"
          >Compare setups</span>
          <span
            :id="`${panelId}-about`"
            class="block text-toned"
          >Two setups on one effort, and what the difference costs over the whole ride.</span>
        </span>
        <span
          class="flex shrink-0 items-center gap-1 font-semibold text-primary"
          aria-hidden="true"
        >
          {{ open ? 'Hide' : 'Show' }}
          <UIcon
            name="i-lucide-chevron-down"
            class="size-5"
            :class="open ? 'rotate-180' : ''"
          />
        </span>
      </button>
    </h3>

    <div
      v-if="open"
      :id="panelId"
      class="mt-3 space-y-3"
    >
      <p class="text-muted">
        This page's link keeps the effort and any setups you choose; suggested setups are worked out again for whoever opens it.
      </p>
      <div>
        <!-- The native select lies unseen over the bar, so the picker, its
             groups and its keyboard handling stay the browser's own. -->
        <div class="relative flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-default bg-default py-2.5 pr-10 pl-3 has-[select:focus-visible]:outline-2 has-[select:focus-visible]:outline-offset-2 has-[select:focus-visible]:outline-primary">
          <label
            :for="effortId"
            class="text-muted"
          >Target effort</label>
          <template v-if="shownTarget">
            <span
              class="font-semibold text-highlighted"
              aria-hidden="true"
              data-effort-name
            >{{ shownTarget.name }}</span>
            <span
              class="text-toned"
              aria-hidden="true"
              data-effort-place
            >{{ shownTarget.label.slice(shownTarget.name.length + 3) }}</span>
            <span
              class="ml-auto text-highlighted"
              aria-hidden="true"
            >{{ distanceText(shownTarget.toM - shownTarget.fromM) }}</span>
          </template>
          <span
            v-else
            class="text-highlighted"
            aria-hidden="true"
          >Choose an effort…</span>
          <UIcon
            name="i-lucide-chevron-down"
            class="absolute right-3 size-4 text-muted"
          />
          <select
            :id="effortId"
            ref="effortSelect"
            class="absolute inset-0 h-full w-full cursor-pointer bg-default text-highlighted opacity-0"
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
        </div>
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
          <div
            v-for="side in SIDES"
            :key="side"
            role="group"
            :aria-labelledby="`${panelId}-${side}`"
            class="min-w-0 rounded-lg bg-accented p-4"
          >
            <div class="flex items-center gap-2">
              <h4
                :id="`${panelId}-${side}`"
                class="flex items-center gap-2 font-semibold text-highlighted"
              >
                <span class="flex size-6 shrink-0 items-center justify-center rounded bg-inverted text-xs text-inverted">{{ side.toUpperCase() }}</span>
                {{ sideTitle(side) }}
              </h4>
              <button
                v-if="!mustChoose(side)"
                type="button"
                class="ml-auto cursor-pointer font-semibold text-primary hover:underline"
                :aria-label="`${editing[side] ? 'Done changing' : 'Change'} setup ${side.toUpperCase()}`"
                :aria-expanded="editing[side]"
                @click="editing[side] = !editing[side]"
              >
                {{ editing[side] ? 'Done' : 'Change' }}
              </button>
            </div>
            <template v-if="!mustChoose(side)">
              <p class="mt-3 text-base font-semibold text-highlighted">
                {{ card(side).name }}
              </p>
              <p class="text-toned">
                {{ card(side).detail }}
              </p>
            </template>
            <div
              v-if="editing[side] || mustChoose(side)"
              class="mt-3 space-y-1.5"
            >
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
            </div>
          </div>
        </div>
      </template>

      <button
        v-if="pins"
        type="button"
        :class="LINK_CLASS"
        @click="reset()"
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
        <p
          v-if="sameWinner"
          class="text-toned"
        >
          {{ setupText(result.a) }} is the fastest over the whole ride and also on this effort. Change either setup above to compare it with another.
        </p>
        <template v-else>
          <dl class="grid gap-3 py-2 sm:grid-cols-2">
            <div class="px-4">
              <dt class="text-highlighted">
                B on {{ target.name }}
              </dt>
              <dd
                class="text-2xl font-bold font-heading"
                :class="gapClass(result.targetGapSec)"
              >
                {{ formatSetupGap(result.targetGapSec) }}
              </dd>
            </div>
            <div class="px-4">
              <dt class="text-highlighted">
                B over the whole ride
              </dt>
              <dd
                class="text-2xl font-bold font-heading"
                :class="gapClass(result.finishGapSec)"
              >
                {{ formatSetupGap(result.finishGapSec) }}
              </dd>
            </div>
          </dl>

          <p
            class="px-4 text-highlighted"
            data-takeaway
          >
            {{ takeaway }}
          </p>

          <details
            :open="detailsOpen"
            @toggle="detailsOpen = ($event.target as HTMLDetailsElement).open"
          >
            <summary class="w-fit cursor-pointer text-toned underline decoration-rule-strong">
              Section table and gap chart
            </summary>
            <div
              role="group"
              aria-label="Chart range"
              class="mt-3 inline-flex rounded-md border border-default p-0.5 text-xs"
            >
              <button
                v-for="option in RANGES"
                :key="option.value"
                type="button"
                class="cursor-pointer rounded px-2.5 py-1 font-semibold"
                :class="range === option.value ? 'bg-inverted text-inverted' : 'text-toned hover:text-highlighted'"
                :aria-pressed="range === option.value"
                @click="range = option.value"
              >
                {{ option.label }}
              </button>
            </div>
            <figure
              v-if="chart"
              class="mt-2"
            >
              <figcaption class="text-xs text-muted">
                Modelled time compared with A. Above 0 s B is behind, below it B is ahead. The shaded part is the chosen effort.
              </figcaption>
              <div class="mt-2 grid grid-cols-[2.75rem_minmax(0,1fr)_4rem] text-xs text-muted">
                <div
                  class="relative h-50"
                  aria-hidden="true"
                >
                  <span
                    v-if="chart.area"
                    class="absolute left-0 top-12 -translate-y-1/2"
                  >Elev.</span>
                  <span
                    v-for="tick in chart.yTicks"
                    :key="tick.y"
                    class="absolute left-0 -translate-y-1/2 whitespace-nowrap"
                    :style="{ top: `${tick.y}px` }"
                    data-gap-tick
                  >{{ tick.label }}</span>
                </div>
                <div class="relative h-50">
                  <svg
                    :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
                    preserveAspectRatio="none"
                    class="block h-full w-full"
                    role="img"
                    :aria-label="chart.label"
                  >
                    <rect
                      :x="chart.targetX"
                      y="0"
                      :width="chart.targetWidth"
                      :height="HEIGHT"
                      fill="currentColor"
                      class="text-primary"
                      opacity="0.15"
                    />
                    <path
                      v-if="chart.area"
                      :d="chart.area"
                      fill="currentColor"
                      class="text-muted"
                      opacity="0.25"
                    />
                    <line
                      v-for="tick in chart.yTicks"
                      :key="tick.y"
                      x1="0"
                      :x2="WIDTH"
                      :y1="tick.y"
                      :y2="tick.y"
                      class="stroke-rule"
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
                  </svg>
                  <span
                    class="absolute top-0 truncate px-1 text-toned"
                    :style="chart.effortLabel.style"
                    aria-hidden="true"
                  >{{ chart.effortLabel.text }}</span>
                  <span
                    v-for="(dot, i) in chart.dots"
                    :key="i"
                    class="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-2 ring-(--ui-bg)"
                    :style="dot"
                    aria-hidden="true"
                  />
                </div>
                <div
                  class="relative h-50"
                  aria-hidden="true"
                >
                  <span
                    class="absolute left-2 -translate-y-1/2 whitespace-nowrap font-semibold text-highlighted"
                    :style="{ top: chart.end.top }"
                    data-gap-end
                  >{{ chart.end.label }}</span>
                </div>
                <div />
                <div
                  class="relative h-5"
                  aria-hidden="true"
                >
                  <span
                    v-for="tick in chart.xTicks"
                    :key="tick.label"
                    class="absolute top-1 whitespace-nowrap"
                    :class="tick.class"
                    :style="{ left: tick.left }"
                  >{{ tick.label }}</span>
                </div>
              </div>
            </figure>
            <div
              tabindex="0"
              role="region"
              aria-label="Section gaps"
              class="mt-3 overflow-auto"
            >
              <table class="w-full text-xs">
                <caption class="pb-1 text-left text-muted">
                  How the gap changes, stretch by stretch (B compared with A)
                </caption>
                <thead class="text-muted">
                  <tr class="border-b border-default">
                    <th
                      scope="col"
                      class="py-1 pl-2 text-left font-medium"
                    >
                      Section
                    </th>
                    <th
                      scope="col"
                      class="py-1 pl-2 text-right font-medium max-sm:hidden"
                    >
                      Distance
                    </th>
                    <th
                      scope="col"
                      class="py-1 pl-2 text-right font-medium"
                    >
                      B vs A
                    </th>
                    <th
                      scope="col"
                      class="py-1 px-2 text-right font-medium"
                    >
                      Cumulative gap
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="row in rows"
                    :key="row.fromM"
                    class="border-b border-default"
                    :class="row.chosen ? 'bg-primary/10 font-semibold text-primary' : ''"
                    :aria-current="row.chosen ? 'true' : undefined"
                  >
                    <th
                      scope="row"
                      class="py-1.5 pl-2 text-left"
                      :class="row.chosen ? 'font-semibold' : 'font-normal'"
                    >
                      {{ row.name }}
                      <span
                        class="block sm:hidden"
                        :class="row.chosen ? '' : 'text-muted'"
                      >{{ km(row.fromM) }}–{{ km(row.toM) }} km</span>
                    </th>
                    <td class="py-1.5 pl-2 text-right whitespace-nowrap max-sm:hidden">
                      {{ km(row.fromM) }}–{{ km(row.toM) }} km
                    </td>
                    <td class="py-1.5 pl-2 text-right">
                      {{ formatSetupGap(row.gapSec) }}
                    </td>
                    <td class="py-1.5 px-2 text-right whitespace-nowrap">
                      {{ signedGap(row.total) }}
                    </td>
                  </tr>
                </tbody>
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

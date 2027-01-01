<script setup lang="ts">
import type { CourseFacts } from '#shared/utils/courseFacts'
import { finishLabel } from '#shared/utils/courseFinish'
import { overlapM } from '#shared/utils/courseKeySections'
import { measuredEdges } from '#shared/utils/courseElevation'
import { SHORTEST_LEAD_IN_KM, type SurfaceSplit } from '#shared/utils/rideFacts'
import { outlineRuns, type OutlinePoint } from '#shared/utils/silhouette'
import type { RecommendRide } from '../../shared/types/recommendRide'
import { bandPieces, sectionLabels } from '../utils/courseMarks'
import { GRADE_STEPS, type GradeStep } from '../utils/gradeSteps'
import { placeNames } from '../utils/labelLayout'

/**
 * The Course hero (see `CONTEXT.md`): the Ride's elevation profile drawn
 * large on a ranking page, in the neutral ink, with its Key sections filled by
 * gradient and labelled where they are, the finish at the right edge, its
 * surfaces on a strip beneath, its sprints and other named climbs named under
 * that and - on a race - its scoring passes starred. Hovering or touching it
 * reads the kilometre, elevation, grade and surface at that point.
 *
 * It is the live resolved Ride's profile (`RecommendRide.profile`), drawn
 * from the very geometry the finish time is simulated over, for the lap
 * count the rider has chosen with the lead-in once - a segment's own stretch
 * of road on a segment page. Ride-only: it never waits for a Ranking, and a
 * route with no measured profile gets a line saying what its terrain is
 * approximated from instead of a drawing of the model's own guess. A lead-in
 * with no measured profile is drawn - it is ridden - but dashed, with a line
 * saying why, and its readout names it approximated instead of reading a
 * grade off the model's straight line.
 *
 * The SVG stretches to its box (`preserveAspectRatio="none"`), so every
 * stroke is `non-scaling` and every label is HTML over it rather than SVG
 * text, which would stretch with the box. Text is placed without measuring
 * (`labelLayout.ts`), for the narrowest width of each breakpoint.
 */
const props = defineProps<{
  /** The live Ride, resolved (`useResolvedRide`): the route over the chosen laps, or the segment on its own geometry. */
  ride: RecommendRide
  /** What the hero draws, in the page's words - for its accessible name. */
  name: string
  facts: CourseFacts
  /** The surface legend's split; absent for a course with no surface mix. */
  surface?: SurfaceSplit
  /** Scoring segments to star, on a race page. */
  scoringSlugs?: string[]
}>()

const shape = computed(() => props.ride.profile())

/**
 * What an unmeasured course is drawn from instead, in the words the
 * ranking's own physics note uses for the same coverage (`courseCoverage`),
 * so the two can never contradict each other.
 */
const unmeasuredLine = computed(() => props.ride.coverage.approximation === 'named-climbs'
  ? 'No measured elevation profile for this ride, so its terrain is approximated from its named climbs, with the rest from its distance and total climbing.'
  : 'No measured elevation profile for this ride, so its terrain is approximated from its distance and total climbing.')

const VIEW_WIDTH = 1000
const VIEW_HEIGHT = 240
const PAD_TOP = 22
const PAD_BOTTOM = 10

const scaleX = (fraction: number) => fraction * VIEW_WIDTH
const scaleY = (height: number) => VIEW_HEIGHT - PAD_BOTTOM - height * (VIEW_HEIGHT - PAD_TOP - PAD_BOTTOM)

const pathOf = (points: readonly OutlinePoint[]) =>
  points.map((point, index) => `${index ? 'L' : 'M'}${scaleX(point.x).toFixed(1)},${scaleY(point.y).toFixed(1)}`).join(' ')
const linePath = computed(() => pathOf(shape.value?.points ?? []))
const areaPath = computed(() => linePath.value ? `${linePath.value} L${VIEW_WIDTH},${VIEW_HEIGHT} L0,${VIEW_HEIGHT} Z` : '')
/** The outline as drawn: an unmeasured lead-in dashed, the rest solid. */
const lineRuns = computed(() => shape.value
  ? outlineRuns(shape.value.points, shape.value.approximatedUntil).map(run => ({ d: pathOf(run.points), approximated: run.approximated }))
  : [])

const scoring = computed(() => new Set(props.scoringSlugs ?? []))

/** The two points of the line either side of a fraction of the Ride, and how far it is from the first to the second. */
function around(at: number) {
  const points = shape.value!.points
  const found = points.findIndex(point => point.x >= at)
  const index = Math.max(1, found === -1 ? points.length - 1 : found)
  const a = points[index - 1]!
  const b = points[index] ?? a
  return { a, b, t: b.x > a.x ? (at - a.x) / (b.x - a.x) : 1 }
}
/** The line's height there, in the profile's unit box. */
function heightAt(at: number): number {
  const { a, b, t } = around(at)
  return a.y + (b.y - a.y) * t
}
const lineTop = (at: number) => scaleY(heightAt(at)) / VIEW_HEIGHT

/** The line over one stretch of the Ride, ends included. */
const stretch = (from: number, to: number): OutlinePoint[] => [
  { x: from, y: heightAt(from) },
  ...shape.value!.points.filter(point => point.x > from && point.x < to),
  { x: to, y: heightAt(to) }
]

/** The road under every pass of every Key section, in the colours of its gradient. */
const bands = computed(() => {
  if (!shape.value) return []
  const edges = measuredEdges(props.ride.route, props.ride.laps)
  const approximated = shape.value.approximatedUntil ?? 0
  const passes = props.facts.keySections.flatMap(section => section.passes)
  return bandPieces(passes, edges, props.facts.totalM).map((piece) => {
    const line = pathOf(stretch(piece.from, piece.to))
    return {
      key: piece.from,
      step: piece.step,
      area: `${line} L${scaleX(piece.to).toFixed(1)},${VIEW_HEIGHT} L${scaleX(piece.from).toFixed(1)},${VIEW_HEIGHT} Z`,
      // The dashed lead-in stays dashed.
      line: piece.to <= approximated ? undefined : line
    }
  })
})
const gradeStyle = (step: GradeStep) => GRADE_STEPS.find(entry => entry.step === step)
const graded = computed(() => bands.value.some(band => band.step))

const labelled = computed(() => sectionLabels(props.facts))
const finish = computed(() => finishLabel(props.facts.finish))

/** Where each lap after the first starts, as fractions - dashed, so repeated laps read as laps. */
const lapStarts = computed(() => shape.value?.lapStarts ?? [])

/** One star per scoring pass, just above the line there. */
const stars = computed(() => shape.value
  ? [...shape.value.climbs, ...shape.value.sprints]
      .filter(band => scoring.value.has(band.slug))
      .map((band) => {
        const at = (band.from + band.to) / 2
        return { key: `${band.slug}-${band.from}`, at, top: lineTop(at) }
      })
  : [])

/**
 * The names under the strip: the sprints, and the named climbs that are in no
 * Key section, each at its first pass. Where two would overlap, a scoring
 * segment keeps its name, then the longer climb.
 */
const names = computed(() => {
  if (!shape.value) return []
  const { totalM, keySections } = props.facts
  const passes = keySections.flatMap(section => section.passes)
  // Half of the shorter of the two: a Key section can be a stretch inside a longer named climb.
  const inSection = new Set(shape.value.climbs
    .filter(band => passes.some(pass => overlapM(pass, { fromM: band.from * totalM, toM: band.to * totalM }) >= Math.min(pass.toM - pass.fromM, (band.to - band.from) * totalM) / 2))
    .map(band => band.slug))
  const seen = new Set<string>()
  const firstPass = (band: { slug: string }) => {
    if (seen.has(band.slug)) return false
    seen.add(band.slug)
    return true
  }
  return [
    ...shape.value.climbs.filter(band => !inSection.has(band.slug)).filter(firstPass).sort((a, b) => (b.to - b.from) - (a.to - a.from)),
    ...shape.value.sprints.filter(firstPass)
  ].map(band => ({ key: `${band.slug}-${band.from}`, name: band.name, at: (band.from + band.to) / 2, scoring: scoring.value.has(band.slug) }))
    .sort((a, b) => Number(b.scoring) - Number(a.scoring))
})

/**
 * The plot's narrowest width at `md`, at `lg` and where the page reaches its
 * full width (with room for a scrollbar), and its height at all three. The
 * ranges share no width and are all in rem: a px breakpoint does not sort
 * against the theme's, so one layer could not be relied on to override another.
 */
const LAYOUTS = [
  { width: 700, class: 'hidden md:max-lg:block' },
  { width: 940, class: 'hidden lg:max-[73.75rem]:block' },
  { width: 1096, class: 'hidden min-[73.75rem]:block' }
]
const PLOT_PX = 224
const nameRows = computed(() => LAYOUTS.map(layout => ({ ...layout, names: placeNames(names.value, layout.width) })))

/** Closer than this, as a fraction of the profile, two markers would overlap on a phone. */
const MARKER_GAP = 0.05

// The numbers phones show in place of the labels. Two sections sharing a spot are left to the text; passes of one section share a marker.
const placedMarkers = computed(() => {
  const { totalM, keySections } = props.facts
  const all = keySections.flatMap(section => section.passes.map(pass => ({ number: section.number, at: (pass.fromM + pass.toM) / 2 / totalM })))
  const near = (a: { at: number }, b: { at: number }) => Math.abs(a.at - b.at) < MARKER_GAP
  const clear = all.filter(marker => !all.some(other => other.number !== marker.number && near(marker, other)))
  return clear.filter((marker, index) => !clear.slice(0, index).some(other => near(marker, other)))
})

const totalKm = computed(() => (shape.value?.totalDistanceM ?? 0) / 1000)
/** Whether there is enough approximated lead-in to see, and so to speak of. */
const saysApproximated = computed(() => (shape.value?.approximatedUntil ?? 0) * totalKm.value >= SHORTEST_LEAD_IN_KM)
const summary = computed(() => {
  if (!shape.value) return ''
  const { climbs, sprints } = namedClimbCounts(shape.value)
  const parts = [`${formatDistance(totalKm.value)}`, `${formatElevation(shape.value.maxElevationM - shape.value.minElevationM)} between its lowest and highest points`]
  if (saysApproximated.value) parts.push('its lead-in approximated')
  if (climbs) parts.push(`${climbs} named climb${climbs === 1 ? '' : 's'}`)
  if (sprints) parts.push(`${sprints} sprint${sprints === 1 ? '' : 's'}`)
  return `Elevation profile of ${props.name}: ${parts.join(', ')}.`
})

// The readout. A mouse hides it when it leaves; a finger keeps the last
// reading, because on a touch screen the pointer "leaves" the moment it
// lifts, which would take the answer away as it was given.
const plot = ref<HTMLElement>()
const readout = ref<{ at: number, top: number, text: string }>()

function read(event: PointerEvent) {
  const box = plot.value?.getBoundingClientRect()
  if (!box || !shape.value?.points.length || box.width <= 0) return
  const at = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
  const { a, b, t } = around(at)
  const spanM = b.distanceM - a.distanceM
  const elevationM = a.elevationM + (b.elevationM - a.elevationM) * t
  const grade = spanM > 0 ? ((b.elevationM - a.elevationM) / spanM) * 100 : 0
  const surface = shape.value!.surfaces.find(span => at >= span.from && at <= span.to)?.surface
  const approximated = at < (shape.value!.approximatedUntil ?? 0)
  const parts = approximated
    ? [`km ${(at * totalKm.value).toFixed(1)}`, 'approximated lead-in']
    : [`km ${(at * totalKm.value).toFixed(1)}`, formatElevation(elevationM), `${grade >= 0 ? '+' : ''}${formatGrade(grade)}`]
  if (surface) parts.push(SURFACE_TYPE_LABELS[surface as keyof typeof SURFACE_TYPE_LABELS] ?? surface)
  readout.value = { at, top: lineTop(at), text: parts.join(' · ') }
}

function leave(event: PointerEvent) {
  if (event.pointerType === 'mouse') readout.value = undefined
}
</script>

<template>
  <figure
    v-if="shape"
    id="course-hero"
    class="mt-3 sm:mt-5"
  >
    <CourseLabels
      v-for="layout in LAYOUTS"
      :key="layout.width"
      :class="layout.class"
      :labels="labelled"
      :finish="finish"
      :width="layout.width"
      :plot-height="PLOT_PX"
      :line-top="lineTop"
      :stars="stars"
    />
    <div
      ref="plot"
      class="relative mt-5 h-24 touch-pan-y select-none sm:h-40 md:mt-0 md:h-56"
      role="img"
      :aria-label="summary"
      @pointermove="read"
      @pointerdown="read"
      @pointerleave="leave"
    >
      <svg
        :viewBox="`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`"
        preserveAspectRatio="none"
        class="block size-full overflow-visible"
        aria-hidden="true"
      >
        <defs>
          <linearGradient
            id="course-hero-fill"
            x1="0"
            x2="0"
            y1="0"
            y2="1"
          >
            <stop
              offset="0"
              class="[stop-color:var(--ui-text-highlighted)]"
              stop-opacity="0.22"
            />
            <stop
              offset="1"
              class="[stop-color:var(--ui-text-highlighted)]"
              stop-opacity="0.02"
            />
          </linearGradient>
        </defs>
        <path
          :d="areaPath"
          fill="url(#course-hero-fill)"
        />
        <line
          v-for="start in lapStarts"
          :key="`lap-${start}`"
          :x1="scaleX(start)"
          :x2="scaleX(start)"
          :y1="PAD_TOP"
          :y2="VIEW_HEIGHT"
          class="stroke-rule-strong"
          stroke-dasharray="3 4"
          vector-effect="non-scaling-stroke"
        />
        <path
          v-for="band in bands"
          :key="`band-${band.key}`"
          :d="band.area"
          :class="gradeStyle(band.step)?.fill ?? 'fill-ink-muted'"
          :opacity="band.step ? 0.6 : 0.45"
          :data-band="band.step"
        />
        <path
          v-for="(run, index) in lineRuns"
          :key="`line-${index}`"
          :d="run.d"
          fill="none"
          :class="run.approximated ? 'stroke-ink-toned' : 'stroke-ink'"
          stroke-width="1.6"
          :stroke-dasharray="run.approximated ? '5 4' : undefined"
          stroke-linejoin="round"
          vector-effect="non-scaling-stroke"
          :data-approximated="run.approximated || undefined"
        />
        <template
          v-for="band in bands"
          :key="`edge-${band.key}`"
        >
          <path
            v-if="band.line"
            :d="band.line"
            fill="none"
            :class="gradeStyle(band.step)?.stroke ?? 'stroke-ink-muted'"
            stroke-width="3"
            stroke-linejoin="round"
            stroke-linecap="round"
            vector-effect="non-scaling-stroke"
          />
        </template>
        <line
          v-for="band in shape.sprints"
          :key="`sprint-${band.slug}-${band.from}`"
          :x1="scaleX(band.from)"
          :x2="scaleX(band.from)"
          :y1="VIEW_HEIGHT"
          :y2="VIEW_HEIGHT - 44"
          class="stroke-ink-toned"
          stroke-width="1.5"
          stroke-dasharray="3 3"
          vector-effect="non-scaling-stroke"
        />
        <line
          x1="0"
          :x2="VIEW_WIDTH"
          :y1="VIEW_HEIGHT"
          :y2="VIEW_HEIGHT"
          class="stroke-rule-strong"
          vector-effect="non-scaling-stroke"
        />
      </svg>

      <span
        class="absolute inset-y-0 right-0 w-0.5 bg-ink"
        aria-hidden="true"
      />
      <UIcon
        name="i-lucide-flag"
        class="absolute -top-5 right-0 size-4 text-highlighted md:hidden"
        aria-hidden="true"
      />
      <span
        v-for="star in stars"
        :key="star.key"
        class="pointer-events-none absolute -translate-x-1/2 -translate-y-full text-sm leading-4 text-highlighted"
        :style="{ left: `${(star.at * 100).toFixed(2)}%`, top: `${(star.top * 100).toFixed(2)}%` }"
        aria-hidden="true"
        data-scoring-star
      >★</span>
      <span
        v-for="marker in placedMarkers"
        :key="`marker-${marker.number}-${marker.at}`"
        data-section-marker
        class="pointer-events-none absolute bottom-1 flex size-4 -translate-x-1/2 items-center justify-center rounded-full border border-accented bg-elevated text-[10px] text-highlighted md:hidden"
        :style="{ left: `${(marker.at * 100).toFixed(2)}%` }"
        aria-hidden="true"
      >{{ marker.number }}</span>

      <template v-if="readout">
        <span
          class="pointer-events-none absolute inset-y-0 w-px bg-ink/50"
          :style="{ left: `${(readout.at * 100).toFixed(2)}%` }"
          aria-hidden="true"
        />
        <span
          class="pointer-events-none absolute z-10 -translate-y-[115%] whitespace-nowrap rounded-md border border-accented bg-elevated px-2.5 py-1 text-xs text-highlighted shadow-lg"
          :class="readout.at > 0.75 ? '-translate-x-full' : readout.at < 0.25 ? '' : '-translate-x-1/2'"
          :style="{ left: `${(readout.at * 100).toFixed(2)}%`, top: `${(readout.top * 100).toFixed(2)}%` }"
          aria-hidden="true"
        >{{ readout.text }}</span>
      </template>
    </div>

    <div
      v-if="shape.surfaces.length"
      class="mt-2 flex h-2 overflow-hidden rounded-[2px]"
      aria-hidden="true"
    >
      <span
        v-for="(span, index) in shape.surfaces"
        :key="index"
        class="block h-full"
        :class="SURFACE_FAMILY_BG[span.family]"
        :style="{ width: `${((span.to - span.from) * 100).toFixed(3)}%` }"
      />
    </div>
    <div
      v-for="row in names.length ? nameRows : []"
      :key="row.width"
      class="relative mt-1 h-5 text-xs whitespace-nowrap"
      :class="row.class"
      aria-hidden="true"
      data-course-names
    >
      <span
        v-for="label in row.names"
        :key="label.key"
        class="absolute top-0 -translate-x-1/2"
        :class="label.scoring ? 'text-highlighted' : 'text-muted'"
        :style="{ left: `${(label.centre * 100).toFixed(2)}%` }"
        data-course-name
      >{{ label.name }}</span>
    </div>
    <figcaption class="mt-2 text-xs text-muted">
      <span class="flex justify-between">
        <span>0 km</span>
        <span>{{ formatDistance(totalKm / 2) }}</span>
        <span>{{ formatDistance(totalKm) }}</span>
      </span>
      <span
        v-if="saysApproximated"
        id="course-hero-approximated"
        class="mt-1 block"
      >The dashed start is the lead-in, which has no measured profile, so its shape is approximated.</span>
    </figcaption>
  </figure>
  <p
    v-else
    id="course-hero-unavailable"
    class="mt-5 text-sm text-muted"
  >
    {{ unmeasuredLine }}
  </p>

  <div class="mt-2 space-y-1.5 text-xs text-toned">
    <div
      v-if="graded"
      class="flex flex-wrap items-center gap-x-4 gap-y-1"
    >
      <span class="font-medium">Gradient of key sections</span>
      <ul
        aria-label="Gradient of key sections"
        class="flex flex-wrap gap-x-4 gap-y-1"
      >
        <li
          v-for="entry in [...GRADE_STEPS].reverse()"
          :key="entry.step"
          class="flex items-center gap-1.5"
        >
          <span
            class="size-2.5 rounded-[2px]"
            :class="entry.bg"
            aria-hidden="true"
          />{{ entry.label }}
        </li>
      </ul>
    </div>
    <div
      v-if="surface"
      class="flex flex-wrap items-center gap-x-4 gap-y-1"
    >
      <span class="font-medium">Surface</span>
      <ul
        aria-label="Surface"
        class="flex flex-wrap gap-x-4 gap-y-1"
      >
        <li
          v-for="entry in surface.key"
          :key="entry.family"
          class="flex items-center gap-1.5"
        >
          <span
            class="size-2.5 rounded-[2px]"
            :class="SURFACE_FAMILY_BG[entry.family]"
            aria-hidden="true"
          />{{ entry.text }}
        </li>
      </ul>
    </div>
  </div>
</template>

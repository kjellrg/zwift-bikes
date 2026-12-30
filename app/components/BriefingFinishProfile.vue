<script setup lang="ts">
import { RAMP_MIN_PERCENT } from '#shared/utils/courseClimbing'
import { FINISH_SLOPE_PERCENT, type FinishFacts } from '#shared/utils/courseFinish'
import { distanceText, gradeText } from '#shared/utils/courseWording'

/**
 * The measured profile up to the line, drawn and in words. Each stretch's
 * elevation is relative to its own end, so heights compare only within one.
 * Labels and dots are HTML over the SVG, which stretches to its box. A narrow
 * screen drops the dots, which would hide the colours of a short profile.
 */
const props = defineProps<{ finish: FinishFacts }>()

const VIEW_WIDTH = 1000
const VIEW_HEIGHT = 200
/** The smallest height range drawn, per metre across, so gentle gradients do not look like walls. */
const MIN_RANGE_PER_SPAN = 0.03
/** Distances to go worth a marker, besides the start of the profile and the line. */
const MARKERS_M = [2500, 1000, 500, 300]
/**
 * The label row of each marker near the line. A label ends at its marker and
 * sits lower the nearer the line it is, so no label or tick crosses another.
 */
const LABEL_ROWS: Record<number, number> = { 1000: 0, 500: 1, 300: 2, 0: 3 }

const GRADES = {
  downhill: { label: 'Downhill', range: `-${FINISH_SLOPE_PERCENT}% or steeper`, stroke: 'text-primary', swatch: 'bg-primary' },
  flat: { label: 'Flat', range: `within ${FINISH_SLOPE_PERCENT}%`, stroke: 'text-muted', swatch: 'bg-(--ui-text-muted)' },
  uphill: { label: 'Uphill', range: `${FINISH_SLOPE_PERCENT}% to ${RAMP_MIN_PERCENT}%`, stroke: 'text-warning', swatch: 'bg-warning' },
  steep: { label: 'Steep', range: `${RAMP_MIN_PERCENT}% or more`, stroke: 'text-error', swatch: 'bg-error' }
}

function gradeBand(percent: number): keyof typeof GRADES {
  if (percent >= RAMP_MIN_PERCENT) return 'steep'
  if (percent >= FINISH_SLOPE_PERCENT) return 'uphill'
  return percent <= -FINISH_SLOPE_PERCENT ? 'downhill' : 'flat'
}

const titleId = useId()

const signed = (metres: number) => `${Math.round(metres) > 0 ? '+' : ''}${Math.round(metres) || 0} m`
const exact = (metres: number) => `${Math.round(metres).toLocaleString('en-US')} m`

const reachesLine = (points: FinishFacts['profile'][number]) => points[points.length - 1]!.toGoM < 1

const scale = computed(() => {
  const heights = props.finish.profile.flat().map(point => point.elevationM)
  let low = Math.min(0, ...heights)
  const high = Math.max(0, ...heights)
  // The 10 m keeps noise on a very short span flat.
  low = Math.min(low, high - Math.max(10, props.finish.spanM * MIN_RANGE_PER_SPAN))
  const rough = (high - low) / 3
  const power = 10 ** Math.floor(Math.log10(rough))
  const step = power * [1, 2, 5, 10].find(factor => factor * power >= rough)!
  const bottom = Math.floor(low / step) * step
  const top = Math.ceil(high / step) * step
  return { bottom, top, ticks: Array.from({ length: Math.round((top - bottom) / step) + 1 }, (_, i) => bottom + i * step) }
})

/** Fractions of the plot, from its left and its top. */
const across = (toGoM: number) => 1 - toGoM / props.finish.spanM
const down = (elevationM: number) => (scale.value.top - elevationM) / (scale.value.top - scale.value.bottom)

const percent = (fraction: number) => `${(fraction * 100).toFixed(2)}%`
const x = (toGoM: number) => (across(toGoM) * VIEW_WIDTH).toFixed(1)
const y = (elevationM: number) => (down(elevationM) * VIEW_HEIGHT).toFixed(1)

const stretches = computed(() => props.finish.profile.map((points) => {
  const rows = points.map((point, index) => {
    const next = points[index + 1]
    const gradePercent = next && (next.elevationM - point.elevationM) / (point.toGoM - next.toGoM) * 100
    return { ...point, next, gradePercent }
  })
  const first = points[0]!
  const last = points[points.length - 1]!
  const line = points.map(point => `${x(point.toGoM)},${y(point.elevationM)}`).join(' L')
  return {
    rows,
    area: `M${x(first.toGoM)},${VIEW_HEIGHT} L${line} L${x(last.toGoM)},${VIEW_HEIGHT} Z`,
    segments: rows.flatMap(row => row.next
      ? [{ band: gradeBand(row.gradePercent!), d: `M${x(row.toGoM)},${y(row.elevationM)} L${x(row.next.toGoM)},${y(row.next.elevationM)}` }]
      : []),
    heading: reachesLine(points) ? 'Height vs finish' : 'Height vs stretch end',
    relativeTo: reachesLine(points) ? 'the finish' : `the road ${distanceText(last.toGoM)} to go`
  }
}))

const heightLabel = computed(() => stretches.value.length > 1
  ? 'Height relative to the end of each traced part'
  : `Height relative to ${stretches.value[0]?.relativeTo}`)

/** Height on the drawn line, only to seat a dot on it; absent where nothing is drawn. */
function heightAt(toGoM: number): number | undefined {
  for (const points of props.finish.profile) {
    const index = points.findIndex(point => point.toGoM <= toGoM + 0.5)
    const to = points[index]
    if (!to) continue
    if (Math.abs(to.toGoM - toGoM) <= 0.5) return to.elevationM
    const from = points[index - 1]
    if (from) return from.elevationM + (to.elevationM - from.elevationM) * (from.toGoM - toGoM) / (from.toGoM - to.toGoM)
  }
}

const markers = computed(() => {
  const { spanM } = props.finish
  // One too close to the start would sit on its label.
  const distances = [spanM, ...MARKERS_M.filter(toGoM => toGoM < spanM * 0.75), 0]
  // With under half the plot before it, the next label would run into the start's on a phone.
  const stagger = across(distances[1]!) < 0.5 ? 1 : 0
  return distances.map((toGoM, index) => {
    const elevationM = heightAt(toGoM)
    return {
      toGoM,
      label: toGoM ? distanceText(toGoM) : 'Finish',
      left: percent(across(toGoM)),
      top: elevationM === undefined ? undefined : percent(down(elevationM)),
      row: index ? (LABEL_ROWS[toGoM] ?? 0) + stagger : 0,
      align: index === 0 ? 'pl-1' : '-translate-x-full pr-1'
    }
  })
})

const lastLabelRow = computed(() => Math.max(...markers.value.map(marker => marker.row)))

const gaps = computed(() => {
  const ends = [props.finish.spanM, ...props.finish.profile.flatMap(points => [points[0]!.toGoM, points[points.length - 1]!.toGoM]), 0]
  return Array.from({ length: ends.length / 2 }, (_, i) => ({ fromM: ends[2 * i]!, toM: ends[2 * i + 1]! }))
    .filter(gap => gap.fromM - gap.toM > 1)
})

const gapText = (gap: { fromM: number, toM: number }) =>
  `No elevation data from ${distanceText(gap.fromM)}${gap.toM < 1 ? ' to go to the finish.' : ` to ${distanceText(gap.toM)} to go.`}`

const summary = computed(() => {
  const points = props.finish.profile.flat()
  const heights = points.map(point => point.elevationM)
  return `Elevation profile, last ${distanceText(props.finish.spanM)}: heights from ${signed(Math.min(...heights))} to ${signed(Math.max(...heights))}. ${heightLabel.value}; the samples are listed below.`
})

const sampleCount = computed(() => props.finish.profile.reduce((sum, points) => sum + points.length, 0))
</script>

<template>
  <p
    v-if="!finish.profile.length"
    class="text-muted"
  >
    No measured elevation profile near the line.
  </p>
  <figure
    v-else
    :aria-labelledby="titleId"
    class="rounded-lg border border-default bg-elevated p-3 sm:p-4"
  >
    <figcaption
      :id="titleId"
      class="flex flex-wrap items-baseline gap-x-2"
    >
      <span class="text-base font-semibold font-heading text-highlighted">Elevation profile</span>
      <span class="text-xs text-muted">Last {{ distanceText(finish.spanM) }}</span>
    </figcaption>
    <p class="mt-2 text-xs text-muted">
      {{ heightLabel }}
    </p>

    <div class="mt-3 grid grid-cols-[3rem_minmax(0,1fr)] pr-1">
      <div
        class="relative text-xs text-muted"
        aria-hidden="true"
      >
        <span
          v-for="tick in scale.ticks"
          :key="tick"
          class="absolute right-2 -translate-y-1/2 whitespace-nowrap"
          :style="{ top: percent(down(tick)) }"
        >{{ signed(tick) }}</span>
      </div>
      <div class="relative aspect-[5/1] max-h-48 min-h-20 w-full">
        <svg
          :viewBox="`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`"
          preserveAspectRatio="none"
          class="absolute inset-0 size-full overflow-visible"
          role="img"
          :aria-label="summary"
        >
          <line
            v-for="tick in scale.ticks"
            :key="tick"
            x1="0"
            :x2="VIEW_WIDTH"
            :y1="y(tick)"
            :y2="y(tick)"
            :class="tick === 0 ? 'stroke-rule-strong' : 'stroke-rule'"
            :stroke-dasharray="tick === 0 ? '4 4' : undefined"
            vector-effect="non-scaling-stroke"
          />
          <rect
            v-for="gap in gaps"
            :key="gap.fromM"
            :x="x(gap.fromM)"
            y="0"
            :width="(across(gap.toM) - across(gap.fromM)) * VIEW_WIDTH"
            :height="VIEW_HEIGHT"
            fill="currentColor"
            class="text-muted"
            opacity="0.12"
          />
          <g
            v-for="(stretch, index) in stretches"
            :key="index"
            data-profile-line
          >
            <path
              :d="stretch.area"
              fill="currentColor"
              class="text-primary"
              opacity="0.1"
            />
            <path
              v-for="(segment, at) in stretch.segments"
              :key="at"
              :d="segment.d"
              :data-grade="segment.band"
              :class="GRADES[segment.band].stroke"
              fill="none"
              stroke="currentColor"
              stroke-width="3"
              stroke-linecap="round"
              vector-effect="non-scaling-stroke"
            />
          </g>
        </svg>
        <template
          v-for="marker in markers"
          :key="marker.toGoM"
        >
          <span
            v-if="marker.top"
            data-marker-dot
            aria-hidden="true"
            class="absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink bg-elevated max-sm:hidden"
            :class="marker.toGoM ? 'size-2.5' : 'size-3.5'"
            :style="{ left: marker.left, top: marker.top }"
          />
        </template>
      </div>

      <div
        class="relative col-start-2 text-xs text-toned"
        :style="{ height: `${1.5 + lastLabelRow}rem` }"
        aria-hidden="true"
      >
        <template
          v-for="marker in markers"
          :key="marker.toGoM"
        >
          <span
            class="absolute top-0 w-px -translate-x-full bg-(--ui-border-accented)"
            :style="{ left: marker.left, height: `${1.25 + marker.row}rem` }"
          />
          <span
            data-marker-label
            class="absolute whitespace-nowrap leading-4"
            :class="marker.align"
            :style="{ left: marker.left, top: `${0.5 + marker.row}rem` }"
          >{{ marker.label }}</span>
        </template>
      </div>
      <p class="col-start-2 text-center text-xs text-muted">
        Distance to go
      </p>
    </div>

    <ul
      aria-label="Line colour by gradient"
      class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs"
    >
      <li
        v-for="(grade, band) in GRADES"
        :key="band"
        class="flex items-center gap-1.5"
      >
        <span
          class="h-1 w-4 rounded-full"
          :class="grade.swatch"
          aria-hidden="true"
        />
        <span class="font-medium text-highlighted">{{ grade.label }}</span>
        <span class="text-muted">{{ grade.range }}</span>
      </li>
    </ul>
    <p class="mt-1 text-xs text-muted">
      Colour is the average gradient between measured samples; shorter changes inside a long section do not show.
    </p>
    <p
      v-if="gaps.length"
      class="mt-2 text-xs text-toned"
    >
      {{ gaps.map(gapText).join(' ') }} The line is not drawn across missing data<template v-if="stretches.length > 1">
        , and heights either side of a gap cannot be compared
      </template>.
    </p>

    <details class="mt-3 border-t border-default pt-2">
      <summary class="w-fit cursor-pointer text-xs text-toned underline decoration-rule-strong">
        Elevation samples ({{ sampleCount }})
      </summary>
      <div
        tabindex="0"
        role="region"
        aria-label="Elevation samples table"
        class="mt-2 max-h-64 overflow-auto"
      >
        <table
          v-for="(stretch, index) in stretches"
          :key="index"
          class="w-full max-w-md text-xs not-first:mt-4"
        >
          <caption class="sr-only">
            Distance to go, height relative to {{ stretch.relativeTo }} and gradient
          </caption>
          <thead class="text-muted">
            <tr class="border-b border-default">
              <th
                scope="col"
                class="py-1 text-left font-medium"
              >
                Distance to go
              </th>
              <th
                scope="col"
                class="py-1 pl-2 text-right font-medium"
              >
                {{ stretch.heading }}
              </th>
              <th
                scope="col"
                class="py-1 pl-2 text-right font-medium"
              >
                Gradient to next
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="row in stretch.rows"
              :key="row.toGoM"
              class="border-b border-default last:border-0"
            >
              <td class="py-1">
                {{ exact(row.toGoM) }}
              </td>
              <td class="py-1 pl-2 text-right">
                {{ signed(row.elevationM) }}
              </td>
              <td class="py-1 pl-2 text-right">
                {{ row.gradePercent === undefined ? '—' : gradeText(row.gradePercent) }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </details>
  </figure>
</template>

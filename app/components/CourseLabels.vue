<script setup lang="ts">
import type { FinishLabel, ProfileLabel } from '../utils/courseMarks'
import { layoutLabels } from '../utils/labelLayout'

/**
 * The row of Key section and finish labels over the Course hero, each with a
 * leader down to its band, laid out for one breakpoint's narrowest width (see
 * `labelLayout.ts`). Decoration: the Key sections list carries the same text.
 */
const props = defineProps<{
  labels: ProfileLabel[]
  finish: FinishLabel
  /** The plot width the layout is solved for. */
  width: number
  /** The plot's drawn height in pixels, which the leaders reach into. */
  plotHeight: number
  /** Where the line is at a fraction of the Ride, as a fraction of the plot from its top. */
  lineTop: (at: number) => number
  stars: { at: number, top: number }[]
}>()

const LINE_PX = 20
/** Between the tallest label and the plot: the leaders' sideways run. */
const LEADER_PX = 24

const layout = computed(() => layoutLabels(props.labels, props.finish, props.width))
const textHeight = computed(() => LINE_PX * Math.max(layout.value.finish.lines.length, ...layout.value.sections.map(label => label.lines.length)))
const rowHeight = computed(() => textHeight.value + LEADER_PX)

const percent = (fraction: number) => `${(fraction * 100).toFixed(2)}%`

const leaders = computed(() => layout.value.sections.map(({ item, lines, centre }) => {
  // Above the line, or above a star standing there.
  const star = props.stars.filter(star => Math.abs(star.at - item.at) < 0.02).map(star => star.top * props.plotHeight - 18)
  const end = rowHeight.value + Math.min(props.lineTop(item.at) * props.plotHeight - 6, ...star)
  const from = lines.length * LINE_PX + 3
  const turn = textHeight.value + 3
  const across = textHeight.value + 18
  const own = percent(centre)
  const at = percent(item.at)
  return {
    key: item.number,
    parts: [
      { x1: own, y1: from, x2: own, y2: turn },
      { x1: own, y1: turn, x2: at, y2: across },
      { x1: at, y1: across, x2: at, y2: Math.max(across, end) }
    ]
  }
}))
</script>

<template>
  <div
    class="pointer-events-none relative z-[1]"
    :style="{ height: `${rowHeight}px` }"
    aria-hidden="true"
    data-course-labels
  >
    <svg class="absolute inset-0 size-full overflow-visible">
      <template
        v-for="leader in leaders"
        :key="leader.key"
      >
        <line
          v-for="(part, index) in leader.parts"
          :key="index"
          v-bind="part"
          class="stroke-ink-muted"
          data-leader
        />
      </template>
    </svg>
    <div
      v-for="label in layout.sections"
      :key="label.item.number"
      class="absolute top-0 -translate-x-1/2 text-center whitespace-nowrap"
      :style="{ left: percent(label.centre) }"
      data-course-label
    >
      <span
        v-for="(line, index) in label.lines"
        :key="index"
        class="block leading-5"
        :class="line.name ? 'text-md font-semibold text-highlighted' : 'text-xs text-toned'"
      >{{ line.text }}</span>
    </div>
    <div
      class="absolute top-0 right-0 text-right whitespace-nowrap"
      data-course-label
    >
      <span
        v-for="(line, index) in layout.finish.lines"
        :key="index"
        class="block leading-5"
        :class="line.name ? 'text-md font-semibold text-highlighted' : 'text-xs text-toned'"
      ><UIcon
        v-if="index === 0"
        name="i-lucide-flag"
        class="mr-1 size-4 align-[-0.15em]"
      />{{ line.text }}</span>
    </div>
  </div>
</template>

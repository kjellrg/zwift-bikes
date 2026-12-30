<script setup lang="ts">
import type { FinishFacts } from '#shared/utils/courseFinish'
import { distanceText } from '#shared/utils/courseWording'

/** The measured profile up to the line, drawn and in words. Each stretch's elevation is relative to its own end. */
const props = defineProps<{ finish: FinishFacts }>()

const WIDTH = 300
const HEIGHT = 80
const PAD = 4

const signed = (metres: number) => `${Math.round(metres) > 0 ? '+' : ''}${Math.round(metres)} m`

const paths = computed(() => {
  const heights = props.finish.profile.flat().map(point => point.elevationM)
  const low = Math.min(...heights)
  // A floor on the range, so a metre of noise is not drawn as a wall.
  const range = Math.max(10, Math.max(...heights) - low)
  return props.finish.profile.map(stretch => stretch.map((point, index) => {
    const x = (1 - point.toGoM / props.finish.spanM) * WIDTH
    const y = HEIGHT - PAD - ((point.elevationM - low) / range) * (HEIGHT - 2 * PAD)
    return `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' '))
})

const stretches = computed(() => props.finish.profile.map((points) => {
  const endM = points[points.length - 1]!.toGoM
  return { points, relativeTo: endM < 1 ? 'the line' : `the road ${distanceText(endM)} to go` }
}))
</script>

<template>
  <p
    v-if="!finish.profile.length"
    class="text-muted"
  >
    No measured elevation profile near the line.
  </p>
  <template v-else>
    <svg
      :viewBox="`0 0 ${WIDTH} ${HEIGHT}`"
      preserveAspectRatio="none"
      class="block h-20 w-full"
      aria-hidden="true"
    >
      <path
        v-for="(path, index) in paths"
        :key="index"
        :d="path"
        fill="none"
        class="stroke-ink"
        stroke-width="1.6"
        vector-effect="non-scaling-stroke"
      />
    </svg>
    <p
      class="flex justify-between text-xs text-muted"
      aria-hidden="true"
    >
      <span>{{ distanceText(finish.spanM) }} to go</span>
      <span>Line</span>
    </p>
    <div class="max-h-48 overflow-y-auto">
      <table
        v-for="(stretch, index) in stretches"
        :key="index"
        class="mt-2 w-full max-w-sm text-xs"
      >
        <caption class="text-left text-muted">
          Distance to go and elevation relative to {{ stretch.relativeTo }}
        </caption>
        <thead class="sr-only">
          <tr>
            <th scope="col">
              Distance to go
            </th>
            <th scope="col">
              Elevation
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="point in stretch.points"
            :key="point.toGoM"
          >
            <td>{{ distanceText(point.toGoM) }}</td>
            <td class="text-right">
              {{ signed(point.elevationM) }}
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </template>
</template>

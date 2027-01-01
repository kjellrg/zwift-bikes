<script setup lang="ts">
/**
 * One row's place on the Ranking table's seconds axis: a line from 0 to a
 * dot at the row's gap, between a rule at each end of the scale (see
 * `RideRanking`). A meter, so the place is something assistive tech can read
 * too; a gap past the scale is pinned to its right edge as an open marker.
 */
defineProps<{
  /** The gap as 0..1 of the scale. */
  position: number
  beyond?: boolean
  /** The gap and the scale in words. */
  valueText: string
  /** `primary` is the fastest row's, `ink` the Garage's. */
  tone?: 'primary' | 'ink'
}>()
</script>

<template>
  <div
    role="meter"
    aria-label="Gap to the fastest, on the table's seconds axis"
    :aria-valuenow="Math.round(position * 100)"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuetext="valueText"
    class="relative mx-1.5 h-4"
  >
    <span
      class="absolute inset-y-0 left-0 w-px bg-rule"
      aria-hidden="true"
    />
    <span
      class="absolute inset-y-0 right-0 w-px bg-rule"
      aria-hidden="true"
    />
    <span
      class="absolute top-1/2 left-0 h-0.5 -translate-y-1/2"
      :class="tone === 'ink' ? 'bg-ink-toned' : 'bg-rule-strong'"
      :style="{ width: `${(position * 100).toFixed(1)}%` }"
      aria-hidden="true"
    />
    <span
      class="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-(--row-ground,var(--ui-bg))"
      :class="beyond ? 'border-2 border-ink-toned bg-(--row-ground,var(--ui-bg))' : tone === 'primary' ? 'bg-primary' : tone === 'ink' ? 'bg-ink' : 'bg-ink-toned'"
      :style="{ left: `${(position * 100).toFixed(1)}%` }"
    />
  </div>
</template>

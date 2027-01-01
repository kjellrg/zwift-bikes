<script setup lang="ts">
import { NuxtLink } from '#components'

/**
 * The way between a Stage's short and long race (see `CONTEXT.md`) from one
 * of their pages: two equal segments beside the title, the current race
 * filled, each with its course's shape and distance. Navigation, not a
 * selection - each race is its own page - and small on purpose, so the answer
 * stays on the first screen. The events pages draw the same pair large, as
 * `RaceTiles`.
 *
 * A race with no page is a segment that is not a link, with the reason in a
 * line under the switch.
 */
const props = defineProps<{
  tiles: RaceTile[]
  /** The race the page is about, by its tile's key. */
  current: string
  /** What the navigation is called: `Stage 4 races`. */
  label: string
}>()

const unranked = computed(() => props.tiles.filter(tile => !tile.to))

/** What a segment's name adds to its visible text, which comes first in it (WCAG 2.5.3): the race and its route. */
const unseenName = (tile: RaceTile) => {
  const places = [...new Set(tile.courses.map(course => course.place))].join(' and ')
  return [tile.name, places].filter(Boolean).join(': ')
}
</script>

<template>
  <nav :aria-label="label">
    <ul class="grid grid-cols-2 gap-1 rounded-xl border border-default p-1 lg:w-96">
      <li
        v-for="tile in tiles"
        :key="tile.key"
        class="min-w-0"
      >
        <component
          :is="tile.to ? NuxtLink : 'div'"
          :to="tile.to"
          class="flex h-full min-h-11 items-center gap-2 rounded-lg px-2 py-1 sm:justify-center sm:gap-3"
          :class="tile.key === current ? 'bg-accented' : tile.to && 'transition-colors hover:bg-elevated'"
        >
          <RouteSilhouette
            :shape="tile.shape"
            class="h-5 w-8 shrink-0 sm:w-14"
          />
          <span class="min-w-0 text-sm text-toned">
            <span class="font-semibold text-highlighted">{{ tile.title }}</span>
            <!-- On its own line: beside the title it broke in the middle on a phone. -->
            {{ ' ' }}<span
              v-if="!tile.to"
              class="block"
            >No ranking yet</span>
            <span
              v-else-if="tile.distance"
              class="whitespace-nowrap"
            >{{ tile.distance }}</span>
            <span class="sr-only"> – {{ unseenName(tile) }}</span>
          </span>
        </component>
      </li>
    </ul>
    <p
      v-for="tile in unranked"
      :key="tile.key"
      class="mt-1 text-xs text-muted lg:w-96"
    >
      {{ tile.title }} race: {{ tile.reason }}.
    </p>
  </nav>
</template>

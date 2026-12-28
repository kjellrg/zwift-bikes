<script setup lang="ts">
import { NuxtLink } from '#components'

/**
 * Race tiles: a Stage's short and long race (see `CONTEXT.md`) side by side,
 * a race's Category groups where they ride different courses or laps, or the
 * one tile across the line of a race with nothing to choose. On the events
 * pages and between a stage's race pages each tile is a link; on a race
 * page's own groups it is a button that selects the group. Choices are
 * different courses, so a rider picks by the shape and the distance, not by a
 * name in a menu.
 *
 * A race with no page is the same tile standing still, saying why. On a phone
 * the tiles stack, so the drawing moves beside the text: a race page has its
 * answer below them.
 */
const props = defineProps<{
  tiles: StageTile[]
  /** The tile the page is about, by its key. None on a listing. */
  current?: string
  /** What the current tile says of itself. */
  currentLabel?: string
  /** Tiles select in place (`select`) instead of linking away. */
  selectable?: boolean
  /** The rider's fastest setups, by tile key. */
  bikeLines?: Record<string, BikeLine>
}>()

const emit = defineEmits<{ select: [key: string] }>()

const tag = (tile: StageTile) => props.selectable ? 'button' : tile.to ? NuxtLink : 'div'

/** What a tile's link is called: the race, what it leads to, and the rider's fastest setup for it. */
const linkName = (tile: StageTile, current: boolean, line: BikeLine | undefined) =>
  bikeLinkName(`${tile.name}${current ? ', this race' : ' – Fastest bike for it'}`, line)
</script>

<template>
  <ul
    class="grid gap-3"
    :class="tiles.length > 1 && 'sm:grid-cols-2'"
  >
    <li
      v-for="tile in tiles"
      :key="tile.key"
      class="min-w-0"
    >
      <component
        :is="tag(tile)"
        :type="selectable ? 'button' : undefined"
        :aria-pressed="selectable ? tile.key === current : undefined"
        :to="!selectable && tile.to ? bikeLines?.[tile.key]?.to ?? tile.to : undefined"
        :aria-label="!selectable && tile.to ? linkName(tile, tile.key === current, bikeLines?.[tile.key]) : undefined"
        class="grid h-full w-full grid-cols-[minmax(0,1fr)_6rem] content-start gap-x-4 rounded-xl border px-4 py-3 text-left transition-colors sm:grid-cols-1 sm:py-4"
        :class="[
          tile.key === current ? 'border-primary bg-elevated' : 'border-default',
          (selectable || tile.to) && tile.key !== current && 'group cursor-pointer hover:border-accented hover:bg-elevated'
        ]"
        @click="selectable && emit('select', tile.key)"
      >
        <span class="col-span-full flex items-center justify-between gap-3">
          <span class="text-lg font-semibold font-heading text-highlighted">{{ tile.title }}</span>
          <span
            v-if="tile.key === current"
            class="text-sm font-medium text-primary"
          >{{ currentLabel ?? 'This race' }}</span>
          <UIcon
            v-else-if="tile.to && !selectable"
            name="i-lucide-chevron-right"
            class="size-5 text-muted transition-colors group-hover:text-primary"
          />
        </span>
        <RouteSilhouette
          :shape="tile.shape"
          class="col-start-2 row-start-2 h-10 self-center sm:col-start-1 sm:mt-2 sm:h-12"
        />
        <span class="col-start-1 row-start-2 min-w-0 sm:row-start-3 sm:mt-3">
          <span
            v-for="course in tile.courses"
            :key="course.key"
            class="block"
          >
            <span class="block text-toned"><span
              v-if="course.label"
              class="text-muted"
            >{{ course.label }}: </span>{{ course.place }}</span>
            <span
              v-if="course.figures"
              class="block font-semibold text-highlighted"
            >{{ course.figures }}</span>
          </span>
          <span
            v-if="!tile.courses.length"
            class="block text-muted"
          >Route to come</span>
          <span
            v-if="tile.powerups"
            class="block text-sm text-toned sm:mt-1"
          >{{ tile.powerups }}</span>
        </span>
        <RaceBikeText
          v-if="(selectable || tile.to) && bikeLines?.[tile.key]"
          :line="bikeLines[tile.key]!"
          class="col-span-full mt-2 border-t border-default pt-2"
        />
        <span
          v-if="tile.reason"
          class="col-span-full mt-2 text-sm text-muted"
        >No ranking yet – {{ tile.reason }}.</span>
      </component>
    </li>
  </ul>
</template>

<script setup lang="ts">
import { NuxtLink } from '#components'

/**
 * A Stage's short and long race side by side (see `CONTEXT.md`), each tile a
 * link to its own race: how the choice is put on the events pages, and how a
 * race page leads to the other race of its stage. The two are different
 * courses with different PowerUps, so a tile shows both - a rider picks by
 * the shape, the distance and what is allowed, not by a name in a menu.
 *
 * A race with no page is the same tile standing still, saying why. On a phone
 * the tiles stack, so the drawing moves beside the text: a race page has its
 * answer below them.
 */
defineProps<{
  tiles: StageTile[]
  /** The race the page is about, by its slug. None on a listing. */
  current?: string
  /** The rider's fastest setups, by race slug. */
  bikeLines?: Record<string, BikeLine>
}>()

/** What a tile's link is called: the race, what it leads to, and the rider's fastest setup for it. */
const linkName = (tile: StageTile, current: boolean, line: BikeLine | undefined) =>
  bikeLinkName(`${tile.name}${current ? ', this race' : ' – Fastest bike for it'}`, line)
</script>

<template>
  <ul class="grid gap-3 sm:grid-cols-2">
    <li
      v-for="tile in tiles"
      :key="tile.key"
      class="min-w-0"
    >
      <component
        :is="tile.to ? NuxtLink : 'div'"
        :to="tile.to && (bikeLines?.[tile.key]?.to ?? tile.to)"
        :aria-label="tile.to ? linkName(tile, tile.key === current, bikeLines?.[tile.key]) : undefined"
        class="grid h-full grid-cols-[minmax(0,1fr)_6rem] content-start gap-x-4 rounded-xl border px-4 py-3 transition-colors sm:grid-cols-1 sm:py-4"
        :class="[
          tile.key === current ? 'border-primary bg-elevated' : 'border-default',
          tile.to && tile.key !== current && 'group hover:border-accented hover:bg-elevated'
        ]"
      >
        <span class="col-span-full flex items-center justify-between gap-3">
          <span class="text-lg font-semibold font-heading text-highlighted">{{ tile.title }}</span>
          <span
            v-if="tile.key === current"
            class="text-sm font-medium text-primary"
          >This race</span>
          <UIcon
            v-else-if="tile.to"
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
            <span class="block text-toned">{{ course.place }}</span>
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
          v-if="tile.to && bikeLines?.[tile.key]"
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

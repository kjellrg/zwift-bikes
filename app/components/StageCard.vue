<script setup lang="ts">
import type { EventRaceWithRoute } from '../../shared/types/events'

/**
 * A Stage with a short and a long race, as the events pages schedule it: one
 * entry in the list, with its dates and name said once and the two races
 * under them as tiles (`StageTiles`). `RaceCard` is its counterpart for a
 * race that is alone in its week, and the dates sit in the same column.
 */
const props = defineProps<{
  /** The stage's two races, short first. They are run over the same days in the same format. */
  races: EventRaceWithRoute[]
  seasonSlug: string
  /** The first stage still to be run in this season. */
  next?: boolean
  /** The series' short name, for the hub's list, which mixes seasons. */
  tag?: string
  /** How far off the stage is, as on `RaceCard`. */
  when?: string
  /** The rider's fastest setups, by race slug. */
  bikeLines?: Record<string, BikeLine>
}>()

const race = computed(() => props.races[0]!)
const dates = computed(() => formatRaceDateRange(race.value.date, race.value.endDate))
</script>

<template>
  <li class="grid gap-x-4 gap-y-3 border-b border-default py-4 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
    <p class="text-sm font-medium font-heading whitespace-nowrap text-toned sm:pt-0.5">
      {{ dates }}
      <span
        v-if="next"
        class="text-xs font-normal font-sans text-muted sm:block"
      ><span class="sm:hidden"> · </span>Next stage</span>
      <span
        v-if="when"
        class="text-xs font-normal font-sans text-muted sm:block"
      ><span class="sm:hidden"> · </span>{{ when }}</span>
    </p>
    <div class="min-w-0">
      <p class="font-semibold text-highlighted">
        <span
          v-if="tag"
          class="mr-1.5 text-sm font-normal text-toned"
        >{{ tag }}</span>{{ stageName(race) ?? raceNameInRound(race) }}
        <span class="ml-1 text-sm font-normal text-muted">{{ race.format ? RACE_FORMAT_LABELS[race.format] : 'Format to come' }}, short or long</span>
      </p>
      <StageTiles
        :tiles="stageTiles(races, seasonSlug)"
        :bike-lines="bikeLines"
        class="mt-3"
      />
    </div>
  </li>
</template>

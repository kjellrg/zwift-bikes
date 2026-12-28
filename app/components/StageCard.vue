<script setup lang="ts">
import type { EventRaceWithRoute } from '../../shared/types/events'

/**
 * A choice the events pages schedule as one entry: its dates and name said
 * once, and the choices under them as tiles (`StageTiles`). That is a Stage
 * with a short and a long race, or one race whose Category groups ride
 * different courses or laps. `RaceCard` is its counterpart for a race with
 * nothing to choose, and the dates sit in the same column.
 */
const props = defineProps<{
  /** A stage's two races, short first, run over the same days in the same format - or the one race split by group. */
  races: EventRaceWithRoute[]
  seasonSlug: string
  /** The first stage or race still to be run in this season. */
  next?: boolean
  /** The series' short name, for the hub's list, which mixes seasons. */
  tag?: string
  /** How far off it is, as on `RaceCard`. */
  when?: string
  /** Listed under its own round's heading, as on `RaceCard`. */
  inRound?: boolean
  /** The rider's fastest setups, by race slug. */
  bikeLines?: Record<string, BikeLine>
}>()

const race = computed(() => props.races[0]!)
const dates = computed(() => formatRaceDateRange(race.value.date, race.value.endDate))
const isStage = computed(() => props.races.length > 1)
const tiles = computed(() => isStage.value
  ? stageTiles(props.races, props.seasonSlug)
  // Named as `RaceCard` names its link: a list of links is heard away from the headings above it.
  : groupTiles(race.value, props.seasonSlug, `${[props.tag, raceDisplayName(race.value)].filter(Boolean).join(' ')}, ${dates.value}`))
const heading = computed(() => isStage.value
  ? stageName(race.value) ?? raceNameInRound(race.value)
  : props.inRound ? raceNameInRound(race.value) : raceDisplayName(race.value))
const format = computed(() => race.value.format ? RACE_FORMAT_LABELS[race.value.format] : 'Format to come')

// A split race has one line, the rider's group's, so it goes on that group's tile.
const raceLine = computed(() => isStage.value ? undefined : props.bikeLines?.[race.value.slug])
const groupTile = computed(() => raceLine.value?.group === undefined ? undefined : tiles.value[raceLine.value.group])
const tileLines = computed(() => {
  if (isStage.value) return props.bikeLines
  return groupTile.value && { [groupTile.value.key]: raceLine.value! }
})
</script>

<template>
  <li class="grid gap-x-4 gap-y-3 border-b border-default py-4 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
    <p class="text-sm font-medium font-heading whitespace-nowrap text-toned sm:pt-0.5">
      {{ dates }}
      <span
        v-if="next"
        class="text-xs font-normal font-sans text-muted sm:block"
      ><span class="sm:hidden"> · </span>Next {{ isStage ? 'stage' : 'race' }}</span>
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
        >{{ tag }}</span>{{ heading }}
        <span class="ml-1 text-sm font-normal text-muted">{{ format }}<template v-if="isStage">, short or long</template></span>
      </p>
      <StageTiles
        :tiles="tiles"
        :bike-lines="tileLines"
        class="mt-3"
      />
      <RaceBikeText
        v-if="raceLine && !groupTile"
        :line="raceLine"
        class="mt-2"
      />
    </div>
  </li>
</template>

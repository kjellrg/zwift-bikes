<script setup lang="ts">
import type { EventRaceWithRoute } from '../../shared/types/events'

/**
 * A Race as a season page schedules it (see `CONTEXT.md`): its date, what it
 * is and its format, and under them one tile across the line (`StageTiles`)
 * with its primary route's Silhouette and what it is run on. A race with
 * several Category groups that isn't split into tiles names one course line
 * per distinct course. `StageCard` is its counterpart for a race with a
 * choice to make.
 *
 * A race with a page is one link across the whole tile. A race the organiser
 * hasn't finished announcing is the same tile without a link or a hover:
 * `isRacePublishable` is what decides, because a race with no format or no
 * known course has no page to go to - so it says what is known, says the rest
 * is to come, and does not pretend to be a destination.
 */
const props = defineProps<{
  race: EventRaceWithRoute
  seasonSlug: string
  /** The first race still to be run in this season - one per season. A race that has been run is not listed at all. */
  next?: boolean
  /**
   * A short series name set in front of the race's own ("ZRL"), for a list
   * that mixes seasons - the events hub's. A season page names its series
   * once, in its heading.
   */
  tag?: string
  /** The theme of the race's monthly round ("Tour of Watopia"), said after its name on the hub, where a bare "Stage 1" would not say which. */
  theme?: string
  /**
   * How far off the race is, under its date: "in 5 days", "ends Sun" (see
   * `relativeRaceDay`). The hub passes it once the page is on the rider's
   * screen and not before, since the served HTML is the build's.
   */
  when?: string
  /**
   * Listed under its own round's heading, which already says "Round 1", so
   * the row says "Week 2" (`raceNameInRound`). The link's name keeps the full
   * one: a list of links is also heard away from the headings above it.
   */
  inRound?: boolean
  /** The rider's fastest setup for it, once they have asked for every race's. */
  bikeLine?: BikeLine
}>()

// The rider's line knows which Category group to open the race on (`StageTiles` follows it).
const name = computed(() => [props.tag, raceDisplayName(props.race), props.theme && `(${props.theme})`].filter(Boolean).join(' '))
const shownName = computed(() => props.inRound ? raceNameInRound(props.race) : raceDisplayName(props.race))
const dates = computed(() => formatRaceDateRange(props.race.date, props.race.endDate))

/** The link is named by the race and its dates, then the cue (`StageTiles`): "Week 2" is inside "Round 1 Week 2", so a speech-control user can say what they read. */
const tile = computed(() => raceTile(props.race, props.seasonSlug, `${name.value}, ${dates.value}`))
const tileLines = computed(() => props.bikeLine && { [props.race.slug]: props.bikeLine })
</script>

<template>
  <li class="grid gap-x-4 gap-y-3 border-b border-default py-4 sm:grid-cols-[7.5rem_minmax(0,1fr)]">
    <p class="text-sm font-medium font-heading whitespace-nowrap text-toned sm:pt-0.5">
      {{ dates }}
      <span
        v-if="next"
        class="text-xs font-normal font-sans text-muted sm:block"
      ><span class="sm:hidden"> · </span>Next race</span>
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
        >{{ tag }}</span>{{ shownName }}
        <span
          v-if="theme"
          class="ml-1 text-sm font-normal text-toned"
        >{{ theme }}</span>
        <span class="ml-1 text-sm font-normal text-muted">{{ race.format ? RACE_FORMAT_LABELS[race.format] : 'Format to come' }}</span>
      </p>
      <StageTiles
        :tiles="[tile]"
        :bike-lines="tileLines"
        class="mt-3"
      />
    </div>
  </li>
</template>

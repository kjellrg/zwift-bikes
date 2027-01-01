<script setup lang="ts">
import { courseFacts } from '#shared/utils/courseFacts'
import type { RideFact, SurfaceSplit } from '#shared/utils/rideFacts'
import type { RecommendRide } from '../../shared/types/recommendRide'
import type { RecommendRequestState } from '../composables/useRecommendRequest'
import { setupComparisonKey } from '../composables/useSetupComparison'
import { keyEntries } from '../utils/courseMarks'
import type { Ride } from '../utils/recommendRequest'

/**
 * A ranking page's one section about its course, under the answer: the facts
 * on the heading line (see **Fact row** in `CONTEXT.md`), the notes, the
 * Course hero, the Key sections and, where the Briefing shows, the Finish
 * details and the Setup comparison. Everything but those last is Ride-only
 * and in the served HTML, whatever the rider's Briefings setting.
 *
 * The default slot takes the "About this ride" notes; `after-profile` takes
 * what a page says between the profile and the Key sections.
 */
const props = defineProps<{
  title: string
  facts: RideFact[]
  /** The Ride's surface mix; absent when the ride has none. */
  surface?: SurfaceSplit
  /** The live Ride, resolved; absent without a catalog route. */
  ride?: RecommendRide
  /** What the profile draws, for its accessible name. */
  name: string
  scoringSlugs?: string[]
  /** The named climb the whole Ride lies inside (see `CourseFacts`). */
  enclosingClimb?: string
  /** What the Setup comparison times, on a page that has one. */
  comparison?: { ride: Ride, request: RecommendRequestState }
}>()

const setup = inject(setupComparisonKey, null)
/** The Briefings setting, which only a page with a comparison has. */
const briefed = computed(() => props.comparison && setup?.showBriefing.value ? props.comparison : undefined)

const course = computed(() => props.ride && { ...courseFacts(props.ride), enclosingClimb: props.enclosingClimb })
const entries = computed(() => course.value ? keyEntries(course.value) : [])
const drawn = computed(() => Boolean(props.ride?.profile()))
</script>

<template>
  <section
    aria-labelledby="ride-course-heading"
    class="mt-8 border-t border-default pt-5 text-sm"
  >
    <div class="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1">
      <h2
        id="ride-course-heading"
        class="text-lg font-semibold font-heading text-highlighted"
      >
        {{ title }}
      </h2>
      <ul
        aria-label="Ride facts"
        class="flex flex-wrap gap-x-5 gap-y-0.5"
      >
        <li
          v-for="fact in facts"
          :key="fact.label"
        >
          <span class="font-semibold text-highlighted">{{ fact.value }}</span>
          {{ ' ' }}<span class="text-muted">{{ fact.label }}</span>
        </li>
      </ul>
    </div>

    <ul
      v-if="$slots.default"
      class="mt-2 max-w-[72ch] space-y-1 text-muted"
      aria-label="About this ride"
    >
      <slot />
    </ul>

    <CourseHero
      v-if="ride && course"
      :ride="ride"
      :name="name"
      :facts="course"
      :surface="surface"
      :scoring-slugs="scoringSlugs"
    />

    <slot name="after-profile" />

    <KeySectionList
      v-if="course"
      :entries="entries"
      :drawn="drawn"
      :compare="Boolean(briefed)"
      @compare="setup?.jump($event)"
    />

    <template v-if="briefed && course">
      <FinishDetails :finish="course.finish" />
      <BriefingCompare
        :ride="briefed.ride"
        :facts="course"
        :request="briefed.request"
      />
    </template>
    <SharedComparisonPrompt
      v-else-if="comparison && setup?.linkPending.value"
      @show="setup.reveal"
    />
  </section>
</template>

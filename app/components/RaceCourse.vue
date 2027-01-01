<script setup lang="ts">
import type { CourseFacts } from '#shared/utils/courseFacts'
import type { RaceStatement } from '#shared/utils/rideStatement'
import type { RecommendRide } from '../../shared/types/recommendRide'
import type { TttPlan } from '../composables/useTttPlan'
import { briefingMarkers } from '../utils/briefingMarkers'

/**
 * What a race page states about its course: the Fact row with the race's
 * notes, the Course hero, and under it the finish and the scoring in a few
 * lines. It goes under the answer, in the ranking page body's `course` slot.
 * A Category group with no catalog route has no answer and no body, so the
 * page draws this under its heading instead, which is why it is one
 * component: such a group has only the published figures and the notes.
 */
const props = defineProps<{
  statement: RaceStatement
  /** The selected group's Ride, resolved; absent without a catalog route. */
  ride?: RecommendRide
  /** The Briefing's course facts, where the page shows one. */
  facts?: CourseFacts
  tttPlan?: TttPlan
}>()

const { show: showCourseTab } = useCourseAnalysisTab()

// Left out where the finish headline already is this window's figure.
const last300 = computed(() => {
  const finish = props.facts?.finish
  if (!finish || finish.headlineWindowM === 300) return undefined
  const found = finish.windows.find(window => window.lengthM === 300)
  return found?.gradePercent !== undefined ? found.text : undefined
})
</script>

<template>
  <RideFactRow
    :facts="statement.facts"
    :surface="statement.surface"
  >
    <li v-if="statement.coverageNote">
      {{ statement.coverageNote }}
    </li>
    <li v-if="statement.ttNote">
      {{ statement.ttNote }}
    </li>
    <li v-if="statement.assignedBikeLine">
      {{ statement.assignedBikeLine }}
    </li>
    <li v-if="statement.rules.soloNote">
      {{ statement.rules.soloNote }}
    </li>
    <li v-if="statement.officialFiguresNote">
      {{ statement.officialFiguresNote }}
    </li>
    <TttFactLine
      v-if="tttPlan"
      :plan="tttPlan"
    />
  </RideFactRow>

  <CourseHero
    v-if="ride"
    :ride="ride"
    :name="statement.routeName"
    :scoring-slugs="statement.scoring.starredSlugs"
    :markers="briefingMarkers(facts)"
  />

  <section
    v-if="facts"
    aria-label="Finish and scoring summary"
    class="mt-2 flex flex-wrap items-center gap-x-4 text-sm text-toned"
  >
    <p>
      <span class="font-medium text-highlighted">Finish:</span> {{ facts.finish.headline }}
    </p>
    <p v-if="last300">
      {{ last300 }}
    </p>
    <template v-if="statement.scoring.shown">
      <p class="w-full">
        <span class="font-medium text-highlighted">Scoring:</span> {{ statement.scoring.locations }}
      </p>
      <button
        type="button"
        class="min-h-11 cursor-pointer underline decoration-rule-strong hover:text-highlighted"
        @click="showCourseTab('scoring')"
      >
        Full scoring details
      </button>
    </template>
  </section>
</template>

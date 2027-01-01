<script setup lang="ts">
import type { RaceStatement } from '#shared/utils/rideStatement'
import type { RecommendRide } from '../../shared/types/recommendRide'
import type { RecommendRequestState } from '../composables/useRecommendRequest'
import type { TttPlan } from '../composables/useTttPlan'
import type { Ride } from '../utils/recommendRequest'

/**
 * A race page's course section: the course with the race's notes, then how
 * the race tends to play out, its PowerUps and where it scores. It goes under
 * the answer, in the ranking page body's `course` slot. A Category group with
 * no catalog route has no answer and no body, so the page draws this under
 * its heading instead, which is why it is one component: such a group has
 * only the published figures and the notes.
 */
const props = defineProps<{
  statement: RaceStatement
  /** The selected group's Ride, resolved; absent without a catalog route. */
  ride?: RecommendRide
  comparison?: { ride: Ride, request: RecommendRequestState }
  /** The organiser's advice on how the race plays out. */
  note?: string
  tttPlan?: TttPlan
}>()

const { show: showCourseTab } = useCourseAnalysisTab()

const title = computed(() => props.statement.groups.length > 1
  ? `Race briefing · Group ${props.statement.groupLabel}`
  : 'Race briefing')
</script>

<template>
  <CourseSection
    :title="title"
    :facts="statement.facts"
    :surface="statement.surface"
    :ride="ride"
    :name="statement.routeName"
    :scoring-slugs="statement.scoring.starredSlugs"
    :comparison="comparison"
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

    <template #after-profile>
      <div
        v-if="note"
        class="mt-5"
      >
        <h3 class="text-base font-semibold font-heading text-highlighted">
          How this race tends to play out
        </h3>
        <p class="mt-1 max-w-[72ch] text-toned">
          {{ note }}
        </p>
      </div>
      <!-- Curated fact only: absent powerup data renders no line at all. -->
      <p
        v-if="statement.powerupsLine"
        class="mt-3 text-toned"
      >
        {{ statement.powerupsLine }}
      </p>
      <!-- The Scoring tab is the ranking body's, which a group with no catalog route has none of. -->
      <div
        v-if="ride && statement.scoring.shown"
        class="mt-3 flex flex-wrap items-center gap-x-4 text-toned"
      >
        <p>
          <span class="font-medium text-highlighted">Scoring:</span> {{ statement.scoring.locations }}
        </p>
        <button
          type="button"
          class="min-h-11 cursor-pointer underline decoration-rule-strong hover:text-highlighted"
          @click="showCourseTab('scoring')"
        >
          Full scoring details
        </button>
      </div>
    </template>
  </CourseSection>
</template>

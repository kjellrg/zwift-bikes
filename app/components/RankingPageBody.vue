<script setup lang="ts">
import type { RankingPage } from '../composables/useRankingPage'

/**
 * Everything a Ranking page (see `CONTEXT.md`) shows beneath its own header,
 * in the same order on every one: the recommend data notice and the results
 * announcement, the Ranking results (with the page's course under the answer
 * and the rider), "Why this bike wins here" beside the course analysis, the
 * comparison and the physics note.
 *
 * Handed the page's `useRankingPage` result whole and nothing else, so a new
 * Ranking results feature lands here once rather than on three pages. What a
 * page adds comes in through slots, never a page-kind prop:
 *
 * - `#rider` - the page's own Rider card, given the Applied values every
 *   page's card shows (`folded`, `rider`, `refreshing`, `hasLongClimb`, `appliedLaps`)
 *   and the levers the Ride fixes, with the reason (`ttBarred`,
 *   `draftLocked`) or the Assigned bike that fixes the frames
 *   (`assignedBike`), and the Race format it is told (`raceFormat`), so the page adds only what is its own;
 * - `#course` - the page's Fact row, Course hero and whatever else it states
 *   about the course, under the answer band. It is there whatever state the
 *   Ranking is in, because none of it waits for one;
 * - `#briefing` - the page's Briefing card, under the course;
 * - `#report-link` - the page's report link, given the report line;
 * - `#scoring` - the course analysis's Scoring tab, whose presence adds it;
 * - `#related` - what the page links on to, between the comparison and the
 *   physics note.
 *
 * The slots handed on to `RideResults` and the course analysis are handed on
 * only when the page fills them, so they behave there exactly as if the page
 * had filled them itself.
 *
 * A fragment on purpose, like `RideResults`: its parts are siblings of the
 * page's own sections, each at its own spacing step, and a wrapper would put
 * the whole body at one.
 */
const props = defineProps<{
  page: RankingPage
}>()

// Destructured once, for the template: a plain object's nested refs do not
// auto-unwrap there, and setup-returned ones do. Safe because a page creates
// exactly one `useRankingPage`, whose object identity never changes.
const {
  request, comparison, answer, faqQuestion, hideTtCategory, rules,
  why, courseAnalysis, hasLongClimb, appliedLaps, reportLine
} = props.page
const { resultsAnnouncement, appliedInputs, appliedRide, isRefreshing, physics, fastestTimeSec } = request
const { picked: comparedCombos, clear: clearComparison, remove: removeFromComparison } = comparison
const riderFolded = useRiderFold()
</script>

<template>
  <RecommendDataNotice class="mt-6" />
  <p
    class="sr-only"
    role="status"
    aria-live="polite"
  >
    {{ resultsAnnouncement }}
  </p>

  <RideResults
    :request="request"
    :comparison="comparison"
    :answer="answer"
    :faq-question="faqQuestion"
    :hide-tt-category="hideTtCategory"
    :rider-folded="riderFolded"
  >
    <template
      v-if="$slots.rider"
      #rider
    >
      <slot
        name="rider"
        :folded="riderFolded"
        :rider="appliedInputs"
        :refreshing="isRefreshing"
        :has-long-climb="hasLongClimb"
        :applied-laps="appliedLaps"
        :tt-barred="rules?.ttBarredReason"
        :draft-locked="rules?.draftLockedReason"
        :race-format="rules?.format"
        :assigned-bike="appliedRide?.assignedBike"
      />
    </template>

    <template
      v-if="$slots.course"
      #course
    >
      <slot name="course" />
    </template>

    <template
      v-if="$slots.briefing"
      #briefing
    >
      <slot name="briefing" />
    </template>

    <template
      v-if="$slots['report-link']"
      #report-link
    >
      <slot
        name="report-link"
        :report-line="reportLine"
      />
    </template>
  </RideResults>

  <div class="mt-16 grid grid-cols-1 gap-12 lg:grid-cols-2">
    <RideWhy
      :course="why.course"
      :combo="why.combo"
      :ride-name="why.rideName"
      :physics-mode="why.physicsMode"
      :draft-mode="why.draftMode"
      :wheel-choice="why.wheelChoice"
      :refreshing="why.refreshing"
    />
    <RideCourseAnalysis
      v-if="courseAnalysis"
      :ride="courseAnalysis.ride"
      :kind="courseAnalysis.kind"
      :combo="courseAnalysis.combo"
      :rider="courseAnalysis.rider"
      :refreshing="courseAnalysis.refreshing"
      :loading="courseAnalysis.loading"
      :plan="courseAnalysis.plan"
      :scoring="Boolean($slots.scoring)"
    >
      <template
        v-if="$slots.scoring"
        #scoring
      >
        <slot name="scoring" />
      </template>
    </RideCourseAnalysis>
  </div>

  <RideComparison
    class="mt-16"
    :combos="comparedCombos"
    :fastest-time-sec="fastestTimeSec"
    @clear="clearComparison"
    @remove="removeFromComparison"
  />

  <slot name="related" />

  <PhysicsNote
    v-if="physics"
    class="mt-12"
    :mode="physics.mode"
    :summary="physics.summary"
    :note="physics.note"
  />
</template>

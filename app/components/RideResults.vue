<script setup lang="ts">
import type { RecommendRequestState } from '../composables/useRecommendRequest'
import type { useComparison } from '../composables/useComparison'
import type { RecommendationAnswer } from '../../shared/utils/recommendationAnswer'
import { rankingEvidence } from '../utils/rankingResults'

/**
 * The Ranking results: everything a ranking page shows ABOUT its Applied
 * Ranking - see the term in `CONTEXT.md`. The answer band (the
 * Recommendation, with the Garage panel and the page's Rider card), the
 * Ranking table, the answer the page's title asks for beneath it, and what
 * all of that looks like while it is being refreshed or when nothing matched.
 *
 * One module for the route, segment and race pages, which is the whole point
 * of it: twelve of the seventeen commits that touched the route page since
 * August touched all three at once, each one writing the same behaviour out
 * three times. What stays with a page is what is genuinely its own - its
 * header, its selection control, its Fact row and Course hero, its Rider
 * card's page-specific facts, its course analysis, and the decision of
 * whether there is a ranking to show at all.
 *
 * The page's Fact row and Course hero are drawn here all the same, through
 * the `course` slot, because their place is between the answer band and the
 * Ranking: a rider reads the title, the answer, who it was timed for and
 * then the course. This component only places them, under "The course".
 *
 * There is deliberately no page-kind prop. Every page-specific difference
 * here is a slot or a prop; a `kind` would be a licence to grow a branch per
 * page inside this file, which is the triplication back in one place and
 * harder to see.
 */
const props = defineProps<{
  /**
   * The page's recommend request, whole. Destructured once below rather than
   * read through `props.request` in the markup - a plain object's nested refs
   * do not auto-unwrap in a template, and setup-returned ones do.
   *
   * Safe to destructure because a page creates exactly one
   * `useRecommendRequest` instance, whose object identity never changes; what
   * moves is inside the refs.
   */
  request: RecommendRequestState
  /**
   * The page's comparison picks, which the table's rows toggle - rank 1's
   * row included.
   *
   * The bundle stays the page's because the comparison section renders
   * further down, in the page's own flow, which is where "Show comparison"
   * scrolls to.
   */
  comparison: ReturnType<typeof useComparison>
  /** The answer under the ranking; the page holds it too, for its FAQ structured data, so the two texts are one. */
  answer: RecommendationAnswer | undefined
  /** The question the answer section's heading asks, in the page's own words. */
  faqQuestion: string | undefined
  /** Whether the ride bars TT frames - the chips above the table drop the TT value. */
  hideTtCategory?: boolean
  /** Whether the Rider card is one line - see `useRiderFold`. */
  riderFolded?: boolean
}>()

const {
  topCombo, appliedRanking, appliedRestrictions, physics, fastestOverall, climbTrade,
  isFirstLoad, isRefreshing, refreshFailed, hasRanking, retry,
  bikeSearch, hasMore, canShowMore, loadingMore, expansionFailed, showMore
} = props.request

const garageView = useGaragePanel(props.request, () => topCombo.value)
const { keys: comparisonKeys } = props.comparison

const { setBikeCategory, setIncludeHaloBikes } = usePreferences()

// The evidence lines under the recommended time - each is about the fastest
// combo on the applied course, so they sit with it rather than under the
// page's own header. One derivation for all three pages: `rankingResults.ts`.
const evidence = computed(() => rankingEvidence({
  course: appliedRanking.value.course,
  combo: topCombo.value,
  physics: physics.value
}))
</script>

<template>
  <!--
    A fragment on purpose: these are siblings of the page's own sections,
    and a wrapper would put the whole results block at one spacing step
    instead of each part at its own.
  -->
  <RideRefreshNotice
    :failed="refreshFailed"
    :has-results="hasRanking"
    @retry="retry"
  />

  <!-- The answer band: the Recommendation, the Garage panel and the Rider
       card, in that order in the source and on a phone. `aria-busy` is on what
       a refresh replaces - this band, the ranking and the answer paragraph -
       and not on an element around the course, which waits for no Ranking.
       `ride-results` is the band's id, and its busy state stands for all
       three. -->
  <div
    id="ride-results"
    :aria-busy="isFirstLoad || isRefreshing"
    class="mt-3 grid grid-cols-1 gap-5 border-t border-default pt-3 sm:mt-9 sm:gap-7 sm:pt-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-x-12"
  >
    <!-- The whole width where a folded Rider card leaves no panel beside it. -->
    <div
      class="min-w-0 lg:col-start-1 lg:row-start-1"
      :class="{ 'lg:col-span-2': riderFolded && !isFirstLoad && !garageView }"
    >
      <RideRecommendationSkeleton v-if="isFirstLoad" />
      <div
        v-else
        class="transition-opacity"
        :class="{ 'opacity-60': isRefreshing }"
      >
        <!-- The Applied Ranking carries the APPLIED course and lap count,
             not whatever the page's own selector is showing: the km/h
             beside the time divides a distance by a time, and the two must
             describe one ride. -->
        <RideRecommendation
          v-if="topCombo"
          :combo="topCombo"
          :ranking="appliedRanking"
          :limited-data-note="evidence.limitedDataNote"
          :facts="evidence.facts"
        >
          <template #answer-notes>
            <!-- `pointer-events-auto`: the reveal is a filter change, not a
                 stale result, and stays usable through a refresh. -->
            <FastestOverallNote
              v-if="fastestOverall"
              :fastest-overall="fastestOverall"
              :rank-one-time-sec="topCombo.finishTimeSec"
              class="pointer-events-auto"
              @show-all="setBikeCategory('all')"
              @include-halo="setIncludeHaloBikes(true)"
            />
            <ClimbTradeNote
              v-if="climbTrade"
              :trade="climbTrade"
            />
          </template>
        </RideRecommendation>
        <section
          v-else
          aria-label="Recommended setup"
        >
          <p class="text-lg text-toned">
            No bikes match your filters.
            <template v-if="appliedRestrictions.search">
              Clear the search or widen the filters above the ranking to see it again.
            </template>
            <template v-else>
              Widen the filters above the ranking to see it again.
            </template>
          </p>
          <FastestOverallNote
            v-if="fastestOverall"
            :fastest-overall="fastestOverall"
            class="pointer-events-auto"
            @show-all="setBikeCategory('all')"
            @include-halo="setIncludeHaloBikes(true)"
          />
          <ul
            v-if="evidence.notes.length"
            class="mt-3 space-y-1 text-sm text-muted"
          >
            <li
              v-for="note in evidence.notes"
              :key="note"
            >
              {{ note }}
            </li>
          </ul>
        </section>
      </div>
    </div>
    <!-- Beside the answer once the rider's card is folded to one line, and a
         row of its own under the full card otherwise. -->
    <GaragePanel
      v-if="!isFirstLoad && garageView"
      :request="request"
      :view="garageView"
      class="transition-opacity"
      :class="[
        riderFolded ? 'lg:col-start-2 lg:row-start-1 lg:self-start lg:border-t-0 lg:pt-0' : 'lg:col-span-2 lg:row-start-2',
        { 'opacity-60': isRefreshing }
      ]"
    />
    <div
      v-if="$slots.rider"
      class="min-w-0"
      :class="riderFolded ? 'lg:col-span-2 lg:row-start-2' : 'lg:col-start-2 lg:row-start-1'"
    >
      <slot name="rider" />
    </div>
  </div>

  <!-- The course and then the Briefing, both below the answer band, so
       neither pushes the time off a phone's first screen. Nothing here
       waits for the Ranking: the course is the Ride's. -->
  <section
    v-if="$slots.course"
    aria-labelledby="ride-course-heading"
    class="mt-8 border-t border-default pt-5"
  >
    <h2
      id="ride-course-heading"
      class="text-lg font-semibold font-heading text-highlighted"
    >
      The course
    </h2>
    <slot name="course" />
  </section>
  <slot name="briefing" />

  <div
    v-if="!isFirstLoad"
    :aria-busy="isRefreshing"
    class="mt-11 transition-opacity"
    :class="{ 'opacity-60': isRefreshing }"
  >
    <RideRanking
      v-model:search="bikeSearch"
      v-model:selected="comparisonKeys"
      :ranking="appliedRanking"
      :has-more="hasMore"
      :can-show-more="canShowMore"
      :applied-search="appliedRestrictions.search"
      :loading-more="loadingMore"
      :expansion-failed="expansionFailed"
      :hide-tt-category="hideTtCategory"
      @show-more="showMore"
    />
    <slot name="report-link" />
  </div>

  <!-- The answer the page's title asks for, in plain words, after the
       ranking: these are the words a crawler quotes, so they are always in
       the page. Its Ride rules lead, where the Ride has any. Set as a
       caption, not a section of its own: it restates the answer band in a
       sentence, and at full size it read as the same answer given twice. -->
  <section
    v-if="answer"
    aria-labelledby="ride-answer-heading"
    :aria-busy="isFirstLoad || isRefreshing"
    class="mt-11 max-w-[72ch]"
  >
    <h2
      id="ride-answer-heading"
      class="text-md font-medium text-toned"
    >
      {{ faqQuestion }}
    </h2>
    <p class="mt-1 text-sm text-muted">
      {{ answer.summary }}
    </p>
    <p
      id="ride-answer-assumptions"
      class="mt-1 text-xs text-muted"
    >
      {{ answer.assumptions }}
    </p>
  </section>
</template>

<script setup lang="ts">
import type { GarageComparison, GarageComparisonSetup } from '../../shared/types/garageComparison'
import type { CourseFacts } from '#shared/utils/courseFacts'
import { passText, toGoText } from '#shared/utils/courseKeySections'
import { distanceText, gradeText } from '#shared/utils/courseWording'
import { formatDuration, formatGapSeconds } from '#shared/utils/duration'
import { DEFAULT_FINISH_TARGET } from '#shared/utils/targetEfforts'
import type { RecommendRequestState } from '../composables/useRecommendRequest'
import { setupComparisonKey } from '../composables/useSetupComparison'
import { INCONSISTENT_TEXT, missingText, NO_ELIGIBLE_TEXT, setupLabel } from '../utils/garagePanel'
import { DEFAULT_RIDER_INPUTS, rideCourseKey, type Ride } from '../utils/recommendRequest'

/**
 * The Briefing (see `CONTEXT.md`) of a route or race page. The course facts
 * are the live Ride's; the equipment comparison is the Applied Ranking's, and
 * is shown only while that Ranking is of the same Ride.
 */
const props = defineProps<{
  title: string
  ride: Ride
  facts: CourseFacts
  request: RecommendRequestState
  /** Whether the page has a scoring list to link to. */
  scoring?: boolean
}>()

const { recommendData, appliedRide, appliedInputs, appliedRestrictions, isFirstLoad, isRefreshing, isOutdated, refreshFailed, retry } = props.request
const { openGarage } = useOverlays()
const { show } = useCourseAnalysisTab()

const gradientHeadingId = useId()

const UNAVAILABLE_LABELS = {
  'ride-too-short': 'Ride is shorter than this',
  'not-measured': 'Not measured',
  'coarse-samples': 'Samples too far apart'
}

const compare = inject(setupComparisonKey)!
/** An icon-only shortcut's tooltip and accessible name, from one text. */
function passShortcut(section: number, { fromM, toM }: { fromM: number, toM: number }) {
  const label = `Compare setups on Key section ${section}, ${(fromM / 1000).toFixed(1)}–${(toM / 1000).toFixed(1)} km`
  return { 'title': label, 'aria-label': label }
}

const comparison = computed<GarageComparison | undefined>(() => appliedRide.value && rideCourseKey(appliedRide.value) === rideCourseKey(props.ride)
  ? recommendData.value?.garageComparison
  : undefined)

const status = computed(() => {
  // Until the request on the page is applied, its comparison is still to come.
  // Not read off `Ride.briefing`: a filled Garage asks for it without one.
  const waiting = isFirstLoad.value || isRefreshing.value || (!refreshFailed.value
    && (isOutdated.value || !appliedRide.value || rideCourseKey(appliedRide.value) !== rideCourseKey(props.ride)))
  if (comparison.value) {
    if (waiting) return 'Updating the equipment comparison…'
    return refreshFailed.value ? 'Couldn\'t update the equipment comparison. Showing the previous one.' : undefined
  }
  if (waiting) return 'Comparing setups…'
  return refreshFailed.value ? 'Couldn\'t load the equipment comparison.' : 'The equipment comparison is unavailable for this ride.'
})

const restrictions = computed(() => {
  const { category } = appliedInputs.value
  const { verifiedOnly, includeHaloBikes } = appliedRestrictions.value
  return [
    category === 'all' ? undefined : `${BIKE_CATEGORY_LABELS[category]} bikes`,
    verifiedOnly ? 'Verified only' : undefined,
    includeHaloBikes ? undefined : 'Halo bikes hidden'
  ].filter((part): part is string => part !== undefined)
})

/** What a Garage setup that is also the best has to say for itself. */
function sameAsBestText(setup: GarageComparisonSetup): string {
  if (setup.frameSource !== 'supplied') return 'Already in your Garage.'
  return setup.wheelSource === 'built-in' ? 'Supplied by the organiser.' : 'Your wheels on the organiser\'s frame.'
}

/** The Garage's side of the verdict; only a setup behind the best carries its own time. */
function garageSide({ best, garage }: GarageComparison): { detail: string, time?: string, readout?: string, opensGarage?: boolean } {
  if (garage.status === 'empty') return { detail: 'Empty. Add equipment to compare.', opensGarage: true }
  if (garage.status === 'no-eligible') return { detail: NO_ELIGIBLE_TEXT }
  if (garage.status === 'missing-parts') return { detail: missingText(garage.missing), opensGarage: true }
  const { setup, gapSec, sameAsBest } = garage
  // A Garage setup beating the best means the two were not timed from the same inputs.
  if (gapSec < 0) return { detail: INCONSISTENT_TEXT }
  if (sameAsBest) return { detail: sameAsBestText(setup), readout: 'Same as best' }
  const time = formatDuration(setup.finishTimeSec)
  const readout = time === formatDuration(best!.finishTimeSec) ? 'Within 1 s of best' : `+${formatGapSeconds(gapSec)} vs. best`
  return { detail: setupLabel(setup), time, readout }
}

const assumptions = computed(() => [
  ...restrictions.value,
  // The one thing "My garage only" changes about the best side.
  ...(appliedRestrictions.value.myBikesOnly ? ['Best setup timed at stage 5'] : [])
])

const sideId = useId()

/** The two sides of the verdict; a side with no honest time carries none. */
const sides = computed(() => {
  if (!comparison.value) return []
  const { best } = comparison.value
  const filtered = restrictions.value.length > 0
  return [
    {
      id: `${sideId}-best`,
      icon: 'i-lucide-trophy',
      heading: filtered ? 'Best within filters' : 'Best overall',
      detail: best ? setupLabel(best) : `No setup is eligible for this ride${filtered ? ' within these filters' : ''}.`,
      time: best ? formatDuration(best.finishTimeSec) : undefined,
      readout: undefined
    },
    {
      id: `${sideId}-garage`,
      icon: 'i-lucide-warehouse',
      heading: 'Your Garage',
      ...garageSide(comparison.value)
    }
  ]
})

const applied = computed(() => {
  const { weightKg, heightCm, powerW, draftMode } = appliedInputs.value
  const isDefault = weightKg === DEFAULT_RIDER_INPUTS.weightKg && heightCm === DEFAULT_RIDER_INPUTS.heightCm && powerW === DEFAULT_RIDER_INPUTS.powerW
  return [`${weightKg} kg`, `${powerW} W`, DRAFT_MODE_LABELS[draftMode], isDefault ? 'Default rider' : 'Your rider'].join(' · ')
})

const ACTION_CLASS = 'min-h-11 cursor-pointer text-toned underline decoration-rule-strong hover:text-highlighted'
const COMPARE_CLASS = `${ACTION_CLASS} ms-auto shrink-0`
</script>

<template>
  <section
    aria-labelledby="briefing-heading"
    class="mt-8 border-t border-default pt-5 text-sm"
  >
    <h2
      id="briefing-heading"
      class="text-lg font-semibold font-heading text-highlighted"
    >
      {{ title }}
    </h2>

    <div class="mt-4 grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-12">
      <div class="min-w-0">
        <h3 class="text-base font-semibold font-heading text-highlighted">
          Course cues
        </h3>
        <div class="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p class="min-w-56 flex-1 text-toned">
            <span class="font-medium text-highlighted">Finish:</span> {{ facts.finish.headline }}
          </p>
          <button
            type="button"
            :class="COMPARE_CLASS"
            @click="compare.jump({ id: DEFAULT_FINISH_TARGET })"
          >
            Compare final 300 m
          </button>
        </div>
        <details>
          <summary class="w-fit cursor-pointer py-3 text-toned underline decoration-rule-strong">
            Finish details
          </summary>
          <div class="mb-3 space-y-4">
            <div>
              <h4
                :id="gradientHeadingId"
                class="font-semibold font-heading text-highlighted"
              >
                Average gradient
              </h4>
              <ul
                :aria-labelledby="gradientHeadingId"
                class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4"
              >
                <li
                  v-for="window in facts.finish.windows"
                  :key="window.lengthM"
                  class="rounded-md border border-default bg-elevated px-3 py-2"
                >
                  <span class="block text-xs text-muted">Last {{ distanceText(window.lengthM) }}</span>
                  <span
                    v-if="window.gradePercent !== undefined"
                    class="block text-xl font-bold font-timing text-highlighted"
                  >{{ gradeText(window.gradePercent) }}</span>
                  <template v-else>
                    <span
                      class="block text-xl text-muted"
                      aria-hidden="true"
                    >—</span>
                    <span class="block text-xs text-muted">{{ UNAVAILABLE_LABELS[window.unavailable!] }}</span>
                  </template>
                </li>
              </ul>
            </div>
            <BriefingFinishProfile :finish="facts.finish" />
          </div>
        </details>

        <ol
          v-if="facts.keySections.length"
          aria-label="Key sections"
          class="divide-y divide-(--ui-border) border-y border-default"
        >
          <li
            v-for="section in facts.keySections"
            :key="section.number"
            :value="section.number"
            class="flex gap-3 py-3"
          >
            <span
              class="flex size-6 shrink-0 items-center justify-center rounded-full border border-accented bg-elevated text-xs text-highlighted"
              aria-hidden="true"
            >{{ section.number }}</span>
            <div class="min-w-0 flex-1">
              <span class="sr-only">Key section {{ section.number }}.</span>
              <ul class="space-y-3">
                <li
                  v-for="pass in section.passes"
                  :key="pass.fromM"
                  class="flex items-start justify-between gap-3"
                >
                  <div class="min-w-0 pt-0.5">
                    <p class="font-semibold text-highlighted">
                      Ends {{ toGoText(facts.totalM - pass.toM) }}
                      <span
                        v-if="pass.lap"
                        class="font-normal text-muted"
                      >· Lap {{ pass.lap }}</span>
                    </p>
                    <p class="text-toned">
                      {{ passText(pass) }}
                    </p>
                  </div>
                  <button
                    v-bind="passShortcut(section.number, pass)"
                    type="button"
                    class="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-elevated hover:text-highlighted"
                    @click="compare.jump({ fromM: pass.fromM, toM: pass.toM })"
                  >
                    <UIcon
                      name="i-lucide-git-compare-arrows"
                      class="size-5"
                      aria-hidden="true"
                    />
                  </button>
                </li>
              </ul>
            </div>
          </li>
        </ol>
        <p
          v-else
          class="text-muted"
        >
          No key sections identified from the available course data.
        </p>

        <button
          v-if="scoring"
          type="button"
          :class="ACTION_CLASS"
          @click="show('scoring')"
        >
          View scoring
        </button>
      </div>

      <div class="min-w-0">
        <h3 class="text-base font-semibold font-heading text-highlighted">
          Equipment verdict
        </h3>
        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
          <p class="text-toned">
            Best setup vs. your Garage
          </p>
          <p
            v-if="comparison?.best"
            class="text-xs text-muted"
          >
            Estimated finish time
          </p>
        </div>
        <template v-if="comparison">
          <div
            role="group"
            aria-label="Equipment comparison"
            class="mt-3"
          >
            <div class="divide-y divide-(--ui-border) border-y border-default">
              <div
                v-for="side in sides"
                :key="side.id"
                role="group"
                :aria-labelledby="side.id"
                class="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 py-3"
              >
                <UIcon
                  :name="side.icon"
                  class="mt-0.5 size-5 text-muted"
                  aria-hidden="true"
                />
                <div class="min-w-0">
                  <h4
                    :id="side.id"
                    class="font-semibold font-heading text-highlighted"
                  >
                    {{ side.heading }}
                  </h4>
                  <p class="mt-1 break-words text-toned">
                    <a
                      v-if="side.opensGarage"
                      href="/garage"
                      aria-haspopup="dialog"
                      class="underline decoration-rule-strong hover:text-highlighted"
                      @click="openGarage"
                    >{{ side.detail }}</a>
                    <template v-else>
                      {{ side.detail }}
                    </template>
                  </p>
                </div>
                <div class="text-right">
                  <p
                    v-if="side.time"
                    class="text-3xl leading-none font-semibold font-timing text-highlighted"
                  >
                    {{ side.time }}
                  </p>
                  <p
                    v-if="side.readout"
                    class="mt-1 font-medium text-highlighted"
                  >
                    {{ side.readout }}
                  </p>
                </div>
              </div>
            </div>
            <p class="mt-3 text-toned">
              {{ applied }}
            </p>
          </div>
          <details>
            <summary class="w-fit cursor-pointer py-3 text-toned underline decoration-rule-strong">
              Ranking assumptions
            </summary>
            <ul
              v-if="assumptions.length"
              class="list-inside list-disc text-toned"
            >
              <li
                v-for="assumption in assumptions"
                :key="assumption"
              >
                {{ assumption }}
              </li>
            </ul>
            <p
              v-else
              class="text-toned"
            >
              No equipment filters applied.
            </p>
          </details>
        </template>
        <p
          role="status"
          class="text-muted"
        >
          {{ status }}
        </p>
        <button
          v-if="refreshFailed"
          type="button"
          :class="ACTION_CLASS"
          @click="retry()"
        >
          Retry comparison
        </button>
      </div>
    </div>

    <BriefingCompare
      :ride="ride"
      :facts="facts"
      :request="request"
    />
  </section>
</template>

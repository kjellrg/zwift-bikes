<script setup lang="ts">
import type { BriefingComparison, BriefingSetup } from '../../shared/types/briefing'
import type { CourseFacts } from '#shared/utils/courseFacts'
import { passText, toGoText } from '#shared/utils/courseKeySections'
import { distanceText, gradeText } from '#shared/utils/courseWording'
import { formatDuration, formatGapSeconds } from '#shared/utils/duration'
import { DEFAULT_FINISH_TARGET } from '#shared/utils/targetEfforts'
import type { RecommendRequestState } from '../composables/useRecommendRequest'
import { setupComparisonKey } from '../composables/useSetupComparison'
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

const { recommendData, appliedRide, appliedInputs, appliedRestrictions, isFirstLoad, isRefreshing, refreshFailed, retry } = props.request
const { show } = useCourseAnalysisTab()

const gradientHeadingId = useId()

const UNAVAILABLE_LABELS = {
  'ride-too-short': 'Ride is shorter than this',
  'not-measured': 'Not measured',
  'coarse-samples': 'Samples too far apart'
}

const compare = inject(setupComparisonKey)!
const passRange = (pass: { fromM: number, toM: number }) => `${(pass.fromM / 1000).toFixed(1)}–${(pass.toM / 1000).toFixed(1)} km`

const comparison = computed<BriefingComparison | undefined>(() => appliedRide.value && rideCourseKey(appliedRide.value) === rideCourseKey(props.ride)
  ? recommendData.value?.briefingComparison
  : undefined)

const status = computed(() => {
  // Until a request that asked for the comparison is applied, one is still to come.
  const waiting = isFirstLoad.value || isRefreshing.value || (!refreshFailed.value && (!appliedRide.value?.briefing || rideCourseKey(appliedRide.value) !== rideCourseKey(props.ride)))
  if (comparison.value) {
    if (waiting) return 'Updating the equipment comparison…'
    return refreshFailed.value ? 'Couldn\'t update the equipment comparison. Showing the previous one.' : undefined
  }
  if (waiting) return 'Comparing setups…'
  return refreshFailed.value ? 'Couldn\'t load the equipment comparison.' : 'The equipment comparison is unavailable for this ride.'
})

function setupLabel(setup: BriefingSetup) {
  const fullySupplied = setup.frameSource === 'supplied' && setup.wheelSource === 'built-in'
  const stage = setup.upgradeStage === undefined ? '' : ` (stage ${setup.upgradeStage})`
  const supplied = setup.frameSource === 'supplied' && !fullySupplied ? ' (frame supplied by the organiser)' : ''
  const wheels = setup.wheelsetName ? ` + ${setup.wheelsetName}` : ''
  return `${setup.frameName}${stage}${supplied}${wheels}${fullySupplied ? ' (supplied by the organiser)' : ''}`
}

const restrictions = computed(() => {
  const { category } = appliedInputs.value
  const { verifiedOnly, includeHaloBikes } = appliedRestrictions.value
  return [
    category === 'all' ? undefined : `${BIKE_CATEGORY_LABELS[category]} bikes`,
    verifiedOnly ? 'Verified only' : undefined,
    includeHaloBikes ? undefined : 'Halo bikes hidden'
  ].filter((part): part is string => part !== undefined)
})

const bestLabel = computed(() => restrictions.value.length ? 'Best within filters' : 'Best overall')

const garage = computed(() => comparison.value?.garage)

/** A Garage setup beating the baseline means the two were not timed from the same inputs. */
const inconsistent = computed(() => garage.value?.status === 'available' && garage.value.gapSec < 0)

/** The Garage's own setup, when it is worth a line beside the baseline. */
const rival = computed(() => garage.value?.status === 'available' && !garage.value.sameAsBest && !inconsistent.value ? garage.value : undefined)

const gapText = computed(() => {
  const best = comparison.value?.best
  if (!rival.value || !best) return ''
  const { setup, gapSec } = rival.value
  if (formatDuration(setup.finishTimeSec) === formatDuration(best.finishTimeSec)) return 'Within 1 second'
  return `+${formatGapSeconds(gapSec)}`
})

const garageNote = computed(() => {
  const found = garage.value
  if (!found) return undefined
  if (found.status === 'available') {
    if (inconsistent.value) return 'Garage comparison is inconsistent: a Garage setup timed faster than the best setup, so no gap is shown.'
    if (!found.sameAsBest) return undefined
    const { frameSource, wheelSource } = found.setup
    return frameSource === 'supplied' && wheelSource === 'built-in' ? 'Supplied by the organiser.' : 'Already in your Garage.'
  }
  if (found.status === 'empty') return 'Your Garage is empty. Add equipment to compare.'
  if (found.status === 'no-eligible') return 'Nothing in your Garage is eligible for this ride.'
  return `Your Garage is missing ${found.missing.map(part => part === 'frame' ? 'a frame' : 'wheels').join(' and ')} to compare.`
})

const applied = computed(() => {
  const { weightKg, heightCm, powerW, draftMode } = appliedInputs.value
  const isDefault = weightKg === DEFAULT_RIDER_INPUTS.weightKg && heightCm === DEFAULT_RIDER_INPUTS.heightCm && powerW === DEFAULT_RIDER_INPUTS.powerW
  return [`${weightKg} kg`, `${powerW} W`, DRAFT_MODE_LABELS[draftMode], isDefault ? 'Default rider' : 'Your rider'].join(' · ')
})

const ACTION_CLASS = 'min-h-11 cursor-pointer text-toned underline decoration-rule-strong hover:text-highlighted'
const COMPARE_CLASS = `${ACTION_CLASS} shrink-0 px-2 text-right`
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
        <div class="mt-1 flex items-center justify-between gap-3">
          <p class="text-toned">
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
            class="flex gap-3 py-2"
          >
            <span
              class="mt-2.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-accented bg-elevated text-xs text-highlighted"
              aria-hidden="true"
            >{{ section.number }}</span>
            <div class="min-w-0 flex-1">
              <span class="sr-only">Key section {{ section.number }}.</span>
              <ul>
                <li
                  v-for="pass in section.passes"
                  :key="pass.fromM"
                  class="flex items-center justify-between gap-3"
                >
                  <div class="min-w-0">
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
                    type="button"
                    :class="COMPARE_CLASS"
                    :aria-label="`Compare setups on Key section ${section.number}, ${passRange(pass)}`"
                    @click="compare.jump({ fromM: pass.fromM, toM: pass.toM })"
                  >
                    Compare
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
        <template v-if="comparison">
          <div
            role="group"
            aria-label="Equipment comparison"
            class="mt-2"
          >
            <template v-if="comparison.best">
              <p class="text-muted">
                {{ bestLabel }}:
              </p>
              <p class="text-5xl font-semibold font-timing text-highlighted">
                {{ formatDuration(comparison.best.finishTimeSec) }}
              </p>
              <p class="text-xs text-muted">
                Estimated finish time
              </p>
              <p class="mt-2 text-lg break-words text-highlighted">
                {{ setupLabel(comparison.best) }}
              </p>
            </template>
            <p
              v-else
              class="text-toned"
            >
              No setup is eligible for this ride{{ restrictions.length ? ' within these filters' : '' }}.
            </p>
            <p class="mt-1 text-toned">
              {{ applied }}
            </p>
            <p
              v-if="rival"
              class="mt-3 text-toned"
            >
              <span class="font-medium text-highlighted">Best in your Garage:</span>
              {{ setupLabel(rival.setup) }} · {{ gapText }}
            </p>
            <p
              v-if="garageNote"
              class="mt-3 text-toned"
            >
              {{ garageNote }}
            </p>
          </div>
          <details>
            <summary class="w-fit cursor-pointer py-3 text-toned underline decoration-rule-strong">
              Ranking assumptions
            </summary>
            <ul
              v-if="restrictions.length"
              class="list-inside list-disc text-toned"
            >
              <li
                v-for="restriction in restrictions"
                :key="restriction"
              >
                {{ restriction }}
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

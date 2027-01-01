<script setup lang="ts">
import type { CourseFacts } from '#shared/utils/courseFacts'
import { passText, toGoText } from '#shared/utils/courseKeySections'
import { distanceText, gradeText } from '#shared/utils/courseWording'
import { DEFAULT_FINISH_TARGET } from '#shared/utils/targetEfforts'
import type { RecommendRequestState } from '../composables/useRecommendRequest'
import { setupComparisonKey } from '../composables/useSetupComparison'
import type { Ride } from '../utils/recommendRequest'

/**
 * The Briefing (see `CONTEXT.md`) of a route or race page: the Finish and the
 * Key sections of the live Ride, and the Setup comparison on them. The rider's
 * equipment against the fastest is the Garage panel's to tell.
 */
defineProps<{
  title: string
  ride: Ride
  facts: CourseFacts
  request: RecommendRequestState
  /** Whether the page has a scoring list to link to. */
  scoring?: boolean
}>()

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

    <!-- Source order is the phone's: finish, Key sections, then the way to
         the scoring list. Wide screens set the sections beside the other two;
         the second row takes whatever height they have over. -->
    <div class="mt-3 grid grid-cols-1 lg:grid-cols-2 lg:grid-rows-[auto_1fr] lg:gap-x-12">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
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
              <h3
                :id="gradientHeadingId"
                class="font-semibold font-heading text-highlighted"
              >
                Average gradient
              </h3>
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
      </div>

      <div class="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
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
      </div>

      <div
        v-if="scoring"
        class="lg:col-start-1 lg:row-start-2"
      >
        <button
          type="button"
          :class="ACTION_CLASS"
          @click="show('scoring')"
        >
          View scoring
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

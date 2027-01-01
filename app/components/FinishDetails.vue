<script setup lang="ts">
import type { FinishFacts } from '#shared/utils/courseFinish'
import { distanceText, gradeText } from '#shared/utils/courseWording'

/** The Finish's figures and its profile, closed until asked for. */
defineProps<{ finish: FinishFacts }>()

const gradientHeadingId = useId()

const UNAVAILABLE_LABELS = {
  'ride-too-short': 'Ride is shorter than this',
  'not-measured': 'Not measured',
  'coarse-samples': 'Samples too far apart'
}
</script>

<template>
  <details class="mt-2">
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
          class="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4"
        >
          <li
            v-for="window in finish.windows"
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
      <BriefingFinishProfile :finish="finish" />
    </div>
  </details>
</template>

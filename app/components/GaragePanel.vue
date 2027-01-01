<script setup lang="ts">
import { DEFAULT_FINISH_TARGET } from '#shared/utils/targetEfforts'
import type { RecommendRequestState } from '../composables/useRecommendRequest'
import { setupComparisonKey } from '../composables/useSetupComparison'
import type { GapSegment, GaragePanelView } from '../utils/garagePanel'

/**
 * The Garage panel: the best setup in the rider's Garage beside the
 * Recommendation, and what the gap between them is made of. Everything in it
 * is the Applied Ranking's.
 */
const props = defineProps<{
  request: RecommendRequestState
  /** From `useGaragePanel`, which the page also lays itself out by. */
  view: GaragePanelView
}>()

const { appliedRestrictions, isOutdated } = props.request
const { openGarage } = useOverlays()
// Provided by the route and race pages; a segment has no Briefing.
const compare = inject(setupComparisonKey, undefined)

// Only where the Briefing card is on the page, and only for a pair its own
// eligibility, which follows "My garage only" and the search, can hold.
const canCompare = computed(() => compare?.showBriefing.value && !isOutdated.value
  && !appliedRestrictions.value.myBikesOnly && !appliedRestrictions.value.search)

function compareSetups(pins: { a: string, b: string }) {
  compare!.jump({ id: DEFAULT_FINISH_TARGET }, pins)
}

const SEGMENT_CLASS: Record<GapSegment['part'], string> = {
  wheels: 'bg-primary',
  upgrades: 'bg-(--ui-text-muted)',
  // A step past the rules' grey, so the bar's last part stands out from the page in both modes.
  frame: 'bg-stone-700 dark:bg-stone-500'
}
const columns = (segments: GapSegment[]) => segments.map(segment => `minmax(max-content, ${segment.weight}fr)`).join(' ')

const LINK_CLASS = 'inline-flex min-h-9 items-center rounded-md border border-accented px-3 text-sm font-medium text-highlighted hover:bg-elevated'
</script>

<template>
  <section
    aria-label="Your garage"
    class="@container min-w-0 border-t border-default pt-4"
  >
    <div
      v-if="view.kind === 'prompt' || view.kind === 'missing'"
      class="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <p class="flex items-center gap-2 text-toned">
        <UIcon
          name="i-lucide-warehouse"
          class="size-4 shrink-0 text-muted"
          aria-hidden="true"
        />{{ view.kind === 'prompt' ? 'How much slower is the bike you own?' : view.text }}
      </p>
      <a
        href="/garage"
        aria-haspopup="dialog"
        :class="LINK_CLASS"
        @click="openGarage"
      >{{ view.kind === 'prompt' ? 'Add your bikes' : 'Open your garage' }}</a>
    </div>

    <div v-else-if="view.kind === 'pending'">
      <p
        class="sr-only"
        role="status"
      >
        Comparing your garage…
      </p>
      <!-- About the height of the comparison: a column beside the answer, or a row. -->
      <USkeleton class="h-52 w-full @3xl:h-28" />
    </div>

    <p
      v-else-if="view.kind === 'note'"
      class="flex items-start gap-2 text-toned"
    >
      <UIcon
        name="i-lucide-warehouse"
        class="mt-1 size-4 shrink-0 text-muted"
        aria-hidden="true"
      />{{ view.text }}
    </p>

    <div
      v-else
      class="grid grid-cols-1 gap-x-12 gap-y-3 @3xl:grid-cols-2"
    >
      <div class="min-w-0">
        <h2 class="flex items-center gap-2 text-sm text-muted">
          <UIcon
            name="i-lucide-warehouse"
            class="size-4 shrink-0"
            aria-hidden="true"
          />{{ view.heading }}
        </h2>
        <p class="mt-1 flex flex-wrap items-baseline gap-x-3">
          <span class="text-3xl font-semibold font-timing text-highlighted">{{ view.time }}</span>
          <span class="text-lg font-medium text-highlighted">{{ view.gap }}</span>
        </p>
        <p class="mt-1 break-words font-semibold font-heading text-highlighted">
          {{ view.frame }}
        </p>
        <p class="break-words text-sm text-toned">
          {{ view.wheels }}
        </p>
        <p
          v-if="view.against"
          class="mt-1 break-words text-sm text-muted"
        >
          {{ view.against }}
        </p>
      </div>

      <div class="min-w-0">
        <ul
          v-if="view.breakdown.segments"
          aria-label="What the gap is made of"
          class="grid gap-x-0.5"
          :style="{ gridTemplateColumns: columns(view.breakdown.segments) }"
        >
          <li
            v-for="segment in view.breakdown.segments"
            :key="segment.part"
            class="pr-2 text-xs text-muted"
          >
            <span
              class="-mr-2 mb-1.5 block h-3 rounded-sm"
              :class="SEGMENT_CLASS[segment.part]"
              aria-hidden="true"
            />
            {{ segment.label }}
            <span class="block font-semibold text-highlighted">{{ segment.text }}</span>
          </li>
        </ul>
        <p class="mt-2 flex flex-wrap items-center gap-x-1.5 text-sm text-toned">
          <span v-if="view.breakdown.sentence">{{ view.breakdown.sentence }}</span>
          <button
            v-if="canCompare"
            type="button"
            class="min-h-9 cursor-pointer underline decoration-rule-strong hover:text-highlighted"
            @click="compareSetups(view.pins)"
          >
            Compare the two setups
          </button>
        </p>
        <p
          v-if="view.breakdown.order"
          class="text-xs text-muted"
        >
          {{ view.breakdown.order }}
        </p>
      </div>
    </div>
  </section>
</template>

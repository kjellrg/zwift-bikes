<script setup lang="ts">
import type { ClimbTrade } from '../../shared/types/rideNotes'
import { setupComparisonKey } from '../composables/useSetupComparison'
import { climbTradeNote } from '../utils/climbTrade'

/**
 * The Climb trade (see `CONTEXT.md`): the note beside the Recommendation
 * that names one setup slower over the whole Ride but quicker over a named
 * climb's last pass, and hands the choice to the rider. Race drafting assumes
 * the rider stays in the bunch to the line, so the Ranking cannot weigh what
 * the climb where the field splits is worth - only the rider can.
 *
 * A sibling of `FastestOverallNote`, and like it rendered from the recommend
 * endpoint's own response (`climbTrade`), so the sentence is in the
 * server-rendered HTML. It reads the Applied Ranking through that response,
 * never the live controls. The choice it offers is the rider's to make in the
 * game; where the Briefing shows, a shortcut times that climb and pair in the
 * Setup comparison.
 */
const props = defineProps<{ trade: ClimbTrade }>()

const note = computed(() => climbTradeNote(props.trade))

const compare = inject(setupComparisonKey, undefined)

function compareOnClimb() {
  const { climbSlug, fromKm, rank1, setup } = props.trade
  const id = (side: typeof setup) => `${side.frameId}:${side.wheelKey ?? ''}`
  compare!.jump({ climbSlug, fromKm }, { a: id(rank1), b: id(setup) })
}
</script>

<template>
  <p class="mt-5 rounded-md bg-accented px-3.5 py-2.5 text-sm text-toned">
    <span class="font-semibold text-highlighted">{{ note.lead }}</span>
    {{ note.text }}
    <button
      v-if="compare?.showBriefing.value"
      type="button"
      class="pointer-events-auto cursor-pointer font-medium text-highlighted underline decoration-rule-strong"
      @click="compareOnClimb"
    >
      Compare on this climb
    </button>
  </p>
</template>

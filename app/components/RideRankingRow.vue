<script setup lang="ts">
import type { ComboScore } from '../../shared/types/catalog'
import type { AppliedRanking } from '../utils/recommendRequest'
import { comboPhysicsDelta, formatSignedDelta, otherPaintsLine } from '../utils/rankingResults'
import { gapAxisValueText } from '../utils/gapAxis'

/**
 * One setup in the Ranking table, rank 1 included: a collapsed row of the
 * numbers that separate it from the others - gap, a gap bar and time, with
 * more behind "All columns" - and, behind its disclosure,
 * the technical detail: its Wheel alternatives, its upgrade curve, its
 * physics against the stock bike, its stage, and the three actions a row
 * owns (the Equipment drawer, the Garage, the comparison pick). Everything a
 * row carries exists once, here, rank 1's row included - see **Ranking** in
 * `CONTEXT.md`.
 *
 * Its own `<tbody>`, so the row and its detail row stay one group for a
 * screen reader and one element to key the list by. The whole row opens on
 * a click anywhere that is not one of its own controls; the disclosure
 * button is the keyboard's way in, and what carries `aria-expanded`.
 */
const props = defineProps<{
  combo: ComboScore
  rank: number
  /** The Applied Ranking this row belongs to - its gaps, its drill-down, and what the drawer opens under. */
  ranking: AppliedRanking
  open: boolean
  compared: boolean
  /** Whether the comparison is full and this row is not in it - the pick is then disabled rather than evicting one. */
  compareDisabled: boolean
  /** The gap's place on the table's seconds axis, 0..1 of its scale - see `RideRanking`. */
  position: number
  /** The axis's scale in seconds, for the meter's spoken value. */
  axisMax: number
  /** The gap is past the axis's scale, so the marker is pinned to its right edge and drawn open. */
  beyond: boolean
  /** The wheels the line above the table speaks for; a row on them does not name them. */
  sharedWheel?: string
  /** Whether this row is the rider's fastest Garage setup - see **Garage row**. */
  yours?: boolean
  /** Whether the table shows every column, which also keeps rows as rows on a phone (the container scrolls instead). */
  allColumns: boolean
}>()

const emit = defineEmits<{ toggle: [], toggleCompare: [] }>()

const { openBikeDetail } = useOverlays()

// Quick-adds start at the rider's default stage for unowned bikes - the
// stage unowned bikes are ranked at - so adding a bike never moves it. The
// garage's own add uses the same default (see `GarageContent`).
const { owned, setOwned } = useGarage()
const { defaultUnownedLevel } = useRiderProfile()
const isOwned = computed(() => owned.value[props.combo.frame.id] !== undefined)
function toggleOwned() {
  setOwned(props.combo.frame.id, isOwned.value ? null : defaultUnownedLevel.value)
}

// The tie check quantises the gap the way `formatDurationGap` does
// (hundredths), so a row that would print `+0.00 s` reads "fastest" instead.
const gapSec = computed(() => props.combo.finishTimeSec !== undefined && props.ranking.fastestTimeSec !== undefined
  ? props.combo.finishTimeSec - props.ranking.fastestTimeSec
  : undefined)
const isFastest = computed(() => gapSec.value !== undefined && Math.round(gapSec.value * 100) <= 0)
const botTested = computed(() => isBotTested(props.combo))
const delta = computed(() => comboPhysicsDelta(props.combo))
const wheelType = computed(() => props.combo.wheelset ? WHEEL_CATEGORY_LABELS[props.combo.wheelset.rear.category] : 'Fixed')
const style = computed(() => props.combo.frame.style ? BIKE_STYLE_LABELS[props.combo.frame.style] : undefined)
const otherPaints = computed(() => otherPaintsLine(props.combo.frame.otherPaints))
const dataSource = computed(() => botTested.value ? 'Bot-tested' : 'Estimate')

const detailId = useId()
const columns = computed(() => props.allColumns ? 12 : 6)
const wheelName = computed(() => {
  const name = props.combo.wheelset?.name
  if (name === undefined) return 'Fixed disc wheels'
  return name === props.sharedWheel ? undefined : name
})
const gapText = computed(() => {
  if (gapSec.value === undefined) return '-'
  return isFastest.value ? 'fastest' : formatGapText(gapSec.value)
})
const axisText = computed(() => gapAxisValueText(
  props.rank === 1 || gapSec.value === undefined ? 'fastest' : gapText.value,
  props.axisMax,
  props.beyond
))

/** A click on the row opens it, unless it landed on one of the row's own controls. */
function onRowClick(event: MouseEvent) {
  if ((event.target as HTMLElement).closest('button, a, input, label, [role="checkbox"], [role="combobox"]')) return
  emit('toggle')
}
</script>

<template>
  <tbody
    role="rowgroup"
    class="border-b border-default"
    :class="!allColumns && 'max-md:block'"
  >
    <tr
      role="row"
      class="cursor-pointer align-top transition-colors hover:bg-elevated"
      :class="[
        open || yours ? 'bg-elevated [--row-ground:var(--ui-bg-elevated)]' : 'hover:[--row-ground:var(--ui-bg-elevated)]',
        yours && !allColumns && 'max-md:-mx-2 max-md:px-2',
        !allColumns && 'max-md:grid max-md:grid-cols-[1.75rem_minmax(0,1fr)_auto_2rem] max-md:grid-rows-[auto_1fr] max-md:gap-x-2 max-md:py-3'
      ]"
      @click="onRowClick"
    >
      <td
        role="cell"
        class="w-11 px-2.5 pt-3 text-right text-sm leading-6"
        :class="[rank === 1 ? 'font-semibold text-primary' : 'text-muted', !allColumns && 'max-md:row-span-2 max-md:p-0 max-md:text-left']"
      >
        {{ rankMarker(rank) }}
        <!-- Under the number, which stays level with the frame's name. -->
        <UIcon
          v-if="yours"
          name="i-lucide-warehouse"
          class="block size-4 text-highlighted ml-auto"
          :class="!allColumns && 'max-md:ml-0'"
          aria-hidden="true"
        />
      </td>
      <td
        role="cell"
        class="min-w-0 px-2.5 py-3 leading-6"
        :class="!allColumns && 'max-md:row-span-2 max-md:p-0'"
      >
        <button
          type="button"
          class="text-left font-semibold text-highlighted break-words hover:underline"
          :aria-label="`Details for ${combo.frame.name}`"
          @click="openBikeDetail(combo)"
        >
          {{ combo.frame.name }}
        </button>
        <p
          v-if="otherPaints"
          class="text-xs text-muted break-words"
        >
          {{ otherPaints }}
        </p>
        <p
          v-if="wheelName || !botTested"
          class="text-sm text-muted break-words"
        >
          {{ wheelName }}<span
            v-if="!botTested"
            class="text-warning"
          >{{ wheelName ? ' · estimate' : 'estimate' }}</span>
        </p>
        <p
          v-if="yours"
          class="text-sm text-muted"
        >
          Your fastest setup
        </p>
      </td>
      <td
        role="cell"
        class="whitespace-nowrap px-2.5 pt-3 text-right leading-6 font-semibold text-highlighted"
        :class="!allColumns && 'max-md:col-start-3 max-md:row-start-1 max-md:p-0'"
      >
        {{ gapText }}
      </td>
      <td
        role="cell"
        class="min-w-28 px-2.5 pt-4"
        :class="allColumns ? 'w-[18%]' : 'w-[32%] max-md:hidden'"
      >
        <GapAxisMeter
          :position="position"
          :beyond="beyond"
          :value-text="axisText"
          :tone="rank === 1 ? 'primary' : yours ? 'ink' : undefined"
        />
      </td>
      <td
        role="cell"
        class="whitespace-nowrap px-2.5 pt-3 text-right leading-6 text-muted"
        :class="!allColumns && 'max-md:col-start-3 max-md:row-start-2 max-md:p-0'"
      >
        {{ combo.finishTimeSec !== undefined ? formatDuration(combo.finishTimeSec) : `score ${combo.score}` }}
      </td>
      <template v-if="allColumns">
        <td
          role="cell"
          class="whitespace-nowrap px-2.5 pt-3 text-sm leading-6 text-muted"
        >
          <span class="text-toned">{{ combo.frame.scores.aero }}</span> / <span class="text-toned">{{ combo.frame.scores.climb }}</span>
        </td>
        <td
          role="cell"
          class="whitespace-nowrap px-2.5 pt-3 text-sm leading-6 text-muted"
        >
          {{ style ?? '-' }}
        </td>
        <td
          role="cell"
          class="whitespace-nowrap px-2.5 pt-3 text-right text-sm leading-6 text-toned"
        >
          {{ delta ? `${formatSignedDelta(delta.cdaDeltaM2, 4)} m²` : '-' }}
        </td>
        <td
          role="cell"
          class="whitespace-nowrap px-2.5 pt-3 text-right text-sm leading-6 text-toned"
        >
          {{ delta ? `${formatSignedDelta(delta.bikeMassDeltaKg, 2)} kg` : '-' }}
        </td>
        <td
          role="cell"
          class="whitespace-nowrap px-2.5 pt-3 text-sm leading-6 text-toned"
        >
          {{ wheelType }}
        </td>
        <td
          role="cell"
          class="whitespace-nowrap px-2.5 pt-3 text-sm leading-6"
          :class="botTested ? 'text-success' : 'text-warning'"
        >
          {{ dataSource }}
        </td>
      </template>
      <td
        role="cell"
        class="w-10 px-1.5 pt-2"
        :class="!allColumns && 'max-md:col-start-4 max-md:row-start-1 max-md:-my-1 max-md:p-0'"
      >
        <button
          type="button"
          class="inline-grid size-8 place-items-center rounded-md text-muted hover:text-highlighted"
          :aria-expanded="open"
          :aria-controls="detailId"
          :aria-label="`${open ? 'Hide' : 'Show'} details for ${combo.frame.name}${combo.wheelset ? ` with ${combo.wheelset.name}` : ''}`"
          @click="emit('toggle')"
        >
          <UIcon
            name="i-lucide-chevron-down"
            class="size-4 transition-transform"
            :class="open ? 'rotate-180' : ''"
          />
        </button>
      </td>
    </tr>
    <tr
      v-if="open"
      :id="detailId"
      role="row"
      class="bg-elevated"
      :class="!allColumns && 'max-md:block'"
    >
      <td
        role="cell"
        :colspan="columns"
        class="px-2.5 pt-1 pb-5 md:pl-14"
        :class="!allColumns && 'max-md:block max-md:pl-9'"
      >
        <div class="grid grid-cols-1 gap-x-10 gap-y-5 lg:grid-cols-[1.1fr_1fr_1fr]">
          <div class="min-w-0">
            <h3 class="mb-2 text-xs font-semibold text-muted">
              Other wheels on this frame
            </h3>
            <ComboWheelAlternatives
              v-if="combo.wheelset && (combo.wheelOptions ?? 1) > 1"
              :combo="combo"
              :load-wheel-options="ranking.loadWheelOptions"
            />
            <p
              v-else
              class="text-sm text-muted"
            >
              {{ combo.frame.hasFixedWheels ? 'Fixed disc wheels – no wheel swaps on this frame.' : 'No other wheels fit this frame under the current filters.' }}
            </p>
          </div>
          <div class="min-w-0">
            <h3 class="mb-2 text-xs font-semibold text-muted">
              Upgrade stages 0 to 5
            </h3>
            <UpgradeCurveChart
              v-if="combo.frame.upgradeCurve"
              :curve="combo.frame.upgradeCurve"
              :level="combo.frame.level"
            />
            <p
              v-else
              class="text-sm text-muted"
            >
              No per-stage bot tests for this frame, so its stage changes nothing here.
            </p>
            <p class="mt-2 text-sm">
              <RideStageControl :combo="combo" />
            </p>
          </div>
          <div class="min-w-0">
            <h3 class="mb-2 text-xs font-semibold text-muted">
              Versus the stock Zwift bike
            </h3>
            <dl class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
              <dt class="text-toned">
                Drag area
              </dt>
              <dd class="text-right">
                {{ delta ? `${formatSignedDelta(delta.cdaDeltaM2, 4)} m²` : '-' }}
              </dd>
              <dt class="text-toned">
                Mass
              </dt>
              <dd class="text-right">
                {{ delta ? `${formatSignedDelta(delta.bikeMassDeltaKg, 2)} kg` : '-' }}
              </dd>
              <dt class="text-toned">
                Rolling resistance
              </dt>
              <dd class="text-right">
                {{ delta ? formatSignedDelta(delta.crrDelta, 4) : '-' }}
              </dd>
              <dt class="text-toned">
                Wheel type
              </dt>
              <dd class="text-right">
                {{ wheelType }}
              </dd>
              <dt class="text-toned">
                Frame scores
              </dt>
              <dd class="text-right">
                aero {{ combo.frame.scores.aero }} · climb {{ combo.frame.scores.climb }} · gravel {{ combo.frame.scores.gravel }}
              </dd>
              <dt class="text-toned">
                Style
              </dt>
              <dd class="text-right">
                {{ style ?? '-' }}
              </dd>
              <dt class="text-toned">
                Data
              </dt>
              <dd
                class="text-right"
                :class="botTested ? 'text-success' : 'text-warning'"
              >
                {{ botTested ? 'Bot-tested' : 'Includes estimated data' }}
              </dd>
            </dl>
            <p
              v-if="!delta"
              class="mt-1 text-xs text-muted"
            >
              Only bot-tested equipment has solved physics.
            </p>
            <div class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <button
                type="button"
                class="text-primary hover:underline"
                :aria-label="`Details and upgrades for ${combo.frame.name}`"
                @click="openBikeDetail(combo)"
              >
                Details &amp; upgrades
              </button>
              <button
                type="button"
                class="hover:underline"
                :class="isOwned ? 'text-success' : 'text-primary'"
                :aria-label="`${isOwned ? 'Remove' : 'Quick-add'} ${combo.frame.name} ${isOwned ? 'from' : 'to'} garage`"
                @click="toggleOwned"
              >
                {{ isOwned ? 'In your garage' : 'Add to garage' }}
              </button>
              <UCheckbox
                :model-value="compared"
                :disabled="compareDisabled"
                label="Compare"
                :aria-label="`Compare ${combo.frame.name}`"
                @update:model-value="emit('toggleCompare')"
              />
            </div>
          </div>
        </div>
      </td>
    </tr>
  </tbody>
</template>

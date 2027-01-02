<script setup lang="ts">
import type { ComboScore } from '../../shared/types/catalog'
import { RECOMMEND_MAX_LIMIT } from '#shared/utils/recommendLimits'
import { assignedBikeRankingLine, type AppliedRanking } from '../utils/recommendRequest'
import { gapAxisMax, gapAxisPosition, gapAxisTickLabel, gapAxisValueText } from '../utils/gapAxis'
import { garageRow } from '../utils/garageRow'
import { rankingLines } from '../utils/rankingLines'

/**
 * The Ranking as a table, from rank 1 down (see **Ranking** in
 * `CONTEXT.md`): the filters that produced it as chips above it, the
 * Directed search beside its heading, and a row per setup whose disclosure
 * holds the technical detail. The Recommendation above is rank 1 shown as
 * the answer; rank 1's row stays here so the fastest and the rest are read
 * together, and the row controls live once, on the rows.
 *
 * Search is the page's request state (`v-model:search` onto
 * `useRecommendRequest().bikeSearch`), so a term reaches the whole eligible
 * catalog through the same request as everything else - never a filter over
 * the rows already loaded. `selected` holds `comboKey`s in pick order; the
 * page turns them back into combos for the comparison.
 *
 * The axis is one seconds scale with a dot per row, set by the largest gap on
 * the first page of the Applied Ranking and by the Garage row's where that is
 * larger (`gapAxisMax`). Neither moves on Show more, so no dot moves under the
 * rider; a later row past the scale is pinned to the right edge as an open
 * marker.
 */
const props = defineProps<{
  ranking: AppliedRanking
  hasMore: boolean
  canShowMore: boolean
  appliedSearch: string
  loadingMore: boolean
  /** The last Show more failed; the ranking itself is untouched and the button is live again. */
  expansionFailed: boolean
  /** Passed to the chips - see `RideEquipmentFilters`. */
  hideTtCategory?: boolean
}>()

defineEmits<{ showMore: [] }>()

const search = defineModel<string>('search', { default: '' })
const selected = defineModel<string[]>('selected', { default: () => [] })

const { allColumns, setAllColumns, setBikeCategory, setVerifiedOnly, setMyBikesOnly } = usePreferences()

// An Assigned bike is the whole pool: there is nothing to search or filter,
// so the Ranking says what narrowed it where the search and chips would be.
const assignedBike = computed(() => props.ranking.ride?.assignedBike)

const compareFull = computed(() => selected.value.length >= COMPARISON_LIMIT)
function toggleCompare(combo: ComboScore) {
  selected.value = toggleComparison(selected.value, comboKey(combo))
}

const garage = computed(() => garageRow({
  comparison: props.ranking.garageComparison,
  combos: props.ranking.combos,
  fastestTimeSec: props.ranking.fastestTimeSec,
  search: props.ranking.restrictions.search,
  garageOnly: props.ranking.restrictions.myBikesOnly
}))

const axisMax = computed(() => {
  const { combos, fastestTimeSec } = props.ranking
  const firstPage = fastestTimeSec === undefined
    ? []
    : combos.slice(0, RECOMMEND_MAX_LIMIT).map(combo => (combo.finishTimeSec ?? fastestTimeSec) - fastestTimeSec)
  return gapAxisMax(Math.max(0, ...firstPage, garage.value?.gapSec ?? 0))
})
const axisTicks = computed(() => [0, axisMax.value])
function axisFor(combo: ComboScore): { position: number, beyond: boolean } {
  if (combo.finishTimeSec === undefined || props.ranking.fastestTimeSec === undefined) return { position: 0, beyond: false }
  return gapAxisPosition(combo.finishTimeSec - props.ranking.fastestTimeSec, axisMax.value)
}
// The rows in the order they are drawn. The Garage row takes no rank, so the
// ranked rows count on past it.
const rows = computed(() => {
  const ranked = props.ranking.combos.map((combo, index) => ({ kind: 'ranked' as const, combo, rank: index + 1 }))
  const own = garage.value
  return own?.kind === 'extra' ? [...ranked.slice(0, own.at), own, ...ranked.slice(own.at)] : ranked
})
const garageAxis = computed(() => gapAxisPosition(garage.value?.gapSec ?? 0, axisMax.value))
const garageAxisText = computed(() => garage.value?.kind === 'extra'
  ? gapAxisValueText(garage.value.gap, axisMax.value)
  : '')

const lines = computed(() => {
  const { combos, fastestTimeSec, closeCount, restrictions } = props.ranking
  return rankingLines({
    combos,
    hasMore: props.hasMore,
    fastestTimeSec,
    closeCount,
    search: restrictions.search,
    assigned: Boolean(assignedBike.value),
    garageOnly: restrictions.myBikesOnly,
    ownsFrames: Object.keys(restrictions.owned).length > 0,
    unownedStage: restrictions.defaultUnownedLevel
  })
})

// One disclosure open at a time. Keyed by setup, so a row that keeps its
// place through a refresh stays open and asks for its wheels again under
// the new Ranking (see `ComboWheelAlternatives`).
const openKey = ref<string>()
function toggleRow(combo: ComboScore) {
  const key = comboKey(combo)
  openKey.value = openKey.value === key ? undefined : key
}

function clearSearch() {
  search.value = ''
}

/**
 * The one widening action an empty Ranking offers: the narrowest thing the
 * rider did last, in the order they are most likely to have done it. Every
 * filter is the one the Ranking was made under, not the stored one: on a
 * ride that bars TT frames a stored `tt` already ranks as all categories,
 * and an Assigned bike lifts every filter, so offering to widen either
 * would change nothing and overwrite the rider's preference for every other
 * page.
 */
const widening = computed<{ label: string, run: () => void } | undefined>(() => {
  const { restrictions } = props.ranking
  if (props.appliedSearch) return { label: 'Clear the search', run: clearSearch }
  if (props.ranking.rider.category !== 'all') return { label: 'Show all categories', run: () => setBikeCategory('all') }
  if (restrictions.verifiedOnly) return { label: 'Include estimated data', run: () => setVerifiedOnly(false) }
  if (restrictions.myBikesOnly) return { label: 'Rank beyond my garage', run: () => setMyBikesOnly(false) }
  return undefined
})

const headingId = useId()
</script>

<template>
  <section
    id="ride-ranking"
    :aria-labelledby="headingId"
    class="min-w-0 scroll-mt-24"
  >
    <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div class="min-w-0 flex-1 basis-96">
        <h2
          :id="headingId"
          class="text-2xl font-semibold font-heading text-highlighted"
        >
          Every setup, ranked
        </h2>
        <template v-if="ranking.combos.length">
          <p
            v-if="lines.close"
            class="mt-1 text-base text-highlighted"
          >
            {{ lines.close }}
          </p>
          <p class="mt-1 text-sm text-muted">
            {{ lines.about }}
          </p>
        </template>
      </div>
      <UInput
        v-if="!assignedBike"
        v-model="search"
        icon="i-lucide-search"
        placeholder="Search all frames and wheels"
        aria-label="Search all frames and wheels"
        class="w-full sm:w-72"
        :ui="{ trailing: 'pe-1' }"
      >
        <template
          v-if="search"
          #trailing
        >
          <UButton
            color="neutral"
            variant="link"
            size="sm"
            icon="i-lucide-circle-x"
            aria-label="Clear search"
            @click="search = ''"
          />
        </template>
      </UInput>
    </div>

    <!-- The switch shares the chips' row where there is room for it. -->
    <div class="flex flex-wrap items-start justify-between gap-x-6">
      <RideEquipmentFilters
        v-if="!assignedBike"
        :applied-restrictions="ranking.restrictions"
        :hide-tt-category="hideTtCategory"
      />
      <p
        v-else
        class="mt-4 flex items-center gap-2 py-1 text-sm text-muted"
      >
        <UIcon
          name="i-lucide-lock-keyhole"
          class="size-4 shrink-0"
        />
        {{ assignedBikeRankingLine(assignedBike) }}
      </p>
      <div class="ml-auto mt-4 flex flex-wrap items-center justify-end gap-x-4 gap-y-2 py-1">
        <button
          v-if="selected.length"
          type="button"
          class="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
          @click="showComparison()"
        >
          <UIcon
            name="i-lucide-columns-3"
            class="size-4"
          />Show comparison, {{ selected.length }} of {{ COMPARISON_LIMIT }}
        </button>
        <USwitch
          :model-value="allColumns"
          label="All columns"
          size="sm"
          @update:model-value="(value: boolean) => setAllColumns(value)"
        />
      </div>
    </div>

    <div
      v-if="ranking.combos.length"
      class="mt-3"
      :class="allColumns ? 'overflow-x-auto' : 'md:overflow-x-auto'"
    >
      <!-- On a phone the table is laid out as blocks and grids, which costs
           a table its semantics in some browsers (Safari's among them), so
           every part states its role; and the header row is visually hidden
           rather than removed, so each cell keeps a column name to be read
           with. The axis header goes with the column a phone drops. -->
      <table
        role="table"
        class="w-full border-collapse text-md"
        :class="allColumns ? 'min-w-[60rem]' : 'max-md:block'"
        aria-label="Ranked setups"
      >
        <thead
          role="rowgroup"
          :class="!allColumns && 'max-md:sr-only'"
        >
          <tr
            role="row"
            class="border-b border-accented text-left text-xs text-muted"
          >
            <th
              role="columnheader"
              scope="col"
              class="px-2.5 pb-2 text-right font-medium"
            >
              #
            </th>
            <th
              role="columnheader"
              scope="col"
              class="px-2.5 pb-2 font-medium"
            >
              Frame and wheels
            </th>
            <th
              role="columnheader"
              scope="col"
              class="px-2.5 pb-2 text-right font-medium"
            >
              Gap
            </th>
            <th
              role="columnheader"
              scope="col"
              class="px-4 pb-2 font-medium"
              :class="!allColumns && 'max-md:hidden'"
            >
              <span class="sr-only">Gap axis</span>
              <span
                class="flex justify-between font-normal"
                aria-hidden="true"
              >
                <span
                  v-for="tick in axisTicks"
                  :key="tick"
                >{{ gapAxisTickLabel(tick) }}</span>
              </span>
            </th>
            <th
              role="columnheader"
              scope="col"
              class="px-2.5 pb-2 text-right font-medium"
            >
              Time
            </th>
            <template v-if="allColumns">
              <th
                role="columnheader"
                scope="col"
                class="px-2.5 pb-2 font-medium"
              >
                Aero / climb
              </th>
              <th
                role="columnheader"
                scope="col"
                class="px-2.5 pb-2 font-medium"
              >
                Style
              </th>
              <th
                role="columnheader"
                scope="col"
                class="px-2.5 pb-2 text-right font-medium"
              >
                Drag area Δ
              </th>
              <th
                role="columnheader"
                scope="col"
                class="px-2.5 pb-2 text-right font-medium"
              >
                Mass Δ
              </th>
              <th
                role="columnheader"
                scope="col"
                class="px-2.5 pb-2 font-medium"
              >
                Wheels
              </th>
              <th
                role="columnheader"
                scope="col"
                class="px-2.5 pb-2 font-medium"
              >
                Data
              </th>
            </template>
            <th
              role="columnheader"
              scope="col"
              class="px-1.5 pb-2 font-medium"
            >
              <span class="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        <template
          v-for="row in rows"
          :key="row.kind === 'ranked' ? comboKey(row.combo) : 'garage'"
        >
          <RideRankingRow
            v-if="row.kind === 'ranked'"
            :combo="row.combo"
            :rank="row.rank"
            :ranking="ranking"
            :open="openKey === comboKey(row.combo)"
            :compared="selected.includes(comboKey(row.combo))"
            :compare-disabled="compareFull && !selected.includes(comboKey(row.combo))"
            :position="axisFor(row.combo).position"
            :beyond="axisFor(row.combo).beyond"
            :axis-max="axisMax"
            :all-columns="allColumns"
            :yours="garage?.kind === 'marked' && garage.key === comboKey(row.combo)"
            @toggle="toggleRow(row.combo)"
            @toggle-compare="toggleCompare(row.combo)"
          />
          <RideRankingGarageRow
            v-else
            :row="row"
            :position="garageAxis.position"
            :value-text="garageAxisText"
            :all-columns="allColumns"
          />
        </template>
      </table>
    </div>
    <p
      v-else
      class="mt-6 text-muted"
      role="status"
    >
      <template v-if="appliedSearch">
        Nothing in the catalog matches "{{ appliedSearch }}" under the current filters.
      </template>
      <template v-else>
        Nothing to rank under the current filters.
      </template>
      <button
        v-if="widening"
        type="button"
        class="ml-1 text-primary underline"
        @click="widening.run"
      >
        {{ widening.label }}
      </button>
    </p>

    <div
      v-if="hasMore"
      class="mt-5 text-center"
    >
      <UButton
        color="neutral"
        variant="outline"
        :loading="loadingMore"
        :disabled="!canShowMore"
        @click="$emit('showMore')"
      >
        Show the next {{ RECOMMEND_MAX_LIMIT }}
      </UButton>
      <!-- Beside the button rather than up with the refresh notice: this
           failure took nothing away, and pressing again is the whole of the
           recovery. -->
      <p
        v-if="expansionFailed"
        class="mt-2 text-sm text-error"
        role="alert"
      >
        Couldn't load more setups – the ranking above is unchanged.
      </p>
    </div>
  </section>
</template>

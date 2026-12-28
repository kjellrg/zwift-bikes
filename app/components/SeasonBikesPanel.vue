<script setup lang="ts">
/**
 * Fastest bike for every race (see `CONTEXT.md`) on a season page: the button
 * that asks for it, what the rider may set for it, whose numbers it shows, how
 * few frames cover the season and the table of races. The page draws the same
 * answers on its race cards.
 */
const props = defineProps<{
  seasonBikes: ReturnType<typeof useSeasonBikes>
  /** The series and season, as the copied text is headed. */
  title: string
  /** The season page's own path, which the copied text ends with. */
  path: string
}>()

const { choices, groupKey, needsGroup, rider, riderGroup, hasAsked, isStale, running, waiting, total, missingCount, rows, summary, announcement, find } = props.seasonBikes
const { myBikesOnly, setMyBikesOnly } = usePreferences()
const { openGarage } = useOverlays()
const siteConfig = useSiteConfig()

const riderLabel = computed(() => [
  exampleRiderLabel({ ...rider.value, draftMode: 'solo' }, rider.value.stored),
  riderGroup.value && `${riderGroup.value} category group`
].filter(Boolean).join(', '))
const garageScope = computed(() => rider.value.garage && GARAGE_FALLBACK_SCOPES[rider.value.garage])

/** Absent while results are still arriving. */
const copyText = computed(() => running.value
  ? undefined
  : resultsText({
      title: props.title,
      rider: [riderLabel.value, garageScope.value].filter(Boolean).join('. '),
      rows: rows.value,
      summary: summary.value,
      url: `${siteConfig.url}${props.path}`
    }))

/** The one button: what it would do now, or why it does nothing. */
const action = computed(() => {
  if (!hasAsked.value) return { label: 'Find my bikes', run: find }
  if (isStale.value) return { label: 'Update results', run: find }
  if (running.value) return { label: `Ranking… ${total.value - missingCount.value} of ${total.value}` }
  if (missingCount.value) return { label: `Retry ${missingCount.value} race${missingCount.value === 1 ? '' : 's'}`, run: find }
  return { label: 'Up to date' }
})
const disabled = computed(() => !action.value.run || waiting.value)

const askedForGroup = ref(false)
function press() {
  if (disabled.value) return
  askedForGroup.value = needsGroup.value
  action.value.run!()
}
</script>

<template>
  <section
    aria-labelledby="season-bikes"
    class="rounded-xl border border-default bg-elevated p-5"
  >
    <h2
      id="season-bikes"
      class="text-xl font-semibold font-heading text-highlighted"
    >
      Fastest bike for every race
    </h2>
    <p class="mt-1 text-toned">
      Your fastest setup and estimated time for each race still to run.
    </p>

    <URadioGroup
      v-if="choices.length"
      v-model="groupKey"
      legend="Your category group"
      orientation="horizontal"
      :items="choices.map(choice => ({ label: choice.label, value: choice.key }))"
      class="mt-4"
    />
    <p
      v-if="askedForGroup && needsGroup"
      class="mt-2 text-sm font-medium text-highlighted"
      role="alert"
    >
      Pick your category group first.
    </p>

    <div class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
      <UButton
        :aria-disabled="disabled || undefined"
        :class="disabled && 'cursor-default opacity-60'"
        @click="press"
      >
        {{ action.label }}
      </UButton>
      <USwitch
        :model-value="myBikesOnly"
        label="My garage only"
        @update:model-value="setMyBikesOnly"
      />
      <a
        href="/garage"
        aria-haspopup="dialog"
        class="text-sm text-primary hover:underline"
        @click="openGarage"
      >Edit garage</a>
    </div>

    <p class="mt-3 text-sm text-muted">
      {{ riderLabel }}. Each race is ridden in its format's draft, under your equipment filters.
    </p>
    <p
      v-if="garageScope"
      class="text-sm text-muted"
    >
      {{ garageScope }}. Other filters and compatibility still apply.
    </p>
    <p
      v-if="isStale"
      class="mt-3 text-sm font-medium text-highlighted"
    >
      Your rider, garage, filters{{ choices.length ? ', category group' : '' }} or the calendar have changed since these results.
    </p>
    <p
      v-if="waiting"
      class="mt-3 text-sm font-medium text-highlighted"
    >
      Too many requests. You can retry in a minute.
    </p>

    <div
      v-if="summary.frames || summary.assigned"
      data-coverage
      class="mt-4 border-t border-default pt-3"
    >
      <p
        v-if="summary.frames"
        class="text-lg font-semibold text-highlighted"
      >
        {{ summary.frames }}
      </p>
      <p
        v-if="summary.assigned"
        class="text-sm text-toned"
      >
        {{ summary.assigned }}
      </p>
    </div>

    <SeasonBikesTable
      v-if="rows.length"
      :rows="rows"
      :copy-text="copyText"
      class="mt-4"
    />

    <p
      class="sr-only"
      role="status"
    >
      {{ announcement }}
    </p>
  </section>
</template>

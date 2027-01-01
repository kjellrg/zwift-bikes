<script setup lang="ts">
import type { KeyEntry } from '../utils/courseMarks'

/**
 * The Key sections and the Finish as one list at every width. On a phone it is
 * rows of text; from `md` up, where the drawn profile carries the text, the
 * text is for screen readers and each compare button is a chip.
 */
const props = defineProps<{
  entries: KeyEntry[]
  /** Whether the profile is drawn, and so labelled from `md` up. */
  drawn: boolean
  /** Whether each entry offers the Setup comparison. */
  compare: boolean
}>()

defineEmits<{ compare: [to: KeyEntry['to']] }>()

/** The chips replace the rows. */
const chips = computed(() => props.drawn && props.compare)
</script>

<template>
  <div
    class="mt-4"
    :class="{ 'md:flex md:flex-wrap md:items-center md:gap-x-3 md:gap-y-2': chips, 'md:mt-0': drawn && !compare }"
  >
    <span
      v-if="chips"
      class="hidden text-toned md:inline"
    >Compare setups on</span>
    <ol
      aria-label="Key sections"
      class="divide-y divide-(--ui-border) border-y border-default"
      :class="{ 'md:flex md:flex-wrap md:gap-2 md:divide-y-0 md:border-0': chips, 'md:sr-only': drawn && !compare }"
    >
      <li
        v-for="entry in entries"
        :key="entry.key"
        class="relative flex gap-3 py-3"
        :class="{ 'md:py-0': chips }"
      >
        <span
          class="flex size-6 shrink-0 items-center justify-center text-xs text-highlighted"
          :class="[entry.number ? 'rounded-full border border-accented bg-elevated' : '', { 'md:hidden': drawn }]"
          aria-hidden="true"
        >
          <template v-if="entry.number">{{ entry.number }}</template>
          <UIcon
            v-else
            name="i-lucide-flag"
            class="size-4"
          />
        </span>
        <div
          class="min-w-0 flex-1"
          :class="{ 'md:sr-only': drawn }"
        >
          <span
            v-if="entry.number"
            class="sr-only"
          >Key section {{ entry.number }}.</span>
          <p class="font-semibold text-highlighted">
            {{ entry.name }}
          </p>
          <p
            v-for="line in entry.lines"
            :key="line"
            class="text-toned"
          >
            {{ line }}
          </p>
        </div>
        <button
          v-if="compare"
          type="button"
          :aria-label="entry.label"
          class="min-h-11 min-w-11 shrink-0 cursor-pointer self-start text-right font-medium text-primary hover:underline"
          :class="{ 'md:rounded-md md:border md:border-accented md:px-3 md:hover:bg-elevated md:hover:no-underline': drawn }"
          @click="$emit('compare', entry.to)"
        >
          <span :class="{ 'md:hidden': drawn }">Compare</span>
          <span
            v-if="drawn"
            class="hidden md:inline"
          >{{ entry.chip }}</span>
        </button>
      </li>
    </ol>
  </div>
</template>

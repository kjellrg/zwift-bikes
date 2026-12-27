<script setup lang="ts">
/**
 * The "from link" pill beside a value a link supplied for the visit (see
 * **Shared view** in `CONTEXT.md`), and the way out of it: pressing it asks
 * the owner to restore the rider's saved value. One component because the
 * pill sits beside every control that shows such a value - the Rider card's
 * summary line and levers, and the category chip above the Ranking - and its wording and accessible name must not drift between them. Storing
 * nothing is the restore function's promise, not this pill's.
 *
 * The one other wording is the Rider card's, for a race's draft: that stands in
 * for the race format's rather than for a value the rider saved, and may be the
 * rider's own pick, so it passes a `label`.
 */
withDefaults(defineProps<{
  /** The accessible name and tooltip - "Restore my saved draft mode", "Restore my saved category" or "Restore the race format's draft". */
  restoreLabel: string
  /** What the pill says about the value it marks. */
  label?: string
}>(), { label: 'from link' })
defineEmits<{ restore: [] }>()
</script>

<template>
  <button
    type="button"
    class="inline-flex items-center gap-0.5 rounded-full border border-accented px-2 text-xs text-toned hover:border-ink hover:text-highlighted"
    :aria-label="restoreLabel"
    :title="restoreLabel"
    @click="$emit('restore')"
  >
    {{ label }}<UIcon
      name="i-lucide-x"
      class="size-3"
    />
  </button>
</template>

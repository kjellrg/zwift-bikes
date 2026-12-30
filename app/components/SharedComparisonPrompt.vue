<script setup lang="ts">
/** A shared Setup comparison, for a rider who has this page's Briefing hidden: nothing is opened or timed until they ask. */
defineEmits<{ show: [] }>()
</script>

<template>
  <p class="mt-8 rounded-lg border border-default p-4 text-sm text-toned">
    This link shares a setup comparison.
    <button
      type="button"
      class="cursor-pointer font-medium text-highlighted underline decoration-rule-strong"
      @click="$emit('show')"
    >
      View shared comparison
    </button>
  </p>
</template>

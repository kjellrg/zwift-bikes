<script setup lang="ts">
import { setupName, type BikeLine } from '../utils/seasonBikes'

/** A race's fastest setup and time, or why there is none, inside the race's own link. */
defineProps<{ line: BikeLine }>()
</script>

<template>
  <span
    data-race-bike
    class="block text-sm"
  >
    <template v-if="line.bike">
      <span class="font-semibold text-highlighted">{{ setupName(line) }}</span>
      · <span class="whitespace-nowrap font-semibold font-timing text-highlighted">{{ line.time }}</span>
    </template>
    <span
      v-else
      class="text-muted"
    >{{ line.note }}</span>
  </span>
</template>

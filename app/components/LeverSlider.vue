<script setup lang="ts">
import type { Lever } from '../composables/useRiderLevers'

/** The slider of one Lever. Everything else a `USlider` takes falls through. */
defineProps<{ lever: Lever }>()
</script>

<template>
  <SettledSlider
    :model-value="lever.shown"
    :min="lever.min"
    :max="lever.max"
    :step="lever.step"
    @update:model-value="lever.move"
    @commit="lever.commit"
    @settle="lever.release"
  />
</template>

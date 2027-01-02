<script setup lang="ts">
import { settle, SLIDER_SETTLE_MS } from '../utils/settle'

/**
 * A `USlider` that says when its value is worth keeping. `update:modelValue`
 * is every step, for the label and the thumb; `commit` is the rider being
 * done, and is the only one to save, request or filter on (issue #155).
 *
 * A pointer is done on release. Keys are done once they have been still for
 * `SLIDER_SETTLE_MS`, or the rider leaves the slider or the page: a held key
 * is one commit rather than one per repeat, and recommend requests are rate
 * limited.
 *
 * Use this rather than `USlider`'s own `change`, which on a key press fires
 * BEFORE `update:modelValue` and carries no value, so a handler that saves
 * there saves the value before the press.
 *
 * `pointerdown` is caught on the way in, before the press moves the value, so
 * keys still waiting are kept as they were and never as half of a drag.
 *
 * Everything else a `USlider` takes falls through to it.
 */
const emit = defineEmits<{ commit: [] }>()

const { arm, flush } = settle(() => emit('commit'), SLIDER_SETTLE_MS)

onMounted(() => window.addEventListener('pagehide', flush))
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', flush)
  flush()
})
</script>

<template>
  <USlider
    @change="arm"
    @pointerdown.capture="flush"
    @pointerup="flush"
    @focusout="flush"
  />
</template>

<script setup lang="ts">
import { sliderCommit } from '../utils/sliderCommit'

/**
 * A `USlider` that says when its value is worth keeping. `update:modelValue`
 * is every step, for the label and the thumb; `commit` is the rider being
 * done, and is the only one to save, request or filter on (issue #155).
 * `settle` is the same moment, also when there is nothing new to keep.
 * `sliderCommit` decides when that is. Keys are given a moment to settle, so
 * a held key does not commit per repeat: recommend requests are rate limited.
 *
 * Use this rather than `USlider`'s own `change`. On a key press that fires
 * BEFORE `update:modelValue` and carries no value, so a handler that saves
 * there saves the value before the press, and it does not fire at all when
 * one end of a range is dragged exactly onto the other.
 *
 * Everything else a `USlider` takes falls through to it.
 */
const props = defineProps<{ modelValue: number | number[] }>()
const emit = defineEmits<{
  'update:modelValue': [value: number | number[] | undefined]
  'commit': []
  'settle': []
}>()

const { press, move, release, leave, finish } = sliderCommit(() => emit('commit'), () => emit('settle'))

function onMove(value: number | number[] | undefined) {
  move(props.modelValue, value)
  emit('update:modelValue', value)
}

// A key can move the focus from one end of a range to the other, and does so
// before the new value arrives: that is not leaving the slider.
function onFocusout(event: FocusEvent) {
  const slider = event.currentTarget as HTMLElement
  if (!slider.contains(event.relatedTarget as Node | null)) leave()
}

// A press anywhere commits waiting keys, and from the window so that it does
// before the press does anything else: what is pressed next then finds the
// value the keys left already saved.
onMounted(() => {
  window.addEventListener('pointerdown', leave, true)
  window.addEventListener('pagehide', finish)
})
onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', leave, true)
  window.removeEventListener('pagehide', finish)
  finish()
})
</script>

<template>
  <USlider
    :model-value="modelValue"
    @update:model-value="onMove"
    @pointerdown.capture="press"
    @pointerup="release"
    @pointercancel="release"
    @lostpointercapture="release"
    @focusout="onFocusout"
  />
</template>

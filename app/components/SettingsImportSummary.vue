<script setup lang="ts">
import type { SettingsSnapshot } from '../utils/settingsTransfer'

// The snapshot is already validated and clamped (`decodeSettings`), so these
// are the values that will be written and loaded, not the code's raw ones.
const props = defineProps<{ snapshot: SettingsSnapshot }>()
defineEmits<{ confirm: [], cancel: [] }>()

const frames = computed(() => Object.keys(props.snapshot.garage ?? {}).length)
const wheels = computed(() => Object.keys(props.snapshot.wheels ?? {}).length)
const profileLine = computed(() => {
  const profile = props.snapshot.profile
  if (!profile) return 'Profile: none – yours goes back to the defaults'
  const parts = [profile.weightKg !== undefined && `${profile.weightKg} kg`, profile.powerW !== undefined && `${profile.powerW} W`].filter(Boolean)
  return parts.length ? `Profile: ${parts.join(', ')}` : 'Profile: no weight or power – the defaults apply'
})
</script>

<template>
  <div class="space-y-3">
    <p class="text-sm text-highlighted">
      This replaces all your settings in this browser with the ones in the code:
    </p>
    <ul class="list-disc pl-5 text-sm text-toned">
      <li>Garage: {{ frames }} {{ frames === 1 ? 'frame' : 'frames' }}, {{ wheels }} {{ wheels === 1 ? 'wheelset' : 'wheelsets' }}</li>
      <li>{{ profileLine }}</li>
      <li>Preferences: {{ snapshot.preferences ? 'included' : 'none – yours go back to the defaults' }}</li>
    </ul>
    <div class="flex flex-wrap gap-2">
      <UButton
        color="primary"
        @click="$emit('confirm')"
      >
        Replace my settings
      </UButton>
      <UButton
        color="neutral"
        variant="outline"
        @click="$emit('cancel')"
      >
        Cancel
      </UButton>
    </div>
  </div>
</template>

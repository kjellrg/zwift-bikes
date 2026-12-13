<script setup lang="ts">
import { summarizeSettings, type SettingsSnapshot } from '../utils/settingsTransfer'

const props = defineProps<{ snapshot: SettingsSnapshot }>()
defineEmits<{ confirm: [], cancel: [] }>()

const summary = computed(() => summarizeSettings(props.snapshot))
const profileLine = computed(() => {
  const profile = summary.value.profile
  if (!profile) return 'Profile: none – yours goes back to the defaults'
  const parts = [profile.weightKg !== undefined && `${profile.weightKg} kg`, profile.powerW !== undefined && `${profile.powerW} W`].filter(Boolean)
  return parts.length ? `Profile: ${parts.join(', ')}` : 'Profile'
})
</script>

<template>
  <div class="space-y-3">
    <p class="text-sm text-highlighted">
      This replaces all your settings in this browser with the ones in the code:
    </p>
    <ul class="list-disc pl-5 text-sm text-toned">
      <li>Garage: {{ summary.frames }} {{ summary.frames === 1 ? 'frame' : 'frames' }}, {{ summary.wheels }} {{ summary.wheels === 1 ? 'wheelset' : 'wheelsets' }}</li>
      <li>{{ profileLine }}</li>
      <li>Preferences: {{ summary.hasPreferences ? 'included' : 'none – yours go back to the defaults' }}</li>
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

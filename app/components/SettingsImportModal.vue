<script setup lang="ts">
import type { ModalProps } from '@nuxt/ui'

/**
 * The import confirmation a `#import=` settings link opens - see
 * `plugins/settings-import-link.client.ts`. Mounted once in `app.vue` like
 * the other Overlays; `content` is UModal's own, as in `ProfileModal`.
 */
defineProps<{ content?: ModalProps['content'] }>()
const open = defineModel<boolean>('open', { default: false })

const { settingsImportCode } = useOverlays()
const { snapshot, error, read, apply } = useSettingsImport()
watch(settingsImportCode, (code) => {
  if (code) read(code)
}, { immediate: true })
</script>

<template>
  <UModal
    v-model:open="open"
    :content="content"
    title="Import settings from link"
    :ui="{ title: 'text-xl font-semibold font-heading' }"
  >
    <template #body>
      <SettingsImportSummary
        v-if="snapshot"
        :snapshot="snapshot"
        @confirm="apply"
        @cancel="open = false"
      />
      <p
        v-else-if="error"
        class="text-sm text-error"
        role="alert"
      >
        {{ error }}
      </p>
    </template>
  </UModal>
</template>

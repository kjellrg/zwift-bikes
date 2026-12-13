<script setup lang="ts">
import { decodeSettings, SettingsCodeError, settingsCodeFromHash, writeStoredSettings, type SettingsSnapshot } from '../utils/settingsTransfer'

// Opens a `#import=zb1.…` settings link. It never applies on its own - a link
// anyone can send must not silently overwrite a rider's garage and profile -
// and the fragment is stripped straight away, so the code neither lingers in
// the address bar nor re-prompts on a reload.

const open = ref(false)
const snapshot = ref<SettingsSnapshot>()
const error = ref<string>()

async function openFromHash() {
  const code = settingsCodeFromHash(window.location.hash)
  if (!code) return
  window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  snapshot.value = undefined
  error.value = undefined
  try {
    snapshot.value = await decodeSettings(code)
  } catch (cause) {
    error.value = cause instanceof SettingsCodeError ? cause.message : 'That settings link couldn\'t be read.'
  }
  open.value = true
}

// `hashchange` covers a link opened on the page the rider is already on,
// which the browser treats as the same document - nothing remounts.
onMounted(() => {
  openFromHash()
  window.addEventListener('hashchange', openFromHash)
})
onBeforeUnmount(() => window.removeEventListener('hashchange', openFromHash))

function apply() {
  if (!snapshot.value) return
  writeStoredSettings(localStorage, snapshot.value)
  window.location.reload()
}
</script>

<template>
  <UModal
    v-model:open="open"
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
        v-else
        class="text-sm text-error"
        role="alert"
      >
        {{ error }}
      </p>
    </template>
  </UModal>
</template>

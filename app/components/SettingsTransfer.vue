<script setup lang="ts">
import { decodeSettings, encodeSettings, readStoredSettings, SETTINGS_LINK_PARAM, SettingsCodeError, writeStoredSettings, type SettingsSnapshot } from '../utils/settingsTransfer'

// Settings transfer between browsers, server-free: the code is the whole
// payload. Import writes the records and reloads, so every composable's
// `load()` - which runs once per app lifetime - re-reads and validates them.

const toast = useToast()
const pastedCode = ref('')
const importError = ref<string>()
const pendingImport = ref<SettingsSnapshot>()

async function copy(kind: 'code' | 'link') {
  const code = await encodeSettings(readStoredSettings(localStorage))
  const text = kind === 'code' ? code : `${window.location.origin}/#${SETTINGS_LINK_PARAM}=${code}`
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ title: kind === 'code' ? 'Settings code copied' : 'Settings link copied', description: 'It contains your weight, height and power – only paste it somewhere private.', color: 'success', icon: 'i-lucide-check' })
  } catch {
    pastedCode.value = code
    toast.add({ title: 'Couldn\'t copy automatically', description: 'The code is in the box below – select it and copy it by hand.', color: 'warning', icon: 'i-lucide-clipboard-x' })
  }
}

async function checkCode() {
  importError.value = undefined
  pendingImport.value = undefined
  try {
    pendingImport.value = await decodeSettings(pastedCode.value)
  } catch (error) {
    importError.value = error instanceof SettingsCodeError ? error.message : 'That code couldn\'t be read.'
  }
}

function applyImport() {
  if (!pendingImport.value) return
  writeStoredSettings(localStorage, pendingImport.value)
  window.location.reload()
}

const codeInputId = useId()
</script>

<template>
  <div class="space-y-4 [&>*]:max-w-md">
    <div>
      <p class="text-sm font-medium text-highlighted">
        Move your settings to another browser
      </p>
      <p class="mt-1.5 text-sm text-toned">
        Copies your garage, profile and preferences as one code. Paste it below on the other device, or open the link there. Nothing is sent to a server. The code includes your weight, height and power, so keep it private.
      </p>
      <div class="mt-3 flex flex-wrap gap-2">
        <UButton
          icon="i-lucide-copy"
          color="neutral"
          variant="outline"
          @click="copy('code')"
        >
          Copy code
        </UButton>
        <UButton
          icon="i-lucide-link"
          color="neutral"
          variant="outline"
          @click="copy('link')"
        >
          Copy link
        </UButton>
      </div>
    </div>

    <div>
      <label
        :for="codeInputId"
        class="mb-1.5 block text-sm font-medium text-highlighted"
      >Import a settings code</label>
      <UTextarea
        :id="codeInputId"
        v-model="pastedCode"
        :rows="3"
        placeholder="zb1.…"
        aria-label="Settings code to import"
        class="w-full font-mono"
        @update:model-value="() => { importError = undefined; pendingImport = undefined }"
      />
      <p
        v-if="importError"
        class="mt-1.5 text-sm text-error"
        role="alert"
      >
        {{ importError }}
      </p>
      <UButton
        v-if="!pendingImport"
        class="mt-2"
        color="neutral"
        variant="outline"
        :disabled="!pastedCode.trim()"
        @click="checkCode"
      >
        Import
      </UButton>
      <SettingsImportSummary
        v-else
        class="mt-3"
        :snapshot="pendingImport"
        @confirm="applyImport"
        @cancel="pendingImport = undefined"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { encodeSettings, readStoredSettings, SETTINGS_LINK_PARAM } from '../utils/settingsTransfer'

// Settings transfer between browsers, server-free: the code is the whole
// payload. Importing is `useSettingsImport`, shared with the link Overlay.

const toast = useToast()
const pastedCode = ref('')
const { snapshot: pendingImport, error: importError, read, reset, apply } = useSettingsImport()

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

const codeInputId = useId()
</script>

<template>
  <div class="space-y-4 [&>*]:max-w-md">
    <div>
      <p class="text-sm font-medium text-highlighted">
        Back up or transfer settings
      </p>
      <p class="mt-1.5 text-sm text-toned">
        Copies your garage, profile and preferences as one code, to move them to another device or browser: paste it below there, or open the link. Nothing is sent to a server. The code includes your weight, height and power, so keep it private.
      </p>
      <p class="mt-1.5 text-sm text-toned">
        It also works as a backup: save the code somewhere, such as a note or an email to yourself, and paste it back here if this browser's settings are ever cleared. It holds your settings as they are when you copy it, so copy a fresh one after you change them.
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
        @update:model-value="reset"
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
        @click="read(pastedCode)"
      >
        Import
      </UButton>
      <SettingsImportSummary
        v-else
        class="mt-3"
        :snapshot="pendingImport"
        @confirm="apply"
        @cancel="reset"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { encodeSettings, readStoredSettings, settingsLink } from '../utils/settingsTransfer'

// Settings transfer between browsers, server-free: the code is the whole
// payload. Importing is `useSettingsImport`, shared with the link Overlay.

const toast = useToast()
const pastedCode = ref('')
const { snapshot: pendingImport, error: importError, read, reset, apply } = useSettingsImport()

// What each copy button puts on the clipboard, and what it says when it did.
const copyAs = {
  code: { title: 'Settings code copied', text: (code: string) => code },
  link: { title: 'Settings link copied', text: (code: string) => settingsLink(window.location.origin, code) }
}

// Shown read-only when the clipboard refuses (permissions, insecure context,
// older mobile browsers) - its own field, not the import box, which would
// offer to import the rider's own settings back.
const manualCopy = ref<string>()

async function copy(kind: keyof typeof copyAs) {
  const { title, text } = copyAs[kind]
  const value = text(await encodeSettings(readStoredSettings()))
  manualCopy.value = undefined
  try {
    await navigator.clipboard.writeText(value)
    toast.add({ title, description: 'It contains your weight, height and power – only paste it somewhere private.', color: 'success', icon: 'i-lucide-check' })
  } catch {
    manualCopy.value = value
    toast.add({ title: 'Couldn\'t copy automatically', description: 'It\'s in the box under the buttons – select it and copy it by hand.', color: 'warning', icon: 'i-lucide-clipboard-x' })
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
      <UTextarea
        v-if="manualCopy"
        :model-value="manualCopy"
        readonly
        :rows="3"
        aria-label="Settings code to copy by hand"
        class="mt-3 w-full font-mono"
        @focus="(event: FocusEvent) => (event.target as HTMLTextAreaElement).select()"
      />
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

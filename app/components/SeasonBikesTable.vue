<script setup lang="ts">
import type { BikeLine } from '../utils/seasonBikes'

/**
 * Every race still to run and the fastest setup for it, compact enough to read
 * a season at a glance, with the whole of it to copy as text. On a narrow
 * screen the wheels move under the bike.
 */
const props = defineProps<{
  rows: { slug: string, name: string, routeName: string, line: BikeLine }[]
  /** The results as plain text; absent while there is nothing settled to copy. */
  copyText?: string
}>()

const toast = useToast()
// Shown read-only when the clipboard refuses (permissions, insecure context,
// older mobile browsers), as the settings transfer does.
const manualCopy = ref<string>()

async function copy() {
  const text = props.copyText
  if (!text) return
  manualCopy.value = undefined
  try {
    await navigator.clipboard.writeText(text)
    toast.add({ title: 'Results copied', color: 'success', icon: 'i-lucide-check' })
  } catch {
    manualCopy.value = text
    toast.add({ title: 'Couldn\'t copy automatically', description: 'It\'s in the box under the table – select it and copy it by hand.', color: 'warning', icon: 'i-lucide-clipboard-x' })
  }
}
</script>

<template>
  <div>
    <div class="flex justify-end">
      <UButton
        v-if="copyText"
        icon="i-lucide-copy"
        color="neutral"
        variant="outline"
        size="sm"
        @click="copy"
      >
        Copy as text
      </UButton>
    </div>
    <table class="mt-2 w-full border-collapse text-left text-sm">
      <caption class="sr-only">
        Fastest bike and wheels, and the estimated time, for each race
      </caption>
      <thead class="text-muted">
        <tr class="border-b border-accented">
          <th
            scope="col"
            class="py-2 pr-3 font-medium"
          >
            Race
          </th>
          <th
            scope="col"
            class="py-2 pr-3 font-medium"
          >
            Bike
          </th>
          <th
            scope="col"
            class="hidden py-2 pr-3 font-medium sm:table-cell"
          >
            Wheels
          </th>
          <th
            scope="col"
            class="py-2 text-right font-medium"
          >
            Est. time
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.slug"
          class="border-b border-default align-top"
        >
          <th
            scope="row"
            class="py-2 pr-3 font-normal"
          >
            <NuxtLink
              v-if="row.line.to"
              :to="row.line.to"
              class="font-semibold text-highlighted underline decoration-rule-strong underline-offset-4 hover:decoration-ink"
            >{{ row.name }}</NuxtLink>
            <span
              v-else
              class="font-semibold text-highlighted"
            >{{ row.name }}</span>
            <span class="block text-muted">{{ row.routeName }}</span>
          </th>
          <template v-if="row.line.bike">
            <td class="py-2 pr-3 text-highlighted">
              {{ row.line.bike }}
              <span
                v-if="row.line.assigned"
                class="block text-muted"
              >Assigned bike</span>
              <span class="block text-toned sm:hidden">{{ row.line.wheels ?? 'Fixed wheels' }}</span>
            </td>
            <td class="hidden py-2 pr-3 text-toned sm:table-cell">
              {{ row.line.wheels ?? 'Fixed wheels' }}
            </td>
            <td class="py-2 text-right font-semibold whitespace-nowrap font-timing text-highlighted">
              {{ row.line.time }}
            </td>
          </template>
          <!-- One cell across the three, at either width: a hidden column takes no part in the span. -->
          <td
            v-else
            colspan="3"
            class="py-2 text-muted"
          >
            {{ row.line.note }}
          </td>
        </tr>
      </tbody>
    </table>
    <UTextarea
      v-if="manualCopy"
      :model-value="manualCopy"
      readonly
      :rows="6"
      aria-label="Results to copy by hand"
      class="mt-3 w-full font-mono"
      @focus="(event: FocusEvent) => (event.target as HTMLTextAreaElement).select()"
    />
  </div>
</template>

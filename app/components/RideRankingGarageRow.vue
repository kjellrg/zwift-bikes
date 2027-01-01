<script setup lang="ts">
import type { GarageRow } from '../utils/garageRow'

/**
 * The Garage row where the rider's fastest setup is on none of the rows on
 * screen (see **Garage row** in `CONTEXT.md`). A `tfoot`, not a ranked row:
 * it has no rank and no controls, and is not read out as the next place.
 */
defineProps<{
  row: Extract<GarageRow, { kind: 'extra' }>
  /** The gap's place on the table's axis, as a ranked row's is. */
  position: number
  beyond: boolean
  valueText: string
  allColumns: boolean
}>()
</script>

<template>
  <tfoot
    role="rowgroup"
    class="border-b border-default"
    :class="!allColumns && 'max-md:block'"
  >
    <tr
      role="row"
      class="bg-elevated align-top"
      :class="!allColumns && 'max-md:-mx-2 max-md:grid max-md:grid-cols-[1.75rem_minmax(0,1fr)_auto_2rem] max-md:gap-x-2 max-md:px-2 max-md:py-3'"
    >
      <td
        role="cell"
        class="w-11 px-2.5 pt-4 text-right"
        :class="!allColumns && 'max-md:row-span-2 max-md:p-0 max-md:pt-1 max-md:text-left'"
      >
        <UIcon
          name="i-lucide-warehouse"
          class="size-4 text-highlighted"
          aria-hidden="true"
        />
        <span class="sr-only">Your garage</span>
      </td>
      <td
        role="cell"
        class="min-w-0 px-2.5 py-3"
        :class="!allColumns && 'max-md:row-span-2 max-md:p-0'"
      >
        <p class="font-semibold text-highlighted break-words">
          Yours: {{ row.frame }}
        </p>
        <p
          v-if="row.detail"
          class="text-sm text-muted break-words"
        >
          {{ row.detail }}
        </p>
      </td>
      <td
        role="cell"
        class="whitespace-nowrap px-2.5 pt-3.5 text-right font-semibold text-highlighted"
        :class="!allColumns && 'max-md:col-start-3 max-md:row-start-1 max-md:p-0'"
      >
        {{ row.gap }}
      </td>
      <td
        role="cell"
        class="min-w-28 px-2.5 pt-4"
        :class="allColumns ? 'w-[18%]' : 'w-[32%] max-md:hidden'"
      >
        <GapAxisMeter
          :position="position"
          :beyond="beyond"
          :value-text="valueText"
          tone="ink"
        />
      </td>
      <td
        role="cell"
        class="whitespace-nowrap px-2.5 pt-3.5 text-right text-muted"
        :class="!allColumns && 'max-md:col-start-3 max-md:row-start-2 max-md:p-0'"
      >
        {{ row.time }}
      </td>
      <!-- Under the columns that are a ranked row's alone. -->
      <td
        role="cell"
        :colspan="allColumns ? 7 : 1"
        :class="!allColumns && 'max-md:hidden'"
      />
    </tr>
  </tfoot>
</template>

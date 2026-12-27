<script setup lang="ts" generic="T extends { name: string }">
import type { GarageBrand } from '../utils/garage'

// The rows of one garage tab: the rider's own first, then the rest behind a
// header per brand. The row's content is the host's; its rule and spacing are
// shared by both sections.
const props = defineProps<{
  owned: T[]
  brands: GarageBrand<T>[]
  itemKey: (item: T) => string | number
  isOpen: (brand: string) => boolean
  /** The level of the two section headings; a brand's header sits one below. */
  headingLevel: 2 | 3
  /** "bike" or "wheelset", as a brand's count words it. */
  noun: string
}>()
const emit = defineEmits<{ toggle: [brand: string] }>()
defineSlots<{ default: (props: { item: T }) => unknown }>()

const id = useId()
const panelId = (brand: string) => `${id}-${brand.replace(/\W+/g, '-')}`
const sectionHeading = computed(() => `h${props.headingLevel}`)
const brandHeading = computed(() => `h${props.headingLevel + 1}`)
const ROW = 'flex flex-wrap items-center justify-between gap-3 border-b border-default py-3'
const HEADING = 'border-b border-accented pb-2 text-sm font-semibold text-toned'
</script>

<template>
  <div class="space-y-6">
    <section
      v-if="owned.length"
      :aria-labelledby="`${id}-owned`"
    >
      <component
        :is="sectionHeading"
        :id="`${id}-owned`"
        :class="HEADING"
      >
        In your garage
      </component>
      <div
        v-for="item in owned"
        :key="itemKey(item)"
        :class="ROW"
      >
        <slot :item="item" />
      </div>
    </section>

    <section
      v-if="brands.length"
      :aria-labelledby="`${id}-brands`"
    >
      <component
        :is="sectionHeading"
        :id="`${id}-brands`"
        :class="HEADING"
      >
        {{ noun === 'bike' ? 'Bikes' : 'Wheels' }} by brand
      </component>
      <div
        v-for="group in brands"
        :key="group.brand"
      >
        <component :is="brandHeading">
          <button
            type="button"
            class="flex w-full items-center gap-2 border-b border-default py-3 text-left hover:bg-elevated"
            :aria-expanded="isOpen(group.brand)"
            :aria-controls="panelId(group.brand)"
            @click="emit('toggle', group.brand)"
          >
            <UIcon
              name="i-lucide-chevron-right"
              class="size-4 shrink-0 text-muted transition-transform"
              :class="{ 'rotate-90': isOpen(group.brand) }"
            />
            <span class="min-w-0 flex-1 break-words font-semibold font-heading text-highlighted">{{ group.brand }}</span>
            <span class="text-sm text-muted">{{ group.items.length }} {{ noun }}{{ group.items.length === 1 ? '' : 's' }}</span>
          </button>
        </component>
        <!-- Always in the DOM for `aria-controls` to point at; the rows only
             while open, so a closed garage renders none of them. -->
        <div
          :id="panelId(group.brand)"
          class="sm:pl-6"
        >
          <template v-if="isOpen(group.brand)">
            <div
              v-for="item in group.items"
              :key="itemKey(item)"
              :class="ROW"
            >
              <slot :item="item" />
            </div>
          </template>
        </div>
      </div>
    </section>
  </div>
</template>

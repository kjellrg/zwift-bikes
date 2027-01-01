<script setup lang="ts">
/**
 * The top of a ranking page: a breadcrumb line, then the H1 that carries the
 * question the page answers - "The fastest bike for" as a small lead line
 * and the Ride's name as the large one. One heading element, so a crawler
 * and a screen reader get the whole phrase ("The fastest bike for The Mega
 * Pretzel") while the eye gets the name.
 *
 * The crumbs are the page's own trail as text and links; classification
 * (a terrain category, a segment kind) may sit in it as plain text, never a
 * badge. The answer comes next, so only the page's selection control goes
 * between the two, in the default slot: a race's Category group, a segment's
 * Race format. The `beside` slot is for the way to a sibling page (a Stage's
 * other race): beside the name on a desktop, under it on a phone.
 */
defineProps<{
  crumbs: { label: string, to?: string }[]
  /** The small line above the name. */
  lead?: string
  name: string
}>()
</script>

<template>
  <div class="pt-4 sm:pt-10">
    <nav aria-label="Breadcrumb">
      <ol class="flex flex-wrap gap-x-2.5 gap-y-1 text-sm text-muted">
        <li
          v-for="crumb in crumbs"
          :key="crumb.label"
          class="after:ml-2.5 after:text-(--ui-border-accented) after:content-['/'] last:after:content-none"
        >
          <NuxtLink
            v-if="crumb.to"
            :to="crumb.to"
            class="hover:text-highlighted"
          >
            {{ crumb.label }}
          </NuxtLink>
          <span v-else>{{ crumb.label }}</span>
        </li>
      </ol>
    </nav>
    <div class="mt-3 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between lg:gap-8">
      <h1 class="min-w-0 text-balance text-highlighted">
        <span class="block text-lg text-toned sm:text-xl">{{ lead ?? 'The fastest bike for' }}</span>{{ ' ' }}
        <span class="mt-1 block break-words text-[clamp(2.25rem,7vw,4.5rem)] font-bold leading-none font-display tracking-[-0.01em]">{{ name }}</span>
      </h1>
      <div
        v-if="$slots.beside"
        class="lg:shrink-0"
      >
        <slot name="beside" />
      </div>
    </div>
    <slot />
  </div>
</template>

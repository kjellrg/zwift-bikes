<template>
  <!-- `RaceCard`'s own shape: date, name, one tile. -->
  <li
    class="grid gap-x-4 gap-y-3 border-b border-default py-4 sm:grid-cols-[7.5rem_minmax(0,1fr)]"
    aria-hidden="true"
  >
    <USkeleton class="h-4 w-24" />
    <div>
      <USkeleton class="h-4 w-40" />
      <USkeleton class="mt-3 h-36 rounded-xl" />
    </div>
  </li>
</template>

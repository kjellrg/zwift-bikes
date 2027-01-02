/**
 * Whether this page shows its Briefing. False until the stored preference has
 * been read on mount, so the server renders no Finish details or compare
 * buttons for a rider who has them hidden.
 */
export function useBriefingVisibility(page: 'route' | 'race') {
  const { showBriefings } = usePreferences()
  // Registered after `usePreferences`, whose own hook reads storage first.
  const loaded = ref(false)
  onMounted(() => {
    loaded.value = true
  })
  return computed(() => loaded.value && (showBriefings.value === 'all' || (showBriefings.value === 'races' && page === 'race')))
}

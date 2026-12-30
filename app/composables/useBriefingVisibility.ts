/**
 * Whether this page shows its Briefing. False until the stored preference has
 * been read on mount, so the server render and the first request carry no
 * Briefing work for a rider who has it hidden.
 */
export function useBriefingVisibility(page: 'route' | 'race') {
  const { showBriefings, load } = usePreferences()
  const loaded = ref(false)
  onMounted(() => {
    load()
    loaded.value = true
  })
  return computed(() => loaded.value && (showBriefings.value === 'all' || (showBriefings.value === 'races' && page === 'race')))
}

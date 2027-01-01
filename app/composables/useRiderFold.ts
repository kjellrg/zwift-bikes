import { readStoredItem, SETTINGS_STORAGE_KEYS } from '../utils/storedSettings'

/**
 * Whether the Rider card starts as one line: only for a rider whose profile
 * was stored when the page was loaded. Read once, never off
 * `hasStoredProfile`, which turns true on a new visitor's first slider and
 * would fold the card under their hand.
 */
export function useRiderFold() {
  const folded = ref(false)
  const read = () => {
    folded.value = Boolean(readStoredItem(SETTINGS_STORAGE_KEYS.profile))
  }
  // A prerendered page hydrates as rendered, unfolded, and reads after it.
  if (import.meta.client && !useNuxtApp().isHydrating) read()
  else onMounted(read)
  return folded
}

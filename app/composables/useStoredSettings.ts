import { readSettings, saveSettings, type SettingsChanges, type SettingsSection, type SettingsValues, type Waiting } from '../utils/storedSettings'

/** Changes the browser has refused to store, for as long as the app lives. */
const useWaitingSettings = () => useState<Waiting>('settings-waiting', () => ({}))

/** Whether any change is still waiting to be stored, which the pages say - see `SETTINGS_REFUSED_MESSAGE`. */
export function useSettingsRefused() {
  const waiting = useWaitingSettings()
  return computed(() => Object.keys(waiting.value).length > 0)
}

/**
 * Calls `catchUp` when the rider comes back to the tab: from another tab, from
 * a window that was visible beside it, or with the back button. Never while the
 * tab is hidden: every change re-ranks the page, and recommend requests are
 * rate limited.
 */
function onReturn(catchUp: () => void) {
  const whenVisible = () => {
    if (document.visibilityState === 'visible') catchUp()
  }
  document.addEventListener('visibilitychange', whenVisible)
  window.addEventListener('focus', whenVisible)
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) whenVisible()
  })
}

/**
 * One section of the Stored settings in the app's state: `show` puts what is
 * read on the screen, and `save` stores what the rider changed. The rules for
 * both are in `storedSettings.ts`.
 *
 * Calling this is what loads the section, so nothing that uses a setting has
 * to ask for it. A served page is prerendered for the default rider, so while
 * it hydrates the read waits for the mount; later it happens at once. A
 * component that copies the values into its own state in `onMounted` has to
 * register that hook after its call, so it runs after the read.
 *
 * A loaded section is read again whenever the rider returns to the tab, so
 * `show` must leave alone what has not changed, and a value a link set.
 */
export function useStoredSection<S extends SettingsSection>(
  section: S,
  show: (values: SettingsValues[S], stored: boolean) => void
) {
  const waiting = useWaitingSettings()
  /** Each loaded section's way of reading itself again. */
  const readers = useState<Partial<Record<SettingsSection, () => void>>>('settings-readers', () => ({}))

  function read() {
    const found = readSettings(section, waiting.value[section])
    if (found) show(found.values, found.stored)
  }

  /** Once per app: the first caller wins. */
  function load() {
    if (readers.value[section]) return
    // One set of listeners reads every section at once, so all that changed
    // lands in one tick and costs one request.
    if (!Object.keys(readers.value).length) onReturn(() => Object.values(readers.value).forEach(again => again()))
    readers.value[section] = read
    read()
  }

  /** Stores these fields or keys, and whatever is still waiting from before. */
  function save(changes: SettingsChanges<S>) {
    if (!import.meta.client) return
    waiting.value = saveSettings({ ...waiting.value, [section]: { ...waiting.value[section], ...changes } })
  }

  // Registered by every caller, not only the first: children mount before
  // their parents, and a child must find the values in place.
  if (import.meta.client) {
    if (useNuxtApp().isHydrating) onMounted(load)
    else load()
  }

  return { save }
}

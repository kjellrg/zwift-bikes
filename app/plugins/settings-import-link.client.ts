/**
 * Opens a `#import=zb1.…` settings link in the import Overlay
 * (`useOverlays().openSettingsImport`). It never applies on its own - a link
 * anyone can send must not silently overwrite a rider's garage and profile.
 *
 * The fragment is stripped before the Overlay opens, so the code neither
 * lingers in the address bar nor lands in the history entry the Overlay
 * pushes, and a reload doesn't prompt again. It goes through the router
 * rather than `history.replaceState`: vue-router has already recorded the
 * hash in its own state and current location, and would otherwise keep the
 * code there and copy it into the next entry it pushes. `hashchange` covers
 * a link opened on the page the rider is already on, which the browser
 * treats as the same document. A client plugin, like `overlay-history`,
 * because the listener wants to exist exactly once for the life of the app.
 */
import { settingsCodeFromHash } from '../utils/settingsTransfer'

export default defineNuxtPlugin((nuxtApp) => {
  const router = useRouter()
  const { openSettingsImport } = useOverlays()

  async function openFromHash() {
    const code = settingsCodeFromHash(window.location.hash)
    if (!code) return
    const { path, query } = router.currentRoute.value
    await router.replace({ path, query, hash: '' })
    openSettingsImport(code)
  }

  nuxtApp.hook('app:mounted', openFromHash)
  window.addEventListener('hashchange', openFromHash)
})

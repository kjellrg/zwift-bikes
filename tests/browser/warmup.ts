import { chromium, type FullConfig } from '@playwright/test'
import { hydrated } from './support'

/** One page of each kind: a cold dev server compiles a kind the first time it is opened. */
const PLAIN_PAGES = [
  '/',
  '/segments',
  '/events',
  '/events/zrl-2026-27',
  '/worlds/watopia',
  '/bikes',
  '/wheels',
  '/profile',
  '/garage',
  '/about',
  '/report',
  '/routes/no-such-route'
]
const RANKING_PAGES = [
  '/routes/hilly-route',
  '/segments/fuego-flats',
  '/events/zrl-2026-27/round-1-week-2'
]

/**
 * Loads each kind of page once before the first test, so that the cold compile
 * is paid here and not out of a journey's `expect.timeout`. Quick against a
 * server that has served them already.
 */
export default async function warmup(config: FullConfig) {
  const browser = await chromium.launch()
  const context = await browser.newContext({ baseURL: config.projects[0]!.use.baseURL })
  context.setDefaultTimeout(180_000)
  for (const path of [...PLAIN_PAGES, ...RANKING_PAGES]) {
    // A page of its own, closed: navigating away from one that is still
    // prefetching its links floods the server's log with failed fetches.
    const page = await context.newPage()
    await page.goto(path, { waitUntil: 'domcontentloaded' })
    await hydrated(page)
    if (RANKING_PAGES.includes(path)) await page.locator('#ride-results[aria-busy="false"]').waitFor()
    await page.close()
  }
  await browser.close()
}

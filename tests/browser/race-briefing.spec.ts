import { expect, test, type Page } from '@playwright/test'
import { EVENTS_SERVER_DAY, expectNoHorizontalOverflow, isListingResponse, isListingUrl, rerank, seedRiderProfile, visit } from './support'

/** The Briefing card on route and race pages: course facts, the Garage comparison and who gets to see either. */

const ROUTE = '/routes/figure-8'
/** A points race split by course over one lap: A/B on Makuri 40, C/D on Urumaze. */
const RACE = '/events/zrl-2026-27/round-1-week-3'

const card = (page: Page) => page.getByRole('region', { name: /briefing/i })
const markers = (page: Page) => page.locator('#course-hero [data-briefing-marker]')
const rankedRows = (page: Page) => page.getByRole('table', { name: 'Ranked setups' }).locator('tbody')
const groupTile = (page: Page, name: string) => page.getByRole('group', { name: 'Your race group' }).getByRole('button', { name })

/** Every listing request the page makes from here on. */
function listingRequests(page: Page) {
  const urls: URL[] = []
  page.on('request', request => void (isListingUrl(request.url()) && urls.push(new URL(request.url()))))
  return urls
}

async function seedStorage(page: Page, entries: Record<string, unknown>) {
  await page.addInitScript((entries) => {
    for (const [key, value] of Object.entries(entries)) localStorage.setItem(`zwift-bikes:${key}`, JSON.stringify(value))
  }, entries)
}

test.describe('race briefing', () => {
  test('briefs a route: the finish, an expandable profile and numbered key sections', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(card(page).getByRole('heading', { level: 2 })).toHaveText(/^Route briefing/)
    await expect(card(page)).toContainText(/Finish:/)
    const last = card(page).getByText(/^Last 100 m:/)
    await expect(last).toBeHidden()
    await card(page).getByText('Finish details').focus()
    await page.keyboard.press('Enter')
    await expect(last).toBeVisible()
    await expect(card(page).getByRole('table', { name: /distance to go/i }).first()).toBeVisible()
    await expect(card(page).getByRole('list', { name: 'Key sections' }).getByRole('listitem').first()).toBeVisible()
    await expect(markers(page).first()).toHaveText(/^[1-3]$/)
    await expect(card(page).getByRole('button', { name: 'View scoring' })).toHaveCount(0)
    await expectNoHorizontalOverflow(page)
  })

  test('briefs a race for the selected group and links to its scoring list', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await expect(card(page).getByRole('heading', { level: 2 })).toHaveText('Race briefing · Group A/B · 1 lap')
    await expect(card(page)).toContainText('Best within filters:')

    await rerank(page, () => groupTile(page, 'C/D').click())
    await expect(card(page).getByRole('heading', { level: 2 })).toHaveText('Race briefing · Group C/D · 1 lap')

    await card(page).getByRole('button', { name: 'View scoring' }).click()
    await expect(page.getByRole('tab', { name: 'Scoring' })).toHaveAttribute('aria-selected', 'true')
  })

  test('states the best setup, the Applied rider and an empty Garage', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(card(page)).toContainText(/Best within filters: .+ · \d+:\d\d/)
    await expect(card(page)).toContainText('Your Garage is empty. Add equipment to compare.')
    await expect(card(page)).toContainText('75 kg · 225 W · Solo · Standard (Road) bikes · Verified only · Halo bikes hidden · Default rider')
    await expect(card(page)).not.toContainText('Best in your Garage')
  })

  test('compares the Garage against the best, and names a missing part', async ({ page }) => {
    await seedStorage(page, { 'garage': { 3371227947: 3 }, 'garage-wheels': { 'Roval Rapide Sprint CLX': true } })
    await seedRiderProfile(page, { weightKg: 80, heightCm: 180, powerW: 260 })
    await visit(page, ROUTE)
    await expect(card(page)).toContainText(/Best in your Garage: .+\(stage 3\) \+ .+ · (\+[\d.:]+( s)?|Within 1 second)/)
    await expect(card(page)).toContainText('80 kg · 260 W')
    await expect(card(page)).toContainText('Your rider')

    await page.addInitScript(() => localStorage.removeItem('zwift-bikes:garage-wheels'))
    await visit(page, ROUTE)
    await expect(card(page)).toContainText('Your Garage is missing wheels to compare.')
  })

  test('withholds the other group\'s comparison while it loads and after it fails', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await expect(card(page)).toContainText('Best within filters:')

    let release!: () => void
    const held = new Promise<void>(resolve => void (release = resolve))
    await page.route(url => isListingUrl(url.toString()), async (route) => {
      await held
      await route.fulfill({ status: 500, json: { statusCode: 500, message: 'Failed' } })
    })
    await groupTile(page, 'C/D').click()
    await expect(card(page).getByRole('heading', { level: 2 })).toContainText('C/D')
    await expect(card(page).getByRole('status')).toHaveText('Comparing setups…')
    await expect(card(page)).not.toContainText('Best within filters:')

    release()
    await expect(card(page).getByRole('status')).toHaveText('Couldn\'t load the equipment comparison.')
    await expect(card(page)).not.toContainText('Garage is empty')
    await expect(card(page)).toContainText('Finish:')

    await page.unrouteAll({ behavior: 'wait' })
    await rerank(page, () => card(page).getByRole('button', { name: 'Retry comparison' }).click())
    await expect(card(page)).toContainText('Best within filters:')
  })

  test('keeps the previous comparison and its Applied rider through a failed rider refresh', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(card(page)).toContainText('Standard (Road) bikes')

    await page.route(url => isListingUrl(url.toString()), route => route.fulfill({ status: 500, json: { statusCode: 500, message: 'Failed' } }))
    await page.getByRole('button', { name: /^Category: / }).click()
    await page.getByRole('menuitemcheckbox', { name: 'All categories' }).click()

    await expect(card(page).getByRole('status')).toHaveText('Couldn\'t update the equipment comparison. Showing the previous one.')
    await expect(card(page)).toContainText('Best within filters:')
    await expect(card(page)).toContainText('Standard (Road) bikes')
  })

  test('asks for no Briefing and shows none when briefings are off', async ({ page }) => {
    await seedStorage(page, { preferences: { showBriefings: 'off' } })
    const requests = listingRequests(page)
    await visit(page, ROUTE)
    // A change of rider shows that requests are being made at all.
    await rerank(page, async () => {
      await page.getByRole('button', { name: /^Category: / }).click()
      await page.getByRole('menuitemcheckbox', { name: 'All categories' }).click()
    })
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.filter(url => url.searchParams.has('briefing'))).toEqual([])
    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)
  })

  test('briefs races only when asked to', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await seedStorage(page, { preferences: { showBriefings: 'races' } })
    const requests = listingRequests(page)
    await visit(page, ROUTE)
    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)
    expect(requests.filter(url => url.searchParams.has('briefing'))).toEqual([])

    await visit(page, RACE)
    await expect(card(page)).toContainText('Best within filters:')
  })

  test('keeps the expanded ranking when briefings are switched off', async ({ page }) => {
    const listing = page.waitForResponse(response => isListingResponse(response) && response.url().includes('briefing=true'))
    await visit(page, ROUTE)
    await listing
    await expect(card(page)).toContainText('Best within filters:')
    const before = await rankedRows(page).count()
    await page.getByRole('button', { name: /^Show the next \d+$/ }).click()
    await expect.poll(() => rankedRows(page).count()).toBeGreaterThan(before)
    const expanded = await rankedRows(page).count()

    await page.getByRole('link', { name: 'Set your profile' }).click()
    const overlay = page.getByRole('dialog', { name: 'My Profile' })
    await overlay.getByRole('button', { name: 'Show briefings', exact: true }).click()
    await rerank(page, () => page.getByRole('option', { name: 'Off' }).click())
    await page.keyboard.press('Escape')

    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)
    await expect(rankedRows(page)).toHaveCount(expanded)
  })
})

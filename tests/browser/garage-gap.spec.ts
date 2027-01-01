import { expect, test, type Page } from '@playwright/test'
import { dragThumb, expectNoHorizontalOverflow, expectTimeOnFirstScreen, isListingUrl, rerank, seedRiderProfile, visit } from './support'

/** The Garage panel beside the Recommendation, and the Rider card folded to one line. */

const ROUTE = '/routes/figure-8'
const SEGMENT = '/segments/zwift-kom'
const RACE = '/events/zrl-2026-27/round-1-week-3'
const PROFILE = { weightKg: 75, heightCm: 175, powerW: 225 }

const panel = (page: Page) => page.getByRole('region', { name: 'Your garage' })
const riderCard = (page: Page) => page.getByRole('complementary', { name: /^Timed for/ })
const weight = (page: Page) => page.getByRole('slider', { name: 'Rider weight in kilograms' })
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!

/** A frame at stage 3 and one wheelset, seeded once. */
async function seedGarage(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('zwift-bikes:garage', JSON.stringify({ 3371227947: 3 }))
    localStorage.setItem('zwift-bikes:garage-wheels', JSON.stringify({ 'Roval Rapide Sprint CLX': true }))
  })
}

test.describe('the Garage panel', () => {
  for (const [kind, path] of [['route', ROUTE], ['segment', SEGMENT]] as const) {
    test(`shows the Garage's best, the gap and what it is made of on a ${kind} page`, async ({ page }) => {
      await seedGarage(page)
      await visit(page, path)
      await expect(panel(page).getByRole('heading', { name: 'Best in your garage' })).toBeVisible()
      await expect(panel(page)).toContainText(/\d:\d\d/)
      await expect(panel(page)).toContainText(/[\d.:]+( s)? slower/)
      await expect(panel(page)).toContainText('stage 3')
      await expect(panel(page)).toContainText('Roval Rapide Sprint CLX wheels')
      const parts = panel(page).getByRole('list', { name: 'What the gap is made of' }).getByRole('listitem')
      await expect(parts.first()).toContainText(/Wheels\s*[\d.]+ s/)
      await expect(panel(page)).toContainText(/cost(s)? you the most here\./)
      await expect(panel(page)).toContainText('Counted in order: wheels, upgrades to stage 5, then frame.')
      // Neither page shows a Briefing by default, so there is nothing to jump to.
      await expect(panel(page).getByRole('button', { name: 'Compare the two setups' })).toHaveCount(0)
      await expectNoHorizontalOverflow(page)
      await page.setViewportSize({ width: 1024, height: 900 })
      await expectNoHorizontalOverflow(page)
    })
  }

  test('draws the bar for the parts that add time when the frame part is negative', async ({ page }) => {
    await seedGarage(page)
    // Which Garage frame would beat the best once upgraded moves with the speed data, so the split is made up.
    await page.route(url => isListingUrl(url.toString()) && url.searchParams.has('compareGarage'), async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      Object.assign(json.briefingComparison.garage, {
        gapSec: 3,
        split: { parts: [{ part: 'wheels', sec: 10 }, { part: 'upgrades', sec: 5 }, { part: 'frame', sec: -12 }], upgradeStage: 5 }
      })
      await route.fulfill({ response, json })
    })
    await visit(page, ROUTE)
    const parts = panel(page).getByRole('list', { name: 'What the gap is made of' }).getByRole('listitem')
    await expect(parts).toHaveText([/Wheels\s*10\.0 s/, /Upgrades\s*5\.0 s/])
    for (const part of await parts.all()) await expect(part.locator('[aria-hidden="true"]')).toBeVisible()
    const sentence = /With better wheels and at stage 5, your .+ would be 15\.0 s faster than your fastest setup today\. That beats the fastest setup by 12\.0 s\./
    await expect(panel(page)).toContainText(sentence)
    await expect(panel(page)).not.toContainText('this bike')
    await expect(panel(page)).toContainText('Counted in order: wheels, then upgrades to stage 5.')
  })

  test('keeps the comparison it has through a failed refresh', async ({ page, isMobile }) => {
    await seedGarage(page)
    await visit(page, ROUTE)
    const heading = panel(page).getByRole('heading', { name: 'Best in your garage' })
    await expect(heading).toBeVisible()
    const shown = await panel(page).innerText()
    await page.route(url => isListingUrl(url.toString()), route => route.fulfill({ status: 500, body: '' }))
    const failed = page.waitForResponse(response => isListingUrl(response.url()) && response.status() === 500)
    await dragThumb(page, weight(page), isMobile ? 40 : 60)
    await failed
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'false')
    await expect(heading).toBeVisible()
    expect(await panel(page).innerText()).toBe(shown)
  })

  test('says so where the comparison could not be fetched at all', async ({ page }) => {
    await seedGarage(page)
    await page.route(url => isListingUrl(url.toString()), route => route.fulfill({ status: 500, body: '' }))
    await visit(page, ROUTE)
    await expect(panel(page)).toContainText('Your garage couldn\'t be compared on this ride.')
  })

  test('is absent where the Garage holds the fastest setup, and gives the answer the width', async ({ page, isMobile }) => {
    await seedGarage(page)
    await seedRiderProfile(page, PROFILE)
    await page.route(url => isListingUrl(url.toString()) && url.searchParams.has('compareGarage'), async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      const { best, garage } = json.briefingComparison
      Object.assign(garage, { setup: best, gapSec: 0, sameAsBest: true, split: undefined })
      await route.fulfill({ response, json })
    })
    const compared = page.waitForResponse(response => response.url().includes('compareGarage'))
    await visit(page, ROUTE)
    await compared
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'false')
    await expect(panel(page)).toHaveCount(0)
    await expect(riderCard(page).getByRole('button', { name: 'Change rider' })).toBeVisible()
    if (!isMobile) {
      const answer = await box(page, 'section:has(#ride-recommendation-heading)')
      const results = await box(page, '#ride-results')
      expect(answer.width).toBeGreaterThan(results.width - 2)
    }
    await expectNoHorizontalOverflow(page)
  })

  test('opens the Garage from an empty one', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(panel(page)).toContainText('How much slower is the bike you own?')
    const link = panel(page).getByRole('link', { name: 'Add your bikes' })
    await expect(link).toHaveAttribute('href', '/garage')
    await link.click()
    await expect(page.getByRole('dialog', { name: 'My Garage' })).toBeVisible()
    expect(new URL(page.url()).pathname).toBe(ROUTE)
  })

  test('turns round under "My garage only"', async ({ page }) => {
    await seedGarage(page)
    await page.addInitScript(() => localStorage.setItem('zwift-bikes:preferences', JSON.stringify({ myBikesOnly: true })))
    await visit(page, ROUTE)
    await expect(panel(page).getByRole('heading', { name: 'Fastest outside your garage' })).toBeVisible()
    await expect(panel(page)).toContainText(/[\d.:]+( s)? faster than your fastest setup/)
    await expect(panel(page)).not.toContainText('Roval Rapide Sprint CLX wheels')
    // The side to gain on is timed at the top stage; the rider's own bike is at 3.
    await expect(panel(page)).toContainText(', stage 5')
  })

  test('opens the Setup comparison on the two setups where there is a Briefing', async ({ page }) => {
    await seedGarage(page)
    await visit(page, RACE)
    const problems: string[] = []
    page.on('response', async (response) => {
      if (!response.url().includes('/api/recommend/compare/')) return
      const { status } = await response.json() as { status: string }
      if (status === 'problem') problems.push(status)
    })
    await panel(page).getByRole('button', { name: 'Compare the two setups' }).click()
    const effort = page.getByRole('region', { name: /briefing/i }).getByRole('combobox', { name: /effort/i })
    await expect(effort).toBeInViewport()
    await expect.poll(() => new URL(page.url()).searchParams.get('b')).toContain('3371227947:Roval Rapide Sprint CLX')
    await expect(page.getByRole('region', { name: /briefing/i })).toContainText(/B (gains|loses|is level)/, { timeout: 60_000 })
    expect(problems).toEqual([])
  })
})

test.describe('the folded Rider card', () => {
  test('is one line for a stored profile, and opens in place', async ({ page, isMobile }) => {
    await seedGarage(page)
    await seedRiderProfile(page, PROFILE)
    await visit(page, ROUTE)
    await expect(page.getByRole('group', { name: 'Rider' })).toContainText('75 kg · 175 cm')
    await expect(weight(page)).toBeHidden()
    const change = riderCard(page).getByRole('button', { name: 'Change rider' })
    await expect(change).toHaveAttribute('aria-expanded', 'false')

    if (!isMobile) {
      const answer = await box(page, 'section:has(#ride-recommendation-heading)')
      const garage = await box(page, 'section[aria-label="Your garage"]')
      const rider = await box(page, 'aside:has(#rider-card-heading)')
      expect(garage.x).toBeGreaterThanOrEqual(answer.x + answer.width)
      expect(rider.y).toBeGreaterThanOrEqual(Math.max(answer.y + answer.height, garage.y + garage.height))
      expect(rider.width).toBeGreaterThan(answer.width + garage.width)
    }

    await change.click()
    const hide = riderCard(page).getByRole('button', { name: 'Hide rider settings' })
    await expect(hide).toBeFocused()
    await expect(hide).toHaveAttribute('aria-expanded', 'true')
    const { query } = await rerank(page, () => dragThumb(page, weight(page), 40))
    expect(Number(query.get('weightKg'))).toBeGreaterThan(75)
    await hide.click()
    await expect(weight(page)).toBeHidden()
    await expect(page.getByRole('group', { name: 'Rider' })).toContainText(`${query.get('weightKg')} kg`)
    await expectNoHorizontalOverflow(page)
  })

  test('does not fold under a new visitor moving a slider', async ({ page, isMobile }) => {
    await visit(page, ROUTE)
    await rerank(page, () => dragThumb(page, weight(page), 40))
    await expect(weight(page)).toBeVisible()
    await expect(riderCard(page).getByRole('button', { name: 'Change rider' })).toHaveCount(0)
    if (!isMobile) {
      const garage = await box(page, 'section[aria-label="Your garage"]')
      const rider = await box(page, 'aside:has(#rider-card-heading)')
      expect(garage.y).toBeGreaterThanOrEqual(rider.y + rider.height)
    }
  })

  test('keeps the time on the first screen with a Garage and a profile', async ({ page, isMobile }) => {
    await seedGarage(page)
    await seedRiderProfile(page, PROFILE)
    await expectTimeOnFirstScreen(page, isMobile, ROUTE)
    await expectNoHorizontalOverflow(page)
  })
})

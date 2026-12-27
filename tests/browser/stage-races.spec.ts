import { expect, test, type Page } from '@playwright/test'
import { expectNoHorizontalOverflow, hydrated, visitPage } from './support'

/**
 * A Stage with a short and a long race (see `CONTEXT.md`), over the real Tour
 * de Zwift 2027 calendar: the two are drawn side by side as one choice, each
 * is its own page, and a race page leads to the other. The browser's clock is
 * pinned; the server's day does not matter here, since both races are still
 * to come on it and the page follows the rider's clock after load.
 */
const TOUR = '/events/tour-de-zwift-2027'

async function visitOn(page: Page, path: string, day: string) {
  await page.clock.setFixedTime(new Date(`${day}T12:00:00Z`))
  await visitPage(page, path)
  await hydrated(page)
}

test.describe('a stage with a short and a long race', () => {
  test('is one entry on the hub with a link to each race', async ({ page }) => {
    await visitOn(page, '/events', '2027-01-05')
    await expectNoHorizontalOverflow(page)
    const onNow = page.locator('main section').filter({ has: page.getByRole('heading', { level: 2, name: 'On now' }) })
    await expect(onNow).toContainText('2 races')
    await expect(onNow.locator('ol > li')).toHaveCount(1)
    const short = onNow.getByRole('link', { name: /^Stage 1 short race/ })
    const long = onNow.getByRole('link', { name: /^Stage 1 long race/ })
    await expect(short).toContainText('PowerUps: Draft, Aero')
    await expect(long).toContainText('No PowerUps')
    await expect(long).toHaveAttribute('href', `${TOUR}/stage-1-long`)
  })

  test('leads from one race page to the other, and back', async ({ page }) => {
    await visitOn(page, `${TOUR}/stage-1-short`, '2027-01-05')
    const races = page.getByRole('navigation', { name: 'Stage 1 races' })
    await expect(races.locator('[aria-current="page"]')).toContainText('Tempus Fugit')
    await races.getByRole('link', { name: /^Stage 1 long race/ }).click()
    await page.waitForURL(`**${TOUR}/stage-1-long`)
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Stage 1 long race: Tropic Rush')
    await expect(races.locator('[aria-current="page"]')).toContainText('Tropic Rush')
    await page.goBack()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Stage 1 short race: Tempus Fugit')
  })

  test('credits ZwiftInsider for the race details', async ({ page }) => {
    await visitOn(page, `${TOUR}/stage-1-short`, '2027-01-05')
    const credit = page.getByText(/^\s*Race details from ZwiftInsider\. Signup/)
    await expect(credit.getByRole('link', { name: 'ZwiftInsider' })).toHaveAttribute('href', /zwiftinsider\.com\/tour-de-zwift-2027/)
    await expect(credit.getByRole('link', { name: 'Zwift', exact: true })).toHaveAttribute('href', /zwift\.com\/events/)
    await expect(page.getByRole('link', { name: 'Official event info' })).toHaveCount(0)
  })

  test('shows a race we can\'t rank beside the one we can, without a link', async ({ page }) => {
    await visitOn(page, TOUR, '2027-02-02')
    const stage5 = page.locator('main section ol > li').filter({ hasText: 'Stage 5' })
    await expect(stage5.getByRole('link')).toHaveCount(1)
    await expect(stage5).toContainText('Ring Leader')
    await expect(stage5).toContainText('this course isn\'t in our route data')
    await expect(page.getByRole('heading', { level: 2, name: 'Stages' })).toBeVisible()
    await expect(page.getByText('Round 1')).toHaveCount(0)
  })
})

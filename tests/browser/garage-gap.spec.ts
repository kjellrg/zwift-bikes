import { expect, test, type Page } from '@playwright/test'
import { dragThumb, expectNoHorizontalOverflow, expectTimeOnFirstScreen, isListingUrl, rerank, seedRiderProfile, visit } from './support'

/** The Garage panel beside the Recommendation, and the Rider card folded to one line. */

const ROUTE = '/routes/figure-8'
const SEGMENT = '/segments/zwift-kom'
const RACE = '/events/zrl-2026-27/round-1-week-3'
/** A scratch race that puts every rider on one frame with built-in wheels. */
const SUPPLIED_RACE = '/events/zracing-2026/december-stage-1'
const PROFILE = { weightKg: 75, heightCm: 175, powerW: 225 }

// Exact: the Garage Overlay has an "In your garage" region of its own.
const panel = (page: Page) => page.getByRole('region', { name: 'Your garage', exact: true })
const riderCard = (page: Page) => page.getByRole('complementary', { name: /^Timed for/ })
const weight = (page: Page) => page.getByRole('slider', { name: 'Rider weight in kilograms' })
/** Holds every listing request from now on; calling the returned function fails them. */
async function holdListings(page: Page) {
  let release!: () => void
  const held = new Promise<void>(resolve => void (release = resolve))
  await page.route(url => isListingUrl(url.toString()), async (route) => {
    await held
    await route.fulfill({ status: 500, json: { statusCode: 500, message: 'Failed' } })
  })
  return release
}

const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!

/** A frame at stage 3 and one wheelset, seeded on every load. */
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
      Object.assign(json.garageComparison.garage, {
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

  test('keeps the comparison it has while a rider change is pending and after it fails', async ({ page, isMobile }) => {
    await seedGarage(page)
    await visit(page, ROUTE)
    const heading = panel(page).getByRole('heading', { name: 'Best in your garage' })
    await expect(heading).toBeVisible()
    const shown = await panel(page).innerText()
    const release = await holdListings(page)
    const asked = page.waitForRequest(request => isListingUrl(request.url()))
    await dragThumb(page, weight(page), isMobile ? 40 : 60)
    await asked
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'true')
    expect(await panel(page).innerText()).toBe(shown)
    release()
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'false')
    await expect(heading).toBeVisible()
    expect(await panel(page).innerText()).toBe(shown)
  })

  test('keeps the comparison it has through a failed Garage change, and names a missing part', async ({ page }) => {
    // Seeded once: the Garage the journey edits must not be put back.
    await page.addInitScript(() => {
      if (sessionStorage.getItem('seeded')) return
      sessionStorage.setItem('seeded', 'true')
      localStorage.setItem('zwift-bikes:garage', JSON.stringify({ 3371227947: 3 }))
      localStorage.setItem('zwift-bikes:garage-wheels', JSON.stringify({ 'Roval Rapide Sprint CLX': true }))
    })
    await visit(page, ROUTE)
    await expect(panel(page).getByRole('heading', { name: 'Best in your garage' })).toBeVisible()
    const shown = await panel(page).innerText()

    const release = await holdListings(page)
    const asked = page.waitForRequest(request => isListingUrl(request.url()))
    await page.getByRole('link', { name: 'Edit garage' }).click()
    const garage = page.getByRole('dialog', { name: 'My Garage' })
    await garage.getByRole('tab', { name: 'Wheels', exact: true }).click()
    await garage.getByRole('textbox', { name: 'Search wheels' }).fill('Roval Rapide Sprint CLX')
    await garage.getByRole('switch', { name: 'Mark Roval Rapide Sprint CLX as owned' }).click()
    await page.keyboard.press('Escape')
    await asked
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'true')
    expect(await panel(page).innerText()).toBe(shown)
    release()
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'false')
    expect(await panel(page).innerText()).toBe(shown)

    await page.unrouteAll({ behavior: 'wait' })
    await rerank(page, () => page.getByRole('button', { name: 'Try again' }).click())
    await expect(panel(page)).toContainText('Missing wheels to compare.')
    await expect(panel(page)).not.toContainText(/\d:\d\d/)
    await expect(panel(page).getByRole('link', { name: 'Open your garage' })).toBeVisible()
  })

  test('keeps the panel with its Recommendation while another group loads and after it fails', async ({ page }) => {
    await seedGarage(page)
    await visit(page, RACE)
    const recommendation = page.locator('section:has(#ride-recommendation-heading)')
    const compare = panel(page).getByRole('button', { name: 'Compare the two setups' })
    await expect(compare).toBeVisible()
    // The shortcut comes and goes, so the comparison is read without it.
    const comparison = async () => (await panel(page).innerText()).replace('Compare the two setups', '').replace(/\s+/g, ' ').trim()
    const shown = { panel: await comparison(), recommendation: await recommendation.innerText() }
    const dimmed = page.locator('#ride-results .opacity-60')

    const release = await holdListings(page)
    await page.getByRole('group', { name: 'Your race group' }).getByRole('button', { name: 'C/D' }).click()
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'true')
    // The Recommendation's wrapper and the panel.
    await expect(dimmed).toHaveCount(2)
    await expect(compare).toHaveCount(0)
    expect({ panel: await comparison(), recommendation: await recommendation.innerText() }).toEqual(shown)

    release()
    await expect(page.locator('#ride-refresh-notice')).toBeVisible()
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'false')
    await expect(dimmed).toHaveCount(0)
    await expect(compare).toHaveCount(0)
    expect({ panel: await comparison(), recommendation: await recommendation.innerText() }).toEqual(shown)

    await page.unrouteAll({ behavior: 'wait' })
    await rerank(page, () => page.getByRole('button', { name: 'Try again' }).click())
    await expect(compare).toBeVisible()
    expect(await comparison()).not.toBe(shown.panel)
    expect(await recommendation.innerText()).not.toBe(shown.recommendation)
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
      const { best, garage } = json.garageComparison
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

  test('is absent where the organiser supplies the whole setup', async ({ page }) => {
    // The Assigned bike asks for the comparison with the page itself, so there
    // is no request to wait for; without an answer the panel would say so.
    await visit(page, SUPPLIED_RACE)
    await expect(page.locator('#ride-finish-time')).toBeVisible()
    await expect(panel(page)).toHaveCount(0)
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
    const effort = page.getByRole('region', { name: /^(The course|Race briefing)/ }).getByRole('combobox', { name: /effort/i })
    await expect(effort).toBeInViewport()
    await expect.poll(() => new URL(page.url()).searchParams.get('b')).toContain('3371227947:Roval Rapide Sprint CLX')
    await expect(page.getByRole('region', { name: /^(The course|Race briefing)/ })).toContainText(/B (gains|loses|is level)/, { timeout: 60_000 })
    expect(problems).toEqual([])
  })
})

test.describe('the Garage row', () => {
  const table = (page: Page) => page.getByRole('table', { name: 'Ranked setups' })
  const yours = (page: Page) => table(page).locator('tbody', { hasText: 'Yours:' })
  /** Every row on screen in order: its printed gap in seconds, and whether it is the Garage row. */
  const gaps = (page: Page) => table(page).locator('tbody').evaluateAll(bodies => bodies.map((body) => {
    const text = body.querySelectorAll('td')[2]!.innerText.trim()
    const [minutes, seconds] = text.includes(':') ? text.replace('+', '').split(':') : ['0', text.replace(/[^\d.]/g, '')]
    return { own: body.textContent!.includes('Yours:'), sec: Number(minutes) * 60 + Number(seconds) }
  }))

  test('stands by its time, without a rank, and stays one row through Show more', async ({ page }) => {
    await seedGarage(page)
    await visit(page, ROUTE)
    await expect(yours(page)).toContainText(/Yours: .+Roval Rapide Sprint CLX, stage 3.*\+\d/s)
    await expect(yours(page).getByRole('button')).toHaveCount(0)
    const scale = await table(page).locator('thead').innerText()
    await rerank(page, () => page.getByRole('button', { name: /^Show the next \d+$/ }).click())
    expect(await table(page).locator('thead').innerText()).toBe(scale)
    await expect(yours(page)).toHaveCount(1)
    await expectNoHorizontalOverflow(page)
  })

  test('moves from under the rows to between them once slower ones are loaded', async ({ page }) => {
    await seedGarage(page)
    // The Garage's setup, timed between ranks 12 and 13: slower than every row of the first page.
    let between = 0
    await page.route(url => isListingUrl(url.toString()), async (route) => {
      const url = new URL(route.request().url())
      const response = await route.fetch()
      const json = await response.json()
      if (json.garageComparison) {
        url.searchParams.set('offset', '9')
        const next = await (await page.request.get(url.toString())).json()
        between = (next.combos[2].finishTimeSec + next.combos[3].finishTimeSec) / 2
        const { garage } = json.garageComparison
        garage.setup.finishTimeSec = between
        garage.gapSec = between - json.garageComparison.best.finishTimeSec
      }
      await route.fulfill({ response, json })
    })
    await visit(page, ROUTE)
    await expect.poll(async () => (await gaps(page)).findIndex(row => row.own)).toBe(9)
    await rerank(page, () => page.getByRole('button', { name: /^Show the next \d+$/ }).click())
    await expect.poll(async () => (await gaps(page)).findIndex(row => row.own)).toBe(12)
    const sec = (await gaps(page)).map(row => row.sec)
    expect(sec).toEqual([...sec].sort((a, b) => a - b))
    // The ranks count on past it.
    await expect(table(page).locator('tbody').nth(13).locator('td').first()).toHaveText('13')
  })

  test('is hidden during a search and under "My garage only"', async ({ page }) => {
    await seedGarage(page)
    await visit(page, ROUTE)
    await expect(yours(page)).toBeVisible()
    await rerank(page, () => page.getByRole('textbox', { name: 'Search all frames and wheels' }).fill('Tarmac'))
    await expect(yours(page)).toHaveCount(0)
    await expect(page.locator('#ride-ranking')).toContainText('Gaps are measured to the fastest match.')
    await rerank(page, () => page.getByRole('button', { name: 'Clear search' }).click())
    await expect(yours(page)).toBeVisible()
    await rerank(page, () => page.getByRole('switch', { name: 'My garage only' }).click())
    await expect(yours(page)).toHaveCount(0)
    await expect(table(page)).not.toContainText('Your fastest setup')
  })

  test('marks the row the setup is already on instead', async ({ page }) => {
    await seedGarage(page)
    await page.route(url => isListingUrl(url.toString()) && url.searchParams.has('compareGarage'), async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      const { best, garage } = json.garageComparison
      Object.assign(garage, { setup: best, gapSec: 0, sameAsBest: true, split: undefined })
      await route.fulfill({ response, json })
    })
    await visit(page, ROUTE)
    await expect(table(page).locator('tbody').first()).toContainText('Your fastest setup')
    await expect(table(page).locator('tbody', { hasText: 'Your fastest setup' })).toHaveCount(1)
    await expect(yours(page)).toHaveCount(0)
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

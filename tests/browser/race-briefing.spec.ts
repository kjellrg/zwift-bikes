import { expect, test, type Locator, type Page } from '@playwright/test'
import { EVENTS_SERVER_DAY, expectNoHorizontalOverflow, isListingUrl, rerank, visit } from './support'

/** The Briefing card on route and race pages: course facts and who gets to see them. */

const ROUTE = '/routes/figure-8'
/** A points race split by course over one lap: A/B on Makuri 40, C/D on Urumaze. */
const RACE = '/events/zrl-2026-27/round-1-week-3'

const card = (page: Page) => page.getByRole('region', { name: /briefing/i })
const markers = (page: Page) => page.locator('#course-hero [data-briefing-marker]')
const rankedRows = (page: Page) => page.getByRole('table', { name: 'Ranked setups' }).locator('tbody')
const groupTile = (page: Page, name: string) => page.getByRole('group', { name: 'Your race group' }).getByRole('button', { name })

/** The finish profile's distance labels that overlap one another. */
async function labelCollisions(page: Page) {
  const labels = await card(page).locator('[data-marker-label]').all()
  const boxes = await Promise.all(labels.map(async label => ({ text: await label.innerText(), ...(await label.boundingBox())! })))
  return boxes.flatMap((a, i) => boxes.slice(i + 1)
    .filter(b => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
    .map(b => `${a.text} / ${b.text}`))
}

async function rightEdge(locator: Locator) {
  const box = (await locator.boundingBox())!
  return box.x + box.width
}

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

const summary = (page: Page) => page.getByRole('region', { name: 'Finish and scoring summary' })
const summaryLabels = (page: Page) => page.getByText(/^(Finish|Scoring):$/)

test.describe('race briefing', () => {
  // Route briefings are not shown until the rider asks for them; a test that seeds its own preferences wins.
  test.beforeEach(async ({ page }) => {
    await seedStorage(page, { preferences: { showBriefings: 'all' } })
  })

  test('briefs a route: the finish, an expandable profile and numbered key sections', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(card(page).getByRole('heading', { level: 2 })).toHaveText(/^Route briefing/)
    await expect(card(page)).toContainText(/Finish:/)
    const last = card(page).getByRole('listitem').filter({ hasText: 'Last 100 m' })
    await expect(last).toBeHidden()
    await card(page).getByText('Finish details').focus()
    await page.keyboard.press('Enter')
    await expect(last).toBeVisible()
    await card(page).getByText(/Elevation samples/).focus()
    await page.keyboard.press('Enter')
    await expect(card(page).getByRole('table', { name: /distance to go/i }).first()).toBeVisible()
    await expect(card(page).getByRole('list', { name: 'Key sections' }).getByRole('listitem').first()).toBeVisible()
    await expect(markers(page).first()).toHaveText(/^[1-3]$/)
    await expect(card(page).getByRole('button', { name: 'View scoring' })).toHaveCount(0)
    await expectNoHorizontalOverflow(page)
  })

  test('draws the finish as a labelled, unbroken elevation profile with its samples tucked away', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await card(page).getByText('Finish details').click()

    const grades = card(page).getByRole('list', { name: 'Average gradient' }).getByRole('listitem')
    await expect(grades).toHaveCount(4)
    await expect(grades.first()).toContainText(/Last 1 km\s*[+-]?[\d.]+%|Last 1 km\s*—/)

    const figure = card(page).getByRole('figure', { name: /Elevation profile/ })
    const line = figure.getByRole('img', { name: /last 5 km/i }).locator('[data-profile-line]')
    await expect(line).toHaveCount(1)
    await expect(line.locator('path[data-grade="flat"]').first()).toBeAttached()
    await expect(line.locator('path[data-grade="uphill"]').first()).toBeAttached()
    for (const text of ['Height relative to the finish', '0 m', '-50 m', 'Distance to go', 'Downhill', 'Flat', 'Uphill', 'Steep']) {
      await expect(figure.getByText(text, { exact: true }).first()).toBeVisible()
    }

    await expect(figure.locator('[data-marker-dot]')).toHaveCount(6)
    const labels = figure.locator('[data-marker-label]')
    await expect(labels).toHaveText(['5 km', '2.5 km', '1 km', '500 m', '300 m', 'Finish'])
    expect(await labelCollisions(page)).toEqual([])
    await expect(figure).not.toContainText('No elevation data')

    const table = figure.getByRole('table', { name: /distance to go/i })
    await expect(table).toBeHidden()
    await figure.getByText(/Elevation samples/).click()
    await expect(table.getByRole('columnheader', { name: 'Distance to go' })).toBeVisible()
    await expect(table.getByRole('columnheader', { name: 'Height vs finish' })).toBeVisible()
    await expect(table.getByRole('columnheader', { name: 'Gradient to next' })).toBeVisible()
    await expect(table.getByRole('cell', { name: '2,777 m', exact: true })).toBeVisible()
    await expect(table.getByRole('cell', { name: '1,131 m', exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
  })

  test('keeps the finish marker labels apart on a narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 })
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    for (const path of ['/routes/sea-to-tree', RACE]) {
      await visit(page, path)
      await card(page).getByText('Finish details').click()
      await expect(card(page).locator('[data-marker-label]').first()).toBeVisible()
      expect(await labelCollisions(page), path).toEqual([])
      await expectNoHorizontalOverflow(page)
    }
  })

  test('draws the finish gradients without near-vertical slopes at any width', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await card(page).getByText('Finish details').click()
    const plot = card(page).getByRole('figure', { name: /Elevation profile/ }).getByRole('img')
    await expect(plot).toBeVisible()

    for (const width of [360, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      /** The steepest segment as displayed, after the SVG is stretched to its box. */
      const steepest = await plot.evaluate((svg: SVGSVGElement) => Math.max(...[...svg.querySelectorAll<SVGPathElement>('[data-grade]')].map((path) => {
        const matrix = path.getScreenCTM()!
        const from = path.getPointAtLength(0).matrixTransform(matrix)
        const to = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix)
        return Math.atan2(Math.abs(to.y - from.y), Math.abs(to.x - from.x)) * 180 / Math.PI
      })))
      expect(steepest, `${width}px`).toBeLessThanOrEqual(50)
    }
  })

  test('leaves the finish trace uncovered by marker dots on a narrow screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await card(page).getByText('Finish details').click()
    await expect(card(page).locator('[data-marker-label]').first()).toBeVisible()
    const dots = card(page).locator('[data-marker-dot]')
    await expect(dots.filter({ visible: true })).toHaveCount(0)

    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(dots.filter({ visible: true })).toHaveCount(6)
  })

  test('says where a partial finish trace has no data', async ({ page }) => {
    await visit(page, '/routes/twilight-crit')
    await card(page).getByText('Finish details').click()
    await expect(card(page).getByRole('figure', { name: /Elevation profile/ })).toContainText('No elevation data from 5 km to 3.9 km to go.')
    await expectNoHorizontalOverflow(page)
  })

  test('briefs a race for the selected group and links to its scoring list', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await expect(card(page).getByRole('heading', { level: 2 })).toHaveText('Race briefing · Group A/B · 1 lap')

    await rerank(page, () => groupTile(page, 'C/D').click())
    await expect(card(page).getByRole('heading', { level: 2 })).toHaveText('Race briefing · Group C/D · 1 lap')

    await card(page).getByRole('button', { name: 'View scoring' }).click()
    await expect(page.getByRole('tab', { name: 'Scoring' })).toHaveAttribute('aria-selected', 'true')
  })

  test('sums up the selected group\'s finish and scoring locations under the course', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await expect(summaryLabels(page)).toHaveCount(3)
    const scoring = summary(page).getByRole('paragraph').filter({ hasText: 'Scoring:' })
    await expect(scoring).toBeVisible()
    await expect(scoring).toContainText('Village FWD Sprint')
    await expect(scoring).toContainText('Castle Park FWD Sprint at 18.0 km')

    await rerank(page, () => groupTile(page, 'C/D').click())
    await expect(scoring).toContainText('Tower FWD Sprint at 7.8 km')
    await expect(scoring).not.toContainText('Village FWD Sprint')

    await summary(page).getByRole('button', { name: 'Full scoring details' }).click()
    await expect(page.getByRole('tab', { name: 'Scoring' })).toHaveAttribute('aria-selected', 'true')
    await expectNoHorizontalOverflow(page)
  })

  test('pairs each pass of a repeated Key section with its own efforts and shortcut', async ({ page }) => {
    await visit(page, '/routes/yorkshire-double-loop')
    const section = card(page).getByRole('list', { name: 'Key sections' }).getByRole('listitem').filter({ hasText: 'Key section 1.' })
    const passes = section.getByRole('listitem')
    await expect(passes).toHaveCount(2)
    await expect(passes.first()).toContainText('Climb · 500 m at +3.5% · straight into Yorkshire KOM Rev.')
    await expect(passes.last()).toContainText('Yorkshire KOM Rev. · 1.2 km at +3.8%, ramp +6.6% over 200 m')
    await expect(passes.last()).not.toContainText('straight into')
    for (const pass of await passes.all()) {
      await expect(pass).toContainText(/Ends (.+ to go|at the line)/)
      const shortcut = pass.getByRole('button', { name: /^Compare setups on Key section 1, / })
      await expect(shortcut).toBeVisible()
      await expect(shortcut).toHaveAttribute('title', /^Compare setups on Key section 1, [\d.]+–[\d.]+ km$/)
    }
    await expectNoHorizontalOverflow(page)
  })

  test('sets the finish and the Key sections side by side only on a wide screen', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    const headline = card(page).getByRole('paragraph').filter({ hasText: /^Finish:/ })
    const finishAction = card(page).getByRole('button', { name: 'Compare final 300 m' })
    const details = card(page).getByText('Finish details')
    const sections = card(page).getByRole('list', { name: 'Key sections' })
    const scoring = card(page).getByRole('button', { name: 'View scoring' })
    const box = async (locator: Locator) => (await locator.boundingBox())!

    await page.setViewportSize({ width: 1440, height: 900 })
    expect((await box(sections)).x).toBeGreaterThan(await rightEdge(finishAction))
    expect((await box(sections)).y).toBeLessThan((await box(details)).y)
    expect((await box(scoring)).x).toBeCloseTo((await box(details)).x, 0)
    // Under the details, whatever the height of the list beside it.
    expect((await box(scoring)).y - ((await box(details)).y + (await box(details)).height)).toBeLessThan(8)

    await page.setViewportSize({ width: 390, height: 844 })
    expect((await box(sections)).y).toBeGreaterThanOrEqual((await box(details)).y + (await box(details)).height)
    expect((await box(scoring)).y).toBeGreaterThanOrEqual((await box(sections)).y + (await box(sections)).height)
    for (const button of [...await card(page).getByRole('button', { name: /^Compare/ }).all(), scoring]) {
      expect((await box(button)).height).toBeGreaterThanOrEqual(44)
    }
    // Wrapped under the finish headline, the action stays at the column's trailing edge.
    expect((await box(finishAction)).y).toBeGreaterThanOrEqual((await box(headline)).y + (await box(headline)).height)
    expect(await rightEdge(finishAction)).toBeCloseTo(await rightEdge(sections), 0)
    await expectNoHorizontalOverflow(page)
  })

  test('asks for no Garage comparison over an empty Garage', async ({ page }) => {
    const requests = listingRequests(page)
    await visit(page, ROUTE)
    await expect(card(page)).toBeVisible()
    // A change of rider shows that requests are being made at all.
    await rerank(page, async () => {
      await page.getByRole('button', { name: /^Category: / }).click()
      await page.getByRole('menuitemcheckbox', { name: 'All categories' }).click()
    })
    expect(requests.length).toBeGreaterThan(0)
    expect(requests.filter(url => url.searchParams.has('compareGarage'))).toEqual([])
  })

  test('does not let a shared link change whether briefings show', async ({ page }) => {
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('zwift-bikes:preferences') ?? '{}').showBriefings)
    await visit(page, `${ROUTE}?showBriefings=off&briefings=off&briefing=false&laps=2`)
    await expect(card(page)).toBeVisible()
    expect(await stored()).not.toBe('off')

    await seedStorage(page, { preferences: { showBriefings: 'off' } })
    await visit(page, `${ROUTE}?showBriefings=all&briefings=all&briefing=true&laps=2`)
    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)
    expect(await stored()).toBe('off')
  })

  test('shows no Briefing when briefings are off', async ({ page }) => {
    await seedStorage(page, { preferences: { showBriefings: 'off' } })
    await visit(page, ROUTE)
    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)

    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await expect(rankedRows(page).first()).toBeVisible()
    await expect(card(page)).toHaveCount(0)
    await expect(summaryLabels(page)).toHaveCount(0)
    await expect(summary(page)).toHaveCount(0)
  })

  test('briefs races only when asked to', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await seedStorage(page, { preferences: { showBriefings: 'races' } })
    await visit(page, ROUTE)
    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)

    await visit(page, RACE)
    await expect(card(page)).toBeVisible()
  })

  test('keeps the expanded ranking when briefings are switched off', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(card(page)).toBeVisible()
    const before = await rankedRows(page).count()
    await page.getByRole('button', { name: /^Show the next \d+$/ }).click()
    await expect.poll(() => rankedRows(page).count()).toBeGreaterThan(before)
    const expanded = await rankedRows(page).count()

    await page.getByRole('link', { name: 'Set your profile' }).click()
    const overlay = page.getByRole('dialog', { name: 'My Profile' })
    await overlay.getByRole('button', { name: 'Show briefings', exact: true }).click()
    await page.getByRole('option', { name: 'Off' }).click()
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(overlay).toHaveCount(0)

    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)
    await expect(rankedRows(page)).toHaveCount(expanded)
  })
})

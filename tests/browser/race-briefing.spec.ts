import { expect, test, type Locator, type Page } from '@playwright/test'
import { EVENTS_SERVER_DAY, expectNoHorizontalOverflow, isListingUrl, rerank, visit } from './support'

/** The course section of a ranking page: its marked-up profile, Key sections and Briefing, and who sees what. */

const ROUTE = '/routes/figure-8'
/** A points race split by course over one lap: A/B on Makuri 40, C/D on Urumaze. */
const RACE = '/events/zrl-2026-27/round-1-week-3'

const card = (page: Page) => page.getByRole('region', { name: /^(The course|Race briefing)/ })
const heading = (page: Page) => card(page).getByRole('heading', { level: 2 })
const markers = (page: Page) => page.locator('#course-hero [data-section-marker]')
const labels = (page: Page) => page.locator('#course-hero [data-course-label]').filter({ visible: true })
const keySections = (page: Page) => card(page).getByRole('list', { name: 'Key sections', exact: true }).getByRole('listitem')
const compareButtons = (page: Page) => card(page).getByRole('button', { name: /^Compare setups on / })
const toggle = (page: Page) => card(page).getByRole('button', { name: 'Compare setups', exact: true })
const finishDetails = (page: Page) => card(page).getByText('Finish details')
const scoringLine = (page: Page) => card(page).getByRole('paragraph').filter({ hasText: /^\s*Scoring:/ })
/** Courses whose labels crowd each other: two at the finish, a repeat, three late ones and four laps. */
const HARD = ['/routes/tire-bouchon', '/routes/yorkshire-double-loop', '/routes/tropic-rush', '/events/zracing-2026/november-stage-2']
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

/** The pairs of drawn boxes that overlap, and any box outside the hero. */
async function misplaced(page: Page, boxes: Locator) {
  const hero = (await page.locator('#course-hero').boundingBox())!
  const drawn = await Promise.all((await boxes.all()).map(async box => ({ text: await box.innerText(), ...(await box.boundingBox())! })))
  return [
    ...drawn.filter(a => a.x < hero.x - 1 || a.x + a.width > hero.x + hero.width + 1).map(a => `outside: ${a.text}`),
    ...drawn.flatMap((a, i) => drawn.slice(i + 1)
      .filter(b => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height)
      .map(b => `${a.text} / ${b.text}`))
  ]
}

test.describe('race briefing', () => {
  // Route briefings are not shown until the rider asks for them; a test that seeds its own preferences wins.
  test.beforeEach(async ({ page }) => {
    await seedStorage(page, { preferences: { showBriefings: 'all' } })
  })

  test('marks up a route: the facts, an expandable finish and the Key sections on the profile', async ({ page, isMobile }) => {
    await visit(page, ROUTE)
    await expect(heading(page)).toHaveText('The course')
    await expect(card(page).getByRole('list', { name: 'Ride facts' })).toContainText(/of climbing/)
    const last = card(page).getByRole('listitem').filter({ hasText: 'Last 100 m' })
    await expect(last).toBeHidden()
    await finishDetails(page).focus()
    await page.keyboard.press('Enter')
    await expect(last).toBeVisible()
    await card(page).getByText(/Elevation samples/).focus()
    await page.keyboard.press('Enter')
    await expect(card(page).getByRole('table', { name: /distance to go/i }).first()).toBeVisible()
    await expect(keySections(page).first()).toBeAttached()
    // Numbers on a phone, which the rows repeat; labels from there up.
    if (isMobile) {
      await expect(markers(page).first()).toHaveText(/^[1-3]$/)
      await expect(labels(page)).toHaveCount(0)
    } else {
      await expect(markers(page).filter({ visible: true })).toHaveCount(0)
      await expect(labels(page).first()).toBeVisible()
    }
    await expect(card(page).getByRole('button', { name: /scoring/i })).toHaveCount(0)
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
    await expect(line.locator('path[data-grade^="grade-"]').first()).toBeAttached()
    for (const text of ['Height relative to the finish', '0 m', '-50 m', 'Distance to go', 'Downhill', 'Flat', '2–4%', '4–6%', '6–8%', '8%+']) {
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

  test('briefs a race for the selected group, with one link to its scoring list', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await expect(heading(page)).toHaveText('Race briefing · Group A/B')
    await expect(card(page).getByRole('heading', { level: 3, name: 'How this race tends to play out' })).toBeVisible()
    await expect(card(page).getByText(/^PowerUps:/)).toBeVisible()
    await expect(scoringLine(page)).toContainText('Village FWD Sprint')
    await expect(scoringLine(page)).toContainText('Castle Park FWD Sprint at 18.0 km')

    await rerank(page, () => groupTile(page, 'C/D').click())
    await expect(heading(page)).toHaveText('Race briefing · Group C/D')
    await expect(scoringLine(page)).toContainText('Tower FWD Sprint at 7.8 km')
    await expect(scoringLine(page)).not.toContainText('Village FWD Sprint')

    await expect(card(page).getByRole('button', { name: /scoring/i })).toHaveCount(1)
    await card(page).getByRole('button', { name: 'Full scoring details' }).click()
    await expect(page.getByRole('tab', { name: 'Scoring' })).toHaveAttribute('aria-selected', 'true')
    await expectNoHorizontalOverflow(page)
  })

  test('pairs each pass of a repeated Key section with its own efforts and shortcut', async ({ page }) => {
    await visit(page, '/routes/yorkshire-double-loop')
    const passes = keySections(page).filter({ hasText: 'Key section 1.' })
    await expect(passes).toHaveCount(2)
    await expect(passes.first()).toContainText('Climb · 500 m at +3.5% · straight into Yorkshire KOM Rev.')
    await expect(passes.last()).toContainText('1.2 km at +3.8%, 200 m at +6.6%')
    await expect(passes.last()).not.toContainText('straight into')
    for (const pass of await passes.all()) {
      await expect(pass).toContainText(/Ends (.+ to go|at the line)/)
      const shortcut = pass.getByRole('button', { name: /^Compare setups on (Climb \+3\.5% and )?Yorkshire KOM Rev\. \+3\.8%, .+(to go|at the line)/ })
      await expect(shortcut).toBeVisible()
    }
    const names = await compareButtons(page).evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')))
    expect(new Set(names).size).toBe(names.length)
    await expectNoHorizontalOverflow(page)
  })

  test('shows rows on a phone and chips under the profile from a tablet up', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    const finish = card(page).getByRole('button', { name: /^Compare setups on Final 300 m/ })

    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(card(page).getByText('Compare setups on', { exact: true })).toBeVisible()
    await expect(finish).toHaveText(/Final 300 m [+-]?[\d.]+%/, { useInnerText: true })
    const plot = (await page.locator('#course-hero').boundingBox())!
    const chips = await Promise.all((await compareButtons(page).all()).map(async button => (await button.boundingBox())!))
    expect(Math.min(...chips.map(chip => chip.y))).toBeGreaterThan(plot.y + plot.height)
    expect(new Set(chips.map(chip => Math.round(chip.y))).size).toBe(1)
    for (const chip of chips) expect(chip.height).toBeGreaterThanOrEqual(44)

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(card(page).getByText('Compare setups on', { exact: true })).toBeHidden()
    await expect(finish).toHaveText('Compare', { useInnerText: true })
    const rows = await Promise.all((await compareButtons(page).all()).map(async button => (await button.boundingBox())!))
    for (const [index, row] of rows.entries()) {
      expect(row.height).toBeGreaterThanOrEqual(44)
      expect(row.width).toBeGreaterThanOrEqual(44)
      if (index) expect(row.y).toBeGreaterThan(rows[index - 1]!.y)
    }
    await expectNoHorizontalOverflow(page)
  })

  test('keeps the labels and names over the profile apart and on it at every width', async ({ page, isMobile }) => {
    test.skip(isMobile, 'a phone draws none')
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    for (const path of HARD) {
      await visit(page, path)
      for (const width of [768, 1024, 1180, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await expect(labels(page).first()).toBeVisible()
        expect(await misplaced(page, labels(page)), `${path} ${width}`).toEqual([])
        expect(await misplaced(page, page.locator('#course-hero [data-course-name]').filter({ visible: true })), `${path} ${width}`).toEqual([])
        await expectNoHorizontalOverflow(page)
      }
    }
  })

  test('shows one layer of labels and one of names at any width, and neither on a phone', async ({ page, isMobile }) => {
    test.skip(isMobile, 'the desktop project sets every width itself')
    await visit(page, '/routes/tropic-rush')
    const layers = (selector: string) => page.locator(`#course-hero [${selector}]`).filter({ visible: true })
    for (const width of [390, 768, 1023, 1024, 1160, 1179, 1180, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(layers('data-course-labels'), `labels at ${width}`).toHaveCount(width < 768 ? 0 : 1)
      await expect(layers('data-course-names'), `names at ${width}`).toHaveCount(width < 768 ? 0 : 1)
    }
  })

  test('tells a screen reader what the profile says where the list is out of sight', async ({ page }) => {
    await seedStorage(page, { preferences: { showBriefings: 'off' } })
    await page.setViewportSize({ width: 1440, height: 900 })
    await visit(page, '/routes/tropic-rush')
    await expect(keySections(page)).toHaveCount(4)
    await expect(keySections(page).filter({ hasText: 'Key section 3.' })).toContainText(/Rooftop KOM.*990 m at \+3\.3%.*Ends 5\.1 km to go/s)
    await expect(keySections(page).last()).toContainText(/Finish/)
    await expect(card(page).getByRole('img', { name: /^Elevation profile of Tropic Rush/ })).toBeVisible()
  })

  test('asks for no Garage comparison over an empty Garage', async ({ page }) => {
    const requests = listingRequests(page)
    await visit(page, ROUTE)
    await expect(toggle(page)).toBeVisible()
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
    await expect(toggle(page)).toBeVisible()
    expect(await stored()).not.toBe('off')

    await seedStorage(page, { preferences: { showBriefings: 'off' } })
    await visit(page, `${ROUTE}?showBriefings=all&briefings=all&briefing=true&laps=2`)
    await expect(rankedRows(page).first()).toBeVisible()
    await expect(toggle(page)).toHaveCount(0)
    await expect(compareButtons(page)).toHaveCount(0)
    expect(await stored()).toBe('off')
  })

  test('keeps the marks and takes the Briefing away when briefings are off', async ({ page, isMobile, request }) => {
    await seedStorage(page, { preferences: { showBriefings: 'off' } })
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    for (const path of [ROUTE, RACE]) {
      await visit(page, path)
      await expect(rankedRows(page).first()).toBeVisible()
      await expect(isMobile ? markers(page).first() : labels(page).first()).toBeVisible()
      await expect(keySections(page).first()).toBeAttached()
      await expect(compareButtons(page)).toHaveCount(0)
      await expect(toggle(page)).toHaveCount(0)
      await expect(finishDetails(page)).toHaveCount(0)
    }
    // Ride-only, so in the HTML as served.
    const html = await (await request.get(ROUTE)).text()
    expect(html).toContain('data-course-label')
    expect(html).toContain('Key section 1.')
  })

  test('briefs races only when asked to', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await seedStorage(page, { preferences: { showBriefings: 'races' } })
    await visit(page, ROUTE)
    await expect(rankedRows(page).first()).toBeVisible()
    await expect(toggle(page)).toHaveCount(0)
    await expect(compareButtons(page)).toHaveCount(0)

    await visit(page, RACE)
    await expect(toggle(page)).toBeVisible()
  })

  test('keeps the expanded ranking when briefings are switched off', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(toggle(page)).toBeVisible()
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

    await expect(toggle(page)).toHaveCount(0)
    await expect(compareButtons(page)).toHaveCount(0)
    await expect(rankedRows(page)).toHaveCount(expanded)
  })
})

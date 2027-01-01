import { expect, test, type Locator, type Page } from '@playwright/test'
import { dragThumb, EVENTS_SERVER_DAY, expectNoHorizontalOverflow, isListingResponse, isListingUrl, rerank, seedRiderProfile, visit } from './support'

/** The Briefing card on route and race pages: course facts, the Garage comparison and who gets to see either. */

const ROUTE = '/routes/figure-8'
/** A points race split by course over one lap: A/B on Makuri 40, C/D on Urumaze. */
const RACE = '/events/zrl-2026-27/round-1-week-3'
/** A scratch race that puts every rider on one frame with built-in wheels. */
const SUPPLIED_RACE = '/events/zracing-2026/december-stage-1'

const card = (page: Page) => page.getByRole('region', { name: /briefing/i })
const markers = (page: Page) => page.locator('#course-hero [data-briefing-marker]')
const bestSide = (page: Page) => card(page).getByRole('group', { name: /^Best (within filters|overall)$/ })
const bestHeading = (page: Page) => bestSide(page).getByRole('heading', { name: 'Best within filters', exact: true })
const garageSide = (page: Page) => card(page).getByRole('group', { name: 'Your Garage', exact: true })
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

/** Opens ROUTE and returns the best setup the API answered with. */
async function visitForBest(page: Page) {
  const listing = page.waitForResponse(response => isListingResponse(response) && response.url().includes('compareGarage=true'))
  await visit(page, ROUTE)
  const { briefingComparison } = await (await listing).json() as {
    briefingComparison: { best: { frameId: number, frameName: string, wheelsetName?: string, upgradeStage?: number } | null }
  }
  return briefingComparison.best!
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

/** Everything the comparison says: both setups and the Applied context they were timed for. */
const comparisonLines = async (page: Page) => (await card(page).getByRole('group', { name: 'Equipment comparison' }).innerText()).split('\n')
const summary = (page: Page) => page.getByRole('region', { name: 'Finish and scoring summary' })
const summaryLabels = (page: Page) => page.getByText(/^(Finish|Scoring):$/)

const UPDATING = 'Updating the equipment comparison…'
const UPDATE_FAILED = 'Couldn\'t update the equipment comparison. Showing the previous one.'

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
    await expect(bestHeading(page)).toBeVisible()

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

  test('lays the cues and the verdict side by side only on a wide screen', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    const cues = card(page).getByRole('heading', { name: 'Course cues' })
    const equipment = card(page).getByRole('heading', { name: 'Equipment verdict' })

    await page.setViewportSize({ width: 1440, height: 900 })
    expect((await equipment.boundingBox())!.y).toBeCloseTo((await cues.boundingBox())!.y, 0)

    await page.setViewportSize({ width: 390, height: 844 })
    expect((await equipment.boundingBox())!.y).toBeGreaterThan((await cues.boundingBox())!.y + 100)
    for (const button of await card(page).getByRole('button', { name: /^Compare/ }).all()) {
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    // Wrapped under the finish headline, the action stays at the column's trailing edge.
    const finishAction = card(page).getByRole('button', { name: 'Compare final 300 m' })
    const headline = (await card(page).getByRole('paragraph').filter({ hasText: /^Finish:/ }).boundingBox())!
    expect((await finishAction.boundingBox())!.y).toBeGreaterThanOrEqual(headline.y + headline.height)
    expect(await rightEdge(finishAction)).toBeCloseTo(await rightEdge(cues), 0)
    await expectNoHorizontalOverflow(page)
  })

  test('states the best setup, the Applied rider and an empty Garage', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(card(page).getByText('Best setup vs. your Garage')).toBeVisible()
    await expect(bestHeading(page)).toBeVisible()
    await expect(bestSide(page)).toContainText(/\d+:\d\d/)
    await expect(garageSide(page).getByRole('heading', { name: 'Your Garage' })).toBeVisible()
    await expect(garageSide(page).getByText('Empty. Add equipment to compare.')).toBeVisible()
    await expect(garageSide(page)).not.toContainText(/\d+:\d\d|vs\. best|Same as best/)
    await expect(card(page)).toContainText('75 kg · 225 W · Solo · Default rider')
    await expectNoHorizontalOverflow(page)

    const restriction = card(page).getByRole('listitem').filter({ hasText: 'Verified only' })
    await expect(restriction).toBeHidden()
    await card(page).getByText('Ranking assumptions').click()
    await expect(restriction).toBeVisible()
    for (const text of ['Standard (Road) bikes', 'Halo bikes hidden']) await expect(card(page)).toContainText(text)
  })

  test('says the best setup is timed at stage 5 under "My garage only"', async ({ page }) => {
    await seedStorage(page, { 'garage': { 3371227947: 3 }, 'garage-wheels': { 'Roval Rapide Sprint CLX': true }, 'preferences': { myBikesOnly: true } })
    await visit(page, RACE)
    await card(page).getByText('Ranking assumptions').click()
    await expect(card(page).getByRole('listitem').filter({ hasText: 'Best setup timed at stage 5' })).toBeVisible()
  })

  test('compares the Garage against the best, and names a missing part', async ({ page }) => {
    await seedStorage(page, { 'garage': { 3371227947: 3 }, 'garage-wheels': { 'Roval Rapide Sprint CLX': true } })
    await seedRiderProfile(page, { weightKg: 80, heightCm: 180, powerW: 260 })
    await visit(page, ROUTE)
    await expect(garageSide(page).getByText(/\(stage 3\) \+ .+/)).toBeVisible()
    await expect(garageSide(page).getByText(/^(\+[\d.:]+( s)? vs\. best|Within 1 s of best)$/)).toBeVisible()
    const bestTime = bestSide(page).getByText(/^[\d:]+$/)
    const garageTime = garageSide(page).getByText(/^[\d:]+$/)
    await expect(bestTime).toBeVisible()
    await expect(garageTime).toBeVisible()
    expect(await rightEdge(garageTime)).toBeCloseTo(await rightEdge(bestTime), 0)
    await expectNoHorizontalOverflow(page)
    await expect(card(page)).toContainText('80 kg · 260 W')
    await expect(card(page)).toContainText('Your rider')

    await page.addInitScript(() => localStorage.removeItem('zwift-bikes:garage-wheels'))
    await visit(page, ROUTE)
    await expect(garageSide(page)).toContainText('Missing wheels to compare.')
    await expect(garageSide(page)).not.toContainText(/\d+:\d\d/)
  })

  test('shows a Garage setup that is the best only once', async ({ page }) => {
    const best = await visitForBest(page)
    await seedStorage(page, { 'garage': { [best.frameId]: best.upgradeStage }, 'garage-wheels': { [best.wheelsetName!]: true } })
    await visit(page, ROUTE)
    await expect(garageSide(page).getByText('Same as best', { exact: true })).toBeVisible()
    await expect(garageSide(page)).toContainText('Already in your Garage.')
    await expect(garageSide(page)).not.toContainText(/\d+:\d\d/)
    await expect(bestSide(page)).toContainText(`${best.frameName} (stage ${best.upgradeStage}) + ${best.wheelsetName}`)
  })

  test('credits a setup the organiser supplies whole to nobody else', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, SUPPLIED_RACE)
    await expect(bestSide(page)).toContainText('Cannondale R4000 Roller Blade (stage 5) (supplied by the organiser)')
    await expect(bestSide(page)).toContainText(/\d+:\d\d/)
    await expect(garageSide(page)).toContainText('Supplied by the organiser.')
    await expect(garageSide(page).getByText('Same as best', { exact: true })).toBeVisible()
    await expect(garageSide(page)).not.toContainText(/\d+:\d\d|Already in your Garage|Your wheels/)
  })

  test('tells the organiser\'s frame apart from the rider\'s own wheels on it', async ({ page }) => {
    const best = await visitForBest(page)
    // Every race's Assigned bike has built-in wheels, so the real API is asked as if one assigned this frame.
    await page.route(url => isListingUrl(url.toString()) && url.searchParams.has('compareGarage'), (route) => {
      const url = new URL(route.request().url())
      url.searchParams.set('frameId', String(best.frameId))
      return route.continue({ url: url.toString() })
    })
    await seedStorage(page, { 'garage-wheels': { 'Zwift 32mm Carbon': true } })
    await visit(page, ROUTE)
    await expect(garageSide(page)).toContainText(`${best.frameName} (stage ${best.upgradeStage}) (frame supplied by the organiser) + Zwift 32mm Carbon`)
    await expect(garageSide(page).getByText(/^\+[\d.:]+( s)? vs\. best$/)).toBeVisible()
    await expect(garageSide(page).getByText(/^[\d:]+$/)).toBeVisible()

    await seedStorage(page, { 'garage-wheels': { [best.wheelsetName!]: true } })
    await visit(page, ROUTE)
    await expect(garageSide(page)).toContainText('Your wheels on the organiser\'s frame.')
    await expect(garageSide(page).getByText('Same as best', { exact: true })).toBeVisible()
    await expect(garageSide(page)).not.toContainText(/\d+:\d\d|Already in your Garage/)
  })

  test('withholds the other group\'s comparison while it loads and after it fails', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await expect(bestHeading(page)).toBeVisible()

    let release!: () => void
    const held = new Promise<void>(resolve => void (release = resolve))
    await page.route(url => isListingUrl(url.toString()), async (route) => {
      await held
      await route.fulfill({ status: 500, json: { statusCode: 500, message: 'Failed' } })
    })
    await groupTile(page, 'C/D').click()
    await expect(card(page).getByRole('heading', { level: 2 })).toContainText('C/D')
    await expect(card(page).getByRole('status')).toHaveText('Comparing setups…')
    await expect(bestSide(page)).toHaveCount(0)

    release()
    await expect(card(page).getByRole('status')).toHaveText('Couldn\'t load the equipment comparison.')
    await expect(card(page)).not.toContainText('Add equipment to compare')
    await expect(card(page)).toContainText('Finish:')

    await page.unrouteAll({ behavior: 'wait' })
    await rerank(page, () => card(page).getByRole('button', { name: 'Retry comparison' }).click())
    await expect(bestHeading(page)).toBeVisible()
  })

  test('keeps the previous comparison and its Applied rider through a failed rider refresh', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(card(page)).toContainText('Standard (Road) bikes')

    await page.route(url => isListingUrl(url.toString()), route => route.fulfill({ status: 500, json: { statusCode: 500, message: 'Failed' } }))
    await page.getByRole('button', { name: /^Category: / }).click()
    await page.getByRole('menuitemcheckbox', { name: 'All categories' }).click()

    await expect(card(page).getByRole('status')).toHaveText('Couldn\'t update the equipment comparison. Showing the previous one.')
    await expect(bestHeading(page)).toBeVisible()
    await expect(card(page)).toContainText('Standard (Road) bikes')
  })

  test('withholds the other lap count\'s comparison while it loads and after it fails', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(bestHeading(page)).toBeVisible()

    const release = await holdListings(page)
    await page.getByRole('button', { name: 'Laps', exact: true }).click()
    await page.getByRole('option', { name: '2 laps' }).click()
    await expect(card(page).getByRole('heading', { level: 2 })).toHaveText('Route briefing · 2 laps')
    await expect(card(page).getByRole('status')).toHaveText('Comparing setups…')
    await expect(bestSide(page)).toHaveCount(0)

    release()
    await expect(card(page).getByRole('status')).toHaveText('Couldn\'t load the equipment comparison.')
    await expect(bestSide(page)).toHaveCount(0)
    await expect(card(page)).toContainText('Finish:')

    await page.unrouteAll({ behavior: 'wait' })
    await rerank(page, () => card(page).getByRole('button', { name: 'Retry comparison' }).click())
    await expect(bestHeading(page)).toBeVisible()
  })

  test('keeps the Applied weight and power while a change is pending and after it fails', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(card(page)).toContainText('75 kg · 225 W')
    const before = await comparisonLines(page)

    for (const name of ['Rider weight in kilograms', 'Rider power in watts']) {
      const release = await holdListings(page)
      await dragThumb(page, page.getByRole('slider', { name }), 40)
      await expect(card(page).getByRole('status')).toHaveText(UPDATING)
      expect(await comparisonLines(page)).toEqual(before)
      release()
      await expect(card(page).getByRole('status')).toHaveText(UPDATE_FAILED)
      expect(await comparisonLines(page)).toEqual(before)
      await page.unrouteAll({ behavior: 'wait' })
    }

    const { query } = await rerank(page, () => card(page).getByRole('button', { name: 'Retry comparison' }).click())
    expect(Number(query.get('weightKg'))).toBeGreaterThan(75)
    expect(Number(query.get('powerW'))).toBeGreaterThan(225)
    await expect(card(page)).toContainText(`${query.get('weightKg')} kg · ${query.get('powerW')} W`)
  })

  test('keeps the previous Garage comparison through Garage changes that are pending or failed', async ({ page }) => {
    // Seeded once: the Garage the journey edits must not be put back.
    await seedStorage(page, { 'garage': { 3371227947: 3 }, 'garage-wheels': { 'Roval Rapide Sprint CLX': true } })
    await visit(page, ROUTE)
    await expect(garageSide(page)).toContainText('vs. best')
    const before = await comparisonLines(page)
    const garage = page.getByRole('dialog', { name: 'My Garage' })

    let release = await holdListings(page)
    await page.getByRole('link', { name: 'Edit garage' }).click()
    await garage.getByRole('tab', { name: 'Wheels', exact: true }).click()
    await garage.getByRole('textbox', { name: 'Search wheels' }).fill('Roval Rapide Sprint CLX')
    await garage.getByRole('switch', { name: 'Mark Roval Rapide Sprint CLX as owned' }).click()
    await page.keyboard.press('Escape')
    await expect(card(page).getByRole('status')).toHaveText(UPDATING)
    expect(await comparisonLines(page)).toEqual(before)
    release()
    await expect(card(page).getByRole('status')).toHaveText(UPDATE_FAILED)
    expect(await comparisonLines(page)).toEqual(before)

    // A further change on top of the failed one.
    await page.unrouteAll({ behavior: 'wait' })
    release = await holdListings(page)
    await page.getByRole('link', { name: 'Edit garage' }).click()
    await garage.getByRole('tab', { name: 'Bikes', exact: true }).click()
    await garage.getByRole('region', { name: 'In your garage' }).getByRole('button', { name: /^Upgrade stage for / }).click()
    await page.getByRole('option', { name: 'Stage 1', exact: true }).click()
    await garage.getByRole('button', { name: 'Close' }).click()
    await expect(garage).toHaveCount(0)
    await expect(card(page).getByRole('status')).toHaveText(UPDATING)
    expect(await comparisonLines(page)).toEqual(before)
    release()
    await expect(card(page).getByRole('status')).toHaveText(UPDATE_FAILED)
    expect(await comparisonLines(page)).toEqual(before)

    await page.unrouteAll({ behavior: 'wait' })
    const { query } = await rerank(page, () => card(page).getByRole('button', { name: 'Retry comparison' }).click())
    expect(JSON.parse(query.get('owned') ?? '{}')).toEqual({ 3371227947: 1 })
    await expect(card(page)).toContainText('Missing wheels to compare.')
  })

  test('ignores a comparison superseded by a later rider change', async ({ page }) => {
    await visit(page, ROUTE)
    await expect(bestHeading(page)).toBeVisible()

    let release!: () => void
    const held = new Promise<void>(resolve => void (release = resolve))
    let supersededWeight: string | null = null
    await page.route(url => isListingUrl(url.toString()), async (route) => {
      const weightKg = new URL(route.request().url()).searchParams.get('weightKg')
      // Only the first weight asked for is held; the later one goes straight through.
      supersededWeight ??= weightKg
      if (weightKg !== supersededWeight) return route.continue()
      const response = await route.fetch()
      const json = await response.json()
      json.briefingComparison.best.frameName = 'Superseded frame'
      await held
      await route.fulfill({ response, json })
    })
    const weight = page.getByRole('slider', { name: 'Rider weight in kilograms' })
    const first = page.waitForRequest(request => isListingUrl(request.url()))
    await dragThumb(page, weight, 40)
    await first
    const { query } = await rerank(page, () => dragThumb(page, weight, 40))
    expect(query.get('weightKg')).not.toBe(supersededWeight)
    await expect(card(page)).toContainText(`${query.get('weightKg')} kg`)
    const latest = await comparisonLines(page)

    const late = page.waitForResponse(response => isListingResponse(response) && new URL(response.url()).searchParams.get('weightKg') === supersededWeight)
    release()
    await (await late).finished()
    // Two frames, for the page to have done whatever it was going to with it.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    expect(await comparisonLines(page)).toEqual(latest)
    await expect(card(page)).not.toContainText('Superseded frame')
    await expect(card(page).getByRole('status')).toHaveText('')
  })

  test('reports a negative gap as inconsistent and keeps the baseline', async ({ page }) => {
    await page.route(url => isListingUrl(url.toString()) && url.searchParams.has('compareGarage'), async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      const { best } = json.briefingComparison
      json.briefingComparison.garage = {
        status: 'available',
        setup: { ...best, frameName: 'Faster Garage frame', finishTimeSec: best.finishTimeSec - 3 },
        gapSec: -3,
        sameAsBest: false
      }
      await route.fulfill({ response, json })
    })
    await visit(page, ROUTE)
    await expect(garageSide(page)).toContainText('Comparison is inconsistent')
    await expect(garageSide(page)).not.toContainText(/\d+:\d\d|vs\. best/)
    await expect(bestSide(page)).toContainText(/\d+:\d\d/)
  })

  test('does not let a shared link change whether briefings show', async ({ page }) => {
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('zwift-bikes:preferences') ?? '{}').showBriefings)
    await visit(page, `${ROUTE}?showBriefings=off&briefings=off&briefing=false&laps=2`)
    await expect(bestHeading(page)).toBeVisible()
    expect(await stored()).not.toBe('off')

    await seedStorage(page, { preferences: { showBriefings: 'off' } })
    const requests = listingRequests(page)
    await visit(page, `${ROUTE}?showBriefings=all&briefings=all&briefing=true&laps=2`)
    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)
    expect(requests.filter(url => url.searchParams.has('compareGarage'))).toEqual([])
    expect(await stored()).toBe('off')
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
    expect(requests.filter(url => url.searchParams.has('compareGarage'))).toEqual([])
    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)

    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await visit(page, RACE)
    await expect(rankedRows(page).first()).toBeVisible()
    await expect(summaryLabels(page)).toHaveCount(0)
    await expect(summary(page)).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'Equipment verdict' })).toHaveCount(0)
  })

  test('briefs races only when asked to', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    await seedStorage(page, { preferences: { showBriefings: 'races' } })
    const requests = listingRequests(page)
    await visit(page, ROUTE)
    await expect(card(page)).toHaveCount(0)
    await expect(markers(page)).toHaveCount(0)
    expect(requests.filter(url => url.searchParams.has('compareGarage'))).toEqual([])

    await visit(page, RACE)
    await expect(bestHeading(page)).toBeVisible()
  })

  test('keeps the expanded ranking when briefings are switched off', async ({ page }) => {
    const listing = page.waitForResponse(response => isListingResponse(response) && response.url().includes('compareGarage=true'))
    await visit(page, ROUTE)
    await listing
    await expect(bestHeading(page)).toBeVisible()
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

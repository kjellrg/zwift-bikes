import { expect, test, type Page } from '@playwright/test'
import { changeRider, isListingResponse, ready, rerank, visit } from './support'

/**
 * The course analysis under the route and segment pages (issues #207, #257)
 * and the Fact row's TTT line and plan that read one result (issue #208):
 * the Course hero that draws the profile once, under "The course", the
 * Ride-only tabs (climbs and sprints in ride order, surfaces) that exist
 * with zero matches and through a refresh, the equipment tabs (speed by
 * surface, TTT plan) that follow the applied results and say so, honest
 * unavailable states, the panels served in the HTML before any click, and
 * the selected tab surviving a lap refresh and the bike drawer. Waits come
 * from `support.ts` and are for real signals, never sleeps.
 *
 * Nothing here is committed as a screenshot; Playwright keeps failure
 * artefacts under `test-results/`, which is gitignored.
 */

/** One climb (Zwift KOM) and one sprint (Watopia Sprint) per 9.2 km lap, after a 0.5 km lead-in. */
const HILLY = '/routes/hilly-route'
/** A 4.1 km lap with a 2.8 km lead-in and nothing mapped on it. */
const VOLCANO = '/routes/volcano-circuit'
/** Event-only and unverified: no elevation profile, no surface locations. */
const UNMEASURED = '/routes/climb-portal-volcano'
/** An HC climb with a measured profile and positioned surfaces. */
const CLIMB = '/segments/alpe-du-zwift'
/** A positional sprint: a profile, but no standing-start speed chart. */
const SPRINT = '/segments/fuego-flats'

async function pickLaps(page: Page, label: string) {
  // The lap picker is a `USelectMenu`: its trigger is a button carrying the label.
  await page.getByRole('button', { name: 'Laps' }).click()
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(page.getByRole('button', { name: 'Laps' })).toHaveText(label)
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
/** Only the active panel is visible; the others stay mounted but hidden, so a role query finds exactly one. */
const panel = (page: Page, name: string) => page.getByRole('tabpanel', { name, exact: true })
const recommendation = (page: Page) => page.locator('section:has(#ride-recommendation-heading)')
/** The Ride-only notes under the Fact row, where the TTT line lives. */
const briefing = (page: Page) => page.getByRole('list', { name: 'About this ride' })
const segmentRows = (page: Page) => panel(page, 'Climbs and sprints').getByRole('list', { name: 'Segments in ride order' }).getByRole('listitem')
const hero = (page: Page) => page.locator('#course-hero')
const speedChart = (page: Page) => page.getByLabel('Average speed by surface segment')

/** The "km 1.4 to 2.3" range on a segment row, as numbers. */
async function kmRange(row: ReturnType<typeof segmentRows>) {
  const match = (await row.innerText()).match(/km (\d+\.\d) to (\d+\.\d)/)
  expect(match, 'a segment row names its km range').toBeTruthy()
  return [Number(match![1]), Number(match![2])] as const
}

/** Stores a TTT-drafting profile before the page loads and waits for the ranking made at it. */
async function visitInTtt(page: Page, path: string) {
  await page.addInitScript(() => localStorage.setItem('zwift-bikes:rider-profile', JSON.stringify({ draftMode: 'ttt' })))
  const tttRanking = page.waitForResponse(response => isListingResponse(response) && response.url().includes('draftMode=ttt'))
  await visit(page, path)
  expect((await tttRanking).ok()).toBe(true)
  await ready(page)
}

const sectorRows = (page: Page) => panel(page, 'TTT plan').getByRole('list', { name: 'TTT sectors' }).getByRole('listitem')
/** The Fact row's sector count, or 0 when it says nothing is flagged. */
async function briefedSectorCount(page: Page) {
  const text = await briefing(page).innerText()
  if (text.includes('No sectors flagged by this model.')) return 0
  const match = text.match(/(\d+) sectors? that may split or slow the paceline/)
  expect(match, 'the TTT line counts the sectors').toBeTruthy()
  return Number(match![1])
}

/** The top setup's frame name, read from the recommendation, so a scope line can be checked against it. */
async function topFrameName(page: Page) {
  return (await recommendation(page).getByRole('button', { name: /^Details for / }).first().innerText()).trim()
}

test.describe('course analysis tabs', () => {
  test('draws the profile once, as the hero, and serves every panel and the segment links from the server', async ({ page, request }) => {
    await visit(page, HILLY)
    for (const name of ['Climbs and sprints', 'Surfaces', 'Speed by surface']) await expect(tab(page, name)).toBeVisible()
    // The elevation profile is the Course hero, never a tab of its own.
    await expect(tab(page, 'Elevation')).toHaveCount(0)
    await expect(hero(page)).toBeVisible()
    await expect(hero(page).getByRole('img')).toHaveAttribute('aria-label', /^Elevation profile of Hilly Route: .*1 named climb, 1 sprint\.$/)
    await expect(tab(page, 'TTT plan')).toHaveCount(0)
    await expect(briefing(page)).not.toContainText('View TTT plan')
    await expect(tab(page, 'Climbs and sprints')).toHaveAttribute('aria-selected', 'true')

    // The prerendered HTML, not the hydrated page: what a crawler gets.
    const html = await (await request.get(HILLY)).text()
    const served = await page.evaluate((html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      const panels = [...doc.querySelectorAll('[role="tabpanel"]')]
      return {
        hero: doc.querySelectorAll('#course-hero').length,
        panels: panels.length,
        hiddenPanels: panels.filter(node => node.hasAttribute('hidden')).length,
        segmentLinks: panels.flatMap(node => [...node.querySelectorAll('a[href^="/segments/"]')].map(link => link.getAttribute('href'))),
        simulated: doc.querySelectorAll('[aria-label="Average speed by surface segment"]').length
      }
    }, html)
    expect(served.hero).toBe(1)
    expect(served.panels).toBe(3)
    expect(served.hiddenPanels).toBe(2)
    expect(served.segmentLinks).toEqual(expect.arrayContaining(['/segments/zwift-kom', '/segments/watopia-sprint']))
    // The expensive speed simulation is not run for a page nobody has asked it of.
    expect(served.simulated).toBe(0)
  })

  test('lists climbs and sprints in ride order, once per lap, and keeps the tab through a lap refresh and the drawer', async ({ page }) => {
    await visit(page, HILLY)
    await tab(page, 'Climbs and sprints').click()
    await expect(panel(page, 'Climbs and sprints')).toContainText('1 lap; kilometre positions include the lead-in, ridden once.')
    await expect(segmentRows(page)).toHaveCount(2)
    await expect(segmentRows(page).nth(0)).toContainText('Zwift KOM')
    await expect(segmentRows(page).nth(1)).toContainText('Watopia Sprint')
    // Ride positions: the lap's 0.94 km climb start sits after the 0.50 km lead-in.
    const [komFrom, komTo] = await kmRange(segmentRows(page).nth(0))
    expect(komFrom).toBeCloseTo(1.44, 1)
    expect(komTo).toBeCloseTo(2.33, 1)
    await expect(segmentRows(page).nth(0)).not.toContainText('lap 1')
    await expect(segmentRows(page).nth(0).getByRole('link', { name: 'Fastest bike for Zwift KOM' })).toHaveAttribute('href', '/segments/zwift-kom')

    await rerank(page, () => pickLaps(page, '2 laps'))
    await expect(tab(page, 'Climbs and sprints')).toHaveAttribute('aria-selected', 'true')
    await expect(panel(page, 'Climbs and sprints')).toContainText('2 laps;')
    await expect(segmentRows(page)).toHaveCount(4)
    const names = await segmentRows(page).allInnerTexts()
    expect(names.map(text => text.includes('Zwift KOM') ? 'climb' : 'sprint')).toEqual(['climb', 'sprint', 'climb', 'sprint'])
    expect(names.map(text => text.match(/lap (\d)/)?.[1])).toEqual(['1', '1', '2', '2'])
    const starts = await Promise.all([0, 1, 2, 3].map(async index => (await kmRange(segmentRows(page).nth(index)))[0]))
    for (let index = 1; index < starts.length; index++) expect(starts[index]).toBeGreaterThan(starts[index - 1]!)
    // The second lap repeats the first exactly one lap (9.19 km) later.
    expect(starts[2]! - starts[0]!).toBeCloseTo(9.19, 1)
    expect(starts[3]! - starts[1]!).toBeCloseTo(9.19, 1)

    // The bike drawer opens and closes without touching the remembered tab.
    await recommendation(page).getByRole('button', { name: /^Details for / }).first().click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(tab(page, 'Climbs and sprints')).toHaveAttribute('aria-selected', 'true')
    await expect(segmentRows(page)).toHaveCount(4)
  })

  test('keeps the route tab through a segment page, which has no climbs tab to show', async ({ page }) => {
    await visit(page, HILLY)
    await expect(tab(page, 'Climbs and sprints')).toHaveAttribute('aria-selected', 'true')
    await panel(page, 'Climbs and sprints').getByRole('link', { name: 'Fastest bike for Zwift KOM' }).click()
    await page.waitForURL(/\/segments\/zwift-kom/)
    await ready(page)
    // The segment page shows its first tab in place of the remembered one...
    await expect(tab(page, 'Climbs and sprints')).toHaveCount(0)
    await expect(tab(page, 'Surfaces')).toHaveAttribute('aria-selected', 'true')
    // ...without storing it, so the route page opens where the rider left it.
    await page.goBack()
    await page.waitForURL(new RegExp(`${HILLY}$`))
    await ready(page)
    await expect(tab(page, 'Climbs and sprints')).toHaveAttribute('aria-selected', 'true')
  })

  test('explains a route with nothing mapped', async ({ page }) => {
    await visit(page, VOLCANO)
    await tab(page, 'Climbs and sprints').click()
    await expect(panel(page, 'Climbs and sprints')).toContainText('No mapped climbs or sprints on this route.')
    await rerank(page, () => pickLaps(page, '2 laps'))
    await expect(panel(page, 'Climbs and sprints')).toContainText('2 laps; kilometre positions include the lead-in, ridden once.')
    await expect(panel(page, 'Climbs and sprints')).toContainText('No mapped climbs or sprints on this route.')
    // The hero follows the lap count: two laps and the lead-in, one dashed lap start between them.
    await expect(hero(page)).toBeVisible()
    await expect(hero(page).locator('line[stroke-dasharray="3 4"]')).toHaveCount(1)
  })

  test('names what is missing on a route without a profile or surface locations, and keeps the ride-only tabs', async ({ page }) => {
    await visit(page, UNMEASURED)
    await expect(hero(page)).toHaveCount(0)
    await expect(page.locator('#course-hero-unavailable')).toContainText('terrain is approximated from its distance and total climbing')
    await tab(page, 'Speed by surface').click()
    await expect(panel(page, 'Speed by surface')).toContainText('Speed & surface profile unavailable: elevation and surface locations are missing. No curve is inferred from the overall surface mix.')
    await expect(speedChart(page)).toHaveCount(0)
    await tab(page, 'Surfaces').click()
    await expect(panel(page, 'Surfaces')).toContainText('Surface unverified; road assumed by model')
    await expect(briefing(page)).toContainText('road assumed by model')
  })

  test('simulates the speed chart only once its tab is chosen, scoped to the applied setup, and keeps it dimmed through a refresh', async ({ page }) => {
    await visit(page, HILLY)
    const frameName = await topFrameName(page)
    // Mounted but hidden: the expensive part has not run.
    await expect(speedChart(page)).toHaveCount(0)
    await tab(page, 'Speed by surface').click()
    await expect(speedChart(page)).toBeVisible()
    const speed = panel(page, 'Speed by surface')
    await expect(speed).toContainText(`${frameName} /`)
    await expect(speed).toContainText('225 W · Solo · one lap plus the lead-in; the finish estimate covers 1 lap.')
    await expect(speed).toContainText(/\d+\.\d km\/h average over the whole simulated ride/)

    // Hold the lap refetch open: the panel must keep the previous chart, dimmed, until the new results land.
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const isListing = (url: URL) => url.pathname.startsWith('/api/recommend/') && !url.search.includes('wheelsForFrame')
    await page.route(isListing, async (route) => {
      await held
      await route.continue()
    })
    await pickLaps(page, '2 laps')
    await expect(speed.getByText('Updating results…')).toBeVisible()
    await expect(speedChart(page)).toBeVisible()
    await expect(page.locator('#ride-results')).toHaveAttribute('aria-busy', 'true')
    // Let the held response through and land before the route handler is removed.
    const applied = page.waitForResponse(isListingResponse)
    release()
    expect((await applied).ok()).toBe(true)
    await page.unroute(isListing)
    await ready(page)
    await expect(speed.getByText('Updating results…')).toHaveCount(0)
    await expect(speed).toContainText('the finish estimate covers 2 laps.')
    await expect(tab(page, 'Speed by surface')).toHaveAttribute('aria-selected', 'true')
  })

  test('keeps the ride-only tabs with zero matches and says the equipment tabs need a ranked setup', async ({ page }) => {
    // Verified-only gravel: a category with no verified equipment, so the ranking is empty.
    await page.addInitScript(() => localStorage.setItem('zwift-bikes:preferences', JSON.stringify({ verifiedOnly: true, bikeCategory: 'gravel' })))
    const emptyRanking = page.waitForResponse(response => isListingResponse(response) && response.url().includes('category=gravel'))
    await visit(page, HILLY)
    expect((await emptyRanking).ok()).toBe(true)
    await ready(page)
    await expect(page.getByText('No bikes match your filters.')).toBeVisible()

    await expect(hero(page)).toBeVisible()
    await tab(page, 'Climbs and sprints').click()
    await expect(segmentRows(page)).toHaveCount(2)
    await tab(page, 'Speed by surface').click()
    await expect(panel(page, 'Speed by surface')).toContainText('Speed by surface needs a ranked setup to simulate; it returns with the first match.')
    await expect(speedChart(page)).toHaveCount(0)
    await tab(page, 'Surfaces').click()
    await expect(panel(page, 'Surfaces')).toContainText('Mapped surfaces; the shares describe one lap.')
    await expect(panel(page, 'Surfaces').getByRole('table', { name: 'Surfaces' })).toContainText('Cobbles')
    // Extra watts are the fastest setup's, and with nothing ranked there is none to price.
    await expect(panel(page, 'Surfaces')).toContainText('they appear once a ranked setup')
  })

  test('gives a climb the speed chart as its timed estimate, a sprint none, and neither a climbs tab', async ({ page }) => {
    await visit(page, CLIMB)
    await expect(tab(page, 'Climbs and sprints')).toHaveCount(0)
    await expect(hero(page)).toBeVisible()
    await tab(page, 'Speed by surface').click()
    await expect(panel(page, 'Speed by surface')).toContainText('the timed segment, entered at racing speed as the finish estimate is.')
    await expect(panel(page, 'Speed by surface')).not.toContainText('not the timed estimate')
    await expect(speedChart(page)).toBeVisible()
    await tab(page, 'Surfaces').click()
    await expect(panel(page, 'Surfaces')).toContainText('the shares describe the timed segment.')
    // Priced for the fastest setup, now that there is one.
    await expect(panel(page, 'Surfaces').getByRole('table', { name: 'Surfaces' })).toBeVisible()

    // The remembered tab is not on a sprint page, so it falls back to the first tab.
    await tab(page, 'Speed by surface').click()
    await visit(page, SPRINT)
    await expect(tab(page, 'Speed by surface')).toHaveCount(0)
    await expect(tab(page, 'Climbs and sprints')).toHaveCount(0)
    await expect(tab(page, 'Surfaces')).toHaveAttribute('aria-selected', 'true')
    await expect(hero(page)).toBeVisible()
  })

  test('states the TTT sectors in the Fact row from the same plan the tab lists, through a lap refresh, and jumps to the tab', async ({ page }) => {
    await visitInTtt(page, HILLY)
    await changeRider(page)
    const frameName = await topFrameName(page)
    // Hilly Route's 0.5 km lead-in is long enough to hold a sector but has no measured trace.
    const leadInCaveat = 'The 0.5 km lead-in is modelled from its distance and climbing totals, not a measured trace; sectors inside it are not flagged.'
    await expect(briefing(page)).toContainText(leadInCaveat)
    const briefed = await briefedSectorCount(page)

    await briefing(page).getByRole('button', { name: 'View TTT plan' }).click()
    await expect(tab(page, 'TTT plan')).toHaveAttribute('aria-selected', 'true')
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('course-analysis')
    const plan = panel(page, 'TTT plan')
    await expect(plan).toContainText(`${frameName} /`)
    await expect(plan).toContainText('225 W · 8-rider paceline · 1 lap, lead-in included once; distances are from the ride start.')
    await expect(plan).toContainText(leadInCaveat)
    await expect(sectorRows(page)).toHaveCount(briefed)
    if (briefed === 0) await expect(plan).toContainText('No sectors flagged by this model. Rides under 5 km, short surface stretches and low-cost surfaces are not flagged; this is not a guarantee of an uninterrupted paceline.')
    else await expect(sectorRows(page).first()).toContainText((await briefing(page).innerText()).match(/at km (\d+\.\d)/)![1]!)

    // Held refresh: both keep describing the applied one-lap results until the two-lap ranking lands.
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const isListing = (url: URL) => url.pathname.startsWith('/api/recommend/') && !url.search.includes('wheelsForFrame')
    await page.route(isListing, async (route) => {
      await held
      await route.continue()
    })
    await pickLaps(page, '2 laps')
    await expect(plan.getByText('Updating results…')).toBeVisible()
    await expect(plan).toContainText('1 lap, lead-in included once')
    expect(await briefedSectorCount(page)).toBe(briefed)
    const applied = page.waitForResponse(isListingResponse)
    release()
    expect((await applied).ok()).toBe(true)
    await page.unroute(isListing)
    await ready(page)
    await expect(tab(page, 'TTT plan')).toHaveAttribute('aria-selected', 'true')
    await expect(plan).toContainText('2 laps, lead-in included once')
    await expect(sectorRows(page)).toHaveCount(await briefedSectorCount(page))
  })

  test('discloses a long unmeasured lead-in on two laps, and nothing on a measured one', async ({ page }) => {
    await visitInTtt(page, VOLCANO)
    await changeRider(page)
    await rerank(page, () => pickLaps(page, '2 laps'))
    const caveat = 'The 2.8 km lead-in is modelled from its distance and climbing totals, not a measured trace; sectors inside it are not flagged.'
    await expect(briefing(page)).toContainText(caveat)
    await tab(page, 'TTT plan').click()
    await expect(panel(page, 'TTT plan')).toContainText('2 laps, lead-in included once')
    await expect(panel(page, 'TTT plan')).toContainText(caveat)

    // Lutscher: a measured lead-in trace with positioned surfaces, and the Innsbruck KOM twice.
    await visitInTtt(page, '/routes/lutscher')
    await expect(briefing(page)).not.toContainText(/lead-in is modelled|lead-in's surfaces/)
    await expect(briefing(page)).toContainText(/\d+ sectors? that may split or slow the paceline\. First: sustained climb at km \d+\.\d, \d+\.\d km at \d+\.\d%/)
    await tab(page, 'TTT plan').click()
    await expect(panel(page, 'TTT plan')).not.toContainText(/lead-in is modelled|lead-in's surfaces/)
    await expect(sectorRows(page).first()).toContainText('Long climb')
  })

  test('withholds the analysis without elevation locations, in the Fact row and the tab alike', async ({ page }) => {
    await visitInTtt(page, UNMEASURED)
    const withheld = 'TTT sector analysis unavailable: elevation locations are missing.'
    await expect(briefing(page)).toContainText(withheld)
    await expect(briefing(page).getByRole('button', { name: 'View TTT plan' })).toHaveCount(0)
    await tab(page, 'TTT plan').click()
    await expect(panel(page, 'TTT plan')).toContainText(withheld)
    await expect(sectorRows(page)).toHaveCount(0)
  })

  test('plans a climbing segment from its timed start and flags nothing on a short sprint', async ({ page }) => {
    await visitInTtt(page, CLIMB)
    await expect(briefing(page)).toContainText(/sectors? that may split or slow the paceline\. First: sustained climb at km 0\.\d/)
    await tab(page, 'TTT plan').click()
    await expect(panel(page, 'TTT plan')).toContainText('8-rider paceline · from the start of the timed segment; warm-up excluded.')
    await expect(sectorRows(page).first()).toContainText('Long climb')

    await visitInTtt(page, SPRINT)
    await expect(briefing(page)).toContainText('No sectors flagged by this model.')
    await tab(page, 'TTT plan').click()
    await expect(panel(page, 'TTT plan')).toContainText('No sectors flagged by this model. Rides under 5 km')
  })

  test('says the TTT sectors return with the first match when nothing is ranked', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('zwift-bikes:preferences', JSON.stringify({ verifiedOnly: true, bikeCategory: 'gravel' })))
    await visitInTtt(page, HILLY)
    await expect(page.getByText('No bikes match your filters.')).toBeVisible()
    await expect(briefing(page)).toContainText('TTT sectors return with the first match.')
    await tab(page, 'TTT plan').click()
    await expect(panel(page, 'TTT plan')).toContainText('The TTT plan needs a ranked setup to price its sectors; it returns with the first match.')
  })
})

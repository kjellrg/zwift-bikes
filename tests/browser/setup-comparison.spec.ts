import { expect, test, type Page } from '@playwright/test'
import { dragThumb, EVENTS_SERVER_DAY, expectNoHorizontalOverflow, isListingResponse, isListingUrl, rerank, seedRiderProfile, visit } from './support'

/** The Setup comparison inside the Briefing: its entry paths, manual pair, shared link and failures. */

const ROUTE = '/routes/figure-8'
const RACE = '/events/zrl-2026-27/round-1-week-3'
/** Where figure-8's one Zwift KOM pass starts, km. */
const ZWIFT_KOM_KM = 21.968

/** The course section, whose heading says "The course" on a route and "Race briefing" on a race. */
const card = (page: Page) => page.getByRole('region', { name: /^(The course|Race briefing)/ })
const compareButtons = (page: Page) => card(page).getByRole('button', { name: /^Compare setups on / })
/** The compare buttons of one Key section's passes. */
const sectionButtons = (page: Page, number: number) => card(page).getByRole('list', { name: 'Key sections', exact: true })
  .getByRole('listitem').filter({ hasText: `Key section ${number}.` }).getByRole('button')
const toggle = (page: Page) => card(page).getByRole('button', { name: 'Compare setups', exact: true })
const effort = (page: Page) => card(page).getByRole('combobox', { name: 'Effort' })
const frame = (page: Page, side: 'A' | 'B') => card(page).getByRole('combobox', { name: `Setup ${side} frame` })
const change = (page: Page, side: 'A' | 'B') => card(page).getByRole('button', { name: `Change setup ${side}` }).click()
const setup = (page: Page, side: 'A' | 'B') => card(page).getByRole('group', { name: new RegExp(`^${side} `) })
const result = (page: Page) => card(page).getByRole('region', { name: 'Comparison result' })
const reset = (page: Page) => card(page).getByRole('button', { name: 'Show fastest on this effort' })
const param = (page: Page, key: string) => new URL(page.url()).searchParams.get(key)
const isCompareUrl = (url: URL | string) => url.toString().includes('/api/recommend/compare/')
const SLOW = { timeout: 30_000 }

function compareRequests(page: Page) {
  const urls: URL[] = []
  page.on('request', request => void (isCompareUrl(request.url()) && urls.push(new URL(request.url()))))
  return urls
}

async function seedPreferences(page: Page, preferences: Record<string, unknown>) {
  await page.addInitScript(preferences => localStorage.setItem('zwift-bikes:preferences', JSON.stringify(preferences)), preferences)
}

const storedPreference = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('zwift-bikes:preferences') ?? '{}').showBriefings)

test.describe('setup comparison', () => {
  test('briefs races and not routes until the rider chooses', async ({ page }) => {
    await page.clock.setFixedTime(new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`))
    const requests = compareRequests(page)
    await visit(page, ROUTE)
    await expect(card(page)).toBeVisible()
    await expect(toggle(page)).toHaveCount(0)
    await expect(compareButtons(page)).toHaveCount(0)

    await visit(page, RACE)
    await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false')
    await toggle(page).click()
    await expect(effort(page)).toHaveValue('')
    expect(requests).toEqual([])

    await effort(page).selectOption('f:500')
    await expect(result(page)).toContainText('B over the whole ride', SLOW)
  })

  test('compares from the Finish shortcut, by keyboard, then by hand, and back', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    const requests = compareRequests(page)
    await visit(page, ROUTE)
    await expect(toggle(page)).toBeVisible()
    expect(requests).toEqual([])

    await card(page).getByRole('button', { name: /^Compare setups on Final 300 m/ }).press('Enter')
    await expect(effort(page)).toBeFocused()
    await expect(effort(page)).toHaveValue('f:300')
    await expect(result(page)).toContainText('Final 300 m', SLOW)
    expect(param(page, 'compare')).toBe('f:300')
    expect(param(page, 'a')).toBeNull()

    await expect(setup(page, 'B')).toContainText('Fastest on this effort')
    await expect(frame(page, 'B')).toHaveCount(0)
    await change(page, 'B')
    const suggested = await frame(page, 'B').inputValue()
    const other = await frame(page, 'B').locator('option:not([disabled])').evaluateAll((options, not) =>
      options.map(option => (option as HTMLOptionElement).value).find(value => value !== not)!, suggested)
    await frame(page, 'B').selectOption(other)
    await expect.poll(() => param(page, 'b')?.split(':')[0]).toBe(other)
    await expect(result(page)).toContainText('B over the whole ride', SLOW)

    // The pair is kept across a change of effort.
    await effort(page).selectOption('f:1000')
    await expect(result(page)).toContainText('Final 1 km', SLOW)
    await expect(frame(page, 'B')).toHaveValue(other)

    await reset(page).click()
    await expect(reset(page)).toHaveCount(0)
    await expect.poll(() => param(page, 'b')).toBeNull()
    await expectNoHorizontalOverflow(page)
  })

  test('tables a key section so the stretches add up to the whole ride', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    await visit(page, ROUTE)
    await sectionButtons(page, 1).first().click()
    await expect(effort(page)).not.toHaveValue('')
    const target = await effort(page).inputValue()
    const pick = await (async () => {
      await change(page, 'A')
      await change(page, 'B')
      await expect(frame(page, 'A')).not.toHaveValue('', SLOW)
      const a = await frame(page, 'A').inputValue()
      return frame(page, 'B').locator('option:not([disabled])').evaluateAll((options, not) =>
        options.map(option => (option as HTMLOptionElement).value).find(value => value !== not)!, a)
    })()
    await frame(page, 'B').selectOption(pick)
    await expect.poll(() => param(page, 'compare')).toBe(target)

    // The chart and table need no opening.
    const table = card(page).getByRole('table', { name: /How the gap changes/ })
    await expect(table).toBeVisible(SLOW)
    // The last row's running total is the whole ride's figure, and the chosen effort is one row with the effort's own.
    const seconds = (text: string) => Number(text.match(/[\d.]+/)![0])
    const figure = (name: RegExp) => result(page).locator('dl > div').filter({ hasText: name }).locator('dd').innerText()
    const lastSoFar = await table.locator('tbody tr').last().locator('td').last().innerText()
    expect(seconds(lastSoFar)).toBe(seconds(await figure(/whole ride/)))
    const chosen = table.locator('tbody tr[aria-current="true"]')
    await expect(chosen).toHaveCount(1)
    await expect(chosen).toContainText(await card(page).locator('[data-effort-name]').innerText())
    expect(seconds(await chosen.locator('td').nth(1).innerText())).toBe(seconds(await figure(/B on /)))
    await expect(table.getByRole('rowheader', { name: /^Start to / })).toBeVisible()
    await expect(table.getByRole('rowheader', { name: /^Run to the finish/ })).toBeVisible()
    await expect(card(page).getByRole('img', { name: /Cumulative gap/ }).locator('[data-gap-line]')).toBeAttached()
    await expect(card(page).locator('[data-gap-tick]').filter({ hasText: /^0 s$/ })).toBeVisible()
    await expect(card(page).locator('[data-gap-end]')).toHaveText(/^([+−][\d.]+|0) s$/)
    await expect(result(page).locator('[data-takeaway]')).toHaveText(/^B .+ on the rest of the ride\.$/)

    const chart = card(page).getByRole('img', { name: /Cumulative gap/ })
    const whole = await chart.locator('[data-gap-line]').getAttribute('d')
    const zoom = card(page).getByRole('button', { name: 'This effort', exact: true })
    await zoom.click()
    await expect(zoom).toHaveAttribute('aria-pressed', 'true')
    await expect(chart).toHaveAccessibleName(/around .+, from [\d.]+ to [\d.]+ km/)
    await expect(chart.locator('[data-gap-line]')).not.toHaveAttribute('d', whole!)
    await expectNoHorizontalOverflow(page)
  })

  test('opens the effort a chip names where two share the road', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    // The gravel here lies on a climb, 13.4 km from the line.
    await visit(page, '/routes/mech-isle-mayhem')
    await card(page).getByRole('button', { name: 'Compare setups on Gravel, 13.4 km to go' }).click()
    await expect(effort(page)).toBeFocused()
    await expect(effort(page).locator('option:checked')).toHaveText(/^Gravel · /, SLOW)
  })

  test('takes the climb trade to its exact pass and pair', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    // Not the default rider: theirs is the server-rendered ranking, which asks for no listing to add a trade to.
    await seedRiderProfile(page, { weightKg: 75, heightCm: 175, powerW: 240 })
    let pair: { a: string, b: string } | undefined
    await page.route(url => isListingUrl(url.toString()) && !isCompareUrl(url), async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      const side = (combo: { frame: { id: number }, wheelset?: { key: string } }) => ({ frameId: combo.frame.id, wheelKey: combo.wheelset?.key })
      const [rank1, setup] = [side(json.combos[0]), side(json.combos[1])]
      pair = { a: `${rank1.frameId}:${rank1.wheelKey ?? ''}`, b: `${setup.frameId}:${setup.wheelKey ?? ''}` }
      json.climbTrade = { frameName: 'Challenger', sameFrame: false, climbName: 'Zwift KOM', climbSlug: 'zwift-kom', fromKm: ZWIFT_KOM_KM, setup, rank1, passes: 1, gainSec: 1, costSec: 2 }
      await route.fulfill({ response, json })
    })
    await visit(page, ROUTE)
    await page.getByRole('button', { name: 'Compare on this climb' }).click()
    await expect(effort(page)).toHaveValue('c:zwift-kom:1')
    await expect(result(page)).toContainText('B over the whole ride', SLOW)
    expect({ a: param(page, 'a'), b: param(page, 'b') }).toEqual(pair)
    await expect(card(page)).not.toContainText('Fastest on this effort')
  })

  test('waits for the rider before opening a shared comparison on a hidden Briefing', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'off' })
    const requests = compareRequests(page)
    await visit(page, `${ROUTE}?compare=f%3A500`)
    const view = page.getByRole('button', { name: 'View shared comparison' })
    await expect(view).toBeVisible()
    await expect(toggle(page)).toHaveCount(0)
    await expect(compareButtons(page)).toHaveCount(0)
    expect(requests).toEqual([])

    await view.click()
    await expect(effort(page)).toHaveValue('f:500')
    await expect(result(page)).toContainText('Final 500 m', SLOW)
    expect(await storedPreference(page)).toBe('off')

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(view).toBeVisible()
  })

  test('explains a linked effort and equipment this ride does not have', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    await visit(page, `${ROUTE}?compare=c%3Anowhere%3A1`)
    await expect(card(page).getByRole('alert')).toContainText('not part of this ride')
    await expect(effort(page)).toHaveValue('')

    await visit(page, `${ROUTE}?compare=f%3A300&a=1%3Anothing&b=2%3Anothing`)
    await expect(card(page)).toContainText('Choose a replacement', SLOW)
    await expect(frame(page, 'A')).toHaveValue('')
    await expect(result(page)).toHaveCount(0)
  })

  test('clears an effort the new lap count no longer has, and says why', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    await visit(page, `${ROUTE}?laps=2&compare=c%3Azwift-kom%3A2`)
    await expect(result(page)).toContainText('B on Zwift KOM', SLOW)
    await expect(card(page).locator('[data-effort-place]')).toContainText('Lap 2')

    await page.getByRole('button', { name: 'Laps', exact: true }).click()
    await page.getByRole('option', { name: '1 lap' }).click()
    await expect(card(page).getByRole('alert')).toContainText('not part of this ride')
    await expect(effort(page)).toHaveValue('')
    await expect(result(page)).toHaveCount(0)
  })

  test('compares within the Ranking\'s search, and keeps one linked setup while asking for the other', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    const requests = compareRequests(page)
    await visit(page, `${ROUTE}?bike=alpecin+premier&compare=f%3A300`)
    await expect(setup(page, 'A')).toContainText('Canyon Aeroad CFR Alpecin Premier-Tech', SLOW)
    expect(requests.at(-1)!.searchParams.get('search')).toBe('alpecin premier')
    await change(page, 'A')
    await expect(frame(page, 'A').locator('option:not([disabled])')).toHaveText(['Canyon Aeroad CFR Alpecin Premier-Tech (stage 5)'])

    const kept = `${await frame(page, 'A').inputValue()}:${await card(page).getByRole('combobox', { name: 'Setup A wheels' }).inputValue()}`
    await visit(page, `${ROUTE}?compare=f%3A300&a=${encodeURIComponent(kept)}`)
    await expect(card(page)).toContainText('Setup B is missing. Choose a replacement.', SLOW)
    await change(page, 'A')
    await expect(frame(page, 'A')).toHaveValue(kept.split(':')[0]!)
    await expect(frame(page, 'B')).toHaveValue('')
    expect(param(page, 'a')).toBe(kept)

    await frame(page, 'B').selectOption(kept.split(':')[0]!)
    await expect(result(page)).toContainText('B over the whole ride', SLOW)
    expect(param(page, 'a')).toBe(kept)

    await visit(page, `${ROUTE}?compare=f%3A300&b=nonsense`)
    await expect(card(page)).toContainText('Setup A is missing. Choose a replacement.', SLOW)
  })

  test('shows the search on a long ride, and lets the rider cancel it', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    const requests = compareRequests(page)
    await visit(page, '/routes/london-the-prl-full?compare=f%3A300')

    await expect(card(page).getByRole('progressbar', { name: 'Setups timed' })).toBeVisible(SLOW)
    const counted = card(page).getByText(/distinct setups timed/)
    await expect(counted).toContainText(/of \d,\d{3} distinct/)
    await expect(counted).not.toContainText(/^0 of/, SLOW)
    await expect(setup(page, 'A')).not.toContainText('Working it out')

    await card(page).getByRole('button', { name: 'Cancel search' }).press('Enter')
    await expect(card(page)).toContainText('Search cancelled')
    await expect(card(page).getByRole('progressbar')).toHaveCount(0)
    await expect.poll(() => page.workers().filter(worker => worker.url().includes('targetSearch')).length).toBe(0)
    await expect(result(page)).toHaveCount(0)
    expect(requests.some(url => url.searchParams.has('fastest'))).toBe(false)
    await expectNoHorizontalOverflow(page)

    await card(page).getByRole('button', { name: 'Search again' }).click()
    await expect(card(page).getByRole('progressbar', { name: 'Setups timed' })).toBeVisible(SLOW)
    await toggle(page).click()
    await expect.poll(() => page.workers().filter(worker => worker.url().includes('targetSearch')).length).toBe(0)
  })

  test('times again for a new rider power, and keeps a failure to itself', async ({ page }) => {
    await seedPreferences(page, { showBriefings: 'all' })
    const requests = compareRequests(page)
    await visit(page, `${ROUTE}?compare=f%3A300`)
    await expect(result(page)).toContainText('B over the whole ride', SLOW)
    const power = requests.at(-1)!.searchParams.get('powerW')

    await page.route(url => isCompareUrl(url), route => route.fulfill({ status: 500, json: { statusCode: 500 } }))
    const listing = page.waitForResponse(response => isListingResponse(response) && !isCompareUrl(response.url()))
    await dragThumb(page, page.getByRole('slider', { name: 'Rider power in watts' }), 40)
    await listing
    await expect(card(page)).toContainText('Could not time this comparison.')
    await expect(result(page)).toHaveCount(0)
    await expect(page.getByRole('table', { name: 'Ranked setups' })).toBeVisible()
    expect(requests.at(-1)!.searchParams.get('powerW')).not.toBe(power)

    await page.unrouteAll({ behavior: 'wait' })
    await card(page).getByRole('button', { name: 'Try again' }).click()
    await expect(result(page)).toContainText('B over the whole ride', SLOW)

    // Closed again, a change of rider costs no timing and the link forgets the effort.
    await toggle(page).click()
    await expect.poll(() => param(page, 'compare')).toBeNull()
    const made = requests.length
    const weight = page.getByRole('slider', { name: 'Rider weight in kilograms' })
    // Centred first: a phone can leave it under the sticky header, which `dragThumb` counts as in view.
    await weight.evaluate(element => element.scrollIntoView({ block: 'center' }))
    await rerank(page, () => dragThumb(page, weight, 40))
    expect(requests.length).toBe(made)
  })
})

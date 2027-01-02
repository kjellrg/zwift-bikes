import { expect, test, type Locator, type Page } from '@playwright/test'
import { changeRider, dragThumb, isListingResponse, isListingUrl, ready, rerank, seedRiderProfile, visit } from './support'

/**
 * Rider settings and Shared views (issue #209): a slider commits when
 * the rider is done with it and never per step, a sprint ranks at the sprint power the rider saved, the
 * draft controls reach the request, and a value a link supplied lasts for the
 * visit - marked, carried to the next ranking page, restorable - without ever
 * being stored. After every change the Rider card's summary line, the
 * visible answer and the FAQ structured data quote the same rider, because
 * all three read the APPLIED rider (see `CONTEXT.md`), never the levers.
 *
 * One journey stubs a recommend response. The rule for this file: a stub is
 * allowed ONLY when the stub itself is the condition under test - here, a
 * failed refetch - never to make a real journey faster or more deterministic.
 * Everything else goes through the dev server's real endpoints.
 *
 * Desktop-only, like the other journeys with no layout question in them, and
 * every wait comes from `support.ts`.
 */

const ROUTE = '/routes/hilly-route'
/** A positional sprint, ranked at sprint power - see the segment journey. */
const SPRINT = '/segments/fuego-flats'
const PROFILE_KEY = 'zwift-bikes:rider-profile'

/** The Rider card's summary line: the Applied rider, which lags a moved lever until the times change. */
const riderSummary = (page: Page) => page.getByRole('group', { name: 'Rider' })
const riderCard = (page: Page) => page.locator('aside:has(#rider-card-heading)')
/** The second line of the answer: the rider values and restrictions the time depends on. */
const assumptions = (page: Page) => page.locator('#ride-answer-assumptions')
const finishTime = (page: Page) => page.locator('#ride-finish-time')
const CARD_PACE = 'Team average power on long climbs in watts per kilogram'
const PROFILE_PACE = 'Team climb pace in watts per kilogram'
/** The card's line under an unset pace, and its button under a set one. */
const paceNotSet = (page: Page) => riderCard(page).getByText('Not set – your normal power')
const clearPace = (page: Page) => riderCard(page).getByRole('button', { name: 'Use my normal power' })
const profileDialog = (page: Page) => page.getByRole('dialog', { name: 'My Profile' })
const slider = (page: Page, name: string) => page.getByRole('slider', { name })
const draftSelect = (page: Page) => page.getByRole('button', { name: 'Draft mode', exact: true })
/** The summary line's marker; the card has one of its own beside the draft select. */
const restoreDraft = (page: Page) => riderSummary(page).getByRole('button', { name: 'Restore my saved draft mode' })
const controlsRestoreDraft = (page: Page) => page.getByRole('button', { name: 'Restore my saved draft mode' }).nth(1)
/** The chips' marker and the card's beside its category lever: the same restore, in two places. */
const restoreCategory = (page: Page) => page.getByRole('button', { name: 'Restore my saved category' }).first()
/** The category chip above the table, named for the category it shows. */
const categoryChip = (page: Page) => page.getByRole('button', { name: /^Category: / })
const haloSwitch = (page: Page) => page.getByRole('switch', { name: 'Include Halo bikes' })
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true })
const panel = (page: Page, name: string) => page.getByRole('tabpanel', { name, exact: true })

test.describe('rider settings', () => {
  test.skip(({ isMobile }) => isMobile, 'the desktop journeys cover the controls; none of this is a layout question')

  test('commits a slider on release only, then explains the new time with the value it was computed from', async ({ page }) => {
    await visit(page, ROUTE)
    await expectExplained(page, { summary: ['75 kg', '225 W', 'Solo'], answer: ['75 kg / 175 cm / 225 W / solo'] })
    const requests = countListingRequests(page)
    const before = requests()
    const thumb = slider(page, 'Rider weight in kilograms')
    const seen: number[] = []
    const responsePromise = page.waitForResponse(isListingResponse)
    await dragThumb(page, thumb, 60, async () => {
      // Mid-drag: the lever's readout follows the thumb as a whole number of
      // kilograms, nothing is requested, and the summary line still explains
      // the time on screen with the weight it was computed from.
      const value = Number(await thumb.getAttribute('aria-valuenow'))
      seen.push(value)
      await expect(riderCard(page).getByText(new RegExp(`^${value} kg$`))).toBeVisible()
      expect(requests()).toBe(before)
      await expect(riderSummary(page)).toContainText('75 kg')
    })
    expect(seen.every(value => Number.isInteger(value) && value >= 40 && value <= 130)).toBe(true)
    expect(new Set(seen).size).toBeGreaterThan(1)

    // Release: one request, for the value the label showed last.
    const response = await responsePromise
    await ready(page)
    expect(requests()).toBe(before + 1)
    const committed = Number(new URL(response.url()).searchParams.get('weightKg'))
    expect(committed).toBe(seen.at(-1))
    expect((await storedProfile(page)).weightKg).toBe(committed)
    const data = await response.json() as { combos: { finishTimeSec: number }[] }
    await expect(finishTime(page)).toHaveText(formatDuration(data.combos[0]!.finishTimeSec))
    await expectExplained(page, { summary: [`${committed} kg`], answer: [`${committed} kg / 175 cm / 225 W / solo`] })
  })

  test('saves the weight the arrow keys show, once they have been still for a moment', async ({ page }) => {
    await visit(page, ROUTE)
    const requests = countListingRequests(page)
    const before = requests()
    const thumb = slider(page, 'Rider weight in kilograms')
    await thumb.focus()
    // A held key: each further `down` is a repeat.
    const { query } = await rerank(page, async () => {
      for (let press = 0; press < 5; press++) await page.keyboard.down('ArrowRight')
      await page.keyboard.up('ArrowRight')
    })
    await expect(thumb).toHaveAttribute('aria-valuenow', '80')
    expect(query.get('weightKg')).toBe('80')
    expect((await storedProfile(page)).weightKg).toBe(80)
    expect(requests()).toBe(before + 1)

    // Leaving the slider saves at once: no waiting for the keys to settle.
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Tab')
    expect((await storedProfile(page)).weightKg).toBe(79)
  })

  test('ranks a sprint at the sprint power the rider saved, and the effort slider edits that value alone', async ({ page }) => {
    await seedRiderProfile(page, { weightKg: 80, heightCm: 180, powerW: 250, sprintPowerW: 900 })
    await visit(page, SPRINT)
    await expectExplained(page, { summary: ['80 kg', '900 W', 'sprint'], answer: ['80 kg / 180 cm / 900 W / solo'] })
    await changeRider(page)
    await expect(riderCard(page)).toContainText('Sprint power')

    const { query } = await rerank(page, () => dragThumb(page, slider(page, 'Rider power in watts'), -60))
    const committed = Number(query.get('powerW'))
    expect(committed).toBeLessThan(900)
    const stored = await storedProfile(page)
    expect(stored.sprintPowerW).toBe(committed)
    expect(stored.powerW).toBe(250)
    await expectExplained(page, { summary: [`${committed} W`, 'sprint'], answer: [`80 kg / 180 cm / ${committed} W / solo`] })
  })

  test('rides a TTT paceline with the team size and climb pace the rider sets', async ({ page }) => {
    await visit(page, ROUTE)
    // The paceline's own levers appear with the mode, not before it.
    await expect(slider(page, 'Number of riders in the paceline')).toHaveCount(0)
    await draftSelect(page).click()
    const { query } = await rerank(page, () => page.getByRole('option', { name: 'TTT paceline' }).click())
    expect(query.get('draftMode')).toBe('ttt')
    expect(query.get('tttRiders')).toBe('8')
    // Untouched, the climb pace is omitted: climbs are ridden at the rider's normal power.
    expect(query.has('tttClimbWkg')).toBe(false)
    expect((await storedProfile(page)).draftMode).toBe('ttt')
    await expectExplained(page, { summary: ['TTT paceline'], answer: ['225 W / TTT paceline (8 riders);'] })
    await expect(tab(page, 'TTT plan')).toBeVisible()

    const team = Number((await rerank(page, () => dragThumb(page, slider(page, 'Number of riders in the paceline'), -40))).query.get('tttRiders'))
    expect(team).toBeLessThan(8)
    // Until a pace is set the card says so, and it moves with the rider's power.
    await expect(paceNotSet(page)).toBeVisible()
    await expect(riderCard(page).getByText('W/kg · 225 W')).toBeVisible()
    await expect(clearPace(page)).toHaveCount(0)
    const power = Number((await rerank(page, () => dragThumb(page, slider(page, 'Rider power in watts'), 30))).query.get('powerW'))
    expect(power).toBeGreaterThan(225)
    await expect(riderCard(page).getByText(`${(power / 75).toFixed(1)} W/kg · ${power} W`)).toBeVisible()

    const pace = Number((await rerank(page, () => dragThumb(page, slider(page, CARD_PACE), 30))).query.get('tttClimbWkg'))
    expect(pace).toBeGreaterThan(0)
    await expect(paceNotSet(page)).toHaveCount(0)
    await expectExplained(page, { summary: ['TTT paceline'], answer: [`TTT paceline (${team} riders, ${pace.toFixed(1)} W/kg team climb pace);`] })
    // The plan prices its sectors for the same team the answer names.
    await tab(page, 'TTT plan').click()
    await expect(panel(page, 'TTT plan')).toContainText(`${team}-rider paceline, team climb pace ${pace.toFixed(1)} W/kg`)

    const cleared = await rerank(page, () => clearPace(page).click())
    expect(cleared.query.has('tttClimbWkg')).toBe(false)
    await expect(paceNotSet(page)).toBeVisible()
    await expect(riderCard(page).getByText(`W/kg · ${power} W`)).toBeVisible()
    expect(await storedProfile(page)).not.toHaveProperty('tttClimbWkg')
  })

  test('shows a pace cleared in the profile as not set in the card underneath', async ({ page }) => {
    await seedRiderProfile(page, { weightKg: 75, heightCm: 175, powerW: 225, draftMode: 'ttt', tttClimbWkg: 4.2 })
    await visit(page, ROUTE)
    await changeRider(page)
    await expect(riderCard(page).getByText('4.2 W/kg · 315 W')).toBeVisible()
    await riderCard(page).getByRole('link', { name: 'Edit profile' }).click()
    const dialog = profileDialog(page)
    await expect(dialog.getByText('Team climb pace: 4.2 W/kg', { exact: true })).toBeVisible()

    const { query } = await rerank(page, () => dialog.getByRole('button', { name: 'Go back to using my normal power' }).click())
    expect(query.has('tttClimbWkg')).toBe(false)
    await expect(dialog.getByText('Team climb pace: 3.0 W/kg (not set – your normal power)')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(paceNotSet(page)).toBeVisible()
    await expect(riderCard(page).getByText('3.0 W/kg · 225 W')).toBeVisible()
  })

  test('sets and clears the climb pace in the card for a solo rider on a TTT link', async ({ page }) => {
    await seedRiderProfile(page, { weightKg: 75, heightCm: 175, powerW: 225, draftMode: 'solo' })
    await visit(page, `${ROUTE}?draft=ttt`)
    await changeRider(page)

    // The profile edits the saved draft, so it has no paceline levers to show.
    await riderCard(page).getByRole('link', { name: 'Edit profile' }).click()
    const dialog = profileDialog(page)
    await expect(dialog.getByRole('button', { name: 'Default draft mode', exact: true })).toHaveText('Solo')
    await expect(dialog.getByRole('slider', { name: 'Riders in the paceline' })).toHaveCount(0)
    await expect(dialog.getByRole('slider', { name: PROFILE_PACE })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)

    await expect(slider(page, 'Number of riders in the paceline')).toBeVisible()
    const set = await rerank(page, () => dragThumb(page, slider(page, CARD_PACE), 30))
    expect(Number(set.query.get('tttClimbWkg'))).toBeGreaterThan(0)
    const cleared = await rerank(page, () => clearPace(page).click())
    expect(cleared.query.has('tttClimbWkg')).toBe(false)
    await expect(paceNotSet(page)).toBeVisible()
  })

  test('keeps a link\'s draft mode for the visit - marked, carried to the next page, restorable - and never stores it', async ({ page }) => {
    await seedRiderProfile(page, { weightKg: 80, heightCm: 180, powerW: 250, sprintPowerW: 700, draftMode: 'solo' })
    await visit(page, `${ROUTE}?draft=ttt`)
    await changeRider(page)
    const stored = await storedProfile(page)
    expect(stored.draftMode).toBe('solo')
    await expectExplained(page, { summary: ['TTT paceline'], answer: ['250 W / TTT paceline (8 riders);'] })
    await expect(restoreDraft(page)).toBeVisible()

    // An unrelated change during the visit stores nothing of the link's (issue #198).
    await rerank(page, () => haloSwitch(page).click())
    expect(await storedProfile(page)).toEqual(stored)

    // The card's lever shows the link's mode without re-reading storage,
    // reverting it or dropping it from the URL.
    const requests = countListingRequests(page)
    const count = requests()
    await expect(draftSelect(page)).toHaveText('TTT paceline')
    expect(new URL(page.url()).searchParams.get('draft')).toBe('ttt')
    expect(requests()).toBe(count)
    // The card marks the link's mode beside its own lever too.
    await expect(controlsRestoreDraft(page)).toBeVisible()

    // The profile dialog edits the DEFAULT, so it shows the saved mode, not the link's.
    await riderCard(page).getByRole('link', { name: 'Edit profile' }).click()
    await expect(page.getByRole('button', { name: 'Default draft mode', exact: true })).toHaveText('Solo')
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Default draft mode', exact: true })).toHaveCount(0)

    // The link's value follows the rider to the next ranking page and into
    // that page's URL, so a reload there reproduces it.
    await tab(page, 'Climbs and sprints').click()
    await panel(page, 'Climbs and sprints').getByRole('link').first().click()
    await page.waitForURL(/\/segments\/[^?]+\?draft=ttt/)
    await ready(page)
    await expectExplained(page, { summary: ['TTT paceline'], answer: ['TTT paceline (8 riders);'] })
    await visit(page, page.url())
    await expect(restoreDraft(page)).toBeVisible()
    await expectExplained(page, { summary: ['TTT paceline'], answer: ['TTT paceline (8 riders);'] })
    // ...and on to a route again, through the segment's host-route link.
    await page.locator('a[href^="/routes/"]').first().click()
    await page.waitForURL(/\/routes\/[^?]+\?draft=ttt/)
    await ready(page)
    await expectExplained(page, { summary: ['TTT paceline'], answer: ['TTT paceline (8 riders);'] })

    // Restoring drops the link's mode for the saved one: one refetch, a clean
    // URL, and still nothing stored.
    const { query } = await rerank(page, () => restoreDraft(page).click())
    expect(query.has('draftMode')).toBe(false)
    await expect(restoreDraft(page)).toHaveCount(0)
    expect(new URL(page.url()).searchParams.has('draft')).toBe(false)
    await expectExplained(page, { summary: ['Solo'], answer: ['250 W / solo;'] })
    expect(await storedProfile(page)).toEqual(stored)
  })

  test('keeps a link\'s category for the visit, carries it, and restores the saved one on request', async ({ page }) => {
    await visit(page, `${ROUTE}?category=tt`)
    await expect(categoryChip(page)).toHaveText('Time Trial')
    await expect(restoreCategory(page)).toBeVisible()
    await expectExplained(page, { summary: ['Time Trial'], answer: ['. Time Trial;'] })

    await tab(page, 'Climbs and sprints').click()
    await panel(page, 'Climbs and sprints').getByRole('link').first().click()
    await page.waitForURL(/\/segments\/[^?]+\?category=tt/)
    await ready(page)
    await expect(categoryChip(page)).toHaveText('Time Trial')
    await visit(page, page.url())
    await expect(categoryChip(page)).toHaveText('Time Trial')
    await expect(restoreCategory(page)).toBeVisible()

    const { query } = await rerank(page, () => restoreCategory(page).click())
    expect(query.get('category')).toBe('standard')
    await expect(categoryChip(page)).toHaveText('Standard (Road)')
    await expect(page.getByRole('combobox', { name: 'Bike category' })).toHaveText('Standard (Road)')
    await expect(restoreCategory(page)).toHaveCount(0)
    expect(new URL(page.url()).searchParams.has('category')).toBe(false)
    await expectExplained(page, { summary: ['Standard (Road)'], answer: ['. Standard (Road);'] })
    // Nothing was ever stored: no control was pressed.
    expect(await page.evaluate(() => localStorage.getItem('zwift-bikes:preferences'))).toBeNull()
  })

  test('says so while the browser refuses to save, and stores what waited once it can', async ({ page }) => {
    // Seeded first, so the profile is there before anything is refused.
    await seedRiderProfile(page, { weightKg: 80, heightCm: 180, powerW: 250 })
    await page.addInitScript(() => {
      const store = Storage.prototype.setItem
      const state = window as unknown as { refusing: boolean }
      state.refusing = true
      Storage.prototype.setItem = function (key: string, value: string) {
        if (state.refusing) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
        store.call(this, key, value)
      }
    })
    const refusedLine = (within: Page | Locator) => within.getByText(/This browser won't let the site save settings/).filter({ visible: true })
    const storedLine = riderCard(page).getByText('Stored in this browser only')
    await visit(page, ROUTE)
    await changeRider(page)
    await expect(storedLine).toBeVisible()
    await expect(refusedLine(page)).toHaveCount(0)

    await rerank(page, () => haloSwitch(page).click())
    await expect(refusedLine(page)).toHaveCount(1)
    await expect(storedLine).toHaveCount(0)
    await page.getByRole('button', { name: 'Hide rider settings' }).click()
    await expect(refusedLine(page)).toHaveCount(1)

    await changeRider(page)
    await riderCard(page).getByRole('link', { name: 'Edit profile' }).click()
    const profile = page.getByRole('dialog', { name: 'My Profile' })
    await expect(refusedLine(profile)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(profile).toHaveCount(0)

    await page.getByRole('link', { name: 'Edit garage' }).click()
    const garage = page.getByRole('dialog', { name: 'My Garage' })
    await expect(refusedLine(garage)).toHaveCount(1)

    // A save that works, of another record, takes what waited with it.
    await page.evaluate(() => {
      (window as unknown as { refusing: boolean }).refusing = false
    })
    await garage.getByRole('textbox', { name: 'Search bikes' }).fill('Specialized S-Works Tarmac SL9')
    await garage.getByRole('switch', { name: 'Mark Specialized S-Works Tarmac SL9 as owned' }).click()
    await expect(refusedLine(garage)).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(garage).toHaveCount(0)
    await expect(refusedLine(page)).toHaveCount(0)
    await expect(storedLine).toBeVisible()
    const stored = await page.evaluate(() => ({
      preferences: JSON.parse(localStorage.getItem('zwift-bikes:preferences') ?? '{}'),
      garage: JSON.parse(localStorage.getItem('zwift-bikes:garage') ?? '{}')
    }))
    expect(stored.preferences.includeHaloBikes).toBe(true)
    expect(Object.keys(stored.garage)).toHaveLength(1)
  })

  test('applies only the last of rapid slider releases', async ({ page }) => {
    await visit(page, ROUTE)
    const thumb = slider(page, 'Rider weight in kilograms')
    const responses: { weightKg: number, finishTimeSec: number }[] = []
    const pending = trackPendingListingRequests(page)
    page.on('response', (response) => {
      if (!isListingResponse(response) || !response.ok()) return
      void response.json().then((data: { combos: { finishTimeSec: number }[] }) => {
        responses.push({ weightKg: Number(new URL(response.url()).searchParams.get('weightKg')), finishTimeSec: data.combos[0]!.finishTimeSec })
      }).catch(() => {})
    })

    // Two releases back to back, the second while the first is still in flight.
    await dragThumb(page, thumb, 40)
    await dragThumb(page, thumb, 40)
    const final = Number(await thumb.getAttribute('aria-valuenow'))
    await expect.poll(pending, { timeout: 60_000 }).toBe(0)
    await ready(page)

    const last = responses.find(response => response.weightKg === final)
    expect(last).toBeTruthy()
    await expect(finishTime(page)).toHaveText(formatDuration(last!.finishTimeSec))
    await expectExplained(page, { summary: [`${final} kg`], answer: [`${final} kg / 175 cm / 225 W / solo`] })
  })

  test('keeps the previous results and says so when a refetch fails, then recovers on the next change', async ({ page }) => {
    await visit(page, ROUTE)
    const time = await finishTime(page).innerText()

    // The one stub in this file - the failure IS the condition under test.
    // Twice, not once: `$fetch` retries a GET that answers 500 one time by
    // itself (ofetch's default), so a single stubbed failure would heal
    // before the page ever saw it.
    await page.route('**/api/recommend/**', route => route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ statusCode: 500, message: 'stubbed failure' })
    }), { times: 2 })
    await haloSwitch(page).click()
    // `.first()`: the toast renders its title once for sighted readers and once in a live region.
    await expect(page.getByText('Couldn\'t update the results').first()).toBeVisible()
    await expect(finishTime(page)).toHaveText(time)
    // The applied rider stays with the results it still describes.
    await expectExplained(page, { summary: ['75 kg', '225 W'], answer: ['75 kg / 175 cm / 225 W / solo'] })

    const { data } = await rerank(page, () => haloSwitch(page).click())
    await expect(finishTime(page)).toHaveText(formatDuration(data.combos[0]!.finishTimeSec!))
  })
})

/** Counts recommend listing requests from now on - the way to assert that nothing was requested. */
function countListingRequests(page: Page) {
  let count = 0
  page.on('request', (request) => {
    if (isListingUrl(request.url())) count += 1
  })
  return () => count
}

/** How many recommend listing requests are still in flight, from now on. */
function trackPendingListingRequests(page: Page) {
  let pending = 0
  page.on('request', (request) => {
    if (isListingUrl(request.url())) pending += 1
  })
  const done = (request: { url: () => string }) => {
    if (isListingUrl(request.url())) pending -= 1
  }
  page.on('requestfinished', done)
  page.on('requestfailed', done)
  return () => pending
}

/**
 * The summary line, the visible answer and the FAQ structured data all
 * describe the rider the times were computed for. `summary` fragments are
 * checked against the summary line; `answer` fragments against the visible assumptions line AND the
 * structured answer, which must end with that very line.
 */
async function expectExplained(page: Page, expected: { summary: string[], answer: string[] }) {
  for (const fragment of expected.summary) await expect(riderSummary(page)).toContainText(fragment)
  for (const fragment of expected.answer) await expect(assumptions(page)).toContainText(fragment)
  // Polled, not read once: the head is patched a tick after the DOM, and a
  // client-side navigation leaves the previous page's FAQ in place until then.
  // Resolves to '' once they agree; otherwise both strings, so a failure
  // shows what disagreed.
  await expect.poll(async () => {
    const visible = normalise(await assumptions(page).innerText())
    const structured = normalise(await structuredAnswer(page) ?? '')
    const agree = structured.endsWith(visible) && expected.answer.every(fragment => visible.includes(fragment))
    return agree ? '' : `visible: ${visible}\nstructured: ${structured}`
  }, { message: 'the FAQ structured data ends with the visible assumptions line' }).toBe('')
}

const normalise = (text: string) => text.replace(/\s+/g, ' ').trim()

/** The FAQ answer in the page's JSON-LD, or undefined when there is none. */
async function structuredAnswer(page: Page) {
  return page.evaluate(() => {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      const schema = JSON.parse(script.textContent ?? '{}')
      if (schema['@type'] === 'FAQPage') return schema.mainEntity[0].acceptedAnswer.text as string
    }
    return undefined
  })
}

/** What `useRiderProfile` has stored, parsed - where a leaked link value would show up. */
async function storedProfile(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}'), PROFILE_KEY)
}

/** `formatDuration` as the pages render it - kept in step by the assertions above, not imported, so the spec stays free of app modules. */
function formatDuration(seconds: number): string {
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`
}

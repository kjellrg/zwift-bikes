import { expect, test, type Locator, type Page } from '@playwright/test'
import { EVENTS_SERVER_DAY, expectNoHorizontalOverflow, hydrated, isListingUrl, ready, servedEventsDay, visitPage } from './support'

/**
 * The events Discovery pages (issues #216, #257, #276, #279, #280): the hub that
 * lists every Race still to run across the Seasons, and a season page that
 * lists its own (see `CONTEXT.md`). Both rank
 * nothing and neither has a filter - a journey here asserts what a rider scans
 * and what a crawler is served, not a ranking.
 *
 * Both list only what is still to be run, decided twice: the server renders
 * with its own day (a build's, once prerendered), and after load the
 * browser's own clock takes over (`useToday`). Neither is the real date here.
 * The dev server renders on `EVENTS_SERVER_DAY`, which `playwright.config.ts`
 * pins, and every journey pins the browser's clock to that day or a later
 * one - so what the served HTML holds and what the page shows after load are
 * both fixed, against the real curated calendars (`shared/data/events/`).
 *
 * `setFixedTime` rather than `install`: only `Date` has to be deterministic
 * here, and freezing the timers with it would leave the app's own scheduling
 * waiting for a tick the test never grants.
 */

const SEASON = '/events/zrl-2026-27'
const ZRACING = '/events/zracing-2026'
const TOUR = '/events/tour-de-zwift-2027'
/** The page of a week of ZRL's round 1, and of a stage of ZRacing's September. */
const week = (number: number) => `${SEASON}/round-1-week-${number}`
const septemberStage = (number: number) => `${ZRACING}/september-stage-${number}`
/**
 * Mid-round 1: week 1 has been run, week 2 is next, rounds 3-4 are unannounced.
 * ZRacing's August round is over, and September's third stage is mid-window.
 */
const DURING = new Date(`${EVENTS_SERVER_DAY}T12:00:00Z`)
/** The day after ZRacing's September stage 3 closed (Sun 27 Sep). */
const STAGE_3_RUN = new Date('2026-09-28T00:30:00Z')
/** Past every race in ZRL's season. */
const AFTER = new Date('2027-05-01T12:00:00Z')
/**
 * ZRacing's and Tour de Zwift's last races run, and ZRL's round 3 too, with its
 * round 4 still to come: a season running and nothing to list. Holds while
 * WTRL has not announced round 4's routes.
 */
const ROUND_4_TO_COME = new Date('2027-02-17T12:00:00Z')
/** Years past the calendar, so that a season added later is over by then too. */
const LONG_AFTER = new Date('2030-01-01T12:00:00Z')

/**
 * A race's row on a season page, by the page it links to: "Week 2" and
 * "Stage 3" each name a row in more than one round.
 */
const raceRow = (page: Page, path: string) => page.locator('main section ol > li').filter({ has: page.locator(`a[href="${path}"]`) })
/** The row's way into its race page - the whole row, and absent for a race with no page yet. */
const raceLink = (page: Page, path: string) => page.locator(`main section ol > li a[href="${path}"]`)
/** The rows of an announced round's section, by its `#round-N` anchor. */
const roundRows = (page: Page, number: number) => page.locator(`main section#round-${number} ol > li`)
/** The header's counts of what is left, above the calendar. */
const headerStats = (page: Page) => page.locator('main ul').first()
/** A round with nothing announced, on its one line under "Not announced yet" - by its `#round-N` anchor. */
const unannouncedRound = (page: Page, number: number) => page.locator(`main li#round-${number}`)
const notAnnouncedYet = (page: Page) => page.locator('main section').filter({ has: page.getByRole('heading', { level: 2, name: 'Not announced yet' }) })
/**
 * `expected`, in the order `hrefs` has them: a check of order that a race the
 * calendar gains does not break.
 */
const inPageOrder = (hrefs: (string | null)[], expected: string[]) => hrefs.filter(href => expected.includes(href!))
/** Races of the hub's "Later" group on the server's day, by date, from all three seasons. */
const LATER = [
  `${ZRACING}/october-stage-1`,
  week(3),
  `${ZRACING}/october-stage-2`,
  week(4),
  week(6),
  `${SEASON}/round-2-week-1`,
  `${TOUR}/stage-1-short`,
  `${TOUR}/stage-1-long`
]
/** Whatever used to hold, or label, what has been run. None of it is on either page any more. */
async function expectNothingLabelledPast(page: Page) {
  await expect(page.getByRole('button', { name: /^Past (races|seasons)/ })).toHaveCount(0)
  await expect(page.getByText(/^(Past|Completed)$/)).toHaveCount(0)
}
async function visitAt(page: Page, path: string, time: Date) {
  await page.clock.setFixedTime(time)
  await visitPage(page, path)
}

/** One of the hub's date groups ("On now", "Next 7 days", "Later"), by its heading. */
const hubGroup = (page: Page, title: string): Locator =>
  page.locator('main section').filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) })
/** A group's rows, in order. */
const hubRows = (page: Page, title: string): Locator => hubGroup(page, title).locator('ol > li')
/** A series box under the hub's list, by its season's name. */
const seriesBox = (page: Page, season: string): Locator =>
  page.locator('main article').filter({ has: page.getByRole('link', { name: season, exact: true }) })

test.describe('event discovery', () => {
  // A dev server already on the port is reused, and one not started by
  // `playwright.config.ts` renders on the real date. Say so once, up front,
  // rather than let every journey fail against the wrong calendar day.
  test.beforeAll(async ({ playwright }, testInfo) => {
    const request = await playwright.request.newContext({ baseURL: testInfo.project.use.baseURL })
    const day = servedEventsDay(await (await request.get(SEASON)).text())
    await request.dispose()
    expect(day, `the dev server must be started with EVENTS_TODAY=${EVENTS_SERVER_DAY} - stop the one on the port and let Playwright start it`).toBe(EVENTS_SERVER_DAY)
  })

  test('lists the races still to run by date, grouped on now, next 7 days and later, each tagged with its series', async ({ page }) => {
    await visitAt(page, '/events', DURING)
    await expectNoHorizontalOverflow(page)

    // The headline names the series we cover, and claims no more.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The fastest bike for ZRL, ZRacing and TdZ races')
    await expect(page.getByText(/every Zwift race/i)).toHaveCount(0)
    // Events is a top-level nav item: no breadcrumb, and no season cards, round tiles or "Next race" strip.
    await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Next race' })).toHaveCount(0)
    await expect(page.getByRole('link', { name: /^Round \d/ })).toHaveCount(0)

    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['On now', 'Next 7 days', 'Later', 'The series'])
    await expect(hubGroup(page, 'On now')).toContainText('1 race')
    await expect(hubGroup(page, 'Next 7 days')).toContainText('2 races')

    // One list across the series, by date, each link named with its tag: one a race, or one a group where they differ.
    const links = (title: string) => hubRows(page, title).getByRole('link')
    await expect(links('On now')).toHaveAttribute('href', septemberStage(3))
    await expect(links('On now')).toHaveAccessibleName(/^ZRacing Stage 3 \(Zwift Racing Powered by DURA-ACE\), 21–27 Sep – Fastest bike for it$/)
    await expect(links('Next 7 days').nth(0)).toHaveAttribute('href', septemberStage(4))
    await expect(links('Next 7 days').nth(1)).toHaveAttribute('href', week(2))
    await expect(links('Next 7 days').nth(1)).toHaveAccessibleName(/^ZRL Round 1 Week 2, Tue 29 Sep?, A\/B\b/)
    await expect(links('Next 7 days').nth(2)).toHaveAttribute('href', `${week(2)}?group=1`)
    const later = await links('Later').evaluateAll(anchors => anchors.map(anchor => anchor.getAttribute('href')))
    expect(inPageOrder(later, LATER)).toEqual(LATER)
    // Rounds 3 and 4 have no routes, so no page and no row; the series box says where the season stands.
    await expect(page.locator(`a[href^="${SEASON}/round-4-"]`)).toHaveCount(0)
    await expect(hubGroup(page, 'Later')).not.toContainText('Round 4')

    // A row is the season page's: a tile per course, each with distance / climbing and its Silhouette.
    const week2 = hubRows(page, 'Next 7 days').nth(1)
    await expect(links('Next 7 days').nth(1)).toContainText(/A\/B\s*Innsbruckring, Innsbruck\s*4 laps · 35\.4 km \/ 309 m/)
    await expect(links('Next 7 days').nth(2)).toContainText(/C\/D\s*Innsbruckring, Innsbruck\s*3 laps · 26\.6 km \/ 232 m/)
    await expect(week2.locator('svg[data-silhouette]')).toHaveCount(2)
    // Once loaded, each row says how far off it is, by the rider's clock.
    await expect(hubRows(page, 'On now')).toContainText('ends Sun')
    await expect(hubRows(page, 'Next 7 days').nth(0)).toContainText('starts Mon')
    await expect(week2).toContainText('in 4 days')
    await expect(hubRows(page, 'Later').filter({ has: page.locator(`a[href="${week(3)}"]`) })).toContainText('in 11 days')

    await expectNothingLabelledPast(page)
    await links('Next 7 days').nth(1).click()
    await page.waitForURL(`**${week(2)}`)
  })

  test('says where each series stands, and links to its season, its organiser and its schedule', async ({ page }) => {
    await visitAt(page, '/events', DURING)
    const zrl = seriesBox(page, 'Zwift Racing League 2026/27')
    await expect(zrl.locator('li')).toHaveText([
      'Round 1, Fresh & Fast, runs until Tue 27 Oct.',
      'Round 2, Team Tempo, starts Tue 17 Nov. Its races are listed above.'
    ])
    await expect(zrl.getByRole('link', { name: 'Zwift Racing League 2026/27' })).toHaveAttribute('href', SEASON)
    // We complement the organisers, so their own page is one click away.
    await expect(zrl.getByRole('link', { name: 'WTRL' })).toHaveAttribute('href', /wtrl/)
    const zracing = seriesBox(page, 'ZRacing 2026')
    await expect(zracing.locator('li')).toHaveText([
      'September\'s stages, Zwift Racing Powered by DURA-ACE, run until Sun 4 Oct.',
      'October\'s stages, Tour of Watopia, start Mon 5 Oct. Its races are listed above.'
    ])
    await expect(zracing.getByRole('link', { name: 'Zwift', exact: true })).toHaveAttribute('href', /zwift\.com/)
    // A race the list cannot hold is named here, with the reason.
    await expect(seriesBox(page, 'Tour de Zwift 2027').locator('li')).toHaveText([
      'Starts Mon 4 Jan. Stage 5 long race is on a course that isn\'t in our route data, so we can\'t rank it.'
    ])

    await zrl.getByRole('link', { name: 'Full ZRL schedule' }).click()
    await page.waitForURL(`**${SEASON}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zwift Racing League 2026/27 schedule')
  })

  test('serves the groups in the HTML a crawler reads, and the relative dates only after load', async ({ page, request }) => {
    await visitAt(page, '/events', DURING)
    const html = await (await request.get('/events')).text()
    const served = await page.evaluate((html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return {
        heading: doc.querySelector('h1')?.textContent?.trim(),
        groups: [...doc.querySelectorAll('main section')].map(section => ({
          title: section.querySelector('h2')?.textContent?.trim(),
          links: [...section.querySelectorAll('ol > li a')].map(link => link.getAttribute('href'))
        })),
        title: doc.title,
        text: doc.querySelector('main')?.textContent ?? ''
      }
    }, html)
    expect(served.heading).toBe('The fastest bike for ZRL, ZRacing and TdZ races')
    expect(served.title).toBe('The fastest bike for ZRL, ZRacing and TdZ races | ZwiftBikes')
    // On the server's day, as the build would serve it: every race a real link.
    expect(served.groups.map(group => group.title)).toEqual(['On now', 'Next 7 days', 'Later', 'The series'])
    const [onNow, nextDays, later, series] = served.groups.map(group => group.links)
    expect(onNow).toEqual([septemberStage(3)])
    expect(nextDays).toEqual([septemberStage(4), week(2), `${week(2)}?group=1`])
    expect(inPageOrder(later!, LATER)).toEqual(LATER)
    expect(series).toEqual([])
    // "In 4 days" holds on one day only, so the served page does not say it.
    expect(served.text).not.toMatch(/ends Sun|starts Mon|in \d+ days|tomorrow/)
    expect(served.text).not.toMatch(/Past (races|seasons)|Completed/)
  })

  test('regroups the races by the rider\'s own clock once loaded', async ({ page }) => {
    // Served on a day stage 3 is on; read on the day after it closed.
    await visitAt(page, '/events', STAGE_3_RUN)
    await expect(page.locator(`a[href="${septemberStage(3)}"]`)).toHaveCount(0)
    await expect(hubRows(page, 'On now')).toHaveCount(1)
    await expect(hubRows(page, 'On now')).toContainText('Stage 4')
    await expect(hubRows(page, 'On now')).toContainText('ends Sun')
    const nextDays = hubRows(page, 'Next 7 days').filter({ has: page.locator(`a[href="${week(2)}"]`) })
    await expect(nextDays).toContainText('Round 1 Week 2')
    await expect(nextDays).toContainText('tomorrow')
    // October's first stage is now within the week; ZRL's week 3 is eight days off, so it is still later.
    await expect(hubGroup(page, 'Next 7 days').locator(`a[href="${ZRACING}/october-stage-1"]`)).toHaveCount(1)
    await expect(hubGroup(page, 'Later').locator(`a[href="${week(3)}"]`)).toHaveCount(1)
  })

  test('leaves a season off the hub once its last race has been run', async ({ page }) => {
    await visitAt(page, '/events', ROUND_4_TO_COME)
    // ZRacing and Tour de Zwift are over: no race, no series box. ZRL is not:
    // its round 4 has dates and no routes, so its box stays and the page says
    // why the list is empty rather than standing bare.
    const nothingToRank = page.getByText('None of the races announced so far is one we can rank – the series below say what is coming.')
    await expect(nothingToRank).toBeVisible()
    await expect(page.locator('main ol > li')).toHaveCount(0)
    await expect(seriesBox(page, 'ZRacing 2026')).toHaveCount(0)
    await expect(seriesBox(page, 'Tour de Zwift 2027')).toHaveCount(0)
    await expect(seriesBox(page, 'Zwift Racing League 2026/27')).toBeVisible()
    await expectNothingLabelledPast(page)

    // With every season over there is no box left, and the page says that instead.
    await visitAt(page, '/events', LONG_AFTER)
    await expect(page.getByText('No races are left to run on the calendars we cover. Check back when the next season is announced.')).toBeVisible()
    await expect(nothingToRank).toHaveCount(0)
    await expect(page.locator('main ol > li')).toHaveCount(0)
    await expect(page.locator('main article')).toHaveCount(0)
    await expectNothingLabelledPast(page)
  })

  test('keeps a failed fetch of the hub\'s races on screen with a retry, and the series boxes with it', async ({ page }) => {
    // Arrives client-side, from a season page, for the reasons the season
    // page's own test below gives.
    await visitAt(page, SEASON, DURING)
    await page.route('**/_payload.json*', route => route.abort())
    await page.route('**/api/events/**', route => route.fulfill({ status: 500, body: '{}' }))
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Events' }).click()
    await page.waitForURL('**/events')

    const notice = page.getByRole('alert').filter({ hasText: 'Couldn\'t load races.' })
    await expect(notice).toBeVisible()
    await expect(page.locator('main ol > li')).toHaveCount(0)
    // The boxes are read off the calendar itself, so they stand meanwhile.
    await expect(seriesBox(page, 'Zwift Racing League 2026/27')).toContainText('Round 1, Fresh & Fast, runs until Tue 27 Oct.')

    await page.unroute('**/api/events/**')
    await page.unroute('**/_payload.json*')
    await notice.getByRole('button', { name: 'Try again' }).click()
    await expect(notice).toHaveCount(0)
    await expect(hubRows(page, 'On now')).toContainText('Stage 3')
  })

  test('lands a link to a round of the season page clear of the header', async ({ page }) => {
    // A run race whose next race has no page yet links to its round (`nextRaceLink`).
    await visitAt(page, `${SEASON}#round-4`, DURING)
    // Nothing of round 4 is announced, so it is one line under "Not
    // announced yet" - and that line is where the link lands, clear of the
    // sticky header rather than under it: its own `scroll-mt`.
    const line = unannouncedRound(page, 4)
    await expect(line).toContainText('Round 4: Final Charge')
    await expect(line).toBeInViewport()
    expect((await line.boundingBox())!.y).toBeGreaterThan(64)
  })

  test('drops a run round from the season page, and its races from the hub', async ({ page }) => {
    // ZRacing's August round finished on 6 September; its September round has
    // not. The run one is not on the calendar at all - no heading, no rows.
    await visitAt(page, ZRACING, DURING)
    await expect(page.getByRole('heading', { level: 2, name: /Round 9/ })).toBeVisible()
    await expect(page.getByRole('heading', { name: /Round 8/ })).toHaveCount(0)
    await expect(page.locator('a[href^="/events/zracing-2026/stage-"]')).toHaveCount(0)
    // September's first two stages have been run; the third is mid-window
    // and still listed, and is the next race.
    await expect(page.locator('a[href="/events/zracing-2026/september-stage-1"]')).toHaveCount(0)
    await expect(page.locator('a[href="/events/zracing-2026/september-stage-2"]')).toHaveCount(0)
    await expect(raceRow(page, septemberStage(3))).toContainText('Next race')
    await expect(roundRows(page, 9).filter({ hasText: /Stage [12]/ })).toHaveCount(0)
    await expectNothingLabelledPast(page)

    // On the hub its stages are gone too, rather than standing there as "Past".
    await visitAt(page, '/events', DURING)
    await expect(page.locator('a[href^="/events/zracing-2026/stage-"]')).toHaveCount(0)
    await expect(page.getByText('Makuri Madness')).toHaveCount(0)
    await expectNothingLabelledPast(page)
  })

  test('drops a race that ends after the page was rendered, from the rider\'s own clock', async ({ page, request }) => {
    // The server renders on a day stage 3 is mid-window, so the served page
    // lists it as the next race.
    const html = await (await request.get(ZRACING)).text()
    expect(html).toContain('href="/events/zracing-2026/september-stage-3"')
    // The browser's clock is the day after its window closed, which is what
    // the page goes by once loaded: stage 3 goes and stage 4 becomes the next race.
    await visitAt(page, ZRACING, STAGE_3_RUN)
    await expect(raceRow(page, septemberStage(4))).toContainText('Next race')
    await expect(roundRows(page, 9).filter({ hasText: 'Stage 3' })).toHaveCount(0)
    await expect(page.locator(`a[href="${septemberStage(3)}"]`)).toHaveCount(0)

    // A week-long stage stays listed to the end of its last day.
    await visitAt(page, ZRACING, new Date('2026-09-27T23:30:00Z'))
    await expect(raceRow(page, septemberStage(3))).toContainText('Next race')
  })

  test('shows the season round by round, with the next race marked and run ones gone', async ({ page }) => {
    await visitAt(page, SEASON, DURING)
    await expectNoHorizontalOverflow(page)

    // The header counts what is left - week 1 has been run - and says how
    // far the calendar runs.
    await expect(headerStats(page)).toHaveText(/^5 races left in Round 1\s*18 more in Rounds 2-4\s*Calendar runs to Tue 6 Apr$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zwift Racing League 2026/27 schedule')
    // No search-result voice: this page has no filters.
    await expect(page.getByText(/races? found/)).toHaveCount(0)

    await expect(page.getByRole('heading', { level: 2, name: 'Round 1: Fresh & Fast' })).toBeVisible()

    // Week 1 has been run, so week 2 is marked the next race and week 1 is
    // nowhere on the page - not in its round, and not tucked away below.
    // Under its round's heading a row is named by its week alone.
    const next = raceRow(page, week(2))
    await expect(next).toContainText('Next race')
    await expect(next).not.toContainText('Round 1 Week 2')
    await expect(next).toContainText('Week 2')
    // A schedule row draws each course's Silhouette, as every listing does: two groups, two tiles.
    await expect(next.locator('svg[data-silhouette]')).toHaveCount(2)
    await expect(roundRows(page, 1).filter({ hasText: 'Week 1' })).toHaveCount(0)
    await expect(page.locator(`a[href="${week(1)}"]`)).toHaveCount(0)
    await expectNothingLabelledPast(page)
  })

  test('makes the whole card of a race with one course its one way in, and gives each group its own where they differ', async ({ page }) => {
    await visitAt(page, SEASON, DURING)
    // A/B and C/D ride different lap counts in week 2, so a tile and a link each.
    await expect(raceRow(page, week(2)).getByRole('link')).toHaveCount(2)
    await expect(raceRow(page, week(2)).locator('a a')).toHaveCount(0)
    await expect(raceLink(page, week(2))).toHaveAccessibleName(/^Round 1 Week 2, Tue 29 Sep?, A\/B – Fastest bike for it$/)
    await expect(raceRow(page, week(2)).locator(`a[href="${week(2)}?group=1"]`)).toContainText('3 laps')

    const row = raceRow(page, week(4))
    // One link, named for the race rather than for the cue it shows, and
    // no link inside it. The name is the race's full one, which holds the
    // "Week 4" the row shows: a link is heard away from its round's heading.
    await expect(row.getByRole('link')).toHaveCount(1)
    await expect(row.locator('a a')).toHaveCount(0)
    const link = raceLink(page, week(4))
    await expect(link).toHaveAccessibleName(/^Round 1 Week 4, Tue 13 Oct – Fastest bike for it$/)
    await expect(link).toContainText('All categories')

    // The card has a chevron, not a repeated cue, and the chevron turns
    // primary on hover - where there is a pointer that hovers at all.
    await expect(row.getByText('Fastest bike for it')).toHaveCount(0)
    const chevron = link.locator('[class*="chevron-right"]')
    await expect(chevron).toBeVisible()
    if (await page.evaluate(() => matchMedia('(hover: hover)').matches)) {
      const resting = await chevron.evaluate(element => getComputedStyle(element).color)
      await link.hover()
      await expect(chevron).not.toHaveCSS('color', resting)
    }

    // From the keyboard it shows the focus ring.
    await link.focus()
    await expect(link).toHaveCSS('outline-style', 'solid')

    // And a click anywhere on it - here its course, nowhere near the
    // chevron - opens the race.
    await link.getByText('Watopia Figure 8 Reverse').click()
    await page.waitForURL(`**${week(4)}`)
  })

  test('keeps a race on a course we cannot rank unlinked, saying why', async ({ page }) => {
    await visitAt(page, TOUR, DURING)
    // Stage 5's long race is on Ring Leader, which isn't in our route data:
    // nothing to rank, so no page. Its short race has one, and links.
    const stage5 = raceRow(page, `${TOUR}/stage-5-short`)
    const tile = stage5.locator('ul > li').filter({ hasText: 'Ring Leader' })
    await expect(tile.getByRole('link')).toHaveCount(0)
    await expect(tile).toContainText('57.7 km / 219 m')
    await expect(tile).toContainText('this course isn\'t in our route data')
    // Not a destination, so it does not answer a pointer as one.
    const resting = await tile.evaluate(element => getComputedStyle(element.firstElementChild!).backgroundColor)
    await tile.hover()
    expect(await tile.evaluate(element => getComputedStyle(element.firstElementChild!).backgroundColor)).toBe(resting)
  })

  test('lists a round with nothing announced as one line, not a row per race', async ({ page }) => {
    await visitAt(page, SEASON, DURING)
    // Round 1 has what is left of it race by race: weeks 2-6.
    const round1 = roundRows(page, 1)
    await expect(round1).toHaveCount(5)
    await expect(round1.first()).toContainText('Week 2')
    await expect(round1.last()).toContainText('Week 6')

    // Round 4 has dates and nothing else, so it is one line under a heading
    // that counts the races of the rounds below it - no heading of its own, no
    // placeholder rows.
    const notAnnounced = notAnnouncedYet(page)
    const lines = await notAnnounced.locator('li').allInnerTexts()
    const counted = lines.reduce((total, line) => total + Number(/(\d+) races,/.exec(line)?.[1]), 0)
    await expect(notAnnounced).toContainText(`${counted} races`)
    await expect(notAnnounced.locator('ol')).toHaveCount(0)
    const round4 = unannouncedRound(page, 4)
    await expect(round4).toContainText('Round 4: Final Charge')
    await expect(round4).toContainText('6 races, Tue 2 Mar – Tue 6 Apr')
    await expect(round4).toContainText('Routes to come from WTRL')
    await expect(page.getByRole('heading', { name: /^Round 4/ })).toHaveCount(0)
    await expect(page.getByText('Format to come')).toHaveCount(0)
  })

  test('keeps a season open past its last announced round, with the round to come not announced yet', async ({ page }) => {
    // Every race WTRL has announced has been run; round 4 has dates and no
    // routes. A month a monthly series has put on its calendar with no races
    // at all keeps its season open the same way (`events.test.ts`).
    await visitAt(page, SEASON, ROUND_4_TO_COME)
    await expect(page.getByText('Every race this season has been run')).toHaveCount(0)
    await expect(unannouncedRound(page, 4)).toContainText('Round 4: Final Charge')
    await expect(unannouncedRound(page, 4)).toContainText('Tue 2 Mar – Tue 6 Apr')
    await expect(page.getByRole('heading', { level: 2, name: /^Round [12]/ })).toHaveCount(0)
  })

  test('counts what is left from the rider\'s own clock once loaded', async ({ page, request }) => {
    // Served on a day week 2 is still to come...
    const html = await (await request.get(SEASON)).text()
    expect(html).toMatch(/>5<\/span>\s*races left in Round 1/)
    // ...and read on a day it has been run: one fewer left, and the row gone.
    await visitAt(page, SEASON, new Date('2026-09-30T12:00:00Z'))
    await expect(headerStats(page)).toHaveText(/^4 races left in Round 1\s*18 more in Rounds 2-4/)
    await expect(page.locator(`a[href="${week(2)}"]`)).toHaveCount(0)
    await expect(roundRows(page, 1).filter({ hasText: 'Week 2' })).toHaveCount(0)
    await expect(raceRow(page, week(3))).toContainText('Next race')
  })

  test('reaches a race page from its row and comes back', async ({ page }) => {
    await visitAt(page, SEASON, DURING)
    await raceLink(page, week(2)).click()
    await page.waitForURL(`**${week(2)}`)
    await hydrated(page)
    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Zwift Racing League 2026/27' }).click()
    await page.waitForURL(`**${SEASON}`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Zwift Racing League 2026/27 schedule')
  })

  test('says a season is over, and points to the hub, rather than reporting nothing found', async ({ page }) => {
    await visitAt(page, SEASON, AFTER)
    // Not "0 races found" and not "No races match your filters": this page has
    // no filters, and a finished season is an answer.
    await expect(page.getByText('Every race this season has been run')).toBeVisible()
    await expect(page.getByText('races found')).toHaveCount(0)
    // Nothing that has been run is listed, so there is no round and no row.
    await expect(page.getByRole('heading', { level: 2, name: /^Round/ })).toHaveCount(0)
    await expect(page.locator('main section ol > li')).toHaveCount(0)
    await expectNothingLabelledPast(page)
    // It points to where the races still to come are.
    await page.getByRole('link', { name: 'events page' }).click()
    await page.waitForURL('**/events')
  })

  test('keeps a failed calendar fetch on screen with a retry', async ({ page }) => {
    // Two doors to close. A direct visit is answered during the server
    // render, where a route stub cannot reach the fetch at all - so this
    // arrives from the hub, client-side. And Nuxt serves that navigation's
    // data out of the route's extracted payload, so the page never asks the
    // API unless the payload is gone too.
    await visitAt(page, '/events', DURING)
    await page.route('**/_payload.json*', route => route.abort())
    await page.route('**/api/events/**', route => route.fulfill({ status: 500, body: '{}' }))
    await seriesBox(page, 'Zwift Racing League 2026/27').getByRole('link', { name: 'Zwift Racing League 2026/27' }).click()
    await page.waitForURL(`**${SEASON}`)

    const notice = page.getByRole('alert').filter({ hasText: 'Couldn\'t load races.' })
    await expect(notice).toBeVisible()
    await expect(page.locator(`a[href="${week(2)}"]`)).toHaveCount(0)

    await page.unroute('**/api/events/**')
    await page.unroute('**/_payload.json*')
    const responded = page.waitForResponse(response => response.url().includes('/api/events/') && response.ok())
    await notice.getByRole('button', { name: 'Try again' }).click()
    await responded
    await expect(notice).toHaveCount(0)
    await expect(raceRow(page, week(2))).toContainText('Next race')
  })

  test('serves real race links in the HTML a crawler reads, and none that has been run', async ({ page, request }) => {
    await visitAt(page, SEASON, DURING)
    const html = await (await request.get(SEASON)).text()
    const served = await page.evaluate((html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      return {
        heading: doc.querySelector('h1')?.textContent?.trim(),
        raceLinks: [...doc.querySelectorAll('a[href^="/events/zrl-2026-27/"]')].map(link => link.getAttribute('href')),
        rows: [...doc.querySelectorAll('main section#round-1 ol > li')].map(row => row.textContent ?? ''),
        stats: [...doc.querySelector('main ul')?.children ?? []].map(stat => stat.textContent?.replace(/\s+/g, ' ').trim()),
        text: doc.querySelector('main')?.textContent ?? '',
        robots: doc.querySelector('meta[name="robots"]')?.getAttribute('content'),
        structuredData: [...doc.querySelectorAll('script[type="application/ld+json"]')].map(script => JSON.parse(script.textContent ?? '{}')['@type'])
      }
    }, html)
    expect(served.heading).toBe('Zwift Racing League 2026/27 schedule')
    // Round 1's races still to run on the server's day, weeks 2-6, every one a
    // real destination in the served markup - the calendar is not an empty
    // grid awaiting hydration.
    expect(served.raceLinks.filter(link => link!.includes('/round-1-')))
      .toEqual([week(2), `${week(2)}?group=1`, week(3), `${week(3)}?group=1`, week(4), week(5), week(6)])
    expect(served.raceLinks).toContain(`${SEASON}/round-2-week-1`)
    // Week 1 was run on Tue 22 Sep, before the server's day, so the served
    // page already leaves it out and does not count it: a crawler never sees it.
    expect(served.rows).toHaveLength(5)
    expect(served.rows.join(' ')).not.toContain('Week 1')
    expect(served.stats).toEqual(['5 races left in Round 1', '18 more in Rounds 2-4', 'Calendar runs to Tue 6 Apr'])
    expect(served.text).not.toMatch(/Past races|Completed/)
    // A season with races still to come is put forward as it always was
    // (issue #282 changes only a season that has been run, which the server's
    // day here is months short of: that is held in `sitemapUrls.test.ts` and
    // `events.test.ts`, through `getIndexedSeasons`).
    expect(served.robots).toMatch(/^index, follow/)
    expect(served.structuredData).toEqual(expect.arrayContaining(['BreadcrumbList', 'ItemList']))
  })
})

test.describe('fastest bike for every race', () => {
  const findButton = (page: Page) => page.getByRole('button', { name: /^(Find my bikes|Update results|Ranking…|Retry \d+ races?|Up to date)/ })
  const summary = (page: Page) => page.locator('[data-coverage]')
  /** A race's fastest setup on its card, inside its one link: a row's, or a stage tile's. */
  const cardLine = (page: Page, path: string) => page.locator(`main section ol a[href="${path}"] [data-race-bike]`)
  const cardLines = (page: Page) => page.locator('main [data-race-bike]')
  const tableRows = (page: Page) => page.getByRole('table').locator('tbody tr')
  /** Every recommend request the page sends from here on. */
  function recommendRequests(page: Page): URL[] {
    const requests: URL[] = []
    page.on('request', (request) => {
      if (isListingUrl(request.url())) requests.push(new URL(request.url()))
    })
    return requests
  }
  /** Late November: ZRacing has two stages of November left, and December's four, each on an assigned bike. */
  const SIX_TO_RUN = new Date('2026-11-23T12:00:00Z')
  /** A garage of one frame, so that "My garage only" has something to restrict. */
  async function seedGarage(page: Page) {
    await page.addInitScript(() => localStorage.setItem('zwift-bikes:garage', JSON.stringify({ 3371227947: 3 })))
  }

  test('asks for nothing until pressed, names each race\'s own answer, and is kept through a visit to one', async ({ page }) => {
    const requests = recommendRequests(page)
    await visitAt(page, TOUR, DURING)
    await expect(findButton(page)).toHaveText('Find my bikes')
    await expect(cardLines(page)).toHaveCount(0)
    await expect(page.getByRole('table')).toHaveCount(0)
    await expect(page.getByText('For the default rider, 75 kg at 225 W')).toBeVisible()
    expect(requests).toHaveLength(0)

    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    await expect(summary(page)).toContainText(/frames? covers? all 11 races: /)
    expect(requests).toHaveLength(11)
    await expectNoHorizontalOverflow(page)

    // The table lists every race still to run, the one with nothing to rank among them.
    await expect(tableRows(page)).toHaveCount(12)
    await expect(tableRows(page).filter({ hasText: 'Stage 5 long race' })).toContainText('this course isn\'t in our route data')

    const path = `${TOUR}/stage-1-long`
    const raceCard = page.locator(`main section ol a[href="${path}"]`)
    const onCard = (await cardLine(page, path).innerText()).replace(/\s+/g, ' ')
    const time = onCard.split(' · ').at(-1)!
    const names = onCard.split(' · ')[0]!.split(', ')
    await expect(raceCard).toHaveAccessibleName(new RegExp(`Your fastest: .+, ${time}$`))
    const tableRow = tableRows(page).filter({ has: page.locator(`a[href="${path}"]`) })
    await expect(tableRow).toContainText('Tropic Rush')
    for (const text of [...names, time]) await expect(tableRow).toContainText(text)

    await raceCard.click()
    await page.waitForURL(`**${path}`)
    await ready(page)
    await expect(page.locator('#ride-finish-time')).toHaveText(time)
    const recommendation = page.locator('section:has(#ride-recommendation-heading)')
    for (const name of names) await expect(recommendation).toContainText(name)

    const before = requests.length
    await page.goBack()
    await page.waitForURL(`**${TOUR}`)
    await expect(cardLine(page, path)).toContainText(time)
    await expect(cardLines(page)).toHaveCount(11)
    expect(requests).toHaveLength(before)
  })

  test('asks for nothing again when "My garage only" meets an empty garage, and says all bikes were used', async ({ page }) => {
    const requests = recommendRequests(page)
    await visitAt(page, ZRACING, SIX_TO_RUN)
    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    await expect(summary(page)).toContainText('4 more races are on an assigned bike')
    expect(requests).toHaveLength(6)
    await expect(page.getByText('Garage empty – showing all equipment')).toHaveCount(0)

    await page.getByRole('switch', { name: 'My garage only' }).click()
    await expect(page.getByText('Garage empty – showing all equipment')).toBeVisible()
    await expect(findButton(page)).toHaveText('Up to date')
    await expect(findButton(page)).toBeDisabled()
    expect(requests).toHaveLength(6)
  })

  test('marks the results out of date when the garage switch moves', async ({ page }) => {
    const requests = recommendRequests(page)
    await seedGarage(page)
    await visitAt(page, ZRACING, SIX_TO_RUN)
    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    expect(requests).toHaveLength(6)

    await page.getByRole('switch', { name: 'My garage only' }).click()
    await expect(page.getByText('Your rider, garage, filters or the calendar have changed since these results.')).toBeVisible()
    await expect(cardLines(page)).toHaveCount(6)
    expect(requests).toHaveLength(6)

    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    await expect(page.getByText('Your frames / all wheels. Other filters')).toBeVisible()
    await expect(cardLines(page).first()).toContainText(/\d:\d\d/)
    // An Assigned bike ranks the same whatever the garage filter says, so only the two other races are asked again.
    expect(requests.slice(6).map(url => url.searchParams.get('ownedOnly'))).toEqual(['true', 'true'])
  })

  test('keeps the races it ranked through a throttle, and retries only the rest', async ({ page }) => {
    await seedGarage(page)
    await visitAt(page, ZRACING, SIX_TO_RUN)
    let sent = 0
    await page.route(url => isListingUrl(url.toString()), async (route) => {
      if (++sent <= 2) return route.continue()
      await route.fulfill({ status: 429, headers: { 'retry-after': '8' }, body: '{}' })
    })
    await findButton(page).click()

    await expect(findButton(page)).toHaveText('Retry 4 races', { timeout: 60_000 })
    await expect(findButton(page)).toBeDisabled()
    await expect(page.getByText('Too many requests. You can retry in a minute.')).toBeVisible()
    await expect(cardLines(page).filter({ hasText: /\d:\d\d/ })).toHaveCount(2)
    await expect(cardLines(page).filter({ hasText: 'Not ranked yet.' })).toHaveCount(4)
    // Three at a time: the third was throttled, and nothing more was sent.
    expect(sent).toBe(3)

    // Settings changed during the wait: the button still says why it does nothing.
    const garageOnly = page.getByRole('switch', { name: 'My garage only' })
    await garageOnly.click()
    await expect(findButton(page)).toHaveText('Update results')
    await expect(findButton(page)).toBeDisabled()
    await expect(page.getByText('Too many requests. You can retry in a minute.')).toBeVisible()
    await garageOnly.click()

    await page.unrouteAll()
    const requests = recommendRequests(page)
    await expect(findButton(page)).toBeEnabled({ timeout: 15_000 })
    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    await expect(cardLines(page).filter({ hasText: /\d:\d\d/ })).toHaveCount(6)
    expect(requests).toHaveLength(4)
  })

  test('keeps its results in the browser, and asks only for what was never answered', async ({ page }) => {
    const requests = recommendRequests(page)
    await seedGarage(page)
    await visitAt(page, ZRACING, SIX_TO_RUN)
    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    const first = await cardLines(page).allInnerTexts()

    // A fresh visit finds them there, with nothing to ask for.
    await visitAt(page, ZRACING, SIX_TO_RUN)
    await expect(findButton(page)).toHaveText('Up to date')
    await expect(findButton(page)).toBeDisabled()
    await expect(cardLines(page)).toHaveText(first)
    expect(requests).toHaveLength(6)

    // Garage only asks for the two races it changes; going back asks for nothing.
    const garageOnly = page.getByRole('switch', { name: 'My garage only' })
    await garageOnly.click()
    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    expect(requests).toHaveLength(8)
    await garageOnly.click()
    await expect(findButton(page)).toHaveText('Up to date')
    await expect(page.getByText('Your frames / all wheels. Other filters')).toHaveCount(0)
    expect(requests).toHaveLength(8)
  })

  test('copies the results as text', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await visitAt(page, ZRACING, SIX_TO_RUN)
    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    const time = (await cardLines(page).first().innerText()).split('·').at(-1)!.trim()

    await page.getByRole('button', { name: 'Copy as text' }).click()
    await expect(page.getByText('Results copied', { exact: true }).first()).toBeVisible()
    const text = await page.evaluate(() => navigator.clipboard.readText())
    expect(text).toMatch(/^ZRacing 2026 – fastest bike for every race\nFor the default rider, 75 kg at 225 W\n/)
    expect(text).toContain(`– ${time}`)
    expect(text).toContain('(assigned bike)')
    expect(text).toMatch(/\/events\/zracing-2026$/)
  })

  test('asks for the category group once, where the races split riders, and opens a race on it', async ({ page, context }) => {
    const requests = recommendRequests(page)
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await visitAt(page, SEASON, DURING)
    await findButton(page).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Pick your category group first.' })).toBeVisible()
    expect(requests).toHaveLength(0)

    await page.getByRole('radio', { name: 'C/D' }).click()
    await findButton(page).click()
    await expect(findButton(page)).toHaveText('Up to date', { timeout: 60_000 })
    // Week 2's two groups ride different lap counts: A/B four of Innsbruckring, C/D three.
    const week2Request = requests.find(url => url.pathname.endsWith('/innsbruckring'))
    expect(week2Request?.searchParams.get('laps')).toBe('3')

    // So week 2 opens on the second group, and a race with one group as ever.
    const split = `${week(2)}?group=1`
    await expect(cardLine(page, split)).toContainText(/\d:\d\d/)
    await expect(cardLine(page, week(4))).toContainText(/\d:\d\d/)
    await expect(tableRows(page).filter({ hasText: 'Round 1 Week 2' }).getByRole('link')).toHaveAttribute('href', split)
    const time = (await cardLine(page, split).innerText()).split('·').at(-1)!.trim()

    const whose = 'For the default rider, 75 kg at 225 W, C/D category group'
    await expect(page.getByText(whose)).toBeVisible()
    await page.getByRole('button', { name: 'Copy as text' }).click()
    await expect(page.getByText('Results copied', { exact: true }).first()).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(`\n${whose}\n`)

    // Another group leaves these results on screen, still said to be C/D's.
    await page.getByRole('radio', { name: 'A/B' }).click()
    await expect(page.getByText('Your rider, garage, filters, category group or the calendar have changed since these results.')).toBeVisible()
    await expect(page.getByText(whose)).toBeVisible()

    await page.locator(`main section ol a[href="${split}"]`).click()
    await page.waitForURL(`**${split}`)
    await ready(page)
    await expect(page.locator('#ride-finish-time')).toHaveText(time)
  })

  test('is offered from the top of the events hub', async ({ page }) => {
    await visitAt(page, '/events', DURING)
    const link = page.locator('main h1 ~ p').getByRole('link', { name: 'Tour de Zwift 2027' })
    expect((await link.boundingBox())!.y).toBeLessThan((await page.getByRole('heading', { level: 2 }).first().boundingBox())!.y)
    await link.click()
    await page.waitForURL(`**${TOUR}`)
    await expect(findButton(page)).toBeVisible()
  })
})

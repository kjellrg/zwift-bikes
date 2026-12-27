import { formatDraftMode, RACE_FORMAT_LABELS, raceFormatPhrase, type RaceFormat } from './events'
import type { DraftMode } from './physics/draft'
import type { Ride } from './recommendQuery'

/**
 * Everything a page says about the Race format its Ride is ridden under (see
 * **Race format** and **Ride statement** in `CONTEXT.md`), in one wording.
 */
export interface RaceFormatRules {
  format: RaceFormat
  /** "Points race", as a crumb or a share card names it. */
  label: string
  /** "points race", "Race of Truth" - the format mid-sentence. */
  phrase: string
  /** Whether TT frames may not be started on - the chips' hidden TT category. */
  ttFramesBarred: boolean
  /** Why TT frames are barred, when they are: the Rider card's `ttBarred`. */
  ttBarredReason: string | undefined
  /** The draft the format is raced in, which the Ride is ranked in until the rider picks another: the Rider card's `formatDraft`. */
  draftMode: DraftMode
  /** Why there is no draft, when there is none: the Rider card's `draftLocked`. */
  draftLockedReason: string | undefined
  /** What leads the answer and the FAQ answer - see `rideRules` on `buildRecommendationAnswer`. */
  rulesLine: string
  /** What the TT rule does to the ranking, as the race page's Fact row notes it. */
  alert: string
  /** What the missing draft does to the ranking, when there is none. */
  soloNote: string | undefined
  /** What a scoring segment's link carries to the segment page (`?rules=`). */
  segmentLinkNote: string
}

/**
 * The rules a Ride's Race format fixes, worded once for every page that can
 * be told a format (issues #224, #318): a race page reads it off its own
 * race, a segment page off `?rules=`, and a rider following the link from
 * one to the other must not be given two accounts of the same rule. The
 * race page's words are the ones kept.
 *
 * Who does the barring differs and it matters to a rider reading the rules:
 * Zwift itself disables TT frames in points and scratch races, whereas WTRL
 * bans them by regulation from a Race of Truth - where having no draft
 * would otherwise be the TT bike's whole argument, so a rider is owed the
 * reason rather than just the verdict.
 *
 * Read off the Ride, which carries the format and the two rules
 * `rideRulesForFormat` derived from it; the format itself says who, what to
 * call it and which draft it is raced in. No format is no race, and then there is nothing to say.
 *
 * In `shared/` because the markdown twins state the same rules as their
 * pages, and server code cannot import from `app/`. The MCP tools keep their
 * own header (`formatRaceFormatAssumption`), written for a model.
 */
export function raceFormatRules(
  ride: Pick<Ride, 'raceFormat' | 'ttFramesAllowed' | 'draftingAllowed'> | undefined
): RaceFormatRules | undefined {
  const format = ride?.raceFormat
  if (!format) return undefined
  const phrase = raceFormatPhrase(format)
  const ttFramesBarred = ride.ttFramesAllowed === false
  const draftOff = ride.draftingAllowed === false

  // The clauses every sentence below is built from, so each rule is worded once.
  const ttClause = !ttFramesBarred
    ? `Zwift enables TT frames – and gives them draft – for ${phrase}s`
    : format === 'rot' ? `WTRL bans TT frames from a ${phrase}` : `Zwift disables TT frames for ${phrase}s`
  const draftClause = draftOff ? `WTRL turns the draft off for a ${phrase}` : undefined

  const alert = !ttFramesBarred
    ? `${ttClause}, so they are included in the ranking below.`
    : draftOff
      ? `${ttClause}, so this is raced on road bikes, and they are the only thing ranked below.`
      : `${ttClause}, so they are excluded from the ranking below. Everything listed is a bike you can actually start on.`
  const linkTail = !ttFramesBarred ? '' : draftOff ? ', with TT frames left out of it and no draft' : ', with TT frames left out of it'

  return {
    format,
    label: RACE_FORMAT_LABELS[format],
    phrase,
    ttFramesBarred,
    ttBarredReason: ttFramesBarred ? `${ttClause}.` : undefined,
    draftMode: formatDraftMode(format),
    draftLockedReason: draftClause && `${draftClause}.`,
    rulesLine: `${ttClause}.${draftClause ? ` ${draftClause}, so the time is for riding solo.` : ''}`,
    alert,
    soloNote: draftClause && `${draftClause}, so the ranking is ridden solo whatever your saved draft mode.`,
    segmentLinkNote: `The link carries this race's format, so that ranking is ridden as a ${phrase} too${linkTail}.`
  }
}

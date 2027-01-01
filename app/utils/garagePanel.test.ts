import { describe, expect, it } from 'vitest'
import type { GarageComparison, GarageComparisonSetup, GarageComparisonSplit } from '#shared/types/garageComparison'
import { gapText, garagePanel, roundedSplit, setupLabel, splitText, type GaragePanelInput } from './garagePanel'

const parts = (wheels: number, upgrades: number, frame: number): GarageComparisonSplit['parts'] =>
  [{ part: 'wheels', sec: wheels }, { part: 'upgrades', sec: upgrades }, { part: 'frame', sec: frame }]
const split = (values: GarageComparisonSplit['parts']): GarageComparisonSplit => ({ parts: values, upgradeStage: 5 })

describe('rounding a split', () => {
  it('shares the remainder so the parts add up to the gap as shown', () => {
    // Rounded one by one these would make 24.4; the gap is 24.3.
    const { total, parts: rounded } = roundedSplit(24.26, parts(11.72, 3.05, 9.49))
    expect(total).toBe(243)
    expect(rounded.map(row => row.units)).toEqual([117, 31, 95])
    expect(rounded.reduce((sum, row) => sum + row.units, 0)).toBe(total)
  })

  it('works in whole seconds from a minute up', () => {
    expect(gapText(59.94, 'slower')).toBe('59.9 s slower')
    expect(gapText(59.96, 'slower')).toBe('1:00 slower')
    const { total, parts: rounded } = roundedSplit(75.4, parts(30.4, 2.6, 42.4))
    expect(total).toBe(75)
    expect(rounded.reduce((sum, row) => sum + row.units, 0)).toBe(75)
    expect(splitText({ gapSec: 75.4, split: split(parts(70, 2.6, 2.8)), builtIn: false, bike: 'your Mine' }).segments!.map(segment => segment.text)).toEqual(['1:10', '2 s', '3 s'])
  })

  it('says a gap too small to show in words', () => {
    expect(gapText(0.049, 'slower')).toBe('less than 0.05 s slower')
    expect(gapText(-0.01, 'faster')).toBe('less than 0.05 s faster')
  })
})

describe('the words of a split', () => {
  it('draws a bar, names the largest part and states the order', () => {
    expect(splitText({ gapSec: 24.26, split: split(parts(11.72, 3.05, 9.49)), builtIn: false, bike: 'your Mine' })).toMatchObject({
      segments: [{ label: 'Wheels', text: '11.7 s' }, { label: 'Upgrades', text: '3.1 s' }, { label: 'Frame', text: '9.5 s' }],
      sentence: 'Wheels cost you the most here.',
      order: 'Counted in order: wheels, upgrades to stage 5, then frame.'
    })
  })

  it('leaves out a part that shows as zero, and fills the bar with a lone part', () => {
    expect(splitText({ gapSec: 12, split: split(parts(12, 0.01, -0.01)), builtIn: false, bike: 'your Mine' })).toEqual({
      segments: [{ part: 'wheels', label: 'Wheels', text: '12.0 s', weight: 120 }],
      sentence: 'All of it is the wheels.'
    })
    expect(splitText({ gapSec: 20, split: split(parts(0, 0, 20)), builtIn: true, bike: 'your Mine' })).toMatchObject({ segments: [{ part: 'frame' }], sentence: 'All of it is the frame and its wheels.' })
    expect(splitText({ gapSec: 10, split: split(parts(4, 0, 6)), builtIn: false, bike: 'your Mine' }).order).toBe('Counted in order: wheels, then frame.')
  })

  it('says that a built-in wheel comes with its frame', () => {
    const { segments, sentence } = splitText({ gapSec: 10, split: split(parts(2, 1, 7)), builtIn: true, bike: 'your Mine' })
    expect(segments!.at(-1)!.label).toBe('Frame and wheels')
    expect(sentence).toBe('The frame and its wheels cost you the most here.')
  })

  it('states the order of two parts or more where the frame part is negative', () => {
    const negative = (values: GarageComparisonSplit['parts'], showsFastestOutside?: boolean) =>
      splitText({ gapSec: values.reduce((total, part) => total + part.sec, 0), split: split(values), builtIn: false, bike: 'your Mine', showsFastestOutside }).order
    for (const outside of [false, true]) expect(negative(parts(10, 5, -2), outside)).toBe('Counted in order: wheels, then upgrades to stage 5.')
    expect(negative(parts(0, 5, -2))).toBeUndefined()
  })

  it('measures a negative frame part against the rider\'s own fastest setup, then the fastest', () => {
    expect(splitText({ gapSec: 0.4, split: split(parts(1, 0.8, -1.4)), builtIn: false, bike: 'your Specialized Tarmac SL9' }).sentence).toBe(
      'With better wheels and at stage 5, your Specialized Tarmac SL9 would be 1.8 s faster than your fastest setup today. That beats the fastest setup by 1.4 s.'
    )
  })

  it('draws only the parts that add time where one is negative', () => {
    expect(splitText({ gapSec: 13, split: split(parts(10, 5, -2)), builtIn: false, bike: 'your Mine' })).toEqual({
      segments: [{ part: 'wheels', label: 'Wheels', text: '10.0 s', weight: 100 }, { part: 'upgrades', label: 'Upgrades', text: '5.0 s', weight: 50 }],
      sentence: 'With better wheels and at stage 5, your Mine would be 15.0 s faster than your fastest setup today. That beats the fastest setup by 2.0 s.',
      order: 'Counted in order: wheels, then upgrades to stage 5.'
    })
    expect(splitText({ gapSec: 3, split: split(parts(0, 5, -2)), builtIn: false, bike: 'your Mine' })).toMatchObject({ segments: [{ part: 'upgrades' }], sentence: 'At stage 5, your Mine would be 5.0 s faster than your fastest setup today. That beats the fastest setup by 2.0 s.' })
  })
})

const setup = (over: Partial<GarageComparisonSetup>): GarageComparisonSetup => ({
  frameId: 1, frameName: 'Best', wheelsetName: 'Quick', wheelKey: 'quick', upgradeStage: 5,
  finishTimeSec: 1890, frameSource: 'unowned', wheelSource: 'unowned', ...over
})
const best = setup({})
const mine = setup({ frameId: 2, frameName: 'Mine', wheelsetName: 'Slow', wheelKey: 'slow', upgradeStage: 3, finishTimeSec: 1914.26, frameSource: 'owned', wheelSource: 'owned' })
const comparison: GarageComparison = { best, garage: { status: 'available', setup: mine, gapSec: 24.26, sameAsBest: false, split: split(parts(11.72, 3.05, 9.49)) } }
const panel = (over: Partial<GaragePanelInput>) => garagePanel({
  comparison, garageOnly: false, recommended: { frameId: 1, wheelKey: 'quick', finishTimeSec: 1890, upgradeStage: 5 }, hasEquipment: true, assigned: false, waiting: false, ...over
})

describe('the Garage panel', () => {
  it('shows the Garage\'s best behind the Recommendation', () => {
    expect(panel({})).toMatchObject({
      kind: 'gap', heading: 'Best in your garage', time: '31:54', gap: '24.3 s slower',
      frame: 'Mine, stage 3', wheels: 'Slow wheels', against: undefined, pins: { a: '1:quick', b: '2:slow' }
    })
  })

  it('turns round when the Recommendation is the Garage\'s own best', () => {
    expect(panel({ garageOnly: true, recommended: { frameId: 2, wheelKey: 'slow', upgradeStage: 3 } })).toMatchObject({
      heading: 'Fastest outside your garage', time: '31:30', gap: '24.3 s faster than your fastest setup', frame: 'Best, stage 5'
    })
  })

  it('turns round where the fastest setup is the same bike upgraded', () => {
    const upgraded = { ...mine, upgradeStage: 5, finishTimeSec: 1890 }
    expect(panel({
      comparison: { best: upgraded, garage: { status: 'available', setup: mine, gapSec: 24.26, sameAsBest: false, split: split([{ part: 'upgrades', sec: 24.26 }]) } },
      garageOnly: true,
      recommended: { frameId: 2, wheelKey: 'slow', upgradeStage: 3 }
    })).toMatchObject({
      heading: 'Fastest outside your garage',
      frame: 'Mine, stage 5',
      split: { segments: [{ part: 'upgrades' }], sentence: 'All of it is the upgrades.' }
    })
  })

  it('only draws the bar, turned round, should the timings leave a part negative', () => {
    const turned = splitText({ gapSec: 3, split: split(parts(1, 3, -1)), builtIn: false, bike: 'your Mine', showsFastestOutside: true })
    expect(turned.segments).toHaveLength(2)
    expect(turned.sentence).toBeUndefined()
  })

  it('stays on the Garage\'s side where "My garage only" is off and a search shows the Garage\'s setup', () => {
    expect(panel({ garageOnly: false, recommended: { frameId: 2, wheelKey: 'slow', upgradeStage: 3 } })).toMatchObject({
      heading: 'Best in your garage', gap: '24.3 s slower', against: 'Measured against the fastest setup: Best (stage 5) + Quick.'
    })
  })

  it('names what it measures against when the Recommendation is neither', () => {
    expect(panel({ recommended: { frameId: 9, wheelKey: 'quick' } })).toMatchObject({
      heading: 'Best in your garage', against: 'Measured against the fastest setup: Best (stage 5) + Quick.'
    })
  })

  it('asks for bikes with an empty Garage, without waiting for an answer', () => {
    expect(panel({ comparison: undefined, hasEquipment: false, waiting: true })).toEqual({ kind: 'prompt' })
    expect(panel({ comparison: { best, garage: { status: 'empty' } } })).toEqual({ kind: 'prompt' })
  })

  it('holds its place for a comparison on the way, and says when none came', () => {
    expect(panel({ comparison: undefined, waiting: true })).toEqual({ kind: 'pending' })
    expect(panel({ comparison: undefined, assigned: true, hasEquipment: false, waiting: true })).toEqual({ kind: 'pending' })
    expect(panel({ comparison: undefined })).toMatchObject({ kind: 'note' })
  })

  it('is absent with no Recommendation or nothing eligible', () => {
    expect(panel({ recommended: undefined })).toBeUndefined()
    expect(panel({ comparison: { best: null, garage: { status: 'no-eligible' } } })).toBeUndefined()
  })

  it('names the Garage frame in the sentence, and not as the rider\'s when supplied', () => {
    const negative = (over: Partial<GarageComparisonSetup>): GarageComparison => ({
      best,
      garage: { status: 'available', setup: { ...mine, ...over }, gapSec: 3, sameAsBest: false, split: split(parts(10, 5, -12)) }
    })
    expect(panel({ comparison: negative({}) })).toMatchObject({ split: { sentence: expect.stringContaining(', your Mine would be 15.0 s faster') } })
    expect(panel({ comparison: negative({ frameSource: 'supplied' }) })).toMatchObject({ split: { sentence: expect.stringContaining(', the Mine would be') } })
  })

  it('says on the frame that the organiser supplies it', () => {
    const supplied: GarageComparison = { best, garage: { status: 'available', setup: { ...mine, frameSource: 'supplied' }, gapSec: 24.26, sameAsBest: false } }
    expect(panel({ comparison: supplied })).toMatchObject({ frame: 'Mine, stage 3 (frame supplied by the organiser)', wheels: 'Slow wheels' })
  })

  it('is absent where the Garage already holds the fastest setup, supplied or not, from either side', () => {
    const supplied: GarageComparisonSetup[] = [{ ...best, frameSource: 'supplied', wheelSource: 'built-in' }, { ...best, frameSource: 'supplied', wheelSource: 'owned' }]
    for (const held of [best, ...supplied]) {
      const comparison: GarageComparison = { best, garage: { status: 'available', setup: held, gapSec: 0, sameAsBest: true } }
      for (const recommended of [{ frameId: 1, wheelKey: 'quick', upgradeStage: 5 }, { frameId: 9 }]) expect(panel({ comparison, recommended })).toBeUndefined()
    }
  })

  it('says what is missing, ineligible or inconsistent', () => {
    const garage = (value: GarageComparison['garage']) => panel({ comparison: { best, garage: value } })
    expect(garage({ status: 'missing-parts', missing: ['wheels'] })).toEqual({ kind: 'missing', text: 'Missing wheels to compare.' })
    expect(garage({ status: 'no-eligible' })).toEqual({ kind: 'note', text: 'Nothing here is eligible for this ride.' })
    expect(garage({ status: 'available', setup: mine, gapSec: -3, sameAsBest: false })).toMatchObject({ text: expect.stringContaining('inconsistent') })
  })

  it('is hidden under "My garage only" when the Garage beats everything at stage 5', () => {
    const garage = { status: 'available' as const, setup: mine, gapSec: -0.02, sameAsBest: false }
    expect(panel({ comparison: { best, garage }, garageOnly: true })).toBeUndefined()
  })

  it('labels a setup the organiser supplies', () => {
    expect(setupLabel(setup({ frameSource: 'supplied' }))).toBe('Best (stage 5) (frame supplied by the organiser) + Quick')
    expect(setupLabel(setup({ frameSource: 'supplied', wheelSource: 'built-in', wheelsetName: undefined }))).toBe('Best (stage 5) (supplied by the organiser)')
  })
})

import { describe, expect, it } from 'vitest'
import { getRouteBySlug } from '#shared/utils/catalog'
import { courseFacts } from '#shared/utils/courseFacts'
import { rideForRoute } from '#shared/utils/recommendRide'
import { finishLabel } from '#shared/utils/courseFinish'
import { sectionLabels } from './courseMarks'
import { layoutLabels, placeNames, spread, textWidth } from './labelLayout'

const HARD = [['tire-bouchon', 1], ['yorkshire-double-loop', 1], ['tropic-rush', 1], ['the-classic', 4]] as const

/** Drawn widths in Archivo, read in Chromium: text, px, semibold, width. The longest names and lines of the catalog are among them. */
const MEASURED = [
  ['Temple KOM from Fishing Village Side, 15 times', 15, true, 328],
  ['Mayan Mountainside KOM Rev.', 15, true, 214],
  ['Climb and Yorkshire KOM Rev.', 15, true, 207],
  ['3 climbs and ramps, 10 times', 15, true, 200],
  ['Uphill finish', 15, true, 82],
  ['Temple KOM from Fishing Village Side', 13, false, 219],
  ['990 m at +3.3%, 200 m at +6.1%', 13, false, 187],
  ['Last one ends 12.5 km to go', 13, false, 160],
  ['Last 300 m: +3.2%', 13, false, 108]
] as const

describe('textWidth', () => {
  it.each(MEASURED)('never underestimates %s, nor by much over', (text, px, semibold, drawn) => {
    expect(textWidth(text, px, semibold)).toBeGreaterThanOrEqual(drawn)
    expect(textWidth(text, px, semibold)).toBeLessThan(drawn * 1.2)
  })
})

describe('spread', () => {
  it('leaves boxes that fit where they want to be', () => {
    expect(spread([{ want: 10, width: 20 }, { want: 60, width: 20 }], 100)).toEqual([10, 60])
  })

  it('parts overlapping boxes about their middle and keeps them inside', () => {
    expect(spread([{ want: 40, width: 20 }, { want: 40, width: 20 }], 100, 10)).toEqual([25, 55])
    expect(spread([{ want: -10, width: 20 }, { want: 95, width: 20 }], 100, 10)).toEqual([0, 80])
  })
})

describe('layoutLabels', () => {
  it.each(HARD)('keeps the labels of %s apart and on the plot at every width', (slug, laps) => {
    const facts = courseFacts(rideForRoute(getRouteBySlug(slug)!, laps))
    for (const width of [700, 940, 1096]) {
      const { sections, finish } = layoutLabels(sectionLabels(facts), finishLabel(facts.finish), width)
      expect(sections).toHaveLength(facts.keySections.length)
      // The offset from the mark places the label where the fraction does, and no further from it on a wider plot.
      for (const { item, centre, offset } of sections) expect(item.at * width + offset).toBeCloseTo(centre * width, 6)
      const boxes = [...sections, finish].map(box => ({ left: box.centre * width - box.width / 2, right: box.centre * width + box.width / 2 }))
      expect(boxes[0]!.left).toBeGreaterThanOrEqual(-1e-6)
      expect(boxes.at(-1)!.right).toBeCloseTo(width, 6)
      for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.left).toBeGreaterThanOrEqual(boxes[i - 1]!.right + 13.9)
    }
  })
})

describe('placeNames', () => {
  it('keeps a name inside the edges and drops one that would overlap an earlier one', () => {
    const placed = placeNames([{ name: 'Tower Sprint Rev.', at: 1 }, { name: 'Railway Sprint', at: 0.2 }, { name: 'Shisa Sprint', at: 0.21 }], 700)
    expect(placed.map(item => item.name)).toEqual(['Tower Sprint Rev.', 'Railway Sprint'])
    expect(placed[0]!.centre).toBeLessThan(1)
  })
})

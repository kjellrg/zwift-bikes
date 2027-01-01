/**
 * Where the text over and under a Course hero goes, worked out without
 * measuring, so the server and the browser place it alike and nothing moves on
 * hydration. A layout is solved for the narrowest width of its breakpoint and
 * drawn in percentages: a wider plot only spreads it.
 */

/** Advance widths in ems of Archivo at its normal width, rounded up; digits are tabular. */
const EM: [RegExp, number][] = [
  [/[ijl.,:;'’|!]/, 0.3],
  [/[ frtI()/-]/, 0.4],
  [/[mwMW]/, 0.9],
  [/[A-ZÀ-Þ]/, 0.72],
  [/[%]/, 0.92],
  [/[0-9+]/, 0.62]
]

/** An estimate that errs wide, from the table above; `labelLayout.test.ts` holds it to widths measured in a browser. */
export function textWidth(text: string, px: number, semibold = false): number {
  const ems = [...text].reduce((sum, char) => sum + (EM.find(([set]) => set.test(char))?.[1] ?? 0.58), 0)
  return Math.ceil(ems * px * (semibold ? 1 : 0.96))
}

const NAME_PX = 15
const TEXT_PX = 13
/** The room the flag icon takes before the finish's name. */
const FLAG_PX = 20
const GAP = 14

interface LabelLine {
  text: string
  name: boolean
}

interface LabelText {
  name: string
  detail: string
  when?: string
}

interface PlacedLabel<T> {
  item: T
  lines: LabelLine[]
  width: number
  /** The label's centre as a fraction of the plot, at the width solved for. */
  centre: number
  /** Pixels from its mark to its centre, which stay enough on a wider plot. */
  offset: number
}

const lineWidth = (line: LabelLine, flag: boolean) => line.name
  ? textWidth(line.text, NAME_PX, true) + (flag ? FLAG_PX : 0)
  : textWidth(line.text, TEXT_PX)

const boxWidth = (lines: LabelLine[], flag: boolean) => Math.max(...lines.map(line => lineWidth(line, flag)))

/** A line in two, at its comma, before its distance to go or after its "and". */
function halves(text: string): string[] | undefined {
  const comma = text.indexOf(', ')
  if (comma > 0) return [text.slice(0, comma + 1), text.slice(comma + 2)]
  const toGo = /^(.*ends) (.+ to go|at the line)$/i.exec(text)
  if (toGo) return [toGo[1]!, toGo[2]!]
  const and = text.indexOf(' and ')
  return and > 0 ? [text.slice(0, and + 4), text.slice(and + 5)] : undefined
}

/** Wraps the widest lines until the labels fit side by side, or nothing is left to wrap. */
function fit(boxes: { lines: LabelLine[], flag: boolean }[], width: number) {
  const total = () => boxes.reduce((sum, box) => sum + boxWidth(box.lines, box.flag) + GAP, -GAP)
  while (total() > width) {
    const candidates = boxes.flatMap(box => box.lines.flatMap((line, at) => {
      const parts = halves(line.text)
      return parts && lineWidth(line, box.flag) === boxWidth(box.lines, box.flag) ? [{ box, at, parts, name: line.name }] : []
    })).sort((a, b) => boxWidth(b.box.lines, b.box.flag) - boxWidth(a.box.lines, a.box.flag))
    const widest = candidates[0]
    if (!widest) return
    widest.box.lines.splice(widest.at, 1, ...widest.parts.map(text => ({ text, name: widest.name })))
  }
}

/**
 * The left edges, in order, that move each box least from where it wants to be
 * while none overlap and none leaves `0..width`: isotonic regression on the
 * positions less the room taken before them, then clamped to the ends.
 */
export function spread(boxes: { want: number, width: number }[], width: number, gap = GAP): number[] {
  let before = 0
  const offsets = boxes.map((box) => {
    const offset = before
    before += box.width + gap
    return offset
  })
  const pools: { sum: number, count: number }[] = []
  for (const [i, box] of boxes.entries()) {
    pools.push({ sum: box.want - offsets[i]!, count: 1 })
    while (pools.length > 1) {
      const last = pools[pools.length - 1]!
      const previous = pools[pools.length - 2]!
      if (previous.sum / previous.count <= last.sum / last.count) break
      previous.sum += last.sum
      previous.count += last.count
      pools.pop()
    }
  }
  const room = width - (before - gap)
  const shifts = pools.flatMap(pool => Array.from({ length: pool.count }, () => Math.min(room, Math.max(0, pool.sum / pool.count))))
  return shifts.map((shift, i) => shift + offsets[i]!)
}

/** The Key section labels in one row, and the finish's against the right edge. */
export function layoutLabels<T extends LabelText & { at: number }>(items: T[], finish: LabelText, width: number): { sections: PlacedLabel<T>[], finish: PlacedLabel<LabelText> } {
  const boxesOf = (label: LabelText, flag: boolean) => ({
    flag,
    lines: [
      { text: label.name, name: true },
      { text: label.detail, name: false },
      ...(label.when ? [{ text: label.when, name: false }] : [])
    ]
  })
  const sections = items.map(item => boxesOf(item, false))
  const end = boxesOf(finish, true)
  fit([...sections, end], width)
  const endWidth = boxWidth(end.lines, true)
  const widths = sections.map(box => boxWidth(box.lines, false))
  const lefts = spread(items.map((item, i) => ({ want: item.at * width - widths[i]! / 2, width: widths[i]! })), width - endWidth - GAP)
  return {
    sections: items.map((item, i) => {
      const middle = lefts[i]! + widths[i]! / 2
      return { item, lines: sections[i]!.lines, width: widths[i]!, centre: middle / width, offset: middle - item.at * width }
    }),
    finish: { item: finish, lines: end.lines, width: endWidth, centre: (width - endWidth / 2) / width, offset: -endWidth / 2 }
  }
}

interface MarkName {
  name: string
  /** Where its stretch is, as a fraction of the plot. */
  at: number
}

/** One row of names, each centred on its mark but kept inside; one that would overlap an earlier one is left out. */
export function placeNames<T extends MarkName>(items: T[], width: number): (T & { centre: number })[] {
  const taken: { centre: number, half: number }[] = []
  return items.flatMap((item) => {
    const half = textWidth(item.name, TEXT_PX) / 2
    const centre = Math.min(width - half, Math.max(half, item.at * width))
    if (taken.some(other => Math.abs(other.centre - centre) < other.half + half + 8)) return []
    taken.push({ centre, half })
    return [{ ...item, centre: centre / width }]
  })
}

import { describe, expect, it } from 'vitest'
import { gapAxisMax, gapAxisPosition, gapAxisTickLabel, gapAxisValueText } from './gapAxis'

describe('gapAxisMax', () => {
  it('rounds the largest gap up to a nice step', () => {
    expect(gapAxisMax(17.3)).toBe(20)
    expect(gapAxisMax(20)).toBe(20)
    expect(gapAxisMax(21)).toBe(30)
    expect(gapAxisMax(45)).toBe(60)
    expect(gapAxisMax(67)).toBe(90)
    expect(gapAxisMax(91)).toBe(120)
  })

  it('is never narrower than ten seconds', () => {
    expect(gapAxisMax(1.66)).toBe(10)
    expect(gapAxisMax(0)).toBe(10)
    expect(gapAxisMax(Number.NaN)).toBe(10)
  })

  it('rounds past the steps up to whole hours', () => {
    expect(gapAxisMax(3600)).toBe(3600)
    expect(gapAxisMax(3700)).toBe(7200)
  })
})

describe('gapAxisTickLabel', () => {
  it('prints minutes only where the scale is whole ones', () => {
    expect(gapAxisTickLabel(0)).toBe('0 s')
    expect(gapAxisTickLabel(30)).toBe('30 s')
    expect(gapAxisTickLabel(90)).toBe('90 s')
    expect(gapAxisTickLabel(120)).toBe('2 min')
  })
})

describe('gapAxisPosition', () => {
  it('plots a gap as a share of the scale', () => {
    expect(gapAxisPosition(5, 20)).toEqual({ position: 0.25, beyond: false })
    expect(gapAxisPosition(20, 20)).toEqual({ position: 1, beyond: false })
  })

  it('pins a gap past the scale to the edge and says so', () => {
    expect(gapAxisPosition(25, 20)).toEqual({ position: 1, beyond: true })
  })

  it('puts the leader at zero', () => {
    expect(gapAxisPosition(0, 20)).toEqual({ position: 0, beyond: false })
    expect(gapAxisPosition(-1, 20)).toEqual({ position: 0, beyond: false })
  })
})

describe('gapAxisValueText', () => {
  it('says the gap against the scale, or that there is none', () => {
    expect(gapAxisValueText('+0.32 s', 10)).toBe('0.32 s behind, on a 10 s scale')
    expect(gapAxisValueText('+2:10', 90, true)).toBe('beyond the 90 s scale')
    expect(gapAxisValueText('fastest', 10)).toBe('fastest')
  })
})

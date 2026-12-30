import { describe, expect, it } from 'vitest'
import { gapChart } from './gapChart'

const points = Array.from({ length: 101 }, (_, i) => ({ atM: i * 100, gapSec: i / 10 }))
const label = (fromM: number, toM: number, zoomed = false) => gapChart(points, { name: 'KOM', fromM, toM }, undefined, zoomed).effortLabel

describe('gapChart effort label', () => {
  it('sits on the side of the shading with more room', () => {
    expect(label(6000, 7000)).toEqual({ text: 'KOM →', style: { right: '40%', maxWidth: '60%' } })
    expect(label(1000, 2000)).toEqual({ text: '← KOM', style: { left: '20%', maxWidth: '80%' } })
    expect(label(4000, 4500)).toEqual({ text: '← KOM', style: { left: '45%', maxWidth: '55%' } })
  })

  // Alpe du Zwift and Ventoux KOM start early and end at the line, leaving nothing after them.
  it('goes inside the shading when neither side has room', () => {
    expect(label(3000, 10_000)).toEqual({ text: 'KOM', style: { left: '30%', maxWidth: '70%' } })
    expect(label(1000, 10_000)).toEqual({ text: 'KOM', style: { left: '10%', maxWidth: '90%' } })
  })
})

describe('gapChart elevation', () => {
  it('holds the end elevations where the profile stops short of the chart', () => {
    const profile = [{ distanceM: 1000, elevationM: 0 }, { distanceM: 9000, elevationM: 100 }]
    const { area } = gapChart(points, { name: 'KOM', fromM: 4000, toM: 5000 }, profile, false)
    expect(area).toBe('M0,80 L0.0,72.0 L100.0,72.0 L900.0,16.0 L1000.0,16.0 L1000,80 Z')
  })
})

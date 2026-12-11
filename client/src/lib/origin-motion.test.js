import { describe, expect, it } from 'vitest'
import {
  attachedEdge,
  edgeShift,
  freshOrigin,
  MAX_START_SCALE,
  MIN_START_SCALE,
  ORIGIN_TTL_MS,
  originOffset,
  popupTransformOrigin,
  startScale,
} from './origin-motion'

const dialog = { x: 400, y: 200, width: 400, height: 300 } // centre 600,350

describe('originOffset', () => {
  it('moves the resting centre onto the origin centre', () => {
    const button = { x: 40, y: 600, width: 100, height: 40 } // centre 90,620
    expect(originOffset(button, dialog)).toEqual({ x: -510, y: 270 })
  })
  it('is zero when the origin sits at the resting centre', () => {
    expect(originOffset({ x: 590, y: 340, width: 20, height: 20 }, dialog)).toEqual({ x: 0, y: 0 })
  })
})

describe('startScale', () => {
  it('roughly matches the origin size', () => {
    const card = { x: 0, y: 0, width: 200, height: 150 } // a quarter of the area
    expect(startScale(card, dialog)).toBeCloseTo(0.5)
  })
  it('clamps a tiny origin to the minimum', () => {
    expect(startScale({ x: 0, y: 0, width: 0, height: 0 }, dialog)).toBe(MIN_START_SCALE)
  })
  it('clamps an origin larger than the surface to the maximum', () => {
    expect(startScale({ x: 0, y: 0, width: 1200, height: 900 }, dialog)).toBe(MAX_START_SCALE)
  })
  it('survives a zero-size surface', () => {
    expect(startScale(dialog, { x: 0, y: 0, width: 0, height: 0 })).toBe(MAX_START_SCALE)
  })
})

describe('freshOrigin', () => {
  const rec = { rect: dialog, el: null, at: 1000 }
  it('returns a recent origin', () => {
    expect(freshOrigin(rec, 1000 + ORIGIN_TTL_MS)).toBe(rec)
  })
  it('ignores a stale origin', () => {
    expect(freshOrigin(rec, 1000 + ORIGIN_TTL_MS + 1)).toBeNull()
  })
  it('ignores a missing origin and one from the future', () => {
    expect(freshOrigin(null, 1000)).toBeNull()
    expect(freshOrigin(rec, 999)).toBeNull()
  })
})

describe('popupTransformOrigin', () => {
  it('uses the top edge, under the trigger, for a menu below its trigger', () => {
    const trigger = { x: 100, y: 10, width: 80, height: 30 } // centre 140,25
    const menu = { x: 100, y: 44, width: 200, height: 160 }
    expect(popupTransformOrigin(trigger, menu)).toBe('40px 0px')
  })
  it('uses the bottom-right corner for a menu above and left of its trigger', () => {
    const trigger = { x: 500, y: 500, width: 40, height: 40 }
    const menu = { x: 300, y: 300, width: 180, height: 180 }
    expect(popupTransformOrigin(trigger, menu)).toBe('180px 180px')
  })
})

describe('attachedEdge / edgeShift', () => {
  const vp = { width: 1200, height: 800 }
  it('finds the edge a sheet is attached to', () => {
    expect(attachedEdge({ x: 800, y: 0, width: 400, height: 800 }, vp)).toBe('right')
    expect(attachedEdge({ x: 0, y: 500, width: 1200, height: 300 }, vp)).toBe('bottom')
  })
  it('shifts out past that edge', () => {
    expect(edgeShift('right', 400)).toEqual({ x: 400, y: 0 })
    expect(edgeShift('top', 24)).toEqual({ x: 0, y: -24 })
  })
})

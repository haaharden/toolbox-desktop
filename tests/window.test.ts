import { expect, it, vi } from 'vitest'
import { restoreBounds } from '../apps/host/src/main/window'

vi.mock('electron', () => {
  const primary = { workArea: { x: 0, y: 0, width: 1280, height: 760 } }
  const left = { workArea: { ...primary.workArea, x: -1280, y: -100 } }
  const right = { workArea: { ...primary.workArea, x: 1280 } }
  return {
    screen: {
      getAllDisplays: () => [left, primary, right],
      getDisplayMatching: ({ x, width }: { x: number; width: number }) => {
        const center = x + width / 2
        return center < 0 ? left : center < 1280 ? primary : right
      },
      getDisplayNearestPoint: () => primary,
      getCursorScreenPoint: () => ({ x: 500, y: 300 }),
    },
  }
})

it('clamps a partially visible window after the display above it is disconnected', () => {
  expect(restoreBounds({ x: 200, y: -500, width: 800, height: 600 })).toEqual({ x: 200, y: 0, width: 800, height: 600 })
  expect(restoreBounds({ x: 100, y: 750, width: 1500, height: 900 })).toEqual({ x: 0, y: 0, width: 1280, height: 760 })
})

it('preserves a saved window spanning two displays when the caption is reachable', () => {
  const saved = { x: 1000, y: 100, width: 800, height: 600 }
  expect(restoreBounds(saved)).toEqual(saved)
})

it('preserves negative monitor coordinates and up to 16 px of resize frame overhang', () => {
  const saved = { x: -1296, y: -100, width: 800, height: 600 }
  expect(restoreBounds(saved)).toEqual(saved)
  expect(restoreBounds({ ...saved, x: -1297 })).toEqual({ ...saved, x: -1280 })
  expect(restoreBounds({ ...saved, y: -101 })).toEqual({ ...saved, x: -1280 })
})

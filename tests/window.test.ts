import { expect, it, vi } from 'vitest'
import { restoreBounds } from '../apps/host/src/main/window'

vi.mock('electron', () => {
  const display = { workArea: { x: 0, y: 0, width: 1280, height: 760 } }
  return { screen: {
    getDisplayMatching: () => display,
    getDisplayNearestPoint: () => display,
    getCursorScreenPoint: () => ({ x: 500, y: 300 }),
  } }
})

it('clamps a partially visible window after the display above it is disconnected', () => {
  expect(restoreBounds({ x: 200, y: -500, width: 800, height: 600 })).toEqual({ x: 200, y: 0, width: 800, height: 600 })
  expect(restoreBounds({ x: 1200, y: 600, width: 1500, height: 900 })).toEqual({ x: 0, y: 0, width: 1280, height: 760 })
})

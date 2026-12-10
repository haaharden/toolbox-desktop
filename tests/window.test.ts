import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { resolveNotificationIcon } from '../apps/host/src/main/host'
import { restoreBounds } from '../apps/host/src/main/window'
import { scratch } from './support'

vi.mock('electron', () => {
  const primary = { workArea: { x: 0, y: 0, width: 1280, height: 760 } }
  const left = { workArea: { ...primary.workArea, x: -1280, y: -100 } }
  const right = { workArea: { ...primary.workArea, x: 1280 } }
  return {
    nativeImage: {
      createFromPath: (path: string) => ({ path, isEmpty: () => false }),
    },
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

it('resolves notification icon paths for dev, unpacked asar, asar fallback, and missing files', async () => {
  const root = await scratch()
  const devDist = join(root, 'dev-dist')
  await mkdir(devDist, { recursive: true })
  expect(resolveNotificationIcon(devDist)).toBeUndefined()
  const devIcon = join(devDist, 'icon.png')
  await writeFile(devIcon, 'png')
  expect(resolveNotificationIcon(devDist)).toBe(devIcon)

  const resources = join(root, 'resources')
  const asarDist = join(resources, 'app.asar', 'dist')
  const unpackedDist = join(resources, 'app.asar.unpacked', 'dist')
  await mkdir(asarDist, { recursive: true })
  const asarIcon = join(asarDist, 'icon.png')
  await writeFile(asarIcon, 'png')
  // Without unpacked file, falls back to NativeImage decoded from app.asar.
  expect(resolveNotificationIcon(asarDist)).toEqual(expect.objectContaining({ path: asarIcon }))

  // With unpacked file (asarUnpack), prefers the physical file path outside app.asar.
  await mkdir(unpackedDist, { recursive: true })
  const unpackedIcon = join(unpackedDist, 'icon.png')
  await writeFile(unpackedIcon, 'png')
  expect(resolveNotificationIcon(asarDist)).toBe(unpackedIcon)
})

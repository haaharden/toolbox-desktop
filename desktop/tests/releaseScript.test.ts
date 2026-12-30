import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'

const read = (path: string) => readFile(new URL('../' + path, import.meta.url), 'utf8')

it('keeps Next isolated and all bundled workspace and manifest versions aligned', async () => {
  const root = JSON.parse(await read('package.json'))
  const host = JSON.parse(await read('apps/host/package.json'))
  const { packages } = JSON.parse(await read('package-lock.json'))
  expect(host.name).toBe('@toolbox/next')
  expect(packages['node_modules/@toolbox/next'].resolved).toBe('apps/host')
  expect(packages['node_modules/@toolbox/host']).toBeUndefined()
  expect(host.version).toBe(root.version)
  expect(packages['apps/host'].version).toBe(root.version)
  expect(packages[''].version).toBe(root.version)
})

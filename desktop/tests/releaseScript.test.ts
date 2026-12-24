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
  const plugins = Object.keys(packages).filter(path => path.startsWith('plugins/'))
  expect(plugins).toEqual(['plugins/todo'])
  for (const id of plugins.map(path => path.slice('plugins/'.length))) {
    const plugin = JSON.parse(await read(`plugins/${id}/package.json`))
    const manifest = JSON.parse(await read(`plugins/${id}/plugin.json`))
    expect(manifest.version).toBe(root.version)
    expect(plugin.version).toBe(root.version)
    expect(host.devDependencies[plugin.name]).toBe(plugin.version)
    expect(packages[`plugins/${id}`].version).toBe(plugin.version)
    expect(packages['apps/host'].devDependencies[plugin.name]).toBe(plugin.version)
  }
})

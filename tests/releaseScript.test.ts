import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'

const read = (path: string) => readFile(new URL('../' + path, import.meta.url), 'utf8')

it('packs only the compiled host into the one-click per-user Windows release', async () => {
  const config = await read('electron-builder.yml')
  for (const line of ['appId: com.self.toolbox.next', 'productName: ToolboxNext', 'target: [nsis, dir]', 'artifactName: ToolboxNext-Setup.${ext}',
    'oneClick: true', 'perMachine: false', 'createDesktopShortcut: true', 'createStartMenuShortcut: true', 'shortcutName: Toolbox Next', 'output: release-next', '  - dist/**', 'asarUnpack:', '  - dist/icon.png']) {
    expect(config).toContain(line)
  }
  expect(config).not.toMatch(/extraResources|afterPack|baseline_plugins/)
  const script = await read('tools/build-release.mjs')
  const steps = ["execSync('npm run typecheck', options)", "execSync('npm test', options)",
    "execSync('npm run build', options)", "require.resolve('electron-builder/cli.js')"]
  let last = -1
  for (const step of steps) {
    const position = script.indexOf(step)
    expect(position).toBeGreaterThan(last)
    last = position
  }
  expect(script).toContain("'--win', '--x64', '--config', 'electron-builder.yml', '--publish', 'never'")
  expect(script).toContain("join(projectDir, 'release-next')")
  expect(script).toContain("'ToolboxNext-Setup.exe'")
  expect(script).toContain("'ToolboxNext.exe'")
  expect(script).not.toMatch(/signing|\.tbdx|baseline|afterPack/)
})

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

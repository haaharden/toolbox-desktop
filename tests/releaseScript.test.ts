import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'

const read = (path: string) => readFile(new URL('../' + path, import.meta.url), 'utf8')

it('packs only the compiled host into the one-click per-user Windows release', async () => {
  const config = await read('electron-builder.yml')
  for (const line of ['appId: com.self.toolbox.desktop', 'productName: ToolboxDesktop', 'target: [nsis, dir]', 'artifactName: ToolboxDesktop-Setup.${ext}',
    'oneClick: true', 'perMachine: false', 'createDesktopShortcut: true', 'createStartMenuShortcut: true', 'shortcutName: Toolbox', '  - dist/**', 'asarUnpack:', '  - dist/icon.png']) {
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
  expect(script).not.toMatch(/signing|\.tbdx|baseline|afterPack/)
})

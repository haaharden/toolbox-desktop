import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import type { PluginManifest } from '@toolbox/sdk'
import { signBundle, zipFiles } from '../tools/pack-plugin.mjs'

export function keys() {
  return generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { format: 'pem', type: 'spki' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  })
}
export const key = keys()
const directories: string[] = []
afterEach(async () => {
  for (const dir of directories.splice(0)) await rm(dir, { recursive: true, force: true })
})
export async function scratch() {
  const directory = await mkdtemp(join(tmpdir(), 'toolbox-test-'))
  directories.push(directory)
  return directory
}

export const manifest: PluginManifest = {
  id: 'sample', name: 'Sample Plugin', shortLabel: 'Sample', version: '1.0.0', minHostApi: 1,
  icon: 'sparkles', accentColor: '#007f6b', order: 100, mainEntry: 'main.mjs', uiEntry: 'ui.mjs',
}

export async function bundle(version = '1.0.0', main = 'export function onActivate() {}', overrides: Partial<PluginManifest> = {}) {
  const identity = { ...manifest, version, ...overrides }
  const bytes: Buffer = await zipFiles(new Map([
    ['plugin.json', JSON.stringify(identity)], ['main.mjs', main], ['ui.mjs', 'export default function Sample() {}'],
    ['assets/readme.txt', 'sample asset'],
  ]))
  return { bytes, signed: signBundle(bytes, identity, key.privateKey) }
}

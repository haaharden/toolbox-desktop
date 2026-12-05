import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { verifyBundle } from '../apps/host/src/main/bundleVerifier'
import { stageBaselinePlugins } from '../tools/build-release.mjs'
import { key, keys, scratch } from './support'

const sample = fileURLToPath(new URL('./fixtures/sample', import.meta.url))

async function prepareSigning(root: string, publicKey = key.publicKey) {
  const keysDir = join(root, 'keys')
  const signingKey = join(root, 'temporary.pem')
  await mkdir(keysDir, { recursive: true })
  await writeFile(join(keysDir, 'plugin-signing-public.pem'), publicKey)
  await writeFile(signingKey, key.privateKey)
  return signingKey
}

describe('Windows release baseline plugins', () => {
  it('clears stale bundles when there is no plugins directory without requiring a key', async () => {
    const root = await scratch()
    const baseline = join(root, 'build', 'baseline_plugins')
    await mkdir(baseline, { recursive: true })
    await writeFile(join(baseline, 'stale.tbdx'), 'stale')
    expect(await stageBaselinePlugins(root, join(root, 'missing.pem'))).toBe(baseline)
    expect(await readdir(baseline)).toEqual([])
  })

  it('signs every plugin with a manifest and stages both aliases and their signature sidecars', async () => {
    const root = await scratch()
    const signingKey = await prepareSigning(root)
    const plugins = join(root, 'plugins')
    await mkdir(join(plugins, 'missing-manifest'), { recursive: true })
    await writeFile(join(plugins, 'README.md'), 'not a plugin')
    await cp(sample, join(plugins, 'a'), { recursive: true })
    await cp(sample, join(plugins, 'b'), { recursive: true })
    const sourceManifest = JSON.parse(await readFile(join(sample, 'plugin.json'), 'utf8'))
    await writeFile(join(plugins, 'b', 'plugin.json'), JSON.stringify({ ...sourceManifest, id: 'second' }))

    vi.stubEnv('TOOLBOX_SIGNING_KEY', signingKey)
    try {
      const baseline = await stageBaselinePlugins(root)
      const aliases = ['sample', 'sample-1.0.0', 'second', 'second-1.0.0']
      expect((await readdir(baseline)).sort()).toEqual(aliases.flatMap(name => [name + '.tbdx', name + '.tbdx.manifest.json']).sort())
      for (const id of ['sample', 'second']) {
        const archive = await readFile(join(baseline, id + '.tbdx'))
        const signature = await readFile(join(baseline, id + '.tbdx.manifest.json'), 'utf8')
        expect(await readFile(join(baseline, id + '-1.0.0.tbdx'))).toEqual(archive)
        expect(await readFile(join(baseline, id + '-1.0.0.tbdx.manifest.json'), 'utf8')).toBe(signature)
        const verified = await verifyBundle(archive, signature, key.publicKey)
        expect(verified.manifest.id).toBe(id)
      }
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('rejects signatures from a key the packaged host does not trust', async () => {
    const root = await scratch()
    const signingKey = await prepareSigning(root, keys().publicKey)
    await cp(sample, join(root, 'plugins', 'sample'), { recursive: true })
    await expect(stageBaselinePlugins(root, signingKey)).rejects.toThrow('Signing key does not match the host public key')
    await expect(readdir(join(root, 'build', 'baseline_plugins'))).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

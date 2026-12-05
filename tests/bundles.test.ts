import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { ZipFile } from 'yazl'
import { verifyBundle } from '../apps/host/src/main/bundleVerifier'
import { packPlugin, signBundle, zipFiles } from '../tools/pack-plugin.mjs'
import { bundle, key, keys, manifest, scratch } from './support'

const exec = promisify(execFile)

describe('signed .tbdx bundles', () => {
  it.each([
    { mode: 'default', args: [], names: ['sample', 'sample-1.0.0'] },
    { mode: 'canonical', args: ['--no-versioned'], names: ['sample'] },
  ])('verifies the CLI $mode output, shared runtime and Tailwind utilities', async ({ args, names }) => {
    const out = await scratch()
    const pem = join(out, 'temporary.pem')
    await writeFile(pem, key.privateKey)
    await exec(process.execPath, ['tools/pack-plugin.mjs', 'tests/fixtures/sample', '--key', pem, '--out', out, ...args])
    expect((await readdir(out)).sort()).toEqual([
      ...names.flatMap(name => [name + '.tbdx', name + '.tbdx.manifest.json']), 'temporary.pem',
    ].sort())
    const archive = await readFile(join(out, 'sample.tbdx'))
    const json = await readFile(join(out, 'sample.tbdx.manifest.json'), 'utf8')
    for (const name of names.slice(1)) {
      expect(await readFile(join(out, name + '.tbdx'))).toEqual(archive)
      expect(await readFile(join(out, name + '.tbdx.manifest.json'), 'utf8')).toBe(json)
    }
    const verified = await verifyBundle(archive, json, key.publicKey)
    expect(verified.manifest).toEqual(manifest)
    expect(verified.files.get('main.mjs')?.toString()).not.toContain('node:module')
    expect(verified.files.get('ui.mjs')?.toString()).toContain('toolbox.runtime.v1')
    expect(verified.files.get('assets/toolbox-utilities.css')?.toString()).toContain('padding: 13px;')
  })

  it.each([
    ['main.cjs', 'const { sep } = require("node:path"); const { basename } = require(["node:", "path"].join("")); const suffix = require("./local.cjs"); module.exports = { onActivate() { return sep + basename(suffix) } }'],
    ['main.mjs', 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url); export const onActivate = () => require("node:path").sep'],
    ['shadowed-global.mjs', 'const globalThis = { suffix: "" }; export const onActivate = () => require("node:path").sep + globalThis.suffix'],
    ['shim-alias.mjs', 'import { basename as __toolbox_createRequire } from "node:path"; export const onActivate = () => require("node:path").sep + __toolbox_createRequire("")'],
  ])('packages %s with Node built-in require into an importable ESM module', async (mainEntry, source) => {
    const plugin = await scratch()
    const pem = join(plugin, 'temporary.pem')
    await Promise.all([
      writeFile(pem, key.privateKey),
      writeFile(join(plugin, 'plugin.json'), JSON.stringify({ ...manifest, mainEntry })),
      writeFile(join(plugin, mainEntry), source),
      writeFile(join(plugin, 'local.cjs'), 'module.exports = ""'),
      writeFile(join(plugin, manifest.uiEntry), 'export default function Sample() {}'),
    ])
    const { bytes, signed } = await packPlugin(plugin, { key: pem, out: join(plugin, 'out') })
    const verified = await verifyBundle(bytes, signed, key.publicKey)
    const modulePath = join(plugin, 'out', 'main.mjs')
    await writeFile(modulePath, verified.files.get('main.mjs')!)
    const evaluate = `
      import { pathToFileURL } from 'node:url';
      const entry = await import(pathToFileURL(process.argv[1]).href + '?rev=fixture');
      process.stdout.write((entry.default ?? entry).onActivate());
    `
    const { stdout } = await exec(process.execPath, ['--input-type=module', '--eval', evaluate, modulePath])
    expect(stdout).toBe(sep)
  })

  it('rejects tampering, wrong keys and altered signed metadata', async () => {
    const { bytes, signed } = await bundle()
    const changed = Buffer.from(bytes)
    changed[10] = changed[10]! ^ 1
    await expect(verifyBundle(changed, signed, key.publicKey)).rejects.toThrow('SHA-256')
    await expect(verifyBundle(bytes.subarray(1), signed, key.publicKey)).rejects.toThrow('大小')
    await expect(verifyBundle(bytes, signed, keys().publicKey)).rejects.toThrow('签名验证失败')
    await expect(verifyBundle(bytes, signed.replace('1.0.0', '2.0.0'), key.publicKey)).rejects.toThrow('签名验证失败')
    await expect(verifyBundle(bytes, signBundle(bytes, { ...manifest, version: '2.0.0' }, key.privateKey), key.publicKey)).rejects.toThrow('不符')
  })

  it('rejects incompatible host API levels even when correctly signed', async () => {
    const { bytes, signed } = await bundle(undefined, undefined, { minHostApi: 2 })
    await expect(verifyBundle(bytes, signed, key.publicKey)).rejects.toThrow('更高的宿主 API')
  })

  it.each(['../evil.mjs', '/xxevil.mjs', 'C:/evil.mjs', 'xx' + String.fromCharCode(92) + 'evil.mjs'])('rejects an unsafe ZIP name %s', async name => {
    const placeholder = 'xx/evil.mjs'
    const bytes = await zipFiles(new Map([[placeholder, 'fixture']]))
    for (let index = bytes.indexOf(placeholder); index !== -1; index = bytes.indexOf(placeholder, index + placeholder.length)) {
      bytes.write(name, index, placeholder.length, 'ascii')
    }
    await expect(verifyBundle(bytes, signBundle(bytes, manifest, key.privateKey), key.publicKey)).rejects.toThrow(/file name|relative path|absolute path|characters|ZIP 条目/i)
  })

  it('rejects symbolic links and conflicting case-insensitive paths', async () => {
    const zip = new ZipFile()
    zip.addBuffer(Buffer.from('main.mjs'), 'assets/link', { mode: 0o120777 })
    zip.end()
    const chunks = []
    for await (const chunk of zip.outputStream) chunks.push(Buffer.from(chunk))
    const bytes = Buffer.concat(chunks)
    await expect(verifyBundle(bytes, signBundle(bytes, manifest, key.privateKey), key.publicKey)).rejects.toThrow('ZIP 条目')
    const aliased = await zipFiles(new Map([['assets/A/icon.png', 'a'], ['assets/a/file.png', 'b']]))
    await expect(verifyBundle(aliased, signBundle(aliased, manifest, key.privateKey), key.publicKey)).rejects.toThrow('冲突')
  })
})

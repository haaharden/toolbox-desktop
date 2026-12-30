// The offline electron-builder invocation (--publish never) may omit update
// metadata. Always derive both public checksums from the final NSIS bytes and
// attach the Ed25519-signed lightweight bundle descriptor for fast updates.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { parseLatestYml } from '../apps/host/src/main/bundle.ts'
import { buildSignedBundle } from './build-bundle.mjs'

const project = fileURLToPath(new URL('../', import.meta.url))
const root = join(project, 'release-next')
const name = 'ToolboxNext-Setup.exe'
const path = join(root, name)
const { version } = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
const { size, mtime } = await stat(path)
const sha = createHash('sha512'), checksum = createHash('sha256')
for await (const chunk of createReadStream(path)) {
  sha.update(chunk)
  checksum.update(chunk)
}
const sha512 = sha.digest('base64')
const sha256 = checksum.digest('hex')
const blockMap = JSON.parse(gunzipSync(await readFile(path + '.blockmap')))
assert.equal(blockMap.version, '2')
assert.equal(blockMap.files.length, 1)
const file = blockMap.files[0]
assert.equal(file.sizes.length, file.checksums.length)
assert.equal(file.sizes.reduce((n, x) => n + x, 0), size)

const builtBundle = await buildSignedBundle({ outputDir: root, version })
const b = builtBundle.bundle
const yaml = [
  `version: ${version}`,
  'files:',
  `  - url: ${name}`,
  `    sha512: ${sha512}`,
  `    size: ${size}`,
  `path: ${name}`,
  `sha512: ${sha512}`,
  `releaseDate: '${mtime.toISOString()}'`,
  'bundle:',
  `  url: ${b.url}`,
  `  sha512: ${b.sha512}`,
  `  size: ${b.size}`,
  `  shellAbi: ${b.shellAbi}`,
  `  minShellVersion: ${b.minShellVersion}`,
  `  signature: ${b.signature}`,
  '',
].join('\n')

// Round-trip verify with our own zero-dependency YAML parser.
const parsed = parseLatestYml(yaml)
assert.equal(parsed.version, version)
assert.equal(parsed.path, name)
assert.equal(parsed.sha512, sha512)
assert.equal(parsed.files?.length, 1)
assert.equal(parsed.files?.[0]?.sha512, sha512)
assert.equal(parsed.bundle?.url, b.url)
assert.equal(parsed.bundle?.sha512, b.sha512)
assert.equal(parsed.bundle?.size, b.size)
assert.equal(parsed.bundle?.shellAbi, b.shellAbi)
assert.equal(parsed.bundle?.minShellVersion, b.minShellVersion)
assert.equal(parsed.bundle?.signature, b.signature)

await writeFile(join(root, 'latest.yml'), yaml, 'utf8')
await writeFile(path + '.sha256', sha256 + '  ' + name + '\n', 'utf8')
console.log(JSON.stringify({
  version,
  file: name,
  size,
  sha256,
  sha512,
  blocks: file.sizes.length,
  bundle: {
    file: b.url,
    size: b.size,
    fileCount: builtBundle.fileCount,
    sha256: builtBundle.sha256,
    shellAbi: b.shellAbi,
    minShellVersion: b.minShellVersion,
  },
}))

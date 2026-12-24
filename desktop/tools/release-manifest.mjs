// The offline electron-builder invocation (--publish never) may omit update
// metadata. Always derive both public checksums from the final NSIS bytes.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { dump } from 'js-yaml'
import assert from 'node:assert/strict'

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
assert.equal(file.sizes.reduce((n, x) => n+x, 0), size)
const manifest = { version, files: [{ url:name, sha512, size }], path:name, sha512, releaseDate:mtime.toISOString() }
await writeFile(join(root, 'latest.yml'), dump(manifest, { lineWidth:-1 }))
await writeFile(path + '.sha256', sha256 + '  ' + name + '\n')
console.log(JSON.stringify({ version, file:name, size, sha256, sha512, blocks:file.sizes.length }))

import { execFileSync } from 'node:child_process'
import { createHash, createPrivateKey, sign } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { build } from 'esbuild'
import { compile } from '@tailwindcss/node'
import { Scanner } from '@tailwindcss/oxide'
import yazl from 'yazl'
import { canonicalPayload, isP256, MAX_BUNDLE_SIZE, MAX_ENTRIES, MAX_UNPACKED_SIZE, PLUGIN_STYLES, safeBundlePath, validIdentity, validPluginMetadata } from './bundle-format.mjs'

const repo = fileURLToPath(new URL('../', import.meta.url))
const relativeKey = '../mobile/keystore/pi-hot-signing-private.pem'
const nodeRequireShim = fileURLToPath(new URL('./node-require-shim.mjs', import.meta.url))

async function readSigningKey(key) {
  if (key) return readFile(key)
  const defaultPath = resolve(repo, relativeKey)
  try { return await readFile(defaultPath) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
    let commonDir
    try {
      commonDir = execFileSync('git', ['-C', repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
      }).trim()
    } catch { throw error }
    return readFile(resolve(commonDir, '..', relativeKey))
  }
}
const shared = /^(?:react(?:\/(?:jsx-runtime|jsx-dev-runtime))?|react-dom(?:\/client)?|@toolbox\/(?:ui|sdk))$/

function sharedRuntime(platform) {
  return {
    name: 'toolbox-shared-runtime',
    setup(builder) {
      builder.onResolve({ filter: /^(?:react|react-dom|@toolbox\/(?:ui|sdk))(?:\/|$)/ }, ({ path }) => {
        if (!shared.test(path)) return { errors: [{ text: 'Unsupported shared module: ' + path }] }
        if (platform === 'node' && path !== '@toolbox/sdk') {
          return { errors: [{ text: path + ' is only available in the Toolbox renderer' }] }
        }
        return { path, namespace: 'toolbox-runtime' }
      })
      builder.onLoad({ filter: /.*/, namespace: 'toolbox-runtime' }, ({ path }) => ({
        contents: 'module.exports = globalThis[Symbol.for("toolbox.runtime.v1")][' + JSON.stringify(path) + ']',
      }))
    },
  }
}

async function compileEntry(entry, out, platform) {
  const options = { write: false, bundle: true, format: 'esm', platform, target: 'es2023' }
  const result = await build({
    ...options, entryPoints: [entry], outfile: out, jsx: 'automatic',
    plugins: [sharedRuntime(platform)], define: { 'process.env.NODE_ENV': '"production"' },
  })
  if (result.outputFiles.length !== 1) throw new Error('Use Tailwind utilities and place static files in assets/')
  const [output] = result.outputFiles
  if (platform !== 'node') return output.contents

  // Bundle local requires first, then let esbuild bind the runtime helper's remaining require references.
  const nodeBundle = await build({
    ...options,
    stdin: {
      contents: 'import { require } from ' + JSON.stringify(nodeRequireShim) + ';\n' + output.text,
      resolveDir: dirname(entry), sourcefile: out,
    },
    plugins: [{
      name: 'toolbox-node-require',
      setup(builder) {
        builder.onResolve({ filter: /node-require-shim\.mjs$/ }, ({ path }) => {
          if (path === nodeRequireShim) return { path, sideEffects: false }
        })
      },
    }],
  })
  return nodeBundle.outputFiles[0].contents
}

async function collectAssets(directory, files, path = 'assets') {
  const entries = await readdir(join(directory, path), { withFileTypes: true }).catch(error => {
    if (path === 'assets' && error.code === 'ENOENT') return []
    throw error
  })
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const name = path + '/' + entry.name
    if (!safeBundlePath(name) || name === PLUGIN_STYLES || (!entry.isDirectory() && !entry.isFile())) {
      throw new Error('Invalid asset: ' + name)
    }
    if (entry.isDirectory()) await collectAssets(directory, files, name)
    else files.set(name, await readFile(join(directory, name)))
  }
}

export async function zipFiles(files) {
  const zip = new yazl.ZipFile()
  const chunks = []
  for (const [name, bytes] of files) zip.addBuffer(Buffer.from(bytes), name, { mtime: new Date('1980-01-01T00:00:00Z') })
  zip.end()
  for await (const chunk of zip.outputStream) chunks.push(chunk)
  return Buffer.concat(chunks)
}

export function signBundle(bytes, identity, privatePem) {
  const key = createPrivateKey(privatePem)
  if (!isP256(key)) throw new Error('Expected an ECDSA P-256 signing key')
  const { id, version, minHostApi } = identity
  const payload = { id, version, minHostApi, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
  const signature = sign('sha256', Buffer.from(canonicalPayload(payload)), key).toString('base64')
  return JSON.stringify({ ...payload, signature }, null, 2) + '\n'
}

export async function packPlugin(pluginDir, { key = process.env.TOOLBOX_SIGNING_KEY, out = resolve('out'), versioned = true } = {}) {
  const directory = resolve(pluginDir)
  const manifest = JSON.parse(await readFile(join(directory, 'plugin.json'), 'utf8'))
  if (!validIdentity(manifest) || !validPluginMetadata(manifest)) throw new Error('Invalid plugin.json metadata')
  for (const field of ['mainEntry', 'uiEntry']) {
    const path = manifest[field]
    if (!safeBundlePath(path) || !(await lstat(join(directory, path))).isFile()) throw new Error('Invalid entry: ' + field)
  }
  const assets = await lstat(join(directory, 'assets')).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (assets && !assets.isDirectory()) throw new Error('Expected a regular assets directory')
  const [main, ui, styles] = await Promise.all([
    compileEntry(join(directory, manifest.mainEntry), 'main.mjs', 'node'),
    compileEntry(join(directory, manifest.uiEntry), 'ui.mjs', 'browser'),
    compile(`
      @layer theme, utilities;
      @import "tailwindcss/theme.css" layer(theme);
      @import "tailwindcss/utilities.css" layer(utilities) source(none);
      @reference "@toolbox/ui/theme.css";
    `, { base: repo, onDependency() {} }),
  ])
  const scanner = new Scanner({ sources: [{ base: directory, pattern: '**/*', negated: false }] })
  const files = new Map([
    ['plugin.json', Buffer.from(JSON.stringify({ ...manifest, mainEntry: 'main.mjs', uiEntry: 'ui.mjs' }))],
    ['main.mjs', main], ['ui.mjs', ui], [PLUGIN_STYLES, Buffer.from(styles.build(scanner.scan()))],
  ])
  await collectAssets(directory, files)
  if (files.size > MAX_ENTRIES || [...files.values()].reduce((size, bytes) => size + bytes.length, 0) > MAX_UNPACKED_SIZE) {
    throw new Error('Plugin exceeds ZIP entry or size limits')
  }
  const bytes = await zipFiles(files)
  if (bytes.length > MAX_BUNDLE_SIZE) throw new Error('Plugin exceeds bundle size limit')
  const signed = signBundle(bytes, manifest, await readSigningKey(key))
  const output = resolve(out)
  await mkdir(output, { recursive: true })
  const names = [manifest.id]
  if (versioned) names.push(manifest.id + '-' + manifest.version)
  for (const name of names) {
    await writeFile(join(output, name + '.tbdx'), bytes)
    await writeFile(join(output, name + '.tbdx.manifest.json'), signed)
  }
  return { bytes, signed, output }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { positionals, values } = parseArgs({ allowPositionals: true, options: {
      key: { type: 'string' }, out: { type: 'string' }, 'no-versioned': { type: 'boolean' },
    } })
    if (positionals.length !== 1) throw new Error('Usage: node tools/pack-plugin.mjs <pluginDir> [--key <pem>] [--out <dir>] [--no-versioned]')
    const { output } = await packPlugin(positionals[0], { key: values.key, out: values.out, versioned: !values['no-versioned'] })
    console.log('Packaged ' + basename(resolve(positionals[0])) + ' into ' + output)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

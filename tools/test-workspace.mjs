import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import electron from 'electron'
import {
  extractVerifiedBundle,
  packBundleArchive,
  readBundleStateSync,
  SHELL_ABI,
  stageBundleForNextBoot,
  unpackAndVerifyBundleArchive,
} from '../apps/host/src/main/bundle.ts'
import { collectDistBundleFiles } from './build-bundle.mjs'

const execFileAsync = promisify(execFile)

async function runElectronFixture(fixture, profile, extraEnv = [], extraArgs = []) {
  const env = {
    ...process.env, USERPROFILE: profile, HOME: profile, TEMP: profile, TMP: profile,
    APPDATA: join(profile, 'Roaming'), LOCALAPPDATA: join(profile, 'Local'), NODE_ENV: 'test',
    ...Object.fromEntries(extraEnv),
  }
  delete env.ELECTRON_RUN_AS_NODE
  try {
    const { stdout, stderr } = await execFileAsync(electron, [
      '--disable-gpu-shader-disk-cache', '--noerrdialogs', '--disable-breakpad', '--force-device-scale-factor=1',
      '--user-data-dir=' + profile, resolve(fixture), '--toolbox-smoke', ...extraArgs,
    ], { env, timeout: 45000, windowsHide: true })
    if (stderr) process.stderr.write(stderr)
    process.stdout.write(stdout)
    return stdout
  } catch (error) {
    if (error.stdout) process.stdout.write(error.stdout)
    if (error.stderr) process.stderr.write(error.stderr)
    throw error
  }
}

// 1. Exercise the packaged JS, context-isolated bridge and the actual production entrypoint.
const profile = await mkdtemp(join(tmpdir(), 'v2-'))
const native = process.argv.includes('--native-windows')
try {
  const stdout = await runElectronFixture('tests/fixtures/workspaceSmoke.mjs', profile, [], native ? ['--native-windows'] : [])
  if (!stdout.includes('Toolbox workspace verified')) throw Error('Incomplete workspace smoke')
} finally {
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
}

// 2. Exercise real Electron hot-bundle boot, health promotion, tamper rollback, and crash rollback.
if (!native) {
  const hotProfile = await mkdtemp(join(tmpdir(), 'v2-hot-'))
  try {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519')
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    const pubKeyPath = join(hotProfile, 'pub.pem')
    await writeFile(pubKeyPath, publicKeyPem, 'utf8')
    const userData = join(hotProfile, 'user-data')
    const bundleRoot = join(userData, 'bundles')

    // Case A: valid signed external hot bundle 9.9.9 boots & promotes pending -> active.
    const distFiles = await collectDistBundleFiles(resolve('apps/host/dist'))
    const goodPacked = packBundleArchive({
      version: '9.9.9',
      shellAbi: SHELL_ABI,
      minShellVersion: '0.1.81',
      files: distFiles,
      privateKeyPem,
      quality: 4,
    })
    const goodUnpacked = unpackAndVerifyBundleArchive(goodPacked.archive, {
      expectedVersion: '9.9.9',
      shellVersion: '0.1.81',
      publicKeyPem,
    })
    await extractVerifiedBundle(goodUnpacked, join(bundleRoot, '9.9.9'))
    stageBundleForNextBoot(bundleRoot, '9.9.9')

    const commonEnv = [
      ['TOOLBOX_TEST_PROFILE', userData],
      ['TOOLBOX_TEST_SHELL_VERSION', '0.1.81'],
      ['TOOLBOX_TEST_PUBLIC_KEY_FILE', pubKeyPath],
    ]
    const outGood = await runElectronFixture('tests/fixtures/hotBundleSmoke.mjs', hotProfile, [
      ...commonEnv, ['TOOLBOX_EXPECT_VERSION', '9.9.9'], ['TOOLBOX_EXPECT_SOURCE', 'hot'],
    ])
    assert.ok(outGood.includes('HotBundleSmoke OK: version=9.9.9 source=hot'))
    assert.deepEqual(readBundleStateSync(bundleRoot), { active: '9.9.9' })

    // Case B: tampering 1 byte of active hot bundle triggers automatic fallback to builtin shell.
    const appPath = join(bundleRoot, '9.9.9', 'app.mjs')
    await writeFile(appPath, (await readFile(appPath, 'utf8')) + ' ', 'utf8')
    const outTampered = await runElectronFixture('tests/fixtures/hotBundleSmoke.mjs', hotProfile, [
      ...commonEnv, ['TOOLBOX_EXPECT_VERSION', '0.1.81'], ['TOOLBOX_EXPECT_SOURCE', 'builtin'],
    ])
    assert.ok(outTampered.includes('HotBundleSmoke OK: version=0.1.81 source=builtin'))
    assert.ok(readBundleStateSync(bundleRoot).failed?.includes('9.9.9'))

    // Case C: validly signed hot bundle whose launch() crashes rolls back to builtin in the same launch.
    const crashFiles = new Map(distFiles)
    crashFiles.set('app.mjs', Buffer.from('export async function launch() { throw new Error("simulated hot crash") }\n'))
    const crashPacked = packBundleArchive({
      version: '9.9.8',
      shellAbi: SHELL_ABI,
      minShellVersion: '0.1.81',
      files: crashFiles,
      privateKeyPem,
      quality: 4,
    })
    const crashUnpacked = unpackAndVerifyBundleArchive(crashPacked.archive, {
      expectedVersion: '9.9.8',
      shellVersion: '0.1.81',
      publicKeyPem,
    })
    await extractVerifiedBundle(crashUnpacked, join(bundleRoot, '9.9.8'))
    stageBundleForNextBoot(bundleRoot, '9.9.8')

    const outCrash = await runElectronFixture('tests/fixtures/hotBundleSmoke.mjs', hotProfile, [
      ...commonEnv, ['TOOLBOX_EXPECT_VERSION', '0.1.81'], ['TOOLBOX_EXPECT_SOURCE', 'builtin'],
    ])
    assert.ok(outCrash.includes('HotBundleSmoke OK: version=0.1.81 source=builtin'))
    assert.ok(readBundleStateSync(bundleRoot).failed?.includes('9.9.8'))
    console.log('Hot bundle Electron verification passed (boot, promote, tamper rollback, crash rollback)')
  } finally {
    await rm(hotProfile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
  }
}

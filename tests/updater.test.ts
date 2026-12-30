import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  BUNDLE_ASSET_NAME,
  failBootAttempt,
  packBundleArchive,
  readBundleStateSync,
  SHELL_ABI,
  stageBundleForNextBoot,
  verifyInstalledBundleSync,
} from '../apps/host/src/main/bundle'
import { DEFAULT_UPDATE_REPO as repo, Updater } from '../apps/host/src/main/updater'
import { deferred, scratch } from './support'

const api = (slug: string) => 'https://api.github.com/repos/' + slug + '/releases?per_page=100'
const tagName = 'desktop-v0.4.0'
const releasePage = 'https://github.com/' + repo + '/releases/tag/' + tagName
const asset = (name: string, tag = tagName, slug = repo) =>
  ({ name, browser_download_url: 'https://github.com/' + slug + '/releases/download/' + tag + '/' + name })
const setup = asset('ToolboxNext-Setup.exe')
const manifest = asset('latest.yml')
const digestOf = (text: string) => createHash('sha512').update(text).digest('base64')
const yamlFor = (text: string) => new Response(`version: 0.4.0\npath: ${setup.name}\nsha512: ${digestOf(text)}`)
const limit = 250 * 1024 * 1024
const release = (assets = [setup, manifest], tag_name = tagName) => Response.json([{ tag_name, body: 'Notes', assets }])

function mockFetch(routes: Record<string, () => Response>) {
  return vi.fn<typeof fetch>(async input => {
    const route = routes[String(input)]
    if (!route) throw new Error('Unexpected fetch ' + input)
    return route()
  })
}

async function updaterFor(fetch: typeof globalThis.fetch, options: Partial<ConstructorParameters<typeof Updater>[0]> = {}) {
  const tempDir = await scratch()
  const quit = vi.fn()
  const launchInstaller = vi.fn(async (_path: string) => {})
  const openRelease = vi.fn(async (_url: string) => {})
  const updater = new Updater({ version: '0.3.0', repo: () => repo, tempDir, fetch, launchInstaller, openRelease, quit, ...options })
  return { updater, tempDir, launchInstaller, openRelease, quit }
}

it('issues one host request for simultaneous checks and prefers the canonical executable', async () => {
  const fetch = mockFetch({ [api(repo)]: () => release([asset('Uninstaller.exe'), asset('Other.exe'), setup, manifest]) })
  const changed = vi.fn()
  const { updater } = await updaterFor(fetch, { changed })
  changed.mockImplementationOnce(() => expect(updater.snapshot().checking).toBe(true))
  const first = updater.checkUpdates()
  expect(updater.checkUpdates()).toBe(first)
  await expect(first).resolves.toMatchObject({ checking: false, checkedAt: expect.any(Number), host: {
    currentVersion: '0.3.0', latestVersion: '0.4.0', isNewer: true, assetName: setup.name,
    assetUrl: setup.browser_download_url, notes: 'Notes', releaseUrl: releasePage, status: 'idle',
  } })
  expect(fetch).toHaveBeenCalledExactlyOnceWith(api(repo), expect.objectContaining({
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ToolboxNext/0.3.0' },
  }))
  expect(changed).toHaveBeenCalledTimes(2)
})

it.each([
  ['0.3.0+local', 'desktop-v0.3.0', false], ['0.3.0', 'desktop-v0.3.1', true],
  ['0.4.0', 'desktop-v0.3.0', false], ['0.3.0-rc.10', 'desktop-v0.3.0', true],
])('compares host semver precedence %s vs %s', async (version, tag, isNewer) => {
  const custom = 'owner/desktop'
  const fetch = mockFetch({ [api(custom)]: () => release([asset(setup.name, tag, custom), asset(manifest.name, tag, custom)], tag) })
  const { updater } = await updaterFor(fetch, { version, repo: () => custom })
  expect(await updater.checkUpdates()).toMatchObject({ host: { isNewer, assetName: setup.name } })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('ignores original, Android, draft, and preview releases and picks the highest desktop stable version', async () => {
  const fetch = mockFetch({ [api(repo)]: () => Response.json([
    { tag_name: 'v9.0.0', assets: [asset('ToolboxDesktop-Setup.exe')] },
    { tag_name: 'android-v2.0.0' }, { tag_name: 'desktop-v3.0.0', draft: true },
    { tag_name: 'desktop-v4.0.0', prerelease: true }, { tag_name: 'desktop-v4.0.0-rc.1' },
    { tag_name: 'desktop-v0.3.1', assets: [] }, { tag_name: tagName, assets: [setup, manifest] },
    { tag_name: 'desktop-v0.3.2', assets: [] },
  ]) })
  const { updater } = await updaterFor(fetch)
  expect((await updater.checkUpdates()).host).toMatchObject({ isNewer: true, latestVersion: '0.4.0', assetName: setup.name })
})

it('never offers or installs the old app even if its version is higher and it has similarly named assets', async () => {
  const fetch = mockFetch({ [api(repo)]: () => release([setup, manifest], 'v0.8.1') })
  const { updater, launchInstaller, openRelease } = await updaterFor(fetch, { version: '0.1.0' })
  await expect(updater.installHostUpdate()).rejects.toThrow('没有可安装')
  expect(updater.snapshot().host).toMatchObject({ isNewer: false, status: 'idle' })
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(openRelease).not.toHaveBeenCalled()
})

it('rejects files linked to another tag even when an asset is named for Next', async () => {
  const fetch = mockFetch({ [api(repo)]: () => release([asset(setup.name, 'v0.8.1'), manifest]) })
  const { updater, launchInstaller } = await updaterFor(fetch)
  await expect(updater.installHostUpdate()).rejects.toThrow('标签不匹配')
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledOnce()
})

it.each([
  [404, '尚未发布 Release'], [403, 'GitHub API 请求受限，请稍后再试'],
  [429, 'GitHub API 请求受限，请稍后再试'], [502, '检查更新失败（HTTP 502）'],
])('reports a readable GitHub error for HTTP %i', async (status, error) => {
  const fetch = mockFetch({ [api(repo)]: () => new Response(null, { status }) })
  const { updater } = await updaterFor(fetch)
  expect(await updater.checkUpdates()).toMatchObject({ checking: false, host: { status: 'error', error } })
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('downloads the installer after a GitHub redirect, then launches and quits exactly once', async () => {
  const cdn = 'https://release-assets.githubusercontent.com/fixture'
  const fetch = mockFetch({ [api(repo)]: () => release(), [setup.browser_download_url]: () => Response.redirect(cdn),
    [cdn]: () => new Response('installer fixture'), [manifest.browser_download_url]: () => yamlFor('installer fixture') })
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch)
  await Promise.all([mkdir(join(tempDir, 'toolbox-next-update-old')), mkdir(join(tempDir, 'toolbox-host-update-old'))])
  launchInstaller.mockImplementation(async path => {
    expect(path.endsWith(setup.name)).toBe(true)
    expect(await readFile(path, 'utf8')).toBe('installer fixture')
    expect(quit).not.toHaveBeenCalled()
  })
  await Promise.all([updater.installHostUpdate(), updater.installHostUpdate()])
  expect(launchInstaller).toHaveBeenCalledOnce()
  expect(quit).toHaveBeenCalledOnce()
  expect(updater.snapshot().host).toMatchObject({status:'ready',received:Buffer.byteLength('installer fixture'),phase:'launch'})
  expect(await readdir(tempDir)).not.toContain('toolbox-next-update-old')
  expect(await readdir(tempDir)).toContain('toolbox-host-update-old')
})

it('checks the exact approved digest again after the snapshot and before handoff', async () => {
  const fetch = mockFetch({ [api(repo)]: () => release(), [setup.browser_download_url]: () => new Response('valid'),
    [manifest.browser_download_url]: () => yamlFor('valid') })
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch, { beforeInstall: async () => {
    await writeFile(join(tempDir, (await readdir(tempDir))[0]!, setup.name), 'changed')
  } })
  await expect(updater.installHostUpdate()).rejects.toThrow('SHA-512')
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it('blocks a verified installer if an upgrade snapshot fails', async () => {
  const fetch = mockFetch({ [api(repo)]: () => release(), [setup.browser_download_url]: () => new Response('installer fixture'),
    [manifest.browser_download_url]: () => yamlFor('installer fixture') })
  const beforeInstall = vi.fn(async () => { throw new Error('snapshot unavailable') })
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch, { beforeInstall })
  await expect(updater.installHostUpdate()).rejects.toThrow('snapshot unavailable')
  expect(beforeInstall).toHaveBeenCalledOnce()
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it.each(['top-level', 'files'])('verifies the downloaded installer with its %s SHA-512 before launch', async format => {
  const installer = setup, bytes = 'installer fixture', digest = digestOf(bytes)
  const yaml = format === 'top-level' ? `path: '${installer.name}'\nsha512: ${digest}`
    : `files:\n  - url: Other.exe\n    sha512: ${digestOf('other')}\n  - url: ${installer.name}\n    sha512: ${digest}`
  const cdn = 'https://release-assets.githubusercontent.com/manifest'
  const fetch = mockFetch({ [api(repo)]: () => release([installer, manifest]),
    [installer.browser_download_url]: () => new Response(bytes), [manifest.browser_download_url]: () => Response.redirect(cdn),
    [cdn]: () => new Response('version: 0.4.0\n' + yaml) })
  const { updater, launchInstaller, quit } = await updaterFor(fetch)
  expect((await updater.checkUpdates()).host.manifestUrl).toBe(manifest.browser_download_url)
  await updater.installHostUpdate()
  expect(launchInstaller).toHaveBeenCalledOnce()
  expect(await readFile(launchInstaller.mock.calls[0]![0], 'utf8')).toBe(bytes)
  expect(quit).toHaveBeenCalledOnce()
})

it.each([
  ['mismatched digest', `path: ${setup.name}\nsha512: ${digestOf('different bytes')}`],
  ['missing digest', `path: ${setup.name}`],
  ['invalid digest', `path: ${setup.name}\nsha512: abc=`],
  ['wrong filename', `path: Other.exe\nsha512: ${digestOf('installer fixture')}`],
  ['conflicting digests', `path: ${setup.name}\nsha512: ${digestOf('installer fixture')}\nfiles:\n  - url: ${setup.name}\n    sha512: ${digestOf('other')}`],
])('deletes the unlaunched installer when latest.yml has a %s', async (_reason, yaml) => {
  const fetch = mockFetch({ [api(repo)]: () => release([setup, manifest]), [setup.browser_download_url]: () => new Response('installer fixture'),
    [manifest.browser_download_url]: () => new Response('version: 0.4.0\n' + yaml) })
  const beforeInstall = vi.fn(async () => {})
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch, { beforeInstall })
  await expect(updater.installHostUpdate()).rejects.toThrow('SHA-512')
  expect(beforeInstall).not.toHaveBeenCalled()
  expect(updater.snapshot().host.status).toBe('error')
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it('rejects an untrusted manifest redirect and removes the installer', async () => {
  const fetch = mockFetch({ [api(repo)]: () => release([setup, manifest]), [setup.browser_download_url]: () => new Response('fixture'),
    [manifest.browser_download_url]: () => Response.redirect('https://external.example/latest.yml') })
  const { updater, tempDir, launchInstaller } = await updaterFor(fetch)
  await expect(updater.installHostUpdate()).rejects.toThrow('GitHub HTTPS')
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain('https://external.example/latest.yml')
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it('refuses a manifest from a different version', async () => {
  const fetch = mockFetch({ [api(repo)]: () => release(), [setup.browser_download_url]: () => new Response('installer fixture'),
    [manifest.browser_download_url]: () => new Response(`version: 0.8.1\npath: ${setup.name}\nsha512: ${digestOf('installer fixture')}`) })
  const { updater, launchInstaller } = await updaterFor(fetch)
  await expect(updater.installHostUpdate()).rejects.toThrow('版本与发布标签不匹配')
  expect(launchInstaller).not.toHaveBeenCalled()
})

it.each([
  { assets: [asset('ToolboxDesktop-Setup.exe'), manifest] },
  { assets: [asset('Other.exe'), manifest] }, { assets: [setup] }, { assets: [setup, setup, manifest] },
])('opens only the matching release page if the installer or manifest is missing or ambiguous', async ({ assets }) => {
  const fetch = mockFetch({ [api(repo)]: () => release(assets) })
  const { updater, launchInstaller, openRelease, quit } = await updaterFor(fetch)
  await updater.installHostUpdate()
  expect(openRelease).toHaveBeenCalledExactlyOnceWith(releasePage)
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
})

it.each(['https://external.example/installer.exe', 'http://release-assets.githubusercontent.com/test'])('rejects an untrusted redirect before fetching %s', async destination => {
  const fetch = mockFetch({ [api(repo)]: () => release(), [setup.browser_download_url]: () => Response.redirect(destination) })
  const { updater, tempDir, launchInstaller } = await updaterFor(fetch)
  await expect(updater.installHostUpdate()).rejects.toThrow('GitHub HTTPS')
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain(destination)
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it.each(['declared', 'streamed'])('enforces the 250 MiB installer limit (%s)', async mode => {
  const chunk = new Uint8Array(mode === 'streamed' ? limit + 1 : 1)
  const fetch = mockFetch({ [api(repo)]: () => release(), [setup.browser_download_url]: () =>
    new Response(new ReadableStream({ start(controller) { controller.enqueue(chunk); controller.close() } }),
      { headers: mode === 'declared' ? { 'content-length': String(limit + 1) } : {} }) })
  const { updater, launchInstaller, tempDir } = await updaterFor(fetch)
  await expect(updater.installHostUpdate()).rejects.toThrow('大小超出限制')
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it.each(['repo change', 'shutdown', 'user cancellation'])('aborts the installer and cleans its directory on %s', async trigger => {
  let activeRepo = repo
  const started = deferred()
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (input === api(activeRepo)) return release()
    expect(input).toBe(setup.browser_download_url)
    started.resolve()
    const signal = init!.signal!
    return new Promise<Response>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch, { repo: () => activeRepo })
  const pending = updater.installHostUpdate()
  await started.promise
  if (trigger === 'user cancellation') {
    expect(updater.cancelDownload()).toBe(true)
    await pending
    expect(updater.snapshot().host).toMatchObject({ status:'idle', isNewer:true })
    expect(updater.cancelDownload()).toBe(false)
  } else if (trigger === 'repo change') {
    activeRepo = 'other/desktop'
    updater.notifyRepoChanged()
    await expect(pending).rejects.toThrow('更新仓库已变更')
    expect(updater.snapshot().host).toMatchObject({ status: 'idle', isNewer: false })
    await updater.checkUpdates()
    expect(fetch.mock.lastCall?.[0]).toBe(api(activeRepo))
  } else {
    const stopped = updater.stop()
    await expect(pending).rejects.toThrow()
    await stopped
  }
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it('removes partial artifacts if the installer fails to launch', async () => {
  const fetch = mockFetch({ [api(repo)]: () => release(), [setup.browser_download_url]: () => new Response('installer bytes'), [manifest.browser_download_url]: () => yamlFor('installer bytes') })
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch)
  launchInstaller.mockRejectedValueOnce(new Error('launch failed'))
  await expect(updater.installHostUpdate()).rejects.toThrow('launch failed')
  expect(updater.snapshot().host).toMatchObject({ status: 'error', error: 'launch failed' })
  expect(quit).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it('downloads and verifies in background before explicit launch, re-checking digest before and after backup', async () => {
  const bytes = 'staged installer bytes'
  const fetch = mockFetch({
    [api(repo)]: () => release(),
    [setup.browser_download_url]: () => new Response(bytes, { headers: { 'content-length': String(bytes.length) } }),
    [manifest.browser_download_url]: () => yamlFor(bytes),
  })
  const events: Array<{ status: string; phase?: string; received?: number }> = []
  const beforeInstall = vi.fn(async () => {})
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch, {
    beforeInstall,
    changed: () => {
      const h = updater.snapshot().host
      events.push({ status: h.status, phase: h.phase, received: h.received })
    },
  })
  await updater.checkUpdates()
  const downloaded = await updater.downloadHostUpdate()
  expect(downloaded.host).toMatchObject({
    status: 'downloaded',
    isNewer: true,
    latestVersion: '0.4.0',
    received: bytes.length,
    total: bytes.length,
  })
  expect(beforeInstall).not.toHaveBeenCalled()
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
  expect(events.some(e => e.status === 'downloading' && e.phase === 'verify')).toBe(true)
  expect(events.some(e => e.status === 'downloaded')).toBe(true)
  expect((await readdir(tempDir)).length).toBe(1)

  await updater.launchDownloadedUpdate()
  expect(beforeInstall).toHaveBeenCalledOnce()
  expect(launchInstaller).toHaveBeenCalledOnce()
  expect(quit).toHaveBeenCalledOnce()
  expect(updater.snapshot().host).toMatchObject({ status: 'ready', phase: 'launch' })
})

it('rejects a tampered staged installer on explicit launch and cleans up temp directory', async () => {
  const fetch = mockFetch({
    [api(repo)]: () => release(),
    [setup.browser_download_url]: () => new Response('clean bytes'),
    [manifest.browser_download_url]: () => yamlFor('clean bytes'),
  })
  const beforeInstall = vi.fn(async () => {})
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch, { beforeInstall })
  await updater.checkUpdates()
  await updater.downloadHostUpdate()
  const dir = (await readdir(tempDir))[0]!
  await writeFile(join(tempDir, dir, setup.name), 'tampered')
  await expect(updater.launchDownloadedUpdate()).rejects.toThrow('SHA-512')
  expect(beforeInstall).not.toHaveBeenCalled()
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it('cleans up staged background download when cancelled or stopped', async () => {
  const fetch = mockFetch({
    [api(repo)]: () => release(),
    [setup.browser_download_url]: () => new Response('staged bytes'),
    [manifest.browser_download_url]: () => yamlFor('staged bytes'),
  })
  const { updater, tempDir } = await updaterFor(fetch)
  await updater.checkUpdates()
  await updater.downloadHostUpdate()
  expect((await readdir(tempDir)).length).toBe(1)
  await updater.stop()
  expect(await readdir(tempDir)).toEqual([])
})

function makeSignedBundleFixture(version = '0.4.0', opts: { shellAbi?: number; minShellVersion?: string; tamperSig?: boolean } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const packed = packBundleArchive({
    version,
    shellAbi: opts.shellAbi ?? SHELL_ABI,
    minShellVersion: opts.minShellVersion ?? '0.3.0',
    files: new Map<string, Uint8Array>([
      ['app.mjs', Buffer.from(`export async function launch() { return "${version}" }\n`)],
      ['preload.cjs', Buffer.from('// preload\n')],
      ['renderer/index.html', Buffer.from('<!doctype html><title>ok</title>')],
    ]),
    privateKeyPem,
  })
  const installerBytes = 'full installer bytes'
  const sig = opts.tamperSig ? 'A'.repeat(86) + '==' : packed.signature
  const yml = [
    `version: ${version}`,
    'files:',
    `  - url: ${setup.name}`,
    `    sha512: ${digestOf(installerBytes)}`,
    `    size: ${installerBytes.length}`,
    `path: ${setup.name}`,
    `sha512: ${digestOf(installerBytes)}`,
    'bundle:',
    `  url: ${BUNDLE_ASSET_NAME}`,
    `  sha512: ${packed.sha512}`,
    `  size: ${packed.size}`,
    `  shellAbi: ${opts.shellAbi ?? SHELL_ABI}`,
    `  minShellVersion: ${opts.minShellVersion ?? '0.3.0'}`,
    `  signature: ${sig}`,
  ].join('\n')
  return { publicKeyPem, packed, yml, installerBytes }
}

it('selects, downloads, verifies, extracts, stages, and relaunches a signed lightweight bundle update', async () => {
  const { publicKeyPem, packed, yml } = makeSignedBundleFixture('0.4.0')
  const bundleAsset = { ...asset(BUNDLE_ASSET_NAME), size: packed.size }
  const setupAsset = { ...setup, size: 120_000_000 }
  const bundleRoot = await scratch()
  const relaunch = vi.fn()
  const beforeInstall = vi.fn(async () => {})
  const fetch = mockFetch({
    [api(repo)]: () => release([setupAsset, bundleAsset, manifest]),
    [manifest.browser_download_url]: () => new Response(yml),
    [bundleAsset.browser_download_url]: () => new Response(new Uint8Array(packed.archive), {
      headers: { 'content-length': String(packed.size) },
    }),
  })
  const { updater, tempDir, launchInstaller, quit } = await updaterFor(fetch, {
    version: '0.3.0',
    shellVersion: '0.3.0',
    bundleRoot,
    publicKeyPem,
    beforeInstall,
    relaunch,
  })

  const checked = await updater.checkUpdates()
  expect(checked.host).toMatchObject({
    isNewer: true,
    latestVersion: '0.4.0',
    updateMode: 'bundle',
    assetName: BUNDLE_ASSET_NAME,
    total: packed.size,
  })

  const downloaded = await updater.downloadHostUpdate()
  expect(downloaded.host).toMatchObject({ status: 'downloaded', updateMode: 'bundle', received: packed.size })
  expect(beforeInstall).not.toHaveBeenCalled()
  expect(relaunch).not.toHaveBeenCalled()

  await updater.launchDownloadedUpdate()
  expect(beforeInstall).toHaveBeenCalledOnce()
  expect(relaunch).toHaveBeenCalledOnce()
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
  expect(updater.snapshot().host).toMatchObject({ status: 'ready', phase: 'launch', updateMode: 'bundle' })
  expect(readBundleStateSync(bundleRoot)).toEqual({ pending: '0.4.0', pendingAttempts: 0 })
  expect(verifyInstalledBundleSync(join(bundleRoot, '0.4.0'), {
    shellVersion: '0.3.0',
    expectedVersion: '0.4.0',
    publicKeyPem,
  }).ok).toBe(true)
  expect(await readdir(tempDir)).toEqual([])
})

it('automatically falls back to full installer when shellAbi or minShellVersion is incompatible', async () => {
  const { publicKeyPem, packed, yml, installerBytes } = makeSignedBundleFixture('0.4.0', { minShellVersion: '0.3.5' })
  const bundleAsset = { ...asset(BUNDLE_ASSET_NAME), size: packed.size }
  const setupAsset = { ...setup, size: installerBytes.length }
  const bundleRoot = await scratch()
  const relaunch = vi.fn()
  const fetch = mockFetch({
    [api(repo)]: () => release([setupAsset, bundleAsset, manifest]),
    [manifest.browser_download_url]: () => new Response(yml),
    [setup.browser_download_url]: () => new Response(installerBytes),
  })
  const { updater, launchInstaller, quit } = await updaterFor(fetch, {
    version: '0.3.0',
    shellVersion: '0.3.0',
    bundleRoot,
    publicKeyPem,
    relaunch,
  })
  const checked = await updater.checkUpdates()
  expect(checked.host).toMatchObject({
    isNewer: true,
    updateMode: 'installer',
    assetName: setup.name,
  })
  expect(checked.host.fallbackReason).toContain('运行环境')
  await updater.installHostUpdate()
  expect(launchInstaller).toHaveBeenCalledOnce()
  expect(quit).toHaveBeenCalledOnce()
  expect(relaunch).not.toHaveBeenCalled()
})

it('falls back to full installer if a bundle version previously failed to boot', async () => {
  const { publicKeyPem, packed, yml } = makeSignedBundleFixture('0.4.0')
  const bundleAsset = { ...asset(BUNDLE_ASSET_NAME), size: packed.size }
  const bundleRoot = await scratch()
  stageBundleForNextBoot(bundleRoot, '0.4.0')
  failBootAttempt(bundleRoot, '0.4.0', 'pending')
  const fetch = mockFetch({
    [api(repo)]: () => release([setup, bundleAsset, manifest]),
    [manifest.browser_download_url]: () => new Response(yml),
  })
  const { updater } = await updaterFor(fetch, {
    version: '0.3.0',
    shellVersion: '0.3.0',
    bundleRoot,
    publicKeyPem,
    relaunch: vi.fn(),
  })
  const checked = await updater.checkUpdates()
  expect(checked.host).toMatchObject({ updateMode: 'installer', assetName: setup.name })
  expect(checked.host.fallbackReason).toContain('启动异常')
})

it('rejects a tampered Ed25519 bundle signature on the official update repository', async () => {
  const { publicKeyPem, packed, yml } = makeSignedBundleFixture('0.4.0', { tamperSig: true })
  const bundleAsset = { ...asset(BUNDLE_ASSET_NAME), size: packed.size }
  const bundleRoot = await scratch()
  const fetch = mockFetch({
    [api(repo)]: () => release([setup, bundleAsset, manifest]),
    [manifest.browser_download_url]: () => new Response(yml),
  })
  const { updater } = await updaterFor(fetch, {
    version: '0.3.0',
    shellVersion: '0.3.0',
    bundleRoot,
    publicKeyPem,
    relaunch: vi.fn(),
  })
  const checked = await updater.checkUpdates()
  expect(checked.host.status).toBe('error')
  expect(checked.host.error).toContain('签名校验失败')
})

it('blocks relaunch if staged bundle bytes are tampered with during backup', async () => {
  const { publicKeyPem, packed, yml } = makeSignedBundleFixture('0.4.0')
  const bundleAsset = { ...asset(BUNDLE_ASSET_NAME), size: packed.size }
  const bundleRoot = await scratch()
  const relaunch = vi.fn()
  const fetch = mockFetch({
    [api(repo)]: () => release([setup, bundleAsset, manifest]),
    [manifest.browser_download_url]: () => new Response(yml),
    [bundleAsset.browser_download_url]: () => new Response(new Uint8Array(packed.archive)),
  })
  const { updater, tempDir } = await updaterFor(fetch, {
    version: '0.3.0',
    shellVersion: '0.3.0',
    bundleRoot,
    publicKeyPem,
    relaunch,
    beforeInstall: async () => {
      const sub = (await readdir(tempDir))[0]!
      await writeFile(join(tempDir, sub, BUNDLE_ASSET_NAME), 'tampered')
    },
  })
  await expect(updater.installHostUpdate()).rejects.toThrow('SHA-512')
  expect(relaunch).not.toHaveBeenCalled()
  expect(readBundleStateSync(bundleRoot)).toEqual({})
  expect(await readdir(tempDir)).toEqual([])
})

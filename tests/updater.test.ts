import { mkdir, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { InstalledPlugin } from '../apps/host/src/bridge'
import { PluginManager } from '../apps/host/src/main/pluginManager'
import { DEFAULT_UPDATE_REPO as repo, Updater } from '../apps/host/src/main/updater'
import { bundle, key, manifest, scratch } from './support'

const registryUrl = `https://raw.githubusercontent.com/${repo}/main/registry/plugins.json`
const api = (slug: string) => `https://api.github.com/repos/${slug}/releases/latest`
const releasePage = `https://github.com/${repo}/releases/tag/v0.3.0`
const asset = (name: string, slug = repo) => ({ name, browser_download_url: `https://github.com/${slug}/releases/download/latest/${name}` })
const setup = asset('ToolboxDesktop-Setup.exe')
const todoArchive = asset('todo-1.3.0.tbdx')
const todoManifest = asset(todoArchive.name + '.manifest.json')
const registry = { schemaVersion: 1, plugins: [{ id: 'todo', name: '待办与规划', repo, minHostApi: 1 }] }
const release = (assets = [setup, todoArchive, todoManifest], tag_name = 'V0.3.0') => Response.json({
  tag_name, body: 'Release notes', html_url: releasePage, assets,
})
const installed = (version: string): InstalledPlugin => ({ ...manifest, id: 'todo', version, enabled: true, status: 'active', revision: 'current' })

function mockFetch(routes: Record<string, () => Response>) {
  return vi.fn<typeof fetch>(async input => {
    const route = routes[String(input)]
    if (!route) throw new Error('Unexpected fetch ' + input)
    return route()
  })
}

async function setupUpdater(fetch: typeof globalThis.fetch, options: Partial<ConstructorParameters<typeof Updater>[0]> = {}) {
  const tempDir = await scratch()
  const quit = vi.fn()
  const launchInstaller = vi.fn(async (_path: string) => {})
  const openRelease = vi.fn(async (_url: string) => {})
  const updater = new Updater({
    version: '0.2.0', repo: () => repo, tempDir, fetch, launchInstaller, openRelease, quit,
    manager: { list: () => [installed('1.2.0')], installFiles: vi.fn() }, ...options,
  })
  return { updater, tempDir, launchInstaller, openRelease, quit }
}

async function realManager() {
  const root = await scratch()
  const manager = new PluginManager({
    root, publicKey: key.publicKey,
    services: () => ({
      secrets: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      notify() {}, registerHotkey: () => true, unregisterHotkeys() {}, emit() {},
      window: { show() {}, hide() {}, toggle() {}, focusPlugin() {} },
    }),
  })
  await manager.start()
  return { manager, root }
}

const echo = (message: string) => `export function onActivate() {}
export const rpc = { echo: () => ${JSON.stringify(message)} }`
const binary = (bytes: Buffer) => new Response(Uint8Array.from(bytes))

it('deduplicates shared GitHub API requests across the registry and simultaneous checks', async () => {
  const fetch = mockFetch({
    [registryUrl]: () => Response.json({ ...registry, plugins: [{ ...registry.plugins[0], repo: repo.toUpperCase() }] }),
    [api(repo)]: () => release([asset('uninstaller.exe'), asset('other.exe'), setup, asset('unrelated.tbdx'), todoArchive, todoManifest]),
  })
  const { updater } = await setupUpdater(fetch)
  const first = updater.checkUpdates()
  expect(updater.checkUpdates()).toBe(first)
  const result = await first
  expect(fetch.mock.calls.filter(([url]) => String(url).startsWith('https://api.github.com/'))).toEqual([[api(repo), expect.objectContaining({
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ToolboxDesktop/0.2.0' },
  })]])
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(result).toMatchObject({
    checking: false, checkedAt: expect.any(Number),
    host: { currentVersion: '0.2.0', latestVersion: '0.3.0', isNewer: true, assetName: setup.name, releaseUrl: releasePage },
    plugins: [{ id: 'todo', installedVersion: '1.2.0', latestVersion: '1.3.0', isNewer: true, notes: 'Release notes' }],
  })
})

it('ignores build metadata and requires a paired plugin archive and manifest', async () => {
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry),
    [api(repo)]: () => release([setup, todoArchive, todoManifest], 'v0.3.0+release'),
  })
  const { updater } = await setupUpdater(fetch, { version: '0.3.0', manager: { list: () => [installed('1.3.0+local')], installFiles: vi.fn() } })
  expect(await updater.checkUpdates()).toMatchObject({ host: { isNewer: false }, plugins: [{ isNewer: false }] })
  const incomplete = mockFetch({ [registryUrl]: () => Response.json(registry), [api(repo)]: () => release([todoArchive]) })
  const other = await setupUpdater(incomplete)
  expect(await other.updater.checkUpdates()).toMatchObject({ plugins: [{ isNewer: false }] })
})

it('uses the manifest version for an unversioned plugin asset', async () => {
  const { signed } = await bundle('1.3.0-rc.10', echo('new'), { id: 'todo' })
  const archive = asset('todo.tbdx')
  const signature = asset('todo.tbdx.manifest.json')
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry), [api(repo)]: () => release([archive, signature]),
    [signature.browser_download_url]: () => new Response(signed),
  })
  const { updater } = await setupUpdater(fetch, { manager: { list: () => [installed('1.3.0-rc.9')], installFiles: vi.fn() } })
  expect(await updater.checkUpdates()).toMatchObject({ plugins: [{ latestVersion: '1.3.0-rc.10', isNewer: true }] })
})

it.each([
  [404, '尚未发布 Release'], [403, 'GitHub API 请求受限，请稍后再试'],
  [429, 'GitHub API 请求受限，请稍后再试'], [502, '检查更新失败（HTTP 502）'],
])('reports a readable GitHub error for HTTP %i', async (status, error) => {
  const fetch = mockFetch({ [registryUrl]: () => Response.json(registry), [api(repo)]: () => new Response(null, { status }) })
  const { updater } = await setupUpdater(fetch)
  expect(await updater.checkUpdates()).toMatchObject({ error, host: { status: 'error', error }, plugins: [{ status: 'error', error }] })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it.each(['offline', '404'])('uses the configured repo when the registry is unavailable (%s)', async failure => {
  const customRepo = 'owner/desktop'
  const fetch = mockFetch({
    [`https://raw.githubusercontent.com/${customRepo}/main/registry/plugins.json`]: () => {
      if (failure === 'offline') throw new TypeError('fetch failed')
      return new Response(null, { status: 404 })
    },
    [api(customRepo)]: () => release(),
  })
  const { updater } = await setupUpdater(fetch, { repo: () => customRepo })
  expect(await updater.checkUpdates()).toMatchObject({ plugins: [{ id: 'todo', name: '待办与规划', repo: customRepo, isNewer: true }] })
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('downloads a signed bundle, replaces the running plugin and retains the previous slot', async () => {
  const { manager, root } = await realManager()
  const previous = await bundle('1.2.0', echo('old'), { id: 'todo' })
  const next = await bundle('1.3.0', echo('new'), { id: 'todo' })
  await manager.install(previous.bytes, previous.signed)
  const old = manager.list()[0]!
  await manager.activate(old.id, old.revision)
  expect(await manager.invoke(old.id, old.revision, 'echo', null)).toBe('old')
  const redirect = 'https://release-assets.githubusercontent.com/new-bundle'
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry), [api(repo)]: () => release(),
    [todoArchive.browser_download_url]: () => Response.redirect(redirect), [redirect]: () => binary(next.bytes),
    [todoManifest.browser_download_url]: () => new Response(next.signed),
  })
  const changed = vi.fn()
  const { updater, tempDir } = await setupUpdater(fetch, { manager, changed })
  const statuses: string[] = []
  changed.mockImplementation(() => { statuses.push(updater.snapshot().plugins[0]?.status ?? '') })
  await updater.checkUpdates()
  await updater.installPluginUpdate('todo')
  const plugin = manager.list()[0]!
  expect(plugin).toMatchObject({ version: '1.3.0', status: 'active' })
  expect(plugin.revision).not.toBe(old.revision)
  expect(await manager.invoke(plugin.id, plugin.revision, 'echo', null)).toBe('new')
  expect(await readFile(join(root, 'installed_plugins', 'todo', 'previous', '.bundle.tbdx'))).toEqual(previous.bytes)
  expect(updater.snapshot().plugins).toMatchObject([{ installedVersion: '1.3.0', isNewer: false, status: 'idle' }])
  expect(statuses).toEqual(expect.arrayContaining(['downloading', 'installing']))
  expect(await readdir(tempDir)).toEqual([])
})

it.each(['tampered', 'unsigned', 'wrong plugin', 'wrong version'])('rejects a %s bundle and keeps the running revision', async failure => {
  const { manager } = await realManager()
  const previous = await bundle('1.2.0', echo('old'), { id: 'todo', activateOnStartup: true })
  const next = await bundle(failure === 'wrong version' ? '1.1.0' : '1.3.0', echo('new'), { id: failure === 'wrong plugin' ? 'other' : 'todo' })
  await manager.install(previous.bytes, previous.signed)
  const original = manager.list()
  const bytes = Buffer.from(next.bytes)
  if (failure === 'tampered') bytes[0] = 0
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry), [api(repo)]: () => release(),
    [todoArchive.browser_download_url]: () => binary(bytes),
    [todoManifest.browser_download_url]: () => new Response(failure === 'unsigned' ? '{}' : next.signed),
  })
  const { updater, tempDir } = await setupUpdater(fetch, { manager })
  await expect(updater.installPluginUpdate('todo')).rejects.toThrow(/签名|Release 不符/)
  expect(manager.list()).toEqual(original)
  expect(updater.snapshot().plugins).toMatchObject([{ status: 'error', isNewer: true }])
  expect(await readdir(tempDir)).toEqual([])
})

it('installs a signed plugin from a separate repo with a different asset name', async () => {
  const { manager } = await realManager()
  const customRepo = 'owner/custom-plugin'
  const archive = asset('custom-bundle.tbdx', customRepo)
  const signature = asset(archive.name + '.manifest.json', customRepo)
  const next = await bundle('2.0.0', echo('custom'), { id: 'custom', githubRepo: customRepo })
  const fetch = mockFetch({
    [api(customRepo)]: () => release([archive, signature], 'v2.0.0'),
    [archive.browser_download_url]: () => binary(next.bytes), [signature.browser_download_url]: () => new Response(next.signed),
  })
  const { updater, tempDir } = await setupUpdater(fetch, { manager })
  await updater.installPluginFromRepo(customRepo)
  expect(manager.list()).toMatchObject([{ id: 'custom', version: '2.0.0' }])
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(await readdir(tempDir)).toEqual([])
})

it.each(['https://other.example/todo.tbdx', 'http://release-assets.githubusercontent.com/todo.tbdx'])('rejects the redirect to %s before fetching it', async destination => {
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry), [api(repo)]: () => release(),
    [todoArchive.browser_download_url]: () => Response.redirect(destination),
  })
  const { updater, tempDir } = await setupUpdater(fetch)
  await expect(updater.installPluginUpdate('todo')).rejects.toThrow('GitHub HTTPS')
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain(destination)
  expect(await readdir(tempDir)).toEqual([])
})

it('stops streaming downloads at the archive size cap without Content-Length', async () => {
  const chunk = new Uint8Array(1024 * 1024)
  const stream = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(chunk) } })
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry), [api(repo)]: () => release(),
    [todoArchive.browser_download_url]: () => new Response(stream),
  })
  const { updater, tempDir } = await setupUpdater(fetch)
  await expect(updater.installPluginUpdate('todo')).rejects.toThrow('大小超出限制')
  expect(await readdir(tempDir)).toEqual([])
})

it('finishes installed plugin updates before opening the preferred host installer and quitting', async () => {
  const { manager } = await realManager()
  const previous = await bundle('1.2.0', echo('old'), { id: 'todo' })
  const next = await bundle('1.3.0', echo('new'), { id: 'todo' })
  await manager.install(previous.bytes, previous.signed)
  const freshPlugin = asset('fresh-1.0.0.tbdx')
  const fetch = mockFetch({
    [registryUrl]: () => Response.json({ ...registry, plugins: [...registry.plugins, { id: 'fresh', name: 'Fresh', repo, minHostApi: 1 }] }),
    [api(repo)]: () => release([setup, todoArchive, todoManifest, freshPlugin, asset(freshPlugin.name + '.manifest.json')]),
    [todoArchive.browser_download_url]: () => binary(next.bytes), [todoManifest.browser_download_url]: () => new Response(next.signed),
    [setup.browser_download_url]: () => new Response('installer fixture'),
  })
  const { updater, launchInstaller, quit } = await setupUpdater(fetch, { manager })
  launchInstaller.mockImplementation(async path => {
    expect(manager.list()).toMatchObject([{ id: 'todo', version: '1.3.0' }])
    expect(await readFile(path, 'utf8')).toBe('installer fixture')
    expect(quit).not.toHaveBeenCalled()
  })
  await updater.updateAll()
  expect(launchInstaller).toHaveBeenCalledOnce()
  expect(quit).toHaveBeenCalledOnce()
  expect(updater.snapshot()).toMatchObject({ host: { status: 'ready' }, plugins: [{ isNewer: false }, { isNewer: true }] })
})

it('opens the GitHub release page when the only executable is an uninstaller', async () => {
  const fetch = mockFetch({ [registryUrl]: () => Response.json(registry), [api(repo)]: () => release([asset('Uninstaller.exe')]) })
  const { updater, launchInstaller, openRelease, quit } = await setupUpdater(fetch)
  await updater.installHostUpdate()
  expect(openRelease).toHaveBeenCalledExactlyOnceWith(releasePage)
  expect(launchInstaller).not.toHaveBeenCalled()
  expect(quit).not.toHaveBeenCalled()
})

it('prefers an exact archive+manifest pair even when an unpaired archive precedes it', async () => {
  const unpaired = asset('todo-1.1.0.tbdx')
  const paired = asset('todo-1.2.0.tbdx')
  const pairedManifest = asset(paired.name + '.manifest.json')
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry),
    [api(repo)]: () => release([unpaired, paired, pairedManifest]),
  })
  const { updater } = await setupUpdater(fetch, { manager: { list: () => [installed('1.0.0')], installFiles: vi.fn() } })
  expect(await updater.checkUpdates()).toMatchObject({
    plugins: [{
      id: 'todo', latestVersion: '1.2.0', isNewer: true,
      archiveUrl: paired.browser_download_url, manifestUrl: pairedManifest.browser_download_url,
    }],
  })
})

it.each([
  ['onActivate crash', 'export function onActivate() { throw new Error("boom activate") }'],
  ['module import crash', 'throw new Error("boom import"); export function onActivate() {}'],
])('immediately rolls back and re-activates previous version when live hot-update fails (%s)', async (_label, brokenMain) => {
  const { manager } = await realManager()
  const previous = await bundle('1.2.0', echo('old'), { id: 'todo' })
  const broken = await bundle('1.3.0', brokenMain, { id: 'todo' })
  await manager.install(previous.bytes, previous.signed)
  const old = manager.list()[0]!
  await manager.activate(old.id, old.revision)
  expect(await manager.invoke(old.id, old.revision, 'echo', null)).toBe('old')
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry), [api(repo)]: () => release(),
    [todoArchive.browser_download_url]: () => binary(broken.bytes),
    [todoManifest.browser_download_url]: () => new Response(broken.signed),
  })
  const { updater, tempDir } = await setupUpdater(fetch, { manager })
  await updater.checkUpdates()
  await expect(updater.installPluginUpdate('todo')).rejects.toThrow(/boom/)
  const restored = manager.list()[0]!
  expect(restored).toMatchObject({ id: 'todo', version: '1.2.0', status: 'active' })
  expect(await manager.invoke(restored.id, restored.revision, 'echo', null)).toBe('old')
  expect(updater.snapshot().plugins).toMatchObject([{ id: 'todo', installedVersion: '1.2.0', isNewer: true, status: 'error' }])
  expect(await readdir(tempDir)).toEqual([])
})

it('aborts and discards an in-flight plugin download if updateRepo changes', async () => {
  let activeRepo = repo
  const installFiles = vi.fn()
  let signalDownloadStarted!: () => void
  const downloadStarted = new Promise<void>(resolve => { signalDownloadStarted = resolve })
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input)
    if (url === registryUrl) return Response.json(registry)
    if (url === api(repo)) return release()
    if (url === todoArchive.browser_download_url) {
      signalDownloadStarted()
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason ?? new Error('aborted')), { once: true })
      })
    }
    throw new Error('Unexpected fetch ' + url)
  })
  const { updater, tempDir } = await setupUpdater(fetch, {
    repo: () => activeRepo,
    manager: { list: () => [installed('1.2.0')], installFiles },
  })
  await updater.checkUpdates()
  const pending = updater.installPluginUpdate('todo')
  await downloadStarted
  activeRepo = 'other/desktop'
  updater.notifyRepoChanged()
  await expect(pending).rejects.toThrow('更新仓库已变更')
  expect(installFiles).not.toHaveBeenCalled()
  expect(await readdir(tempDir)).toEqual([])
})

it('cleans stale host installer temp dirs before downloading and removes temp dir on launch failure', async () => {
  const fetch = mockFetch({
    [registryUrl]: () => Response.json(registry),
    [api(repo)]: () => release(),
    [setup.browser_download_url]: () => new Response('installer bytes'),
  })
  const { updater, tempDir, launchInstaller } = await setupUpdater(fetch)
  const staleDir = join(tempDir, 'toolbox-host-update-stale')
  await mkdir(staleDir, { recursive: true })
  launchInstaller.mockRejectedValueOnce(new Error('launch failed'))
  await expect(updater.installHostUpdate()).rejects.toThrow('launch failed')
  expect(await readdir(tempDir)).toEqual([])
})

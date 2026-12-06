import { createWriteStream } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { HOST_API_LEVEL } from '@toolbox/sdk'
import { compareSemver, validIdentity, validVersion } from '../../../../tools/bundle-format.mjs'
import type { PluginUpdateInfo, UpdateSnapshot } from '../bridge'
import type { PluginManager } from './pluginManager'
import { validPluginId } from './storage'

export const DEFAULT_UPDATE_REPO = 'haaharden/toolbox-desktop'
const hosts = new Set([
  'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com',
  'raw.githubusercontent.com', 'codeload.github.com',
])
const setupName = 'ToolboxDesktop-Setup.exe'
const manifestLimit = 64 * 1024
const archiveLimit = 24 * 1024 * 1024
const installerLimit = 250 * 1024 * 1024

interface RegistryEntry { id: string; name: string; repo: string; minHostApi: number }
interface Asset { name: string; browser_download_url: string }
interface Release { tag_name: string; body?: string; html_url?: string; assets: Asset[] }
interface Options {
  version: string
  repo: () => string
  tempDir: string
  manager: Pick<PluginManager, 'list' | 'installFiles'>
  fetch?: typeof fetch
  changed?: () => void
  launchInstaller: (path: string) => Promise<void>
  openRelease: (url: string) => Promise<void>
  quit: () => void
}

export function validUpdateRepo(repo: unknown): repo is string {
  return typeof repo === 'string' && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)
    && !repo.split('/').some(part => part === '.' || part === '..')
}

function validRegistryEntry(entry: RegistryEntry) {
  return entry && validPluginId(entry.id) && typeof entry.name === 'string' && entry.name.trim()
    && validUpdateRepo(entry.repo) && Number.isSafeInteger(entry.minHostApi) && entry.minHostApi >= 1
}

function trustedUrl(value: string, redirected = false) {
  const url = new URL(value)
  const cdn = url.hostname.endsWith('.githubusercontent.com')
    || url.hostname === 'github-production-release-asset-2e65be.s3.amazonaws.com'
  if (url.protocol !== 'https:' || url.username || url.password || url.port
    || !(hosts.has(url.hostname) || (redirected && cdn))) throw new Error('下载链接必须使用受信任的 GitHub HTTPS 地址')
  return url
}

function versionOf(value: string) {
  const version = value.trim().replace(/^[vV]/, '')
  return validVersion(version) ? version : undefined
}

function selectPluginAssets(assets: Asset[], id: string, adHoc = false) {
  const archives = assets.filter(asset => /\.tbdx$/i.test(asset.name))
  const prefix = id.toLowerCase()
  const versioned = archives.filter(asset => asset.name.toLowerCase().startsWith(prefix + '-'))
  const plain = archives.filter(asset => asset.name.toLowerCase() === prefix + '.tbdx')
  const matching = [...versioned, ...plain]
  const candidates = matching.length || !adHoc ? matching : archives
  const byName = new Map(assets.map(asset => [asset.name.toLowerCase(), asset]))
  const extractVersion = (archive: Asset) => {
    const lower = archive.name.toLowerCase()
    return lower.startsWith(prefix + '-') ? versionOf(archive.name.slice(prefix.length + 1, -'.tbdx'.length)) : undefined
  }
  for (const archive of candidates) {
    const exact = byName.get(archive.name.toLowerCase() + '.manifest.json')
    if (exact) return { archive, manifest: exact, version: extractVersion(archive) }
  }
  const fallbacks = assets.filter(asset => {
    const lower = asset.name.toLowerCase()
    return (lower.startsWith(prefix + '-') || lower === prefix + '.tbdx.manifest.json') && /\.tbdx\.manifest\.json$/i.test(lower)
  })
  if (fallbacks.length === 1 && candidates.length === 1) {
    const archive = candidates[0]!
    return { archive, manifest: fallbacks[0]!, version: extractVersion(archive) }
  }
}

async function* limitedBody(response: Response, limit: number) {
  if (!response.body) throw new Error('下载响应为空')
  const reader = response.body.getReader()
  try {
    if (Number(response.headers.get('content-length')) > limit) throw new Error('下载文件大小超出限制')
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error('下载文件大小超出限制')
      yield value
    }
    if (!size) throw new Error('下载响应为空')
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function errorText(error: unknown) {
  if (error instanceof Error && error.name === 'TimeoutError') return 'GitHub 请求超时，请稍后再试'
  if (error instanceof TypeError && error.message === 'fetch failed') return '无法连接 GitHub，请检查网络连接'
  return error instanceof Error ? error.message : String(error)
}

export class Updater {
  private readonly fetch: typeof fetch
  private readonly headers: Record<string, string>
  private readonly shutdown = new AbortController()
  private state: UpdateSnapshot
  private checkedRepo?: string
  private repoGeneration = 0
  private repoAbort = new AbortController()
  private checking?: Promise<UpdateSnapshot>
  private work = Promise.resolve()

  constructor(private readonly options: Options) {
    this.fetch = options.fetch ?? globalThis.fetch
    this.headers = { 'User-Agent': 'ToolboxDesktop/' + options.version }
    this.state = this.emptySnapshot()
  }

  private emptySnapshot(): UpdateSnapshot {
    return { checking: false, host: { currentVersion: this.options.version, isNewer: false, status: 'idle' }, plugins: [] }
  }

  snapshot(): UpdateSnapshot {
    if (this.checkedRepo !== this.options.repo()) return this.emptySnapshot()
    const installed = new Map(this.options.manager.list().map(plugin => [plugin.id, plugin.version]))
    const plugins = this.state.plugins.map(plugin => {
      const installedVersion = installed.get(plugin.id)
      const { latestVersion, archiveUrl, manifestUrl } = plugin
      return { ...plugin, installedVersion, isNewer: Boolean(archiveUrl && manifestUrl && latestVersion
        && (!installedVersion || compareSemver(latestVersion, installedVersion) > 0)) }
    })
    return { ...this.state, host: { ...this.state.host }, plugins }
  }

  notifyRepoChanged() {
    this.repoGeneration++
    this.repoAbort.abort(new Error('更新仓库已变更，请重新检查更新'))
    this.repoAbort = new AbortController()
    this.checkedRepo = undefined
    this.state = this.emptySnapshot()
    this.changed()
  }

  stop() {
    this.shutdown.abort()
    return this.work
  }

  private signal(timeout: number, extra?: AbortSignal) {
    return AbortSignal.any(extra
      ? [this.shutdown.signal, AbortSignal.timeout(timeout), extra]
      : [this.shutdown.signal, AbortSignal.timeout(timeout)])
  }

  private repoGuard() {
    return { generation: this.repoGeneration, signal: this.repoAbort.signal }
  }

  private assertRepoUnchanged(guard?: { generation: number; signal: AbortSignal }) {
    if (guard && (guard.signal.aborted || guard.generation !== this.repoGeneration || this.checkedRepo !== this.options.repo())) {
      throw new Error('更新仓库已变更，请重新检查更新')
    }
  }

  private enqueue<T>(task: () => Promise<T>) {
    const next = this.work.then(() => {
      this.shutdown.signal.throwIfAborted()
      return task()
    })
    this.work = next.then(() => {}, () => {})
    return next
  }

  private changed() { this.options.changed?.() }

  private async registry(repo: string, extra?: AbortSignal): Promise<RegistryEntry[]> {
    try {
      const response = await this.fetch(`https://raw.githubusercontent.com/${repo}/main/registry/plugins.json`, {
        headers: this.headers, signal: this.signal(10_000, extra),
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error('无法读取插件目录')
      }
      const data = await response.json()
      if (data?.schemaVersion === 1 && Array.isArray(data.plugins)) return data.plugins.filter(validRegistryEntry)
    } catch { /* The local registry is available offline. */ }
    return [{ id: 'todo', name: '待办与规划', repo, minHostApi: 1 }]
  }

  private async latestRelease(repo: string, extra?: AbortSignal): Promise<Release> {
    const response = await this.fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { ...this.headers, Accept: 'application/vnd.github+json' }, signal: this.signal(10_000, extra),
    })
    if (!response.ok) {
      await response.body?.cancel()
      if (response.status === 404) throw new Error('尚未发布 Release')
      if (response.status === 403 || response.status === 429) throw new Error('GitHub API 请求受限，请稍后再试')
      throw new Error(`检查更新失败（HTTP ${response.status}）`)
    }
    const release = await response.json()
    if (typeof release?.tag_name !== 'string' || !Array.isArray(release.assets)) throw new Error('Release 数据无效')
    return {
      tag_name: release.tag_name,
      body: typeof release.body === 'string' ? release.body : undefined,
      html_url: typeof release.html_url === 'string' ? release.html_url : undefined,
      assets: release.assets.filter((asset: Asset) => typeof asset?.name === 'string'
        && typeof asset.browser_download_url === 'string' && asset.browser_download_url.length > 0),
    }
  }

  checkUpdates(): Promise<UpdateSnapshot> {
    this.checking ??= this.enqueue(() => this.check()).finally(() => { this.checking = undefined })
    return this.checking
  }

  private async check(): Promise<UpdateSnapshot> {
    const guard = this.repoGuard()
    const repo = this.options.repo()
    this.checkedRepo = repo
    this.state = { ...this.emptySnapshot(), checking: true }
    this.changed()
    const releases = new Map<string, Promise<Release>>()
    const getRelease = (slug: string) => {
      const key = slug.toLowerCase()
      let pending = releases.get(key)
      if (!pending) {
        pending = this.latestRelease(slug, guard.signal)
        releases.set(key, pending)
      }
      return pending
    }
    const host = this.state.host
    const checkHost = async () => {
      try {
        const release = await getRelease(repo)
        const version = versionOf(release.tag_name)
        const current = versionOf(host.currentVersion)
        const exe = release.assets.find(asset => asset.name.toLowerCase() === setupName.toLowerCase())
          ?? release.assets.find(asset => /\.exe$/i.test(asset.name) && !/uninstall/i.test(asset.name))
        Object.assign(host, {
          latestVersion: version, isNewer: Boolean(version && current && compareSemver(version, current) > 0),
          notes: release.body, releaseUrl: release.html_url || `https://github.com/${repo}/releases`,
          assetUrl: exe?.browser_download_url, assetName: exe?.name,
        })
      } catch (error) {
        host.status = 'error'
        host.error = errorText(error)
      }
    }
    const checkPlugins = async () => {
      const entries = await this.registry(repo, guard.signal)
      const targets = new Map(entries.map(entry => [entry.id, entry]))
      for (const { id, name, githubRepo, minHostApi } of this.options.manager.list()) {
        if (!targets.has(id) && validUpdateRepo(githubRepo)) targets.set(id, { id, name, repo: githubRepo, minHostApi })
      }
      return Promise.all([...targets.values()].filter(target => target.minHostApi <= HOST_API_LEVEL).map(async target => {
        const plugin: PluginUpdateInfo = { id: target.id, name: target.name, repo: target.repo, isNewer: false, status: 'idle' }
        try {
          const release = await getRelease(target.repo)
          plugin.notes = release.body
          const assets = selectPluginAssets(release.assets, target.id)
          if (assets) {
            plugin.archiveUrl = assets.archive.browser_download_url
            plugin.manifestUrl = assets.manifest.browser_download_url
            plugin.latestVersion = assets.version ?? await this.manifestVersion(plugin.manifestUrl, target.id, guard.signal)
          }
        } catch (error) {
          plugin.status = 'error'
          plugin.error = errorText(error)
        }
        return plugin
      }))
    }
    const [, plugins] = await Promise.all([checkHost(), checkPlugins()])
    if (guard.signal.aborted || guard.generation !== this.repoGeneration) return this.snapshot()
    this.state = { checking: false, checkedAt: Date.now(), error: host.error, host, plugins }
    this.changed()
    return this.snapshot()
  }

  private async downloadResponse(value: string, signal: AbortSignal) {
    let url = trustedUrl(value)
    for (let hop = 0; hop < 6; hop++) {
      const response = await this.fetch(url.href, { headers: this.headers, signal, redirect: 'manual' })
      if (response.ok) return response
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
        throw new Error(`下载失败（HTTP ${response.status}）`)
      }
      url = trustedUrl(new URL(location, url).href, true)
    }
    throw new Error('下载链接重定向次数过多')
  }

  private async manifestVersion(url: string, id: string, extra?: AbortSignal) {
    const response = await this.downloadResponse(url, this.signal(10_000, extra))
    const chunks = []
    for await (const chunk of limitedBody(response, manifestLimit)) chunks.push(chunk)
    const manifest = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!validIdentity(manifest) || manifest.id !== id || manifest.minHostApi > HOST_API_LEVEL) {
      throw new Error('插件签名清单标识、版本或宿主 API 版本无效')
    }
    return manifest.version as string
  }

  private async download(url: string, path: string, limit: number, extra?: AbortSignal) {
    const signal = this.signal(5 * 60_000, extra)
    const response = await this.downloadResponse(url, signal)
    await pipeline(limitedBody(response, limit), createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal })
  }

  private async cleanStaleInstallerDirs() {
    const entries = await readdir(this.options.tempDir, { withFileTypes: true }).catch(() => [])
    const stale = entries.filter(entry => entry.isDirectory() && entry.name.startsWith('toolbox-host-update-')).slice(0, 32)
    await Promise.all(stale.map(entry => rm(join(this.options.tempDir, entry.name), { recursive: true, force: true }).catch(() => {})))
  }

  private async ensureChecked() {
    if (this.checkedRepo !== this.options.repo() || !this.state.checkedAt) await this.check()
    if (this.checkedRepo !== this.options.repo()) throw new Error('更新仓库已变更，请重新检查更新')
  }

  private async installBundle(
    archiveUrl: string, manifestUrl: string, expected: { id?: string; version?: string },
    installing?: () => void, guard?: { generation: number; signal: AbortSignal },
  ) {
    const temp = await mkdtemp(join(this.options.tempDir, 'toolbox-plugin-update-'))
    const archive = join(temp, 'plugin.tbdx')
    const manifest = archive + '.manifest.json'
    try {
      await this.download(archiveUrl, archive, archiveLimit, guard?.signal)
      await this.download(manifestUrl, manifest, manifestLimit, guard?.signal)
      this.shutdown.signal.throwIfAborted()
      this.assertRepoUnchanged(guard)
      installing?.()
      await this.options.manager.installFiles(archive, manifest, false, expected)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }

  private async installPlugin(id: string) {
    const guard = this.repoGuard()
    const plugin = this.state.plugins.find(item => item.id === id)
    const available = this.snapshot().plugins.find(item => item.id === id)
    if (!plugin?.archiveUrl || !plugin.manifestUrl || !available?.isNewer) throw new Error('此插件没有可安装的更新')
    plugin.status = 'downloading'
    plugin.error = undefined
    this.changed()
    try {
      await this.installBundle(plugin.archiveUrl, plugin.manifestUrl, { id, version: plugin.latestVersion }, () => {
        plugin.status = 'installing'
        this.changed()
      }, guard)
      plugin.status = 'idle'
    } catch (error) {
      const text = guard.signal.aborted || guard.generation !== this.repoGeneration ? '更新仓库已变更，请重新检查更新' : errorText(error)
      plugin.status = 'error'
      plugin.error = text
      throw new Error(text)
    } finally { this.changed() }
  }

  installPluginUpdate(id: string): Promise<void> {
    return this.enqueue(async () => {
      if (!validPluginId(id)) throw new Error('插件标识无效')
      await this.ensureChecked()
      await this.installPlugin(id)
    })
  }

  installPluginFromRepo(repo: string): Promise<void> {
    return this.enqueue(async () => {
      if (!validUpdateRepo(repo)) throw new Error('仓库格式应为 owner/repo')
      const release = await this.latestRelease(repo)
      const assets = selectPluginAssets(release.assets, repo.split('/')[1]!, true)
      if (!assets) throw new Error('Release 未包含插件包及其签名清单')
      await this.installBundle(assets.archive.browser_download_url, assets.manifest.browser_download_url, { version: assets.version })
    })
  }

  private async installHost() {
    const guard = this.repoGuard()
    const host = this.state.host
    if (host.status === 'ready') return
    if (!host.isNewer) throw new Error('没有可安装的宿主更新')
    let temp: string | undefined
    let launched = false
    try {
      if (!host.assetUrl) {
        const url = trustedUrl(host.releaseUrl!)
        if (url.hostname !== 'github.com') throw new Error('Release 链接无效')
        await this.options.openRelease(url.href)
        host.status = 'idle'
        host.error = undefined
        return
      }
      host.status = 'downloading'
      host.error = undefined
      this.changed()
      await this.cleanStaleInstallerDirs()
      temp = await mkdtemp(join(this.options.tempDir, 'toolbox-host-update-'))
      const path = join(temp, setupName)
      await this.download(host.assetUrl, path, installerLimit, guard.signal)
      this.shutdown.signal.throwIfAborted()
      this.assertRepoUnchanged(guard)
      await this.options.launchInstaller(path)
      launched = true
      host.status = 'ready'
      this.options.quit()
    } catch (error) {
      const text = guard.signal.aborted || guard.generation !== this.repoGeneration ? '更新仓库已变更，请重新检查更新' : errorText(error)
      host.status = 'error'
      host.error = text
      throw new Error(text)
    } finally {
      // Windows may keep the installer file locked after launch.
      if (temp && !launched) await rm(temp, { recursive: true, force: true }).catch(() => {})
      this.changed()
    }
  }

  installHostUpdate(): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureChecked()
      await this.installHost()
    })
  }

  updateAll(): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureChecked()
      const updates = this.snapshot()
      for (const plugin of updates.plugins) {
        if (plugin.installedVersion && plugin.isNewer) await this.installPlugin(plugin.id)
      }
      if (updates.host.isNewer) await this.installHost()
    })
  }
}

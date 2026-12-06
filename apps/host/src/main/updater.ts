import { createWriteStream } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { gt, valid } from 'semver'
import type { UpdateSnapshot } from '../bridge'

export const DEFAULT_UPDATE_REPO = 'haaharden/toolbox-desktop'
const setupName = 'ToolboxDesktop-Setup.exe'
const tempPrefix = 'toolbox-host-update-'
const installerLimit = 250 * 1024 * 1024
const downloadHosts = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com',
  'github-production-release-asset-2e65be.s3.amazonaws.com'])

interface Options {
  version: string
  repo: () => string
  tempDir: string
  fetch?: typeof fetch
  changed?: () => void
  launchInstaller: (path: string) => Promise<void>
  openRelease: (url: string) => Promise<void>
  quit: () => void
}
interface Asset { name: string; browser_download_url: string }

export function validUpdateRepo(repo: unknown): repo is string {
  return typeof repo === 'string' && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)
    && !repo.split('/').some(part => part === '.' || part === '..')
}

function trustedUrl(value: string, hosts = downloadHosts) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !hosts.has(url.hostname)) {
    throw new Error('下载链接必须使用受信任的 GitHub HTTPS 地址')
  }
  return url
}

function errorText(error: unknown) {
  if (error instanceof Error && error.name === 'TimeoutError') return 'GitHub 请求超时，请稍后再试'
  if (error instanceof TypeError && error.message === 'fetch failed') return '无法连接 GitHub，请检查网络连接'
  return error instanceof Error ? error.message : String(error)
}

async function* installerBytes(response: Response) {
  if (!response.body) throw new Error('下载响应为空')
  const reader = response.body.getReader()
  let size = 0
  try {
    if (Number(response.headers.get('content-length')) > installerLimit) throw new Error('下载文件大小超出限制')
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > installerLimit) throw new Error('下载文件大小超出限制')
      yield value
    }
    if (!size) throw new Error('下载响应为空')
  } finally { await reader.cancel().catch(() => {}) }
}

export class Updater {
  private readonly fetch: typeof fetch
  private readonly headers: Record<string, string>
  private state: UpdateSnapshot
  private repoSignal = new AbortController()
  private checking?: { signal: AbortSignal; pending: Promise<UpdateSnapshot> }
  private work = Promise.resolve()
  private stopped = false

  constructor(private readonly options: Options) {
    this.fetch = options.fetch ?? globalThis.fetch
    this.headers = { 'User-Agent': 'ToolboxDesktop/' + options.version }
    this.state = this.initialState()
  }

  private initialState(): UpdateSnapshot {
    return { checking: false, host: { currentVersion: this.options.version, isNewer: false, status: 'idle' } }
  }
  snapshot(): UpdateSnapshot { return { ...this.state, host: { ...this.state.host } } }
  private changed() { this.options.changed?.() }

  notifyRepoChanged() {
    this.repoSignal.abort(new Error('更新仓库已变更，请重新检查更新'))
    this.repoSignal = new AbortController()
    this.state = this.initialState()
    this.changed()
  }

  stop() { this.stopped = true; this.repoSignal.abort(); return this.work }

  private enqueue<T>(run: (signal: AbortSignal) => Promise<T>) {
    const signal = this.repoSignal.signal
    const next = this.work.then(() => {
      if (this.stopped) throw new Error('更新服务已停止')
      signal.throwIfAborted()
      return run(signal)
    })
    this.work = next.then(() => {}, () => {})
    return next
  }

  checkUpdates(): Promise<UpdateSnapshot> {
    const signal = this.repoSignal.signal
    if (this.checking?.signal === signal) return this.checking.pending
    const pending = this.enqueue(s => this.check(s)).finally(() => {
      if (this.checking?.pending === pending) this.checking = undefined
    })
    this.checking = { signal, pending }
    return pending
  }

  private async check(signal: AbortSignal) {
    const repo = this.options.repo()
    this.state = { ...this.initialState(), checking: true }
    this.changed()
    const host = this.state.host
    try {
      if (!validUpdateRepo(repo)) throw new Error('更新仓库格式应为 owner/repo')
      const response = await this.fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
        headers: { ...this.headers, Accept: 'application/vnd.github+json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      })
      if (!response.ok) {
        await response.body?.cancel()
        if (response.status === 404) throw new Error('尚未发布 Release')
        if ([403, 429].includes(response.status)) throw new Error('GitHub API 请求受限，请稍后再试')
        throw new Error('检查更新失败（HTTP ' + response.status + '）')
      }
      const release = await response.json()
      const tag = typeof release?.tag_name === 'string' ? release.tag_name.trim().replace(/^[vV]/, '') : ''
      if (!valid(tag) || !Array.isArray(release.assets)) throw new Error('Release 数据无效')
      const assets: Asset[] = release.assets.filter((asset: Asset) => typeof asset?.name === 'string' && typeof asset.browser_download_url === 'string' && asset.browser_download_url)
      const installer = assets.find(asset => asset.name.toLowerCase() === setupName.toLowerCase())
        ?? assets.find(asset => /\.exe$/i.test(asset.name) && !/uninstall/i.test(asset.name))
      Object.assign(host, { latestVersion: tag, isNewer: gt(tag, host.currentVersion),
        notes: typeof release.body === 'string' ? release.body : undefined,
        releaseUrl: typeof release.html_url === 'string' && release.html_url || 'https://github.com/' + repo + '/releases',
        assetUrl: installer?.browser_download_url, assetName: installer?.name })
    } catch (error) { host.status = 'error'; host.error = errorText(error) }
    if (!signal.aborted) { this.state = { checking: false, checkedAt: Date.now(), host }; this.changed() }
    return this.snapshot()
  }

  private async download(url: URL, path: string, signal: AbortSignal) {
    signal = AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)])
    for (let hop = 0; hop < 6; hop++) {
      const response = await this.fetch(url.href, { headers: this.headers, redirect: 'manual', signal })
      if (response.ok) {
        await pipeline(installerBytes(response), createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal })
        return
      }
      await response.body?.cancel()
      const redirect = response.headers.get('location')
      if (!redirect || ![301, 302, 303, 307, 308].includes(response.status)) throw new Error('下载失败（HTTP ' + response.status + '）')
      url = trustedUrl(new URL(redirect, url).href)
    }
    throw new Error('下载链接重定向次数过多')
  }

  installHostUpdate(): Promise<void> {
    return this.enqueue(async signal => {
      if (!this.state.checkedAt || !this.state.host.latestVersion) await this.check(signal)
      signal.throwIfAborted()
      const host = this.state.host
      if (host.status === 'ready') return
      if (!host.isNewer) throw new Error(host.error ?? '没有可安装的宿主更新')
      let temp: string | undefined
      try {
        if (!host.assetUrl) {
          await this.options.openRelease(trustedUrl(host.releaseUrl!, new Set(['github.com'])).href)
          host.status = 'idle'
          host.error = undefined
          return
        }
        const url = trustedUrl(host.assetUrl)
        host.status = 'downloading'
        host.error = undefined
        this.changed()
        const entries = await readdir(this.options.tempDir, { withFileTypes: true }).catch(() => [])
        await Promise.all(entries.filter(entry => entry.isDirectory() && entry.name.startsWith(tempPrefix))
          .map(entry => rm(join(this.options.tempDir, entry.name), { recursive: true, force: true }).catch(() => {})))
        signal.throwIfAborted()
        temp = await mkdtemp(join(this.options.tempDir, tempPrefix))
        const path = join(temp, setupName)
        await this.download(url, path, signal)
        signal.throwIfAborted()
        await this.options.launchInstaller(path)
        host.status = 'ready'
        this.options.quit()
      } catch (error) {
        host.status = 'error'
        host.error = errorText(signal.aborted ? signal.reason : error)
        throw new Error(host.error)
      } finally {
        // Windows can keep the executable locked after a successful launch.
        if (temp && host.status !== 'ready') await rm(temp, { recursive: true, force: true }).catch(() => {})
        if (!signal.aborted) this.changed()
      }
    })
  }
}

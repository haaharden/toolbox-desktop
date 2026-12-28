import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { FAILSAFE_SCHEMA, load } from 'js-yaml'
import { gt, valid } from 'semver'
import type { UpdateSnapshot } from '../bridge'

export const DEFAULT_UPDATE_REPO = 'haaharden/toolbox-desktop'
const setupName = 'ToolboxNext-Setup.exe'
const tempPrefix = 'toolbox-next-update-'
const installerLimit = 250 * 1024 * 1024
const downloadHosts = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com',
  'github-production-release-asset-2e65be.s3.amazonaws.com'])

interface Options {
  version: string
  repo: () => string
  tempDir: string
  fetch?: typeof fetch
  changed?: () => void
  beforeInstall?: () => Promise<void>
  launchInstaller: (path: string) => Promise<void>
  openRelease: (url: string) => Promise<void>
  quit: () => void
}
interface Asset { name: string; browser_download_url: string }
interface Release { tag_name: string; draft?: boolean; prerelease?: boolean; body?: string; assets: Asset[] }

// The original app and Toolbox Next can publish to the same repository.
function desktopRelease(releases: Release[]) {
  let best: { release: Release; version: string } | undefined
  for (const release of releases) {
    if (!release || release.draft || release.prerelease || typeof release.tag_name !== 'string') continue
    const version = /^desktop-v(\d+\.\d+\.\d+)$/.exec(release.tag_name)?.[1]
    if (version && valid(version) && (!best || gt(version, best.version))) best = { release, version }
  }
  return best
}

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

async function* boundedBytes(response: Response, limit: number) {
  if (!response.body) throw new Error('下载响应为空')
  const reader = response.body.getReader()
  let size = 0
  try {
    if (Number(response.headers.get('content-length')) > limit) throw new Error('下载文件大小超出限制')
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error('下载文件大小超出限制')
      yield value
    }
    if (!size) throw new Error('下载响应为空')
  } finally { await reader.cancel().catch(() => {}) }
}

function installerDigest(source: string, filename: string, version: string): string {
  const manifest = load(source, { schema: FAILSAFE_SCHEMA }) as { version?: unknown; path?: unknown; sha512?: unknown; files?: unknown } | null
  if (manifest?.version !== version) throw new Error('latest.yml 版本与发布标签不匹配')
  const matches = (name: unknown) => name === filename || name === encodeURIComponent(filename)
  const digests: unknown[] = []
  if (manifest && matches(manifest.path)) digests.push(manifest.sha512)
  if (manifest?.files !== undefined) {
    const files = Array.isArray(manifest.files) ? manifest.files.filter((file: { url?: string } | null) => matches(file?.url)) : []
    if (files.length !== 1) throw new Error('latest.yml 缺少唯一匹配的安装程序')
    digests.push(files[0].sha512)
  }
  const digest = digests[0]
  if (typeof digest !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(digest)
    || Buffer.from(digest, 'base64').toString('base64') !== digest || digests.some(value => value !== digest)) {
    throw new Error('latest.yml 缺少有效的安装程序 SHA-512')
  }
  return digest
}

export class Updater {
  private readonly fetch: typeof fetch
  private readonly headers: Record<string, string>
  private state: UpdateSnapshot
  private repoSignal = new AbortController()
  private checking?: { signal: AbortSignal; pending: Promise<UpdateSnapshot> }
  private work = Promise.resolve()
  private stopped = false
  private downloadController?: AbortController

  constructor(private readonly options: Options) {
    this.fetch = options.fetch ?? globalThis.fetch
    this.headers = { 'User-Agent': 'ToolboxNext/' + options.version }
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
      const response = await this.fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, {
        headers: { ...this.headers, Accept: 'application/vnd.github+json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      })
      if (!response.ok) {
        await response.body?.cancel()
        if (response.status === 404) throw new Error('尚未发布 Release')
        if ([403, 429].includes(response.status)) throw new Error('GitHub API 请求受限，请稍后再试')
        throw new Error('检查更新失败（HTTP ' + response.status + '）')
      }
      const releases = await response.json()
      if (!Array.isArray(releases)) throw new Error('Release 数据无效')
      const latest = desktopRelease(releases)
      if (latest) {
        const { release, version } = latest
        if (!Array.isArray(release.assets)) throw new Error('Release 数据无效')
        const assetUrl = (name: string) => {
          const assets = release.assets.filter(asset => asset?.name === name)
          if (assets.length !== 1) return
          const url = trustedUrl(assets[0]!.browser_download_url, new Set(['github.com']))
          const suffix = '/releases/download/' + release.tag_name + '/' + name
          if (!url.pathname.endsWith(suffix) || url.pathname.slice(0, -suffix.length).toLowerCase() !== '/' + repo.toLowerCase())
            throw new Error('下载链接与发布仓库或标签不匹配')
          return url.href
        }
        const manifestUrl = assetUrl('latest.yml')
        const installer = manifestUrl && assetUrl(setupName)
        Object.assign(host, { latestVersion: version, isNewer: gt(version, host.currentVersion), manifestUrl,
          notes: typeof release.body === 'string' ? release.body : undefined,
          releaseUrl: 'https://github.com/' + repo + '/releases/tag/' + release.tag_name,
          assetUrl: installer, assetName: installer ? setupName : undefined })
      }
    } catch (error) { host.status = 'error'; host.error = errorText(error) }
    if (!signal.aborted) { this.state = { checking: false, checkedAt: Date.now(), host }; this.changed() }
    return this.snapshot()
  }

  private async download(url: URL, signal: AbortSignal) {
    for (let hop = 0; hop < 6; hop++) {
      const response = await this.fetch(url.href, { headers: this.headers, redirect: 'manual', signal })
      if (response.ok) return response
      await response.body?.cancel()
      const redirect = response.headers.get('location')
      if (!redirect || ![301, 302, 303, 307, 308].includes(response.status)) throw new Error('下载失败（HTTP ' + response.status + '）')
      url = trustedUrl(new URL(redirect, url).href)
    }
    throw new Error('下载链接重定向次数过多')
  }

  private async verifyInstaller(path: string, version: string, manifestUrl: string, signal: AbortSignal) {
    const response = await this.download(trustedUrl(manifestUrl), AbortSignal.any([signal, AbortSignal.timeout(10_000)]))
    const chunks: Uint8Array[] = []
    for await (const chunk of boundedBytes(response, 256 * 1024)) chunks.push(chunk)
    const expected = installerDigest(Buffer.concat(chunks).toString('utf8'), setupName, version)
    await this.checkDigest(path, expected, signal)
    return expected
  }

  private async checkDigest(path: string, expected: string, signal: AbortSignal) {
    const hash = createHash('sha512')
    for await (const chunk of createReadStream(path, { signal })) hash.update(chunk)
    if (hash.digest('base64') !== expected) throw new Error('安装程序 SHA-512 校验失败')
  }

  cancelDownload() {
    const host = this.state.host
    if (host.status !== 'downloading' || host.phase || !this.downloadController) return false
    this.downloadController.abort(new Error('已取消下载'))
    return true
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
        if (!host.assetUrl || !host.manifestUrl || !host.latestVersion) {
          await this.options.openRelease(trustedUrl(host.releaseUrl!, new Set(['github.com'])).href)
          host.status = 'idle'
          host.error = undefined
          return
        }
        const url = trustedUrl(host.assetUrl)
        const controller = this.downloadController = new AbortController()
        host.phase = undefined
        host.received = 0
        host.total = undefined
        host.status = 'downloading'
        host.error = undefined
        this.changed()
        await mkdir(this.options.tempDir, { recursive: true, mode: 0o700 })
        const entries = await readdir(this.options.tempDir, { withFileTypes: true }).catch(() => [])
        await Promise.all(entries.filter(entry => entry.isDirectory() && entry.name.startsWith(tempPrefix))
          .map(entry => rm(join(this.options.tempDir, entry.name), { recursive: true, force: true }).catch(() => {})))
        signal.throwIfAborted()
        temp = await mkdtemp(join(this.options.tempDir, tempPrefix))
        const path = join(temp, setupName)
        const timeout = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(5 * 60_000)])
        const response = await this.download(url, timeout)
        host.total = Number(response.headers.get('content-length')) || undefined
        async function* progress() {
          for await (const chunk of boundedBytes(response, installerLimit)) {
            host.received = (host.received ?? 0) + chunk.byteLength
            yield chunk
          }
        }
        await pipeline(progress(), createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal: timeout })
        timeout.throwIfAborted()
        host.phase = 'verify'
        const digest = await this.verifyInstaller(path, host.latestVersion, host.manifestUrl, signal)
        signal.throwIfAborted()
        if (this.options.beforeInstall) {
          host.phase = 'backup'
          await this.options.beforeInstall()
          // The backup can take minutes. Never trust the pre-backup bytes at handoff.
          await this.checkDigest(path, digest, signal)
        }
        signal.throwIfAborted()
        host.phase = 'launch'
        await this.options.launchInstaller(path)
        host.status = 'ready'
        this.options.quit()
      } catch (error) {
        if (this.downloadController?.signal.aborted && !signal.aborted) {
          host.status = 'idle'
          host.error = undefined
          return
        }
        host.status = 'error'
        host.error = errorText(signal.aborted ? signal.reason : error)
        throw new Error(host.error)
      } finally {
        this.downloadController = undefined
        // Windows can keep the executable locked after a successful launch.
        if (temp && host.status !== 'ready') await rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
        if (!signal.aborted) this.changed()
      }
    })
  }
}

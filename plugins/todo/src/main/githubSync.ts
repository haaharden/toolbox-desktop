import { setTimeout as delay } from 'node:timers/promises'
import { decodeBytes, decodeDocument, documentKeys } from '../model'
import type { DocumentKey, Documents, SyncStatus } from '../model'
import { equivalentForUpload, forCloud, merge, preserveLocalFold } from './merge'
import { disableLegacyAutoRules, rewardCatalogEmpty } from './rewards'

const cloudNames = { todos: 'sync-data.json', thoughts: 'thoughts.json', journals: 'journals.json', rewards: 'rewards.json' }
const api = 'https://api.github.com/repos/'

export function repositoryName(value: string) {
  const match = /^([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9_.-]+)$/.exec(value.trim())
  if (!match || match[2] === '.' || match[2] === '..') throw new Error('请填写 GitHub owner/repo')
  return match[0]
}

export function normalizePat(value: string) {
  const token = value.trim()
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(token)) throw new Error('Token 格式无效，不能包含换行或控制字符')
  return token
}

export function githubErrorMessage(error: unknown, pat?: string) {
  const message = error instanceof Error ? error.message : String(error)
  const token = pat?.trim()
  return token ? message.replaceAll(token, '[redacted]') : message
}

const freshRead: RequestInit = { cache: 'no-store', headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } }
const conflictDelays = [200, 500]

export class GithubContents {
  private readonly url: string
  private readonly options: RequestInit
  private readonly token: string

  constructor(repo: string, pat: string, private readonly signal?: AbortSignal, private readonly fetcher = fetch) {
    this.token = normalizePat(pat)
    this.url = api + repositoryName(repo)
    this.options = { headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + this.token,
      'X-GitHub-Api-Version': '2022-11-28' }, redirect: 'error' }
  }

  private async request(path: string, options?: RequestInit) {
    try {
      const timeout = AbortSignal.timeout(60_000)
      const signal = this.signal ? AbortSignal.any([this.signal, timeout]) : timeout
      return await this.fetcher(this.url + path, { ...this.options, ...options, signal, headers: { ...this.options.headers, ...options?.headers } })
    } catch (error) {
      throw new Error(githubErrorMessage(error, this.token))
    }
  }

  async assertPrivate() {
    const response = await this.request('')
    if (!response.ok) throw new Error('无法访问 GitHub 仓库（HTTP ' + response.status + '）')
    if ((await response.json()).private !== true) throw new Error('同步仅支持 GitHub 私有仓库')
  }

  async pull<K extends DocumentKey>(key: K): Promise<{ sha: string; document: Documents[K] } | null> {
    const response = await this.request('/contents/' + cloudNames[key], freshRead)
    if (response.status === 404) return null
    if (!response.ok) throw new Error('读取失败（HTTP ' + response.status + '）')
    const meta = await response.json()
    if (meta.type !== 'file' || typeof meta.sha !== 'string' || !meta.sha) throw new Error('远端路径需要是文件')
    let blob = meta
    if (meta.encoding !== 'base64' || typeof meta.content !== 'string' || (meta.content === '' && meta.size > 0)) {
      const large = await this.request('/git/blobs/' + encodeURIComponent(meta.sha), freshRead)
      if (!large.ok) throw new Error('读取大文件失败（HTTP ' + large.status + '）')
      blob = await large.json()
    }
    if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new Error('远端内容编码无效')
    const base64 = blob.content.replace(/\s/g, '')
    if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error('远端内容编码无效')
    const bytes = Buffer.from(base64, 'base64')
    if (typeof meta.size === 'number' && meta.size !== bytes.length) throw new Error('远端文件大小不符')
    return { sha: meta.sha, document: decodeBytes(key, bytes) }
  }

  async push<K extends DocumentKey>(key: K, document: Documents[K], sha?: string) {
    const path = cloudNames[key]
    const response = await this.request('/contents/' + path, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Sync Todo: ' + path, content: Buffer.from(JSON.stringify(document) + '\n', 'utf8').toString('base64'), sha }) })
    if (response.ok) return true
    if (response.status === 409) return false
    if (response.status === 422) {
      const reason = await response.text()
      if (/\bsha\b/i.test(reason) && /missing|required|match|not supplied|wasn.t supplied|invalid|conflict|out of date/i.test(reason)) return false
    }
    throw new Error('写入失败（HTTP ' + response.status + '）')
  }
}

export type SyncUpdate<K extends DocumentKey> = (local: Documents[K]) => { document: Documents[K]; settled: boolean }
type SyncStore = {
  clock: () => number
  docs: () => Documents
  apply: <K extends DocumentKey>(key: K, update: SyncUpdate<K>) => Promise<boolean>
}

export async function syncDocuments(repo: string, pat: string, signal: AbortSignal, fetcher: typeof fetch, store: SyncStore) {
  const warnings: SyncStatus['warnings'] = {}
  let remoteEmpty = false
  try {
    const client = new GithubContents(repo, pat, signal, fetcher)
    await client.assertPrivate()
    for (const key of documentKeys) {
      if (signal.aborted) break
      try {
        if (await syncFile(client, key, signal, store)) remoteEmpty = true
      } catch (error) {
        warnings[key] = cloudNames[key] + ' · ' + githubErrorMessage(error, pat)
      }
    }
  } catch (error) { warnings.connection = githubErrorMessage(error, pat) }
  return { warnings, remoteEmpty }
}

async function syncFile<K extends DocumentKey>(client: GithubContents, key: K, signal: AbortSignal, store: SyncStore) {
  const reconcile = (local: Documents[K], remote: Documents[K], now: number) => {
    const result = merge(key, local, remote, now)
    // The first pull can discover auto rules that were not present at local migration time.
    if (key === 'rewards') disableLegacyAutoRules(result as Documents['rewards'], now)
    return result
  }
  const candidate = (local: Documents[K], remote: Documents[K], now: number) => forCloud(key, reconcile(local, remote, now), remote)
  let lastPulled: (() => Promise<boolean>) | undefined
  const applyBeforeFailure = async (error: unknown) => {
    if (!signal.aborted) await lastPulled?.()
    throw error
  }
  for (let round = 0; round <= conflictDelays.length; round++) {
    signal.throwIfAborted()
    const pulled = await client.pull(key).catch(applyBeforeFailure)
    signal.throwIfAborted()
    const remote = pulled?.document ?? decodeDocument(key, {})
    const now = store.clock()
    const uploaded = candidate(store.docs()[key], remote, now)
    const apply = () => store.apply(key, local => {
      signal.throwIfAborted()
      // Reapply the original remote snapshot to the latest local document before pruning either side's evidence.
      const merged = reconcile(local, remote, now)
      const latest = forCloud(key, merged, remote)
      const document = (key === 'todos' ? preserveLocalFold(merged as Documents['todos'], local as Documents['todos']) : merged) as Documents[K]
      return { document, settled: equivalentForUpload(key, latest, uploaded) }
    })
    // Keep the last decoded snapshot and its merge clock if a later request fails.
    if (pulled) lastPulled = apply
    if (!pulled || !equivalentForUpload(key, uploaded, remote)) {
      const pushed = await client.push(key, uploaded, pulled?.sha).catch(applyBeforeFailure)
      if (!pushed) {
        const wait = conflictDelays[round]
        if (wait === undefined) {
          await lastPulled?.()
          break
        }
        await delay(wait, undefined, { signal })
        continue
      }
    }
    if (await apply()) {
      if (key !== 'rewards') return false
      const rewards = uploaded as Documents['rewards']
      return rewardCatalogEmpty(rewards) && !rewards.ledger.length && !rewards.settledUsageDays.length
    }
  }
  throw new Error('三轮同步后文件仍在变更，请重试')
}

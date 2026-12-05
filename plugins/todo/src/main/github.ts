import { decodeBytes } from '../model'
import type { DocumentKey, Documents } from '../model'

export const cloudNames = { todos: 'sync-data.json', thoughts: 'thoughts.json', journals: 'journals.json', rewards: 'rewards.json' }
const api = 'https://api.github.com/repos/'

export function repositoryName(value: string) {
  const match = /^([A-Za-z0-9][A-Za-z0-9-]*)\/([A-Za-z0-9_.-]+)$/.exec(value.trim())
  if (!match || match[2] === '.' || match[2] === '..') throw new Error('请填写 GitHub owner/repo')
  return match[0]
}

export class GithubContents {
  private readonly url: string
  private readonly options: RequestInit

  constructor(repo: string, pat: string, signal?: AbortSignal, private readonly fetcher = fetch) {
    this.url = api + repositoryName(repo)
    this.options = { headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + pat,
      'X-GitHub-Api-Version': '2022-11-28' }, redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60_000)]) : AbortSignal.timeout(60_000) }
  }

  private request(path: string, options?: RequestInit) {
    return this.fetcher(this.url + path, { ...this.options, ...options, headers: { ...this.options.headers, ...options?.headers } })
  }

  async assertPrivate() {
    const response = await this.request('')
    if (!response.ok) throw new Error('无法访问 GitHub 仓库（HTTP ' + response.status + '）')
    if ((await response.json()).private !== true) throw new Error('同步仅支持 GitHub 私有仓库')
  }

  async pull<K extends DocumentKey>(key: K): Promise<{ sha: string; document: Documents[K] } | null> {
    const response = await this.request('/contents/' + cloudNames[key])
    if (response.status === 404) return null
    if (!response.ok) throw new Error('读取失败（HTTP ' + response.status + '）')
    const meta = await response.json()
    if (meta.type !== 'file' || typeof meta.sha !== 'string' || !meta.sha) throw new Error('远端路径需要是文件')
    let blob = meta
    if (meta.encoding !== 'base64' || typeof meta.content !== 'string' || (meta.content === '' && meta.size > 0)) {
      const large = await this.request('/git/blobs/' + encodeURIComponent(meta.sha))
      if (!large.ok) throw new Error('读取大文件失败（HTTP ' + large.status + '）')
      blob = await large.json()
    }
    if (blob.encoding !== 'base64' || typeof blob.content !== 'string') throw new Error('远端内容编码无效')
    const base64 = blob.content.replace(/\s/g, '')
    if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) throw new Error('远端内容编码无效')
    const bytes = Buffer.from(base64, 'base64')
    if (typeof meta.size === 'number' && meta.size !== bytes.length) throw new Error('远端文件大小不符')
    return { sha: meta.sha, document: decodeBytes(key, bytes) }
  }

  async push<K extends DocumentKey>(key: K, document: Documents[K], sha?: string) {
    const path = cloudNames[key]
    const response = await this.request('/contents/' + path, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Sync Todo: ' + path, content: Buffer.from(JSON.stringify(document) + '\n').toString('base64'), sha }) })
    if (response.ok) return true
    if (response.status === 409) return false
    if (response.status === 422) {
      const reason = await response.text()
      if (/\bsha\b/i.test(reason) && /missing|required|match|not supplied|wasn.t supplied|invalid|conflict|out of date/i.test(reason)) return false
    }
    throw new Error('写入失败（HTTP ' + response.status + '）')
  }
}

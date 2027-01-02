import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { CloudFiles, SecretAccess } from './types'
import { Drive, DriveIssue, hash, NeedsLogin } from './drive'
import { authorize, refreshToken } from './google'
import type { Credentials } from './google'
import { readJson, writeAtomic } from './storage'
import type { Index } from './drive'
import { isRecord } from './workspaceStore'
import { legacyScopes, readLegacyCloud } from './workspaceLegacy'
import type { JsonRecord } from './workspaceStore'

type Scope = 'todos' | 'notes'
type Account = { account: string; grant: Credentials; email?: string }
type Revision = { parents: string[]; state: JsonRecord }
const digest = /^[a-f0-9]{64}$/
const image = /data:image\/[a-zA-Z0-9.+-]+;base64,[a-zA-Z0-9+/]+={0,2}/g
const utf8 = new TextDecoder('utf-8', {fatal: true})
const invalid = () => new Error('云端记录不完整或格式不匹配，已保留本机资料')
function check(ok: unknown): asserts ok { if (!ok) throw invalid() }

function projection(scope: Scope, data: unknown): asserts data is JsonRecord {
  check(isRecord(data) && data.schema === 2 && data.scope === scope)
  const arrays = scope === 'todos' ? ['todos'] : ['folders', 'notes']
  check(Object.keys(data).every(k => k === 'schema' || k === 'scope' || arrays.includes(k)))
  for (const name of arrays) {
    const list = data[name]
    check(Array.isArray(list) && list.every(row => isRecord(row) && !row.local))
  }
}

// Image data is addressed by the exact UTF-8 data URI so Android can reconstruct
// HTML without normalizing a single character of the source document.
function pack(value: unknown, blobs: Map<string, Buffer>): unknown {
  if (typeof value === 'string' && value.includes('data:image/')) {
    const parts: unknown[] = []
    let start = 0
    for (const match of value.matchAll(image)) {
      if (match.index > start) parts.push(value.slice(start, match.index))
      const bytes = Buffer.from(match[0]), key = 'b-' + hash(bytes)
      blobs.set(key, bytes)
      parts.push({ $image: key })
      start = match.index + match[0].length
    }
    if (!start) return value
    if (start < value.length) parts.push(value.slice(start))
    return parts.length === 1 ? parts[0] : { $parts: parts }
  }
  if (Array.isArray(value)) return value.map(child => pack(child, blobs))
  if (!isRecord(value)) return value
  check(!Object.hasOwn(value,'$image') && !Object.hasOwn(value,'$parts'))
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, pack(child, blobs)]))
}

async function unpack(value: unknown, files: CloudFiles, blobs: Map<string,string>, depth = 0): Promise<unknown> {
  check(depth < 24)
  const child = (part: unknown) => unpack(part, files, blobs, depth + 1)
  if (Array.isArray(value)) {
    const list = []
    for (const row of value) list.push(await child(row))
    return list
  }
  if (!isRecord(value)) return value
  if (Object.hasOwn(value,'$image')) {
    const key = value.$image
    check(Object.keys(value).length === 1 && typeof key === 'string' && /^b-[a-f0-9]{64}$/.test(key))
    if (!blobs.has(key)) {
      const bytes = await files.read(key)
      check(hash(bytes) === key.slice(2))
      const uri = utf8.decode(bytes)
      check(/^data:image\/[a-zA-Z0-9.+-]+;base64,[a-zA-Z0-9+/]+={0,2}$/.test(uri))
      blobs.set(key, uri)
    }
    return blobs.get(key)
  }
  if (Object.hasOwn(value,'$parts')) {
    check(Object.keys(value).length === 1 && Array.isArray(value.$parts))
    const parts: string[] = []
    for (const part of value.$parts) {
      check(typeof part === 'string' || (isRecord(part) && Object.hasOwn(part, '$image')))
      const s = await child(part)
      check(typeof s === 'string')
      parts.push(s)
    }
    return parts.join('')
  }
  const result: JsonRecord = Object.create(null)
  for (const [key, item] of Object.entries(value)) result[key] = await child(item)
  return result
}

// Pull produces an explicit frontier. Publish acknowledges that frontier only,
// leaving another device's intervening edits as a second head to merge next time.
export class WorkspaceReplica {
  private heads?: string[]
  private current?: unknown
  private readonly parents = new Map<string, string[]>()

  constructor(readonly scope: Scope) {}

  async transfer(drive: Drive, dir: string, method: string, state: unknown) {
    const checkpoint = join(dir, 'index.json')
    const index = await readJson<{files: Index; parents: Record<string,string[]>}>(
      checkpoint, {files:{files:{}},parents:{}})
    for (const [name, parents] of Object.entries(index.parents)) this.parents.set(name, parents)
    const remote = await drive.collection('Toolbox-v2-' + this.scope + '-', index.files)
    const available = new Set(remote.names())
    const files: CloudFiles = {
      ...remote,
      async read(name) {
        check(available.has(name) && /^[br]-[a-f0-9]{64}$/.test(name))
        const path = join(dir,name)
        const cached = await readFile(path).catch(() => undefined)
        if (cached && hash(cached) === name.slice(2)) return cached
        const bytes = Buffer.from(await remote.read(name))
        check(hash(bytes) === name.slice(2))
        await writeAtomic(path,bytes)
        return bytes
      },
    }
    const result = method === 'pull' ? await this.pull(files) : await this.push(files,state)
    remote.check()
    await writeAtomic(checkpoint,JSON.stringify({files:index.files,parents:Object.fromEntries(this.parents)}))
    return result
  }

  private async revision(files: CloudFiles, name: string): Promise<Revision> {
    const bytes = await files.read(name)
    check(hash(bytes) === name.slice(2))
    const data: unknown = JSON.parse(utf8.decode(bytes))
    check(isRecord(data) && data.version === 2 && data.scope === this.scope && Array.isArray(data.parents))
    check(new Set(data.parents).size === data.parents.length && data.parents.every(parent => typeof parent === 'string' && /^r-[a-f0-9]{64}$/.test(parent)))
    projection(this.scope, data.state)
    return { parents: data.parents, state: data.state }
  }

  async pull(files: CloudFiles) {
    this.heads = undefined
    this.current = undefined
    const names = new Set(files.names().filter(name => name.startsWith('r-')))
    for (const known of this.parents.keys()) check(names.has(known))
    const candidates = new Set(names)
    const blobs = new Map<string,string>()
    // A cold start can discover the graph without downloading historical images.
    for (const name of names) {
      if (!this.parents.has(name)) this.parents.set(name, (await this.revision(files, name)).parents)
      for (const parent of this.parents.get(name)!) {
        check(names.has(parent))
        candidates.delete(parent)
      }
    }
    check(candidates.size || !names.size)
    const heads = [...candidates].sort()
    const results = []
    for (const name of heads) {
      const state = (await this.revision(files, name)).state
      const result = this.scope === 'notes' ? await unpack(state, files, blobs) : state
      projection(this.scope, result)
      results.push(result)
      if (heads.length === 1) this.current = state
    }
    files.check()
    this.heads = heads
    return results
  }

  async push(files: CloudFiles, state: unknown) {
    const parents = this.heads
    if (!parents) throw Error('请先拉取云端记录再同步')
    this.heads = undefined
    projection(this.scope, state)
    const names = new Set(files.names())
    check(parents.every(parent => names.has(parent)))
    const blobs = new Map<string,Buffer>()
    const packed = this.scope === 'notes' ? pack(state, blobs) : state
    if (parents.length === 1 && isDeepStrictEqual(packed, this.current)) return true
    for (const [name, data] of blobs) await files.put(name, data)
    const data = Buffer.from(JSON.stringify({version:2,scope:this.scope,parents,state:packed}))
    const name = 'r-' + hash(data)
    await files.put(name, data)
    this.parents.set(name, parents)
    this.current = undefined
    return true
  }
}

export class WorkspaceCloud {
  private work: Promise<unknown> = Promise.resolve()
  private active = new AbortController()
  private stopped = false
  private readonly replicas = new Map<Scope, WorkspaceReplica>()
  private connected?: Account | null

  constructor(
    private readonly root: string,
    private readonly legacy: SecretAccess,
    private readonly vault: SecretAccess,
    private readonly openExternal: (url: string) => Promise<void>,
    private readonly archiveRoot: string = join(root,'workspace-v2'),
  ) {}

  private async identity() {
    if (this.connected !== undefined) return this.connected
    const raw = await this.vault.get('account')
    let existing: Account | null = raw ? JSON.parse(raw) : null
    if (!raw) {
      // Reuse a signed-in identity only. Consent for v1 scopes is never copied.
      const old = await readJson<{ account?: string; signedOut?: boolean }>(join(this.root,'drive','settings.json'), {})
      if (old.account && digest.test(old.account) && !old.signedOut) {
        const value = await this.legacy.get('google')
        if (value) existing = { account:old.account, grant:JSON.parse(value) }
      }
    }
    if (existing) check(digest.test(existing.account) && typeof existing.grant?.refreshToken === 'string')
    return this.connected = existing
  }

  private async connect(grant: Credentials, expected?: string) {
    const signal = this.active.signal
    const drive = new Drive(async () => (await refreshToken(grant,signal)).access_token, signal)
    const account = await drive.identify(expected)
    return {drive, account}
  }

  private async run(method: string, payload: JsonRecord) {
    if (this.stopped) throw Error('云端同步已停止')
    if (method === 'login' || method === 'logout') {
      let next: Account | null = null
      if (method === 'login') {
        const grant = await authorize({openExternal:this.openExternal},this.active.signal)
        const {drive,account} = await this.connect(grant)
        next = {grant, account, email:drive.accountEmail}
      }
      // Persist a signed-out sentinel so a v1 grant cannot silently sign back in.
      await this.vault.set('account', JSON.stringify(next))
      this.connected = next
      this.replicas.clear()
    }
    const user = await this.identity()
    if (method === 'status' || method === 'login' || method === 'logout')
      return {account:user?.account ?? null,email:user?.email}
    if (method === 'legacyCloud') {
      if (!user || payload.account !== user.account) throw new NeedsLogin()
      const scopes = legacyScopes(payload.scopes)
      const {drive} = await this.connect(user.grant,user.account)
      return readLegacyCloud(drive,this.archiveRoot,scopes)
    }
    const scope = payload.scope
    check(scope === 'todos' || scope === 'notes')
    if (!user || user.account !== payload.account) throw new NeedsLogin()
    const {drive} = await this.connect(user.grant, user.account)
    user.email = drive.accountEmail
    if (!this.replicas.has(scope)) this.replicas.set(scope, new WorkspaceReplica(scope))
    const replica = this.replicas.get(scope)!
    return replica.transfer(drive,join(this.root,'workspace-v2','replicas',user.account,scope),method,payload.state)
  }

  invoke(method: string, payload: JsonRecord) {
    const result = this.work.then(() => this.run(method,payload)).catch(error => {
      if (error instanceof NeedsLogin) throw Error('请重新连接原 Google 账号')
      if (error instanceof DriveIssue || (error instanceof Error && error.message.includes('客户端配置'))) throw error
      throw Error('Google Drive 操作未完成，已保留本机资料。请核对网络和账号后重试')
    })
    this.work = result.catch(() => {})
    return result
  }

  abortPending() {
    this.active.abort(new Error('已暂停云端同步以完成更新'))
    if (!this.stopped) this.active = new AbortController()
  }

  stop() {
    this.stopped = true
    this.active.abort()
  }
}

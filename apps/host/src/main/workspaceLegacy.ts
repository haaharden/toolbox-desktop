import { join } from 'node:path'
import { Drive, hash, verify } from './drive'
import { isRecord, snapshot } from './workspaceStore'
import type { JsonRecord } from './workspaceStore'

const groups = new Set(['todo','habits','meals','diet','symptoms','articles','focus'])
const record = /^r-[0-9a-f]{64}$/
const digest = /^[0-9a-f]{64}$/
const asset = /^[0-9a-f]{64}\.(jpg|jpeg|gif|png|webp)$/
const decode = new TextDecoder('utf8',{fatal:true})

export function legacyScopes(input: unknown): string[] {
  verify(Array.isArray(input) && input.length > 0 && input.length <= groups.size &&
    input.every(key => groups.has(key)) && new Set(input).size === input.length)
  return input
}

function media(scope:string, data:JsonRecord) {
  const result = new Set<string>()
  if (scope === 'meals' && Array.isArray(data.records)) {
    for (const row of data.records) {
      if (isRecord(row) && row.deletedAt == null && typeof row.hash === 'string' && digest.test(row.hash))
        result.add(row.hash)
    }
  }
  if (scope === 'articles' && Array.isArray(data.articles)) {
    for (const row of data.articles) {
      if (!isRecord(row) || row.deletedAt != null) continue
      if (Array.isArray(row.assets)) for (const name of row.assets) {
        if (typeof name === 'string' && asset.test(name)) result.add(name.slice(0,64))
      }
      for (const content of [row.contentMarkdown,row.contentMarkdownZh]) {
        if (typeof content !== 'string') continue
        for (const m of content.matchAll(/article-asset:\/\/([a-f0-9]{64})\.(?:jpg|jpeg|gif|png|webp)\b/g))
          result.add(m[1]!)
      }
    }
  }
  return result
}

// Process all concurrent heads of the newest restore epoch. A restored group
// must never bring back branches or attachments from before the restore.
export async function readLegacyCloud(drive: Drive, base: string, selections: unknown) {
  const result: JsonRecord = {}
  const root = join(base,'originals','cloud')
  for (const scope of legacyScopes(selections)) {
    const files = await drive.legacyFiles(scope)
    const all = new Set(files.names())
    const revisions = new Map<string,string>()
    const retired = new Set<string>()
    let epoch = ''
    for (const key of all) {
      if (!record.test(key)) continue
      const bytes = await files.read(key)
      const node: unknown = JSON.parse(decode.decode(bytes))
      verify(isRecord(node) && node.v === 1 && node.scope === scope && isRecord(node.data) &&
        typeof node.epoch === 'string' && (node.epoch === '' || /^\d{12}-[a-f0-9]{32}$/.test(node.epoch)) &&
        Array.isArray(node.parents) && new Set(node.parents).size === node.parents.length)
      for (const parent of node.parents) {
        verify(typeof parent === 'string' && record.test(parent) && all.has(parent))
        retired.add(parent)
      }
      if (node.epoch > epoch) epoch = node.epoch
      revisions.set(key,node.epoch)
    }
    const heads = [...revisions].filter(([key,node]) => !retired.has(key) && node === epoch)
    verify(!revisions.size || heads.length)
    const needed = new Set<string>()
    for (const [key] of heads) {
      const bytes = await files.read(key)
      const node = JSON.parse(decode.decode(bytes))
      const name = 'Toolbox-v1-' + scope + '-' + key
      await snapshot(join(root,'documents',name + '.json'),bytes)
      result[name] = node
      for (const id of media(scope,node.data)) needed.add(id)
    }
    for (const id of needed) {
      // A missing remote image may still exist in the local v1 directory.
      // Let the migration preview report any unresolved attachment by source.
      if (!all.has('b-' + id)) continue
      const bytes = await files.read('b-' + id)
      verify(hash(bytes) === id)
      await snapshot(join(root,scope,id),bytes)
    }
    drive.signal.throwIfAborted()
  }
  return result
}

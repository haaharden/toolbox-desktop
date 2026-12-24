import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assetHash, decode as decodeArticles } from '../articles/main/model'
import { decode as decodeDiet } from '../diet/main/model'
import { decode as decodeMeals } from '../meals/main/model'
import { decodeDocument, documentKeys, record, settingsDecoder } from '../model'
import { mergeSymptoms } from '../symptoms/main'
import { checkSymptomSqlite } from '../symptoms/main/sqlite'

const maxMediaBytes = 24 * 1024 * 1024

async function inspect(path: string) {
  try { return await lstat(path) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return undefined
  }
}

async function checkMedia(path: string, hash: string, meal: boolean) {
  const info = await inspect(path)
  if (!info?.isFile() || !info.size || info.size > maxMediaBytes) throw Error('附件缺失或大小无效')
  const bytes = await readFile(path)
  if (meal && (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217)) {
    throw Error('餐照格式无效')
  }
  if (createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('附件校验失败')
}

// Defaults can supply missing collections. Require at least one stored collection,
// even if empty, rather than counting a version, preferences or unknown extensions.
function requireCollection(value: unknown, decoded: object) {
  const raw = record(value)
  if (!Object.entries(decoded).some(([key, rows]) => Array.isArray(rows) && Array.isArray(raw[key]))) {
    throw Error('缺少业务集合')
  }
}

// Mirror staged.mjs: only the importer can reclaim a recognised abandoned
// lock. Probe the owner with signal 0, never delete a file or signal a writer.
async function checkOwner(path: string) {
  const info = await inspect(path)
  if (!info) return
  if (info.isFile() && info.size < 128) {
    const pid = Number(/^diet-stage-v1:(\d+):[a-f0-9-]{36}$/.exec(await readFile(path, 'utf8'))?.[1])
    if (Number.isInteger(pid) && pid > 0 && pid <= 0x7fffffff) {
      try { process.kill(pid, 0) }
      catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') return }
    }
  }
  throw Error('待办备份有未完成事务：饮食库写入中')
}

// Never open a store here: startup can replay transactions or replace corrupt files.
export async function validateTodoBackup(dataDir: string, reportSqlite?: (records: number | null) => void): Promise<void> {
  if (!(await inspect(dataDir))?.isDirectory()) throw Error('待办备份目录无效')
  const stages = ['.diet-import-v1', '.diet-prune-notices-v1']
  for (const dir of ['meals', 'articles', 'diet', 'symptoms', ...stages]) {
    const info = await inspect(join(dataDir, dir))
    if (info && !info.isDirectory()) throw Error(`待办备份目录无效：${dir}`)
  }
  for (const name of ['diet/diet-guide.json.lock', ...stages.map(dir => dir + '/transaction.lock')]) {
    await checkOwner(join(dataDir, name))
  }
  for (const name of stages.flatMap(dir => ['pending.dpapi', 'planned.dpapi'].map(file => `${dir}/${file}`))) {
    if (await inspect(join(dataDir, name))) throw Error(`待办备份有未完成事务：${name}`)
  }

  // Mirror Storage.recoverPending in memory. On restart the original journal
  // will atomically supply the committed documents, even after a partial write.
  const committed = new Map<string, unknown>()
  const journal = join(dataDir, '.pending-transaction.json')
  const pending = await inspect(journal)
  if (pending) {
    try {
      if (!pending.isFile()) throw Error()
      const changes = record(JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(await readFile(journal))))
      const keys = new Set<string>([...documentKeys, 'settings'])
      for (const [key, value] of Object.entries(changes)) {
        if (!keys.has(key)) throw Error()
        if (key === 'settings') settingsDecoder(value)
        else requireCollection(value, decodeDocument(key as typeof documentKeys[number], value, true))
        committed.set(key + '.json', value)
      }
      if (committed.size < 2) throw Error()
    } catch (cause) { throw Error('待办备份有未完成事务：主文档', { cause }) }
  }

  async function check(name: string, decode: (value: unknown) => unknown) {
    const path = join(dataDir, name)
    const info = await inspect(path)
    if (committed.has(name)) {
      if (info && !info.isFile()) throw Error('事务目标不是普通文件')
      return true
    }
    if (!info) return false
    try {
      if (!info.isFile()) throw Error('不是普通文件')
      const text = new TextDecoder('utf8', { fatal: true }).decode(await readFile(path))
      await decode(JSON.parse(text))
      return true
    } catch (cause) { throw new Error(`待办备份校验失败：${name}`, { cause }) }
  }

  let primary = false
  for (const key of documentKeys) {
    const present = await check(`${key}.json`, value => {
      requireCollection(value, decodeDocument(key, value, true))
    })
    if (present) primary = true
  }
  await check('settings.json', settingsDecoder)
  // Preserve the optional focus-ai.json inbox as opaque bytes, not a business document.
  // Same startup checks as DietGuideStore; a valid undo window is not a torn commit.
  await check('diet/diet-undo.json', value => {
    if (!Array.isArray(value) || !value.every(r => r && ['items', 'notices'].includes(r.collection) &&
      typeof r.id === 'string' && Number.isSafeInteger(r.updatedAt) && Number.isSafeInteger(r.until))) {
      throw Error('饮食撤销记录异常')
    }
  })
  if (await check('diet/diet-guide.json', value => requireCollection(value, decodeDiet(value)))) primary = true
  if (await check('symptoms/symptoms.json', async value => {
    const doc = mergeSymptoms([value]) // Existing file validation must always fail closed.
    if (!reportSqlite) return
    // Only a manual preview exercises SQLite. Never affect install, restore or normal startup.
    let count: number | null = null
    try {
      const raw = value as typeof doc
      if (doc.records.length <= 5000 && Object.keys(raw).length === 2 &&
          raw.records.every(row => Object.keys(row).length === 8) && JSON.stringify(raw).length <= 1_000_000) {
        count = await checkSymptomSqlite(doc)
      }
    } catch { /* Unsupported rows or unavailable SQLite: retain the original backup. */ }
    reportSqlite(count)
  })) primary = true
  if (await check('meals/meals.json', async value => {
    // Text cards also have a stored JPEG. Only tombstones stop referencing it.
    const hashes = new Set(decodeMeals(value).records.filter(r => r.deletedAt === null).map(r => r.hash!))
    for (const hash of hashes) await checkMedia(join(dataDir, 'meals', hash + '.jpg'), hash, true)
  })) primary = true
  if (await check('articles/articles.json', async value => {
    const doc = decodeArticles(value)
    // Older documents omit these collections; don't silently default damaged ones to [].
    const raw = record(value)
    for (const key of ['commands', 'progresses', 'links']) {
      if (Object.hasOwn(raw, key) && !Array.isArray(raw[key])) throw Error('文章集合无效')
    }
    // Only declared offline assets, never external URLs in the markdown.
    const names = new Set(doc.articles.filter(a => a.deletedAt === null).flatMap(a => a.assets))
    for (const name of names) await checkMedia(join(dataDir, 'articles', name), assetHash(name), false)
  })) primary = true
  if (!primary) throw Error('待办备份缺少业务文档')
}

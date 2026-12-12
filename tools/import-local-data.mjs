// Node 24+. Run with both clients closed, before starting the new desktop app.
// node tools/import-local-data.mjs [--source <absolute profile>] [--target <new profile>] [--apply]
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { decodeDocument, documentKeys } from '../plugins/todo/src/model.ts'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const digest = id => typeof id === 'string' && /^[0-9a-f]{64}$/.test(id)
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const json = value => Buffer.from(JSON.stringify(value) + '\n')
function check(ok, message) { if (!ok) throw Error(message) }
function parse(bytes, name) {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { throw Error(name + ' 不是有效的 UTF-8 JSON') }
}
async function info(path) {
  try { return await lstat(path) }
  catch (e) { if (e.code !== 'ENOENT') throw e }
}
function contains(root, path) {
  const rel = relative(root, path)
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
}
async function locate(source, target) {
  check(source && target && isAbsolute(source) && isAbsolute(target), '源和目标必须是绝对路径')
  const old = await realpath(resolve(source))
  check((await info(old))?.isDirectory(), '源目录不存在')
  const requested = resolve(target)
  check(!await info(requested), '目标已存在，请指定尚未创建的新目录')
  const parent = await realpath(dirname(requested))
  const next = join(parent, basename(requested))
  check(!contains(old, next) && !contains(next, old), '源和目标目录不能重合或嵌套')
  return { old, next, parent }
}

function validateShelf(s) {
  check(s?.v === 1 && object(s.books) && object(s.revisions) && Array.isArray(s.cached) &&
    s.cached.every(id => digest(id) && Object.hasOwn(s.books, id)) &&
    [s.archived, s.removed].every(list => list === undefined || (Array.isArray(list) && list.every(digest))), '书架索引无效')
  for (const [id, b] of Object.entries(s.books)) {
    const p = b?.position
    check(digest(id) && b?.v === 1 && b.id === id && digest(s.revisions[id]) &&
      ['txt', 'md', 'epub', 'article'].includes(b.kind) && typeof b.title === 'string' &&
      typeof b.source === 'string' && Number.isSafeInteger(b.stamp) && typeof b.device === 'string' &&
      (p === null || (typeof p?.anchor === 'string' && typeof p.spine === 'string' &&
        Number.isSafeInteger(p.paragraph) && Number.isSafeInteger(p.offset))), '书目或阅读位置格式无效')
  }
}

// All paths below are fixed names or validated book hashes. A second pass before
// publication also catches files added or removed while the source is being read.
async function inspect(root, destination, device) {
  const files = [], inputs = []
  let books = 0, offline = 0, imported = 0
  async function directory(...parts) {
    let path = root
    for (const part of parts) {
      path = join(path, part)
      const st = await info(path)
      if (!st) return false
      check(st.isDirectory() && !st.isSymbolicLink(), '不支持链接目录或异常目录')
    }
    return true
  }
  async function get(name) {
    const path = join(root, name)
    const st = await info(path)
    if (!st) return
    check(st.isFile() && !st.isSymbolicLink(), '不支持链接文件或异常文件')
    const bytes = await readFile(path)
    inputs.push([name, sha(bytes)])
    return bytes
  }
  async function emit(name, bytes) {
    const hash = sha(bytes)
    if (destination) {
      const path = join(destination, name)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, bytes, { flag: 'wx', flush: true })
      check(sha(await readFile(path)) === hash, '暂存文件回读校验失败')
    }
    files.push({ name, bytes: bytes.length, sha256: hash })
  }
  if (await directory('plugins', 'todo', 'data')) {
    const dir = join('plugins', 'todo', 'data')
    check(!await info(join(root, dir, '.pending-transaction.json')), '待办有未完成的事务，请先启动旧版并正常退出')
    for (const key of documentKeys) {
      const name = join(dir, key + '.json'), bytes = await get(name)
      if (!bytes) continue
      // Validate using the product decoder. Preserve unknown contract extensions
      // and their original bytes. Settings and credential stores are never opened.
      decodeDocument(key, parse(bytes, name))
      await emit(name, bytes)
      imported++
    }
  }
  if (await directory('plugins', 'reader', 'data')) {
    const dir = join('plugins', 'reader', 'data')
    const names = await readdir(join(root, dir))
    check(!names.some(n => /^[bm]-[a-f0-9]{64}\.removing$/.test(n)), '书库有未完成的删除，请先启动旧版并正常退出')
    const path = join(dir, 'shelf'), bytes = await get(path)
    check(bytes || !names.some(n => /^[bm]-[a-f0-9]{64}$/.test(n)), '书库缺少书架索引')
    if (bytes) {
      const s = parse(bytes, 'shelf')
      validateShelf(s)
      const cached = [], revisions = {}
      for (const id of Object.keys(s.books).sort()) {
        books++
        revisions[id] = s.revisions[id]
        const body = join(dir, 'b-' + id), meta = join(dir, 'm-' + id)
        const content = await get(body)
        if (content) {
          check(sha(content) === id, '书籍正文摘要不匹配')
          await emit(body, content)
          cached.push(id)
          offline++
        } else check(!s.cached.includes(id), '缺少已缓存的书籍正文')
        // m- is a derived preview indexed by the body hash, not its own digest.
        const index = await get(meta)
        if (index) {
          const preview = parse(index, '书籍预览')
          check(Number.isSafeInteger(preview?.length) && Array.isArray(preview.toc), '书籍预览格式无效')
          await emit(meta, index)
        }
      }
      await emit(path, json({ v: 1, device, books: s.books, revisions, seen: [], cached,
        archived: s.archived, removed: s.removed, font: 20, width: 36 }))
      imported++
    }
  }
  check(imported, '未找到可导入的业务文件')
  return { inputs, files, books, offline }
}

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, target: { type: 'string' }, apply: { type: 'boolean', default: false },
  } })
  const profile = process.env.APPDATA
  const { old, next, parent } = await locate(
    values.source ?? (profile && join(profile, '@toolbox', 'host')),
    values.target ?? (profile && join(profile, 'ToolboxNext')),
  )
  const device = randomUUID()
  const preview = await inspect(old, undefined, device)
  if (values.apply) {
    const stage = await mkdtemp(join(parent, '.toolbox-import-'))
    let published = false
    try {
      const result = await inspect(old, stage, device)
      check(isDeepStrictEqual(result, preview), '导入期间源文件已变化，请关闭旧版后重试')
      check(!await info(next), '目标已存在，已取消导入')
      await rename(stage, next)
      published = true
    } finally {
      if (!published && dirname(stage) === parent && /^\.toolbox-import-[a-zA-Z0-9]{6}$/.test(basename(stage)))
        await rm(stage, { recursive: true, force: true })
    }
  }
  console.log(JSON.stringify({ mode: values.apply ? 'applied' : 'preview', source: old, target: next,
    files: preview.files.length, bytes: preview.files.reduce((n, f) => n + f.bytes, 0),
    books: preview.books, offline: preview.offline, notDownloaded: preview.books - preview.offline }))
}
main().catch(e => { console.error('导入未完成。' + e.message); process.exitCode = 1 })

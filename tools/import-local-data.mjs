// Node 24+. Run with both clients closed, before starting the new desktop app.
// node tools/import-local-data.mjs [--source <absolute profile>] [--target <new profile>] [--apply]
import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { decodeDocument, documentKeys } from '../plugins/todo/src/model.ts'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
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

// A second pass before publication catches files added or removed while the source is being read.
async function inspect(root, destination) {
  const files = [], inputs = []
  let imported = 0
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
  check(imported, '未找到可导入的业务文件')
  return { inputs, files }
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
  const preview = await inspect(old)
  if (values.apply) {
    const stage = await mkdtemp(join(parent, '.toolbox-import-'))
    let published = false
    try {
      const result = await inspect(old, stage)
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
    files: preview.files.length, bytes: preview.files.reduce((n, f) => n + f.bytes, 0) }))
}
main().catch(e => { console.error('导入未完成。' + e.message); process.exitCode = 1 })

import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloudAdapter, PluginHostContext } from '@toolbox/sdk'
import { validBook, wins } from '../shared/library'
import type { State } from '../shared/library'
import type { Book } from '../shared/types'

type Library = Pick<State, 'books' | 'revisions'>
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const project = ({ books, revisions }: State): Library => ({ books, revisions })
function accept(s: Library, book: Book, rev: string) {
  if (!validBook(book) || !/^[a-f0-9]{64}$/.test(rev)) throw Error('书库文件不完整')
  if (wins(book, rev, s.books[book.id], s.revisions[book.id])) {
    s.books[book.id] = book
    s.revisions[book.id] = rev
  }
}
async function load(ctx: PluginHostContext): Promise<State> {
  const shelf = await readFile(join(ctx.dataDir, 'shelf'), 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (!shelf) return { v: 1, device: randomUUID(), books: {}, revisions: {}, seen: [], cached: [], font: 20, width: 36 }
  const s: State = JSON.parse(shelf)
  if (s.v !== 1) throw Error('书库版本无效')
  return s
}
let tail = Promise.resolve()
async function update(ctx: PluginHostContext, change: (s: State) => State) {
  const run = tail.then(async () => {
    const file = join(ctx.dataDir, 'shelf'), tmp = file + '.' + randomUUID()
    const next = change(await load(ctx))
    await writeFile(tmp, JSON.stringify(next))
    await rename(tmp, file)
    return project(next)
  })
  tail = run.then(() => {}, () => {})
  return run
}
export async function saveShelf(ctx: PluginHostContext, encoded: string) {
  await update(ctx, disk => {
    const s: State = JSON.parse(Buffer.from(encoded, 'base64').toString())
    for (const book of Object.values(disk.books)) accept(s, book, disk.revisions[book.id]!)
    return s
  })
}
export function readerScope(ctx: PluginHostContext): CloudAdapter {
  return {
    id: 'reader', title: '阅读', prefix: 'ToolboxReader-v1-',
    snapshot: async () => project(await load(ctx)),
    describe: raw => Object.keys((raw as Library).books).length + ' 本书与阅读位置',
    async reconcile(local, _, first, files, restore) {
      const data: Library = structuredClone(local as Library)
      const names = new Set(files.names())
      const seen = new Set(first ? [] : (await load(ctx)).seen)
      for (const key of names) {
        if (!key.startsWith('r-') || seen.has(key)) continue
        const book = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await files.read(key)))
        accept(data, book, key.slice(2))
      }
      if (restore) for (const book of Object.values((restore as Library).books)) {
        const next = { ...book, stamp: Math.max(Date.now(), (data.books[book.id]?.stamp ?? 0) + 1), device: randomUUID() }
        accept(data, next, sha(Buffer.from(JSON.stringify(next))))
      }
      for (const book of Object.values(data.books)) {
        if (!validBook(book)) throw Error('书库文件不完整')
        const body = 'b-' + book.id
        if (!names.has(body)) {
          const bytes = await readFile(join(ctx.dataDir, body))
          await files.put(body, bytes)
        }
        if (!names.has('r-' + data.revisions[book.id])) {
          const bytes = Buffer.from(JSON.stringify(book)), rev = sha(bytes)
          await files.put('r-' + rev, bytes)
          data.revisions[book.id] = rev
        }
      }
      return { ...data, seen: files.names().filter(n => n.startsWith('r-')) }
    },
    apply: (before, result, check) => update(ctx, s => {
      check()
      const next = result as State
      if (JSON.stringify(project(s)) !== JSON.stringify(before)) throw Error('书架已更新，请重试')
      return { ...s, ...next, synced: Date.now() }
    }),
  }
}

import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, writeFile, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { CloudAdapter, PluginHostContext } from '@toolbox/sdk'
import { validBook, wins } from '../shared/library'
import type { State } from '../shared/library'
import type { Book, Request, ResponseData, ShelfChange } from '../shared/types'
import { DOMParser } from '@xmldom/xmldom'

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
  if (shelf === undefined) return { v: 1, device: randomUUID(), books: {}, revisions: {}, seen: [], cached: [], font: 20, width: 36 }
  const s: State = JSON.parse(shelf)
  if (s.v !== 1) throw Error('书库版本无效')
  return s
}
let tail = Promise.resolve()
// Only managed content-addressed files can be staged. A crash before the shelf
// rename leaves the old book live, so restore its body on the next open.
async function recover(ctx: PluginHostContext, state: State) {
  for (const name of await readdir(ctx.dataDir)) {
    if (!/^[bm]-[0-9a-f]{64}\.removing$/.test(name)) continue
    const file = join(ctx.dataDir, name)
    if (state.removed?.includes(name.slice(2, 66))) await rm(file)
    else await rename(file, file.slice(0, -9))
  }
}
export async function readShelf(ctx: PluginHostContext) {
  const run = tail.then(async () => {
    const state = await load(ctx)
    await recover(ctx, state)
    return Buffer.from(JSON.stringify(state)).toString('base64')
  })
  tail = run.then(() => {}, () => {})
  return run
}
export async function update(ctx: PluginHostContext, change: (s: State) => State, remove?: string) {
  const run = tail.then(async () => {
    const file = join(ctx.dataDir, 'shelf'), tmp = file + '.' + randomUUID()
    const old = await load(ctx)
    const next = change(old)
    try {
      await writeFile(tmp, JSON.stringify(next))
      if (remove) {
        await recover(ctx, old)
        for (const prefix of ['b-', 'm-']) {
          const path = join(ctx.dataDir, prefix + remove)
          await rename(path, path + '.removing').catch(error => {
            if (error.code !== 'ENOENT') throw error
          })
        }
      }
      await rename(tmp, file)
    } catch (error) {
      if (remove) await recover(ctx, old)
      throw error
    } finally {
      await rm(tmp, { force: true })
    }
    if (remove) await recover(ctx, next)
    return project(next)
  })
  tail = run.then(() => {}, () => {})
  return run
}
export async function saveShelf(ctx: PluginHostContext, encoded: string, change?: ShelfChange) {
  await update(ctx, disk => {
    const s: State = JSON.parse(Buffer.from(encoded, 'base64').toString())
    const id = change?.remove
    if (JSON.stringify(change?.before ?? s.removed ?? []) !== JSON.stringify(disk.removed ?? []) ||
        (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || !disk.books[id] ||
          disk.revisions[id] !== change?.revision || s.books[id] || !s.removed?.includes(id))))
      throw Error('书架已更新，请同步后重试')
    s.cached = [...new Set([...s.cached,...disk.cached.filter(key=>key!==id && !s.removed?.includes(key))])]
    for (const book of Object.values(disk.books)) if (book.id !== id) accept(s, book, disk.revisions[book.id]!)
    return s
  }, change?.remove)
}
async function legacyDav(data: Library, connection: string, request: (r: Request) => Promise<ResponseData>, check: () => void) {
  const read = async (url: string) => {
    check()
    const response = await request({ connection, url, ...(url ? {} : { method: 'PROPFIND', headers: { Depth: '1' } }) })
    check()
    const bytes = Buffer.from(response.body, 'base64')
    if (response.status !== (url ? 200 : 207) || (url && sha(bytes) !== url.slice(2))) throw Error('请核对原书库')
    return bytes
  }
  const xml = (await read('')).toString()
  if (/<!DOCTYPE/i.test(xml)) throw Error('书库列表无效')
  const doc = new DOMParser({ errorHandler: () => { throw Error('书库列表无效') } }).parseFromString(xml, 'application/xml')
  if (doc.documentElement.localName !== 'multistatus') throw Error('书库列表无效')
  for (const status of Array.from(doc.getElementsByTagNameNS('*', 'status'))) {
    if (!/^HTTP\/\S+ 2\d\d\b/.test(status.textContent?.trim() ?? '')) throw Error('书库列表不完整')
  }
  const titles = new Set<string>()
  for (const el of Array.from(doc.getElementsByTagNameNS('*', 'href'))) {
    const key = decodeURIComponent(el.textContent?.split('/').at(-1) || '')
    if (/^r-[a-f0-9]{64}$/.test(key)) {
      const book = JSON.parse((await read(key)).toString())
      accept(data, book, key.slice(2))
      titles.add(book.id)
    }
  }
  return { read, titles }
}
export function readerScope(ctx: PluginHostContext, pauseDav: () => Promise<{connection: string; finish: () => Promise<void>} | undefined>,
  request: (r: Request) => Promise<ResponseData>): CloudAdapter {
  let source: Awaited<ReturnType<typeof pauseDav>>
  return {
    id: 'reader', title: '阅读', prefix: 'ToolboxReader-v1-',
    async selectionChanged() {
      if (ctx.cloud?.owns('reader')) return
      const c = JSON.parse(await ctx.secrets.get('connection') ?? '{}')
      if (c.provider === 'dav' && c.paused === 'pending') {
        delete c.paused
        await ctx.secrets.set('connection', JSON.stringify(c))
      }
    },
    committed: async () => { await source?.finish() },
    snapshot: async () => project(await load(ctx)),
    details: (saved,files) => Object.values((saved as Library).books).map(book=>{
      const category=book.category ?? (book.kind==='article'?'文章':'书籍')
      const code=['书籍','小说','文章'].indexOf(category)
      const file=Object.keys(files).filter(id=>files[id]==='b-'+book.id).sort()[0]
      if (code<0 || !file) throw Error('未找到已验证的正文')
      const content=[book.title,'版本 '+(book.edition??1),book.source,'https://drive.google.com/file/d/'+file+'/view'].join('\n')
      return {path:['阅读',category],key:'reader.'+code+'.'+book.id,title:'来源 '+book.id.slice(0,12)+'.txt',content}
    }),
    describe: raw => Object.keys((raw as Library).books).length + ' 本书与阅读位置',
    async reconcile(local, _, first, files, restore) {
      const data: Library = structuredClone(local as Library)
      const names = new Set(files.names())
      source = first && files.importLegacy ? await pauseDav() : undefined
      if(first && files.importLegacy && !source) throw Error('未找到可迁入的原书库')
      const original:Library = {books:{},revisions:{}}
      const dav = source ? await legacyDav(original, source.connection, request, files.check) : undefined
      if (dav) {
        if (!dav.titles.size) throw Error('未找到可读的原书库')
        for (const book of Object.values(original.books)) {
          const key='b-'+book.id
          await files.preserve?.(key,await dav.read(key))
          accept(data,book,original.revisions[book.id]!)
        }
        await files.archive?.('webdav',original)
      }
      const disk = await load(ctx)
      if (first || restore) await files.archive?.('device',{removed:disk.removed??[],cached:disk.cached,seen:disk.seen})
      const removed = new Set(disk.removed)
      const seen = new Set(first ? [] : disk.seen)
      for (const key of names) {
        if (!key.startsWith('r-') || seen.has(key)) continue
        const book = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await files.read(key)))
        accept(data, book, key.slice(2))
      }
      if (restore) for (const book of Object.values((restore as Library).books)) {
        const next = { ...book, stamp: Math.max(Date.now(), (data.books[book.id]?.stamp ?? 0) + 1), device: randomUUID() }
        accept(data, next, sha(Buffer.from(JSON.stringify(next))))
      }
      for (const id of removed) {
        delete data.books[id]
        delete data.revisions[id]
      }
      for (const book of Object.values(data.books)) {
        if (!validBook(book)) throw Error('书库文件不完整')
        const body = 'b-' + book.id
        if (!names.has(body)) {
          const bytes = await readFile(join(ctx.dataDir, body)).catch(e => {
            if (e.code !== 'ENOENT') throw e
            return files.recover?.(body).then(saved=>saved ?? dav?.read(body)) ?? dav?.read(body)
          })
          if ((await load(ctx)).removed?.includes(book.id)) throw Error('书架已更新，请重试')
          if (!bytes || sha(bytes)!==book.id) throw Error('缺少正文，请找回原件')
          await files.put(body, bytes)
        } else if ((first && ((local as Library).books[book.id] || dav?.titles.has(book.id))) || restore) {
          const bytes=await files.read(body)
          await files.preserve?.(body,bytes)
        }
        if (!names.has('r-' + data.revisions[book.id])) {
          const bytes = Buffer.from(JSON.stringify(book)), rev = sha(bytes)
          if ((await load(ctx)).removed?.includes(book.id)) throw Error('书架已更新，请重试')
          await files.put('r-' + rev, bytes)
          data.revisions[book.id] = rev
        }
      }
      // A concurrent revision discovered after the initial scan has not been merged yet.
      for (const rev of Object.values(data.revisions)) names.add('r-'+rev)
      return { ...data, removed: disk.removed, seen: [...names].filter(n => n.startsWith('r-')) }
    },
    apply: (before, result, check) => update(ctx, s => {
      check()
      const next = result as State
      if (JSON.stringify(project(s)) !== JSON.stringify(before) || JSON.stringify(s.removed) !== JSON.stringify(next.removed)) throw Error('书架已更新，请重试')
      return { ...s, ...next, synced: Date.now() }
    }),
  }
}

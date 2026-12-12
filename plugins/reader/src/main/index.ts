import { articleNetwork } from './articleNetwork'
import { request as http } from 'node:http'
import { request as https } from 'node:https'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { DesktopPluginMain, PluginHostContext } from '@toolbox/sdk'
import type { Request, ResponseData, Settings } from '../shared/types'
import { readerScope, readShelf, saveShelf } from './cloud'

import { enableDelivery, scan, receive } from './delivery'
import { watch, type FSWatcher } from 'node:fs'
import { inboxPath, safeWatchRoot } from './delivery'
let watcher: FSWatcher|undefined, timer:ReturnType<typeof setTimeout>|undefined, collecting:Promise<number>|undefined
async function collect(ctx:PluginHostContext) {
  const {nativeImage}=await import('electron')
  return collecting ??= scan(ctx,bytes=>{
    const image=nativeImage.createFromBuffer(bytes), size=image.getSize()
    return !image.isEmpty() && size.width*size.height<=16000000
  }).finally(()=>{ collecting=undefined })
}
async function watchDelivery(ctx:PluginHostContext) {
  if(watcher || !await readFile(join(ctx.dataDir,'delivery-enabled'),'utf8').catch(()=>'')) return
  const retry=()=>{
    clearTimeout(timer)
    timer=setTimeout(()=>void collect(ctx).then(n=>{if(n) ctx.emit('delivered',n)}).catch(()=>ctx.notify({title:'阅读投递未完成',body:'请检查文件格式、配图与版本。'})),800)
  }
  await safeWatchRoot(ctx)
  watcher=watch(inboxPath(ctx),{recursive:true},retry)
  watcher.on('error',()=>{watcher?.close();watcher=undefined})
  retry()
}
const limit = 25 * 1024 * 1024
function key(value: unknown) {
  if (typeof value !== 'string' || !/^(shelf|[bm]-[a-f0-9]{64})$/.test(value)) throw Error('无效的书库文件')
  return value
}
async function fetchArticle(url: URL): Promise<ResponseData & { location?: string }> {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Error('地址无效')
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http)(
      url,
      {
        method: 'GET',
        headers: { 'User-Agent': 'Mozilla/5.0 (Toolbox Reader)', 'Accept-Encoding': 'identity' },
        agent: false,
        ...articleNetwork(url),
        signal: AbortSignal.timeout(30000),
      },
      (res) => {
        let length = 0
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => {
          length += chunk.length
          if (length > limit) {
            res.destroy(Error('下载过大'))
            return
          }
          chunks.push(chunk)
        })
        res.on('error', reject)
        res.on('end', () =>
          resolve({
            url: url.href,
            status: res.statusCode || 0,
            type: res.headers['content-type'] || '',
            body: Buffer.concat(chunks).toString('base64'),
            location: res.headers.location,
          }),
        )
      },
    )
    req.on('error', reject)
    req.end()
  })
}
async function requestArticle(request: Request) {
  let url = new URL(request.url)
  for (let i = 0; i <= 5; i++) {
    const res = await fetchArticle(url)
    if (![301, 302, 303, 307, 308].includes(res.status) || !res.location) return res
    url = new URL(res.location, url)
  }
  throw Error('文章重定向过多')
}
const plugin: DesktopPluginMain = {
  async onActivate(ctx) {
    await mkdir(ctx.dataDir, { recursive: true })
    await watchDelivery(ctx).catch(()=>{})
  },
  async onDeactivate() { clearTimeout(timer); watcher?.close(); watcher=undefined; await collecting?.catch(()=>{}) },
  cloud: ctx => [{
    ...readerScope(ctx),
    async receive(inbox) {
      const owner = ctx.cloud?.owner?.('reader')
      if(!owner || await ctx.secrets.get('reader-inbox')!==owner) return
      const {id,rows}=await inbox()
      await ctx.secrets.set('inbox-'+owner,id)
      await receive(ctx,rows)
    },
  }],
  rpc: {
    async collect(_,ctx){return collect(ctx)},
    async delivery(_,ctx){
      const path=await enableDelivery(ctx)
      await watchDelivery(ctx)
      await ctx.openPath?.(path)
    },
    async inbox(enabled,ctx){
      const owner=ctx.cloud?.owner?.('reader')
      if(!owner) throw Error('请先完成阅读同步')
      if(enabled!==true) { await ctx.secrets.delete('reader-inbox'); return '' }
      await ctx.secrets.set('reader-inbox',owner)
      await ctx.cloud!.sync()
      return await ctx.secrets.get('inbox-'+owner) ?? ''
    },
    async read(k, ctx) {
      if (k === 'shelf') return readShelf(ctx)
      try {
        return (await readFile(join(ctx.dataDir, key(k)))).toString('base64')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw e
      }
    },
    async write(payload, ctx) {
      const { key: k, data, change } = payload as { key: string; data: string; change?: import('../shared/types').ShelfChange }
      if (typeof data !== 'string' || data.length > limit * 1.4) throw Error('文件过大')
      if (k === 'shelf') {
        await saveShelf(ctx, data, change)
        ctx.cloud?.edited()
        return
      }
      const file = join(ctx.dataDir, key(k)),
        temp = file + '.' + randomUUID()
      try {
        await writeFile(temp, Buffer.from(data, 'base64'))
        await rename(temp, file)
      } finally {
        await rm(temp, { force: true })
      }
    },
    async cloudBook(name, ctx) {
      return Buffer.from(await ctx.cloud!.attachment('reader', key(name))).toString('base64')
    },
    async cloudSync(_, ctx) { await ctx.cloud!.sync() },
    async config(_, ctx) {
      if (ctx.cloud?.active('reader')) return { provider: 'drive', managed: true }
      return { provider:'local' }
    },
    async configure(payload,ctx) {
      if ((payload as Settings).provider !== 'drive') throw Error('请从全局云同步连接')
      ctx.cloud?.open()
    },
    async request(payload) {
      const p = payload as { channel: string; request: Request }
      if (p.channel !== 'article') throw Error('仅支持导入公开文章')
      return requestArticle(p.request)
    },
  },
}
export default plugin

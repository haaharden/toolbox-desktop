import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
import type { PluginHostContext } from '@toolbox/sdk'
import type { Book, Category, Kind } from '../shared/types'
import { update, readShelf } from './cloud'
import { articleNetwork } from './articleNetwork'

const hash = (data:Buffer|string) => createHash('sha256').update(data).digest('hex')
const limit = 24*1024*1024
const categories:Category[] = ['书籍','小说','文章']
export type Delivery = { documentId:string; edition:number; title:string; source:string; category:Category; tags?:string[] }
function valid(value:Delivery) {
  if (!/^[a-zA-Z0-9_-]{1,96}$/.test(value.documentId) || !Number.isSafeInteger(value.edition) || value.edition<1 ||
      !categories.includes(value.category) || typeof value.title!=='string' || !value.title.trim() || value.title.length>300 ||
      typeof value.source!=='string' || value.source.length>2048 || value.tags && (!Array.isArray(value.tags)||value.tags.length>12||value.tags.some(t=>typeof t!=='string'||t.length>32))) throw Error('投递信息无效')
  if(value.source) {
    const url = new URL(value.source)
    if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash) throw Error('请使用无凭据的公开来源链接')
    articleNetwork(url)
  }
}
export async function deliver(ctx:PluginHostContext, item:Delivery, kind:Kind, bytes:Buffer) {
  valid(item)
  if (!bytes.length || bytes.length>limit) throw Error('正文尺寸无效')
  const id=hash(bytes), {title,documentId,edition,source,category,tags}=item
  const state = JSON.parse(Buffer.from(await readShelf(ctx),'base64').toString())
  if(state.removed?.includes(id) || state.books[id]) return false
  const body=join(ctx.dataDir,'b-'+id), tmp=body+'.'+randomUUID()
  try { await writeFile(tmp,bytes,{flag:'wx'}); await rename(tmp,body) } finally { await rm(tmp,{force:true}) }
  let added=false
  await update(ctx,s=>{
    const previous=Object.values(s.books).filter(b=>(b.documentId??b.id)===documentId).sort((a,b)=>(b.edition??1)-(a.edition??1))[0]
    if (s.removed?.includes(id) || s.books[id] || previous && (previous.edition??1)>edition) return s
    if (previous && (previous.edition??1)===edition) throw Error('版本相同但内容冲突，请比较后提高版本')
    const book:Book={v:1,id,kind,title,documentId,edition,source,category,tags,device:s.device,
      stamp:Math.max(Date.now(),(previous?.stamp??0)+1),position:previous?.position??null,relocated:!!previous?.position}
    s.books[id]=book; s.revisions[id]=hash(JSON.stringify(book)); s.cached.push(id); added=true
    return s
  })
  if(added) ctx.cloud?.edited()
  return added
}
export async function receive(ctx:PluginHostContext,rows:unknown[][]) {
  if (rows.length>=10000) throw Error('收件表过长，请分批处理')
  const groups = new Map<string,{item:Delivery,count:number,parts:Map<number,string>,complete:boolean}>()
  for(const row of rows) {
    if (row[0]==='documentId') continue
    if (row.length!==9 || row.some(s=>typeof s!=='string'||s.length>32000||s.trimStart().startsWith('='))) throw Error('收件行格式无效')
    const [documentId,version,category,title,link,part,total,mode,content]=row as [string,string,Category,string,string,string,string,string,string]
    const edition=Number(version), n=Number(part), count=Number(total), source=link==='-'?'':link
    const item={documentId,edition,category,title,source}
    valid(item)
    if (!Number.isInteger(count)||count<1||count>500 || !Number.isInteger(n)||n<0||n>count) throw Error('分段编号无效')
    const key=documentId+':'+edition
    const group=groups.get(key)??{item,count,parts:new Map<number,string>(),complete:false}
    if (JSON.stringify(item)!==JSON.stringify(group.item)||group.count!==count) throw Error('分段不一致')
    if (mode==='完成' && n===0 && content==='END') group.complete=true
    else {
      if (!n || !['原文','整理版','仅链接'].includes(mode)||!content.trim()) throw Error('分段无效')
      const text='## '+mode+'\n\n'+(mode==='仅链接'?'未取得正文。'+source:content)
      if (group.parts.has(n)&&group.parts.get(n)!==text) throw Error('同一段有不同正文')
      group.parts.set(n,text)
    }
    groups.set(key,group)
  }
  for (const {item,parts,count,complete} of groups.values()) if (complete && parts.size===count) {
    const text=Array.from({length:count},(_,i)=>parts.get(i+1)).join('\n\n')
    await deliver(ctx,item,'md',Buffer.from(text))
  }
}
export const inboxPath=(ctx:PluginHostContext)=>join(ctx.dataDir,'投递')
async function safe(path:string,directory:boolean) {
  const stat=await lstat(path)
  if (stat.isSymbolicLink() || (directory?!stat.isDirectory():!stat.isFile()||stat.nlink!==1) || resolve(await realpath(path))!==resolve(path)) throw Error('请勿使用链接或重定向目录')
  return stat
}
export async function safeWatchRoot(ctx:PluginHostContext) {
  const root=inboxPath(ctx)
  await safe(root,true)
  for (const category of categories) await safe(join(root,category),true)
}
export async function enableDelivery(ctx:PluginHostContext) {
  const root=inboxPath(ctx)
  await mkdir(root,{recursive:true}); await safe(root,true)
  for(const category of categories) { const dir=join(root,category); await mkdir(dir,{recursive:true}); await safe(dir,true) }
  await writeFile(join(ctx.dataDir,'delivery-enabled'),'1')
  return root
}
export async function scan(ctx:PluginHostContext,decode:(bytes:Buffer)=>boolean) {
  if(!await readFile(join(ctx.dataDir,'delivery-enabled'),'utf8').catch(()=>'')) return 0
  const root=inboxPath(ctx); await safe(root,true)
  let added=0,failed=0
  for (const category of categories) {
    const dir=join(root,category);await safe(dir,true)
    for (const name of await readdir(dir)) {
      if (!/^[A-Za-z0-9_-]{1,96}[.]ready$/.test(name)) continue
      try {
        const folder=join(dir,name);await safe(folder,true)
        let size=0
        async function file(key:string,max=limit) {
          if(typeof key!=='string'||!/^[-_a-zA-Z0-9]{1,96}[.](json|txt|epub|md|png|jpg|jpeg|webp)$/.test(key)||basename(key)!==key) throw Error('文件名无效')
          const path=join(folder,key), stat=await safe(path,false)
          size+=stat.size
          if(size>limit || stat.size>max) throw Error('投递包过大')
          const b=await readFile(path)
          if(b.length!==stat.size) throw Error('写入尚未完成')
          return b
        }
        const meta=JSON.parse((await file('manifest.json',16384)).toString())
        valid(meta)
        if(meta.category!==category) throw Error('分类不一致')
        const kind=extname(meta.file).slice(1) as Kind
        let bytes=await file(meta.file)
        if (meta.sha256!==hash(bytes)) throw Error('校验失败')
        if(kind==='epub') {
          let expanded=0,entries=0
          const archive=unzipSync(bytes,{filter:f=>{
            expanded+=f.originalSize
            if (++entries>5000 || expanded>64*1024*1024 || f.originalSize>limit || /(^|[/\\])[.][.]([/\\]|$)|^[/\\]|:/.test(f.name)) throw Error('压缩包不安全')
            return f.name==='mimetype' && f.originalSize<128
          }})
          if(Buffer.from(archive.mimetype??[]).toString()!=='application/epub+zip') throw Error('EPUB 格式异常')
        } else if(kind==='md') {
          let text=new TextDecoder('utf8',{fatal:true}).decode(bytes)
          const images=new Set([...text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map(m=>m[1]!))
          if(images.size>48) throw Error('配图过多')
          for (const image of images) {
            if(!/[.](png|jpg|jpeg|webp)$/.test(image)) throw Error('仅接收本地图片')
            const data=await file(image,4*1024*1024)
            if(hash(data)!==meta.images?.[image]||!decode(data)) throw Error('配图未通过校验')
            const type=extname(image).slice(1).replace(/^jpg$/,'jpeg')
            text=text.replaceAll(']('+image+')','](data:image/'+type+';base64,'+data.toString('base64')+')')
            if(text.length>limit) throw Error('正文过大')
          }
          bytes=Buffer.from(text)
        } else if(kind!=='txt'||bytes.includes(0)) throw Error('文件类型不支持')
        if(await deliver(ctx,meta,kind,bytes)) added++
        await rename(folder,join(dir,name.slice(0,-6)+'.done-'+randomUUID()))
      } catch { failed++ }
    }
  }
  if (failed) throw Error('有 '+failed+' 份资料未导入，请检查版本、照片和清单')
  return added
}

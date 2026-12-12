import {it,expect,afterEach} from 'vitest'
import {mkdtemp,readFile,readdir,writeFile,mkdir,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import type {PluginHostContext} from '@toolbox/sdk'
import {enableDelivery,receive,scan} from '../plugins/reader/src/main/delivery'
import {currentEditions} from '../plugins/reader/src/shared/library'
import {markdown} from '../plugins/reader/src/shared/document'
import {locate} from '../plugins/reader/src/shared/details'
import {png} from './fixtures/readerSamples'
import {hash} from '../apps/host/src/main/drive'
const roots:string[]=[]
async function setup() {
  const dataDir=await mkdtemp(join(tmpdir(),'reader-'))
  roots.push(dataDir)
  const ctx={dataDir} as PluginHostContext
  const shelf=async()=>JSON.parse(await readFile(join(dataDir,'shelf'),'utf8'))
  return {ctx,dataDir,shelf}
}
afterEach(async()=>{for(const root of roots.splice(0)) await rm(root,{force:true,recursive:true})})
it('seals a local illustrated edition, deduplicates, rejects escaping names, broken images and keeps pending packages',async()=>{
  const {ctx,dataDir,shelf}=await setup()
  const root=await enableDelivery(ctx)
  const doc=join(dataDir,'study.md')
  await writeFile(doc,'# 山川\n![图注](lake.png)\n~~~js\nconst a=1\n~~~')
  const image=Buffer.from(png,'base64')
  await writeFile(join(dataDir,'lake.png'),image)
  const send=()=>execFileSync(process.platform==='win32'?'python':'python3',['skills/toolbox-library/deliver.py',root,doc,'--title','山川','--doc','lake','--category','文章'])
  send()
  const dir=join(root,'文章')
  const folder=join(dir,(await readdir(dir))[0]!)
  const list=join(folder,'manifest.json')
  const meta=JSON.parse(await readFile(list,'utf8'))
  await writeFile(list,JSON.stringify({...meta,file:'../study.md'}))
  await expect(scan(ctx,()=>true)).rejects.toThrow('未导入')
  await writeFile(list,JSON.stringify(meta))
  await expect(scan(ctx,()=>false)).rejects.toThrow('未导入')
  await mkdir(join(dir,'unfinished.part'))
  expect(await scan(ctx,bytes=>bytes.equals(image))).toBe(1)
  send();expect(await scan(ctx,()=>true)).toBe(0)
  const [id]=Object.keys((await shelf()).books)
  const body=await readFile(join(dataDir,'b-'+id))
  expect(hash(body)).toBe(id)
  const parsed=markdown(body.toString(),'图文')
  expect(parsed.blocks.map(x=>x.tag)).toEqual(['h2','img','figcaption','pre'])
  expect(parsed.blocks[1]!.image).toContain(png)
  expect(parsed.toc).toHaveLength(1)
})
it('assembles only complete editions, rejects formula/conflict and maps stable anchors after insertion',async()=>{
  const {ctx,dataDir,shelf}=await setup()
  const line=(n:number,text:string,version='1')=>['lake',version,'文章','野外','https://example.org/guide',String(n),'2',n===0?'完成':n===1?'原文':'整理版',text]
  const a=line(1,'潮位'), b=line(2,'摘要'), done=line(0,'END')
  await receive(ctx,[done,b]);expect(await readdir(dataDir)).toEqual([])
  await receive(ctx,[done,b,a,a]);await receive(ctx,[a,b,done])
  expect(Object.keys((await shelf()).books)).toHaveLength(1)
  for(const bad of [line(1,'=公式'),line(1,'冲突'),line(3,'越界')]) await expect(receive(ctx,[done,b,a,bad])).rejects.toThrow()
  await receive(ctx,[line(0,'END','2'),line(1,'开头\n潮位','2'),line(2,'摘要','2')])
  const all=(await shelf()).books
  expect(Object.keys(all)).toHaveLength(2)
  const latest=currentEditions(Object.values(all))
  expect(latest).toHaveLength(1); expect(latest[0]!.edition).toBe(2)
  const alternate = {...latest[0]!,id:'a'.repeat(64)}
  expect(currentEditions([...latest,alternate])).toHaveLength(2)
  expect(currentEditions([...latest,alternate,{...alternate,id:'b'.repeat(64),edition:3}])).toHaveLength(1)
  const old=markdown('## 原文\n潮位','野外'), next=markdown('## 原文\n开头\n潮位','野外')
  expect(locate(next,{...old.blocks[1]!,paragraph:1,offset:0})).toBe(2)
})

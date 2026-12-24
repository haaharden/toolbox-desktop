import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import { DietGuideStore } from '../plugins/todo/src/diet/main'
import { mealPrefill } from '../plugins/todo/src/diet/shared'
import { scratch } from './support'

const sample = {
  title:'虚构手册', markdown:'# 虚构手册\n## 参考资料\n1. [离线示例](https://example.org/)\n<img src=x>',
  items:[
    {key:'seed',kind:'ingredient',name:'虚构星豆',amount:'生重 20 克'},
    {key:'swap',kind:'ingredient',name:'虚构月豆',amount:'干重 9 克'},
  ],
  recipes:[{number:'01',name:'虚构星碗',steps:'1. 装碗',parts:[
    {kind:'ingredient',itemKey:'seed',name:'虚构星豆',amount:'12 克'},
    {kind:'ingredient',itemKey:'swap',name:'虚构月豆',amount:'7 克',substitute:true},
  ]}],
  notices:[{key:'water',text:'虚构提示',recipeNumbers:['01'],itemKeys:['seed']}],
}
const empty = JSON.stringify({version:1,items:[],recipes:[]})

async function isolated() {
  const root = await scratch(), file = join(root,'book.json'), data = join(root,'data')
  const diet = join(data,'diet'), path = join(diet,'diet-guide.json')
  const box = join(data,'.diet-import-v1'), pending = join(box,'pending.dpapi')
  const marker = join(diet,'diet-reader.json'), backups = join(diet,'backups')
  const cfg = ['--file',file,'--source','isolated-only']
  const input = JSON.stringify(sample)
  await writeFile(file,input)
  function run(code:number, ...args:string[]) {
    const res = spawnSync(process.execPath,['tools/toolbox-ctl.mjs','diet', ...args], {
      env:{...process.env, TOOLBOX_DATA_DIR:data}, windowsHide:true, encoding:'utf8', timeout:30_000,
    })
    expect(res.status,res.stderr + res.stdout).toBe(code)
    if (!args.includes('--apply')) {
      expect(res.stderr + res.stdout).not.toMatch(/虚构|isolated-only|example\.org|book\.json|toolbox-test-/)
    }
    return JSON.parse(res.stdout || res.stderr)
  }
  const launch = async () => {
    const store = new DietGuideStore({emit() {}, dismissNotifications() {}} as unknown as PluginHostContext,diet)
    await store.start()
    try { return await store.adapter().snapshot() }
    finally { await store.stop() }
  }
  return {file,path,marker,diet,pending,backups,box,cfg,run,launch,input}
}

describe.runIf(process.platform === 'win32')('private one-shot Windows diet import', () => {
  it('uses the installed layout without a capability marker and preserves the offline apply gate',async () => {
    const root = await scratch()
    const appData = join(root,'AppData','Roaming')
    const data = join(appData,'ToolboxNext','plugins','todo','data')
    const file = join(root,'sample.json')
    await writeFile(file,JSON.stringify(sample))
    const env = {...process.env,APPDATA:appData,TOOLBOX_DATA_DIR:''}
    function command(flag:string) {
      return spawnSync(process.execPath,['tools/toolbox-ctl.mjs','diet','import','--file',file,'--source','sample',flag],
        {env,windowsHide:true,encoding:'utf8',timeout:30_000})
    }
    expect(command('--apply').status).toBe(2)
    expect(existsSync(data)).toBe(false)
    expect(command('--stage').status).toBe(0)
    expect(await readdir(data)).toEqual(['.diet-import-v1'])
    expect(existsSync(join(data,'.diet-import-v1','pending.dpapi'))).toBe(true)
    expect(command('--apply').status).toBe(2)
    expect(existsSync(join(data,'diet'))).toBe(false)
  },30_000)

  it('stages without opening the running library, refuses replacement and revokes by exact ticket', async () => {
    const {file,path,marker,diet,pending,cfg,run,input,launch} = await isolated()
    expect(run(0,'status').state).toBe('empty')
    await mkdir(diet,{recursive:true})
    const old = JSON.stringify({pid:process.pid,format:1})
    await writeFile(marker,old)
    await writeFile(path,'invalid old data')
    run(2,'import',...cfg,'--apply')
    const job = run(0,'import',...cfg,'--stage')
    expect(job).toMatchObject({state:'staged',written:true,totals:{items:2,recipes:1,notices:1,manuals:1}})
    const bytes = await readFile(pending)
    expect(bytes.includes(Buffer.from('虚构'))).toBe(false)
    expect(run(0,'verify',...cfg)).toMatchObject({matches:true,state:'staged',ticket:job.ticket})
    expect(run(0,'import',...cfg,'--stage')).toMatchObject({written:false,ticket:job.ticket})
    await writeFile(file,JSON.stringify({...sample,title:'另一份'}))
    expect(run(2,'verify',...cfg).matches).toBe(false)
    run(2,'import',...cfg,'--stage')
    run(2,'unstage','--ticket','0'.repeat(64))
    expect(await readFile(pending)).toEqual(bytes)
    expect(run(0,'unstage','--ticket',job.ticket).state).toBe('cancelled')
    expect(run(0,'status').state).toBe('empty')
    expect(await readFile(marker,'utf8')).toBe(old)
    expect(await readFile(path,'utf8')).toBe('invalid old data')
    expect((await readdir(diet)).sort()).toEqual(['diet-guide.json','diet-reader.json'])
    await writeFile(file,input)
    await writeFile(path,empty)
    await rm(marker)
    await launch()
    expect(await readFile(path,'utf8')).toBe(empty)
  },45_000)

  it('merges the latest edits before first snapshot, preserves tombstones, confirms once and supports safe rollback',async () => {
    const {file,path,pending,backups,cfg,run,launch,input,box} = await isolated()
    const initial = structuredClone(sample)
    initial.items[0]!.amount = '旧量'
    initial.recipes[0]!.name = '原名'
    await writeFile(file,JSON.stringify(initial))
    run(0,'import',...cfg,'--apply')
    await writeFile(file,input)
    const {ticket} = run(0,'import',...cfg,'--stage')
    const encrypted = await readFile(pending)
    expect(await readFile(file,'utf8')).toBe(input)
    await rm(file) // The package cannot depend on the original path at startup.
    const doc = JSON.parse(await readFile(path,'utf8'))
    const seed = doc.items.find((i:{name:string}) => i.name === '虚构星豆')
    Object.assign(seed,{note:'个人笔记',safety:'avoid',pinned:true,reaction:'示例反应',future:'保留'})
    seed.extra.pending = false
    doc.items.find((i:{name:string}) => i.name === '虚构月豆').deletedAt = 120
    Object.assign(doc.recipes[0],{name:'个人改名',note:'自记',pinned:true})
    doc.notices[0].enabled = false
    doc.checks = [{noticeId:doc.notices[0].id,dateKey:'2026-12-18',meal:'',confirmedAt:300}]
    doc.items.push({id:'mine',kind:'minefield',name:'个人雷区',createdAt:1,updatedAt:2,deletedAt:null})
    doc.future = '保留'
    const latest = JSON.stringify(doc)
    await writeFile(path,latest)
    await launch()
    const merged = await readFile(path,'utf8')
    const after = JSON.parse(merged)
    expect(after.future).toBe('保留')
    expect(after.checks).toEqual(doc.checks)
    expect(after.items).toContainEqual(expect.objectContaining({...seed,safeAmount:'生重 20 克',updatedAt:expect.any(Number),
      extra:expect.objectContaining({pending:false})}))
    expect(after.items).toContainEqual(expect.objectContaining({deletedAt:120}))
    expect(after.items).toContainEqual(doc.items.at(-1))
    expect(after.notices[0].enabled).toBe(false)
    expect(after.recipes[0]).toMatchObject({name:'个人改名',note:'自记',pinned:true})
    expect(mealPrefill(after.recipes[0],after.items)).toBe('个人改名\n虚构星豆 12 克')
    expect(after.manuals[0].markdown).toBe(sample.markdown)
    expect(existsSync(pending)).toBe(false)
    await writeFile(file,input)
    const receipt = run(0,'verify',...cfg)
    expect(receipt).toMatchObject({state:'applied',matches:true,ticket,unchangedSinceImport:true,
      counts:{editedKept:1,deletedKept:1}})
    const backup = join(backups,receipt.backup)
    expect(JSON.parse(await readFile(backup,'utf8')).before).toBe(latest)
    expect(run(0,'import',...cfg,'--stage')).toMatchObject({state:'applied',written:false,ticket})
    run(2,'unstage','--ticket',ticket)
    await launch()
    // Simulate termination immediately after committing, before publishing the receipt.
    await rename(join(box,'receipt.dpapi'),join(box,'planned.dpapi'))
    await writeFile(pending,encrypted)
    expect(run(0,'status').state).toBe('finishing')
    run(2,'unstage','--ticket',ticket)
    await launch()
    expect(await readFile(path,'utf8')).toBe(merged)
    expect(await readdir(backups)).toHaveLength(2)
    expect(run(0,'status').ticket).toBe(ticket)
    await writeFile(path,merged + '\n')
    expect(run(0,'verify',...cfg).unchangedSinceImport).toBe(false)
    run(2,'restore','--file',backup,'--apply')
    await writeFile(path,merged)
    run(0,'restore','--file',backup,'--apply')
    expect(await readFile(path,'utf8')).toBe(latest)
  },45_000)

  it('rejects unexpected fields, invalid references, modified ciphertext and cross-profile replay', async () => {
    const {file,path,pending,cfg,run,launch,input} = await isolated()
    for (const bad of [{...sample,command:'echo'}, {...sample,items:[{...sample.items[0],path:'x'}]},
      {...sample,notices:[{key:'x',text:'虚构提醒',itemKeys:['unknown']}]}, {...sample,items:null}]) {
      await writeFile(file,JSON.stringify(bad))
      run(2,'import',...cfg,'--stage')
    }
    await writeFile(file,input)
    run(2,'import',...cfg,'--stage','--apply')
    run(2,'import',...cfg,'--stage','--supplement',file)
    expect(existsSync(pending)).toBe(false)
    run(0,'import',...cfg,'--stage')
    const other = await isolated()
    await mkdir(other.box,{recursive:true})
    await copyFile(pending,other.pending)
    expect(other.run(2,'status').state).toBe('invalid')
    await other.launch()
    expect(existsSync(other.path)).toBe(false)
    const bytes = await readFile(pending)
    bytes[bytes.length-1] = bytes.at(-1)! ^ 1
    // A replacement checksum cannot authenticate a modified frame.
    createHash('sha256').update(bytes.subarray(32)).digest().copy(bytes)
    await writeFile(pending,bytes)
    await launch()
    expect(existsSync(path)).toBe(false)
    expect(await readFile(pending)).toEqual(bytes)
    const invalid = run(2,'status')
    expect(invalid.state).toBe('invalid')
    run(0,'unstage','--ticket',invalid.ticket)
    expect(existsSync(pending)).toBe(false)
  },45_000)

  it('keeps failed imports recoverable and does not overwrite a locked or incompatible database', async () => {
    const {path,backups,diet,pending,cfg,run,launch} = await isolated()
    run(0,'import',...cfg,'--stage')
    expect(existsSync(diet)).toBe(false)
    await mkdir(diet,{recursive:true})
    const version = JSON.stringify({version:99,items:[],recipes:[]})
    await writeFile(path,version)
    await expect(launch()).rejects.toThrow('饮食菜单数据格式无效') // snapshot only
    expect(await readFile(path,'utf8')).toBe(version)
    expect(run(0,'status').state).toBe('retry')
    await writeFile(path,empty)
    await writeFile(path+'.lock','foreign')
    await launch()
    expect(await readFile(path,'utf8')).toBe(empty)
    expect(await readFile(path+'.lock','utf8')).toBe('foreign')
    await rm(path+'.lock')
    await writeFile(backups,'occupied')
    await launch()
    expect(await readFile(path,'utf8')).toBe(empty)
    expect(existsSync(pending)).toBe(true)
    await rm(backups)
    const snapshot = await launch()
    expect(snapshot).toMatchObject({manuals:[{markdown:sample.markdown}],recipes:[{name:'虚构星碗'}]})
    expect(run(0,'status').state).toBe('applied')
    expect(await readdir(backups)).toHaveLength(1)
  },45_000)
})

describe.runIf(process.platform === 'win32')('explicit versioned notice removal', () => {
  it('requires an exact local selection and preserves the legacy active-writer gate', async () => {
    const {run, file, path, cfg, marker, backups} = await isolated()
    run(0,'import',...cfg,'--apply')
    const before = await readFile(path,'utf8')
    const {id,updatedAt} = JSON.parse(before).notices[0]
    const args = ['prune-notices','--file',file]
    for (const bad of [[],{},[id],[{id,updatedAt:String(updatedAt)}],[{id,updatedAt,text:'no'}],
      [{id,updatedAt},{id,updatedAt}],[{id:'*',updatedAt}],[{id,updatedAt:1.2}]]) {
      await writeFile(file,JSON.stringify(bad))
      run(2,...args,'--apply')
    }
    await writeFile(file,JSON.stringify([{id,updatedAt}]))
    run(2,...args,'--stage','--apply')
    run(2,...args,'--source','x')
    await writeFile(marker,JSON.stringify({format:1,pid:process.pid}))
    run(2,...args,'--apply')
    expect(run(0,...args)).toMatchObject({written:false,mode:'preview',counts:{matched:1}})
    expect(await readFile(path,'utf8')).toBe(before)
    await writeFile(marker,JSON.stringify({format:1,pid:null,noticePrune:1}))
    const applied = run(0,...args,'--apply')
    expect(applied.written).toBe(true)
    expect(run(0,...args,'--apply')).toMatchObject({written:false,counts:{matched:0,alreadyDeleted:1}})
    expect(await readdir(backups)).toHaveLength(2)
    const after = await readFile(path,'utf8')
    const original = JSON.parse(before), tomb = JSON.parse(after).notices[0]
    expect(tomb.updatedAt).toBeGreaterThan(updatedAt)
    expect(tomb.deletedAt).toBe(tomb.updatedAt)
    expect(JSON.parse(after)).toEqual({...original,notices:[{...original.notices[0],updatedAt:tomb.updatedAt,deletedAt:tomb.updatedAt}]})
    await writeFile(path,after+'\n')
    run(2,'restore','--file',applied.backup,'--apply')
    await writeFile(path,after)
    run(0,'restore','--file',applied.backup,'--apply')
    expect(await readFile(path,'utf8')).toBe(before)
  },45_000)
  it('isolates encrypted cleanup from imports, checks each live version, recovers, and resists import replay', async () => {
    const {run, file, path, cfg, marker, pending, backups, launch, input, diet} = await isolated()
    run(0,'import',...cfg,'--apply')
    const doc = JSON.parse(await readFile(path,'utf8'))
    const {id, updatedAt} = doc.notices[0]
    const row = {...doc.notices[0], id:'keep'}
    doc.notices.push(row)
    doc.checks.push({noticeId:id,dateKey:'2026-12-12',meal:'',confirmedAt:100})
    doc.noticeOrder = {ids:[id,'keep'],updatedAt:200}
    doc.other = {keep:true}
    await writeFile(path,JSON.stringify(doc))
    const args = ['prune-notices','--file',file]
    await writeFile(marker,JSON.stringify({format:1,pid:process.pid}))
    const imp = run(0,'import',...cfg,'--stage')
    const initial = await readFile(pending)
    const selected = JSON.stringify([{id,updatedAt},{id:'keep',updatedAt},{id:'missing',updatedAt}])
    await writeFile(file,selected)
    expect(run(0,...args,'--preview').counts).toMatchObject({matched:2,missing:1})
    const staged = run(0,...args,'--stage')
    const blob = join(diet,'..','.diet-prune-notices-v1','pending.dpapi')
    expect((await readFile(blob)).includes(Buffer.from(id))).toBe(false)
    expect(run(0,...args,'--stage')).toMatchObject({ticket:staged.ticket,written:false})
    await writeFile(file,JSON.stringify([{id,updatedAt}]))
    run(2,...args,'--stage')
    expect(await readFile(pending)).toEqual(initial)
    expect(run(0,'status').ticket).toBe(imp.ticket)
    run(2,'unstage','--ticket',staged.ticket)
    run(2,'prune-unstage','--ticket',imp.ticket)
    await writeFile(file,selected)
    expect(run(0,'prune-verify','--file',file)).toMatchObject({state:'staged',matches:true})
    row.updatedAt++
    row.text = '虚构并发'
    doc.notices.push({...row,id:'new'})
    const latest = JSON.stringify(doc)
    await writeFile(path,latest)
    await launch()
    const receipt = run(0,'prune-verify','--file',file)
    expect(receipt).toMatchObject({state:'applied',ticket:staged.ticket,matches:true,
      counts:{selected:3,matched:1,changed:1,missing:1,alreadyDeleted:0}})
    expect(JSON.parse(await readFile(join(backups,receipt.backup),'utf8')).before).toBe(latest)
    const after = await readFile(path,'utf8')
    const result = JSON.parse(after)
    expect(result.notices[0].deletedAt).toBeGreaterThan(updatedAt)
    expect(result).toEqual({...doc,notices:[result.notices[0],row,doc.notices[2]]})
    expect(run(0,...args,'--stage')).toMatchObject({state:'applied',written:false})
    await writeFile(file,input)
    const replay = run(0,'import',...cfg,'--apply')
    expect(replay).toMatchObject({written:false,counts:{deletedKept:1}})
    await launch()
    expect(await readFile(path,'utf8')).toBe(after)
    expect(await readdir(backups)).toHaveLength(2)
  },90_000)
})

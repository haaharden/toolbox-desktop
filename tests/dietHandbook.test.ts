import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { PluginHostContext, CloudFiles } from '@toolbox/sdk'
import sample from '../contract/drive/diet.json'
import { DietGuideStore } from '../plugins/todo/src/diet/main'
import ordered from '../contract/drive/diet-order.json'
import { data, decode, details, merge } from '../plugins/todo/src/diet/main/model'
import { confirmed, matches, mealPrefill, orderedNotices, portion, tolerance, warnings } from '../plugins/todo/src/diet/shared'
import { scratch } from './support'

const source = `# 虚构食谱
## 食材清单
### 豆类
| 名称 | 用量 | 用法 |
| --- | --- | --- |
| 星豆、月豆 | 依次对应 生重 25 克、熟重 1 碗 | 二选一 |
| 云片、风片 | 各 3 片 | 搭配 |
## 调料与用量
### 粉
| 名称 | 用量 | 用法 |
| --- | --- | --- |
| 星粉 | 干重 5 克 | 拌入 |
## 食材替换
**替换建议**
- 01 星豆可换月豆
## 一人份食谱
通用说明
### 碗
组内说明
> 熟度提醒
#### 01　星碗
**食材**　星豆 8 克，另配云片、风片各 1 片。
**调味**　星粉 1 撮（可省）。
1. 备料
2. 装碗
#### 02　月碗
**食材**　月豆 10 克。
**调味**　原味。
1. 装碗
## 参考资料
1. [示例](https://example.org/)
`
const notice = { key: 'one', text: '虚构提示', frequency: 'selected', mealTags: ['lunch'],
  triggers: ['recipe', 'record'], itemKeys: ['ingredient:星豆'], recipeNumbers: ['01'] }

const files: CloudFiles = { check() {}, names: () => [], read: vi.fn(), put: vi.fn() }
function host() {
  return { emit: vi.fn(), notify: vi.fn(), dismissNotifications: vi.fn() } as unknown as PluginHostContext
}

describe('isolated diet contract', () => {
  it('round trips via production cloud reconcile, apply, disk reopen and snapshot', async () => {
    const directory = await scratch()
    const store = new DietGuideStore(host(), directory)
    await store.start()
    try {
      const cloud = store.adapter()
      const before = await cloud.snapshot()
      const reconciled = await cloud.reconcile(before, [sample], true, files)
      await cloud.apply(before, reconciled, () => {})
      const reopen = new DietGuideStore(host(), directory).adapter()
      const snapshot = await reopen.snapshot()
      expect(snapshot).toStrictEqual(sample)
      expect(JSON.stringify(snapshot)).toBe(JSON.stringify(sample))
      expect(await reopen.reconcile(snapshot, [sample, sample], false, files)).toEqual(snapshot)
      expect(details(snapshot)[0]!.content).not.toMatch(/虚构手册|示例提醒|confirmedAt|https:/)
    } finally { await store.stop() }
  })
  it('retains additions through legacy saves, tombstone ties, offline replay and newer checks', () => {
    const full = decode(sample), other = decode(sample)
    const n = other.notices[0]!
    n.deletedAt = n.updatedAt
    other.checks[0]!.confirmedAt++
    other.checks.push({ ...other.checks[0]!, meal: 'dinner' })
    const old = decode({ version: 1, items: [{ ...sample.items[0], extra: null, updatedAt: 250, name: '旧端新名' }] })
    const next = merge([old, full, other])
    expect(next).toEqual(merge([other, old, full, next]))
    expect(next.notices[0]!.deletedAt).toEqual(n.updatedAt)
    expect(next.items[0]).toMatchObject({ name: '旧端新名', extra: sample.items[0]!.extra })
    expect(next.checks.map(c => c.confirmedAt)).toEqual([301,301])
    expect(merge([data([], []), next])).toEqual(next)
    expect(() => decode({ ...sample, manuals: {} })).toThrow()
    expect(() => decode({ ...sample, checks: [{...sample.checks[0], dateKey:'2026-02-30'}] })).toThrow()
  })
  it('distinguishes selected, manual and daily checks, ID matches, alternatives and warnings', () => {
    const { items, recipes, notices, checks } = decode(sample)
    const n = notices[0]!, r = recipes[0]!
    expect(matches(n,'recipe','breakfast','r1')).toBe(false)
    expect(matches(n,'recipe','lunch','r1')).toBe(true)
    expect(matches(n,'record','lunch','',['i1'])).toBe(true)
    expect(matches(n,'record','lunch','',['i2'])).toBe(false)
    expect(matches({...n,frequency:'manual'},'recipe','lunch','r1')).toBe(false)
    expect(confirmed(checks,n,'2026-12-18','lunch')).toBe(true)
    expect(confirmed(checks,n,'2026-12-19','lunch')).toBe(false)
    expect(confirmed(checks,n,'2026-12-18','dinner')).toBe(false)
    expect(tolerance(items[0]!)).toBe('待确认')
    expect(mealPrefill(r, items)).toBe('星豆小碗\n星豆 15 克、星粉 1 撮 （可省）')
    expect(warnings(r, items)).toEqual([])
    items[1]!.safety = 'avoid'
    expect(warnings(r, items)).toEqual([])
    expect(warnings(r, items, true)).toMatchObject([{ name: '月豆', substitute: true }])
    expect(warnings(r, [{ ...items[0]!, name: '豆', kind: 'minefield' }])).toEqual([])
  })
  it('orders by an independent register through concurrent ties, legacy rewrites and replay', () => {
    const a = decode(ordered)
    const b = decode({ ...a, noticeOrder: { ids:['n4','n1'], updatedAt:200 } })
    const legacy = decode({ ...a, noticeOrder:undefined, notices:[{ ...a.notices[0], updatedAt:700, text:'旧端改字' }] })
    expect(orderedNotices(a).map(n => n.id)).toEqual(['n3','n1','n4','n5'])
    const next = merge([a,b,legacy])
    expect(merge([legacy,b,a,next])).toEqual(next)
    expect(next.noticeOrder).toEqual(b.noticeOrder)
    expect(orderedNotices(next).map(n => n.id)).toEqual(['n4','n1','n3','n5'])
    expect(next.notices[0]!.text).toBe('旧端改字')
    expect(() => decode({ ...a, noticeOrder: { ids:['n1','n1'], updatedAt:1 } })).toThrow()
    expect(() => decode({ ...a, noticeOrder: { ids:['n1'], updatedAt:'1' } })).toThrow()
    expect(['1','2.5','少许','生重 20 克','2~3片','熟 8g'].map(portion))
      .toEqual(['1克','2.5克','少许','生重 20 克','2~3片','熟 8g'])
  })

  it('retires only per-notice preferences and preserves checks, links and hidden fields on editing', async () => {
    const ctx = host(), directory = await scratch()
    const prefs = join(directory,'diet-local.json')
    await writeFile(prefs, JSON.stringify({enabled:['n1'],sent:['old']}))
    await writeFile(join(directory,'diet-guide.json'),JSON.stringify(sample))
    const store = new DietGuideStore(ctx,directory)
    await store.start()
    try {
      expect(ctx.dismissNotifications).toHaveBeenCalledWith(new Set(['diet:n1']))
      expect(JSON.parse(await readFile(prefs,'utf8'))).toEqual({enabled:[],sent:['old']})
      const n = (await store.get()).notices[0]!
      const updated = await store.notice({ ...n, text:'新文字', enabled:false, itemIds:[] })
      expect(updated).toEqual({...n, text:'新文字', updatedAt:updated.updatedAt})
      await expect(store.notice(n)).rejects.toThrow(/变更/)
      expect((await store.get()).checks).toEqual(sample.checks)
      expect(ctx.notify).not.toHaveBeenCalled()
    } finally { await store.stop() }
  })

  it('writes production changes, restores pending undo across restart and replays old snapshots', async () => {
    const dir = await scratch(), ctx = host()
    let store = new DietGuideStore(ctx, dir)
    vi.useFakeTimers({ toFake:['Date'] })
    const now = Date.now()
    try {
      await store.start()
      const item = await store.saveItem({kind:'ingredient',name:'虚构日豆',safeAmount:'12'})
      await store.saveItem({kind:'seasoning',name:'虚构日粉',safeAmount:'少许'})
      const a = await store.notice({text:'虚构甲'})
      const b = await store.notice({text:'虚构乙'})
      const c = await store.notice({text:'虚构丙'})
      expect(a).toMatchObject({ category:'注意事项',enabled:true,triggers:['record'],frequency:'meal',itemIds:[],recipeIds:[] })
      const before = decode(await store.adapter().snapshot())
      await store.saveItem({id:item.id,updatedAt:item.updatedAt,name:item.name,safeAmount:'生重 17 至 19 克'})
      const previous = (await store.get()).notices.map(n => n.id)
      await store.reorder({previous,ids:[c.id,b.id,a.id]})
      await store.remove({...a,collection:'notices'})
      await store.remove({...b,collection:'notices'})
      expect((await store.get()).notices).toEqual([c])
      expect(decode(await store.adapter().snapshot()).notices.every(row => row.deletedAt === null)).toBe(true)
      await store.stop()
      vi.setSystemTime(now + 2000)
      store = new DietGuideStore(ctx,dir)
      await store.start()
      const pending = (await store.get()).undo
      expect(pending).toHaveLength(2)
      await store.remove(pending.find(r => r.id === b.id),true)
      await store.stop()
      vi.setSystemTime(now + 6000)
      store = new DietGuideStore(ctx,dir)
      await store.start()
      expect((await store.get()).notices).toEqual([c,b])
      const cloud = store.adapter()
      const snapshot = decode(await cloud.snapshot())
      expect(snapshot.notices.find(n => n.id === a.id)?.deletedAt).toBeTruthy()
      expect(await cloud.reconcile(snapshot,[before,before],false,files)).toEqual(snapshot)
      expect(details(snapshot)[0]!.content).not.toMatch(/虚构甲|虚构乙|虚构丙|noticeOrder/)
      const exchange = process.env.TOOLBOX_DIET_EXCHANGE
      if (exchange) {
        for (const [name,value] of [['desktop-before',before],['desktop-export',snapshot]] as const)
          if (!existsSync(join(exchange,name + '.json'))) await writeFile(join(exchange,name + '.json'),JSON.stringify(value,null,2) + '\n')
        const path = join(exchange,'mobile-export.json')
        if (existsSync(path)) {
          const mobile = JSON.parse(await readFile(path,'utf8'))
          const result = await cloud.reconcile(data([],[]),[mobile],true,files)
          expect(result).toStrictEqual(mobile)
          await cloud.apply(snapshot, result, () => {})
          const reopened = new DietGuideStore(ctx,dir)
          expect(await reopened.adapter().snapshot()).toStrictEqual(mobile)
          expect((await reopened.get()).notices.map(n => n.id)).toEqual(orderedNotices(mobile).map(n => n.id))
          const older = join(exchange,'mobile-before.json')
          const old = existsSync(older) ? JSON.parse(await readFile(older,'utf8')) : { ...mobile,noticeOrder:undefined }
          expect(await cloud.reconcile(mobile,[old,old,mobile],false,files)).toEqual(mobile)
          if (existsSync(older)) {
            expect(decode(old).items.find(i => i.id === 'm_food')?.safeAmount).toBe('12克')
            expect(decode(mobile).items.find(i => i.id === 'm_food')?.safeAmount).toBe('12.5克')
            expect(decode(mobile).items.find(i => i.id === 'm_season')?.safeAmount).toBe('少许')
            expect(orderedNotices(mobile).map(n => n.id)).toEqual(['m_note','n1'])
            expect(decode(mobile).notices.find(n => n.id === 'm_removed')?.deletedAt).toBeTruthy()
            expect(await cloud.reconcile(old,[mobile],false,files)).toEqual(mobile)
            expect(decode(mobile).checks).toEqual(decode(old).checks)
            expect(decode(mobile).manuals).toEqual(decode(old).manuals)
          }
          const merged = await cloud.reconcile(snapshot,[mobile],false,files)
          expect(merged).toEqual(await cloud.reconcile(mobile,[snapshot,mobile],false,files))
          console.log('Android production snapshot verified', mobile.items.map((i: {safeAmount:string}) => i.safeAmount),
            orderedNotices(mobile).map(n => n.text),mobile.notices.length,existsSync(older))
        }
      }
    } finally { await store.stop(); vi.useRealTimers() }
  })

  it('does not tombstone an item edited remotely during the undo window', async () => {
    const dir = await scratch(), ctx = host(), store = new DietGuideStore(ctx,dir)
    await store.start()
    const cloud = store.adapter()
    try {
      const item = await store.saveItem({name:'虚构',kind:'ingredient',safeAmount:'1片'})
      await store.remove({...item,collection:'items'})
      const doc = decode(await cloud.snapshot())
      const remote = { ...item,safeAmount:'2片',updatedAt:item.updatedAt+1 }
      await cloud.apply(doc,await cloud.reconcile(doc,[{version:1,items:[remote]}],false,files),()=>{})
      expect((await store.get()).undo).toEqual([])
      expect((await store.get()).items[0]?.safeAmount).toBe('2片')
    } finally { await store.stop() }
  })
})

async function cliFixture() {
  const directory = await scratch()
  const file = join(directory, 'synthetic.md'), supplement = join(directory, 'extra.json')
  const target = join(directory, 'diet', 'diet-guide.json')
  await writeFile(file, source)
  await writeFile(supplement, JSON.stringify({ notices: [notice] }))
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, ['tools/toolbox-ctl.mjs','diet', ...args],
    { env:{ ...process.env, TOOLBOX_DATA_DIR:directory }, windowsHide: true, encoding:'utf8', stdio:'pipe' }))
  const load = () => readFile(target,'utf8')
  const ingest = (...args: string[]) => run('import','--source','test','--file',file,'--supplement',supplement,...args)
  return { file, target, supplement, load, run, ingest }
}
describe('diet private offline CLI', () => {
  it('previews, imports, replays, updates with personal overrides and restores byte for byte', async () => {
    const { file, target, load, run, ingest } = await cliFixture()
    expect(ingest('--preview').counts.inserted).toBe(9)
    expect(existsSync(target)).toBe(false)
    const first = ingest('--apply')
    expect(first.written).toBe(true)
    expect(await readFile(file,'utf8')).toBe(source)
    const original = await load()
    const doc = decode(JSON.parse(original))
    expect(doc.manuals[0]?.markdown).toBe(source)
    const r = doc.recipes.find(x => x.extra?.number === '01')!
    expect(r.extra).toMatchObject({ intro:'通用说明', tip:'> 熟度提醒', groupNote:'组内说明' })
    expect(r.extra!.parts.map(p => [p.name,p.amount,p.optional,p.substitute])).toEqual([
      ['星豆','8 克',false,false],['云片','1 片',false,false],['风片','1 片',false,false],
      ['星粉','1 撮',true,false],['月豆','',false,true],
    ])
    expect(doc.items.find(i => i.name === '月豆')!.safeAmount).toBe('熟重 1 碗')
    expect(doc.notices[0]!.recipeIds).toEqual([r.id])
    expect(ingest('--apply').written).toBe(false)
    expect(await load()).toBe(original)
    r.name = '手动改名'; r.pinned = true; r.note = '私有'
    doc.items[0]!.safety = 'avoid'
    doc.items[1]!.deletedAt = 100
    doc.items.push({...doc.items[0]!, kind:'minefield', id:'mine'})
    doc.notices[0]!.enabled = false
    doc.checks.push({...decode(sample).checks[0]!, noticeId:doc.notices[0]!.id})
    const personal = JSON.stringify(doc)
    await writeFile(target,personal)
    await writeFile(file,source.replace('星碗','星星碗').replace('8 克','9 克'))
    const change = ingest('--apply')
    const result = decode(JSON.parse(await load()))
    expect(result.recipes.find(x => x.id === r.id)).toMatchObject({ name:r.name, pinned:true,note:'私有',ingredients:['星豆 9 克，另配云片、风片各 1 片。'] })
    expect(result.items.find(x => x.id === 'mine')).toBeTruthy()
    expect(result.items[0]!.safety).toBe('avoid')
    expect(result.items[1]!.deletedAt).toBe(100)
    expect(result.notices[0]!.enabled).toBe(false)
    expect(result.checks).toEqual(doc.checks)
    expect(() => run('restore','--file',first.backup,'--apply')).toThrow()
    run('restore','--file',change.backup,'--apply')
    expect(await load()).toBe(personal)
  })
  it('checks bracketed reference numbers, slash units, reports, exact overrides and standalone supplements', async () => {
    const { file,target,supplement,load,run,ingest } = await cliFixture()
    const draft = source.replace('生重 25 克、熟重 1 碗','25 g / 50 ml')
      .replace('01 星豆可换月豆','星豆可换月豆（01）').replace('星豆 8 克','豆 8 克')
    await writeFile(file,draft)
    const report = join(file,'..','preview.json')
    expect(() => ingest('--preview','--report',report)).toThrow()
    const preview = JSON.parse(await readFile(report,'utf8'))
    expect(preview.issues).toHaveLength(1)
    expect(preview.issues[0].original).toContain('豆 8 克')
    expect(preview.items[1].amount).toBe('50 ml')
    expect(existsSync(target)).toBe(false)
    await writeFile(supplement,JSON.stringify({recipes:{'01':{parts:[
      {name:'豆',itemKey:'ingredient:星豆',amount:'8 克',kind:'ingredient'},
      {name:'月豆',kind:'ingredient',amount:'8 克',substitute:true},
      {name:'云片',kind:'ingredient',amount:'1 片'},
      {name:'风片',kind:'ingredient',amount:'1 片'},
      {name:'星粉',kind:'seasoning',amount:'1 撮',optional:true},
    ]}}}))
    ingest('--apply')
    const doc = decode(JSON.parse(await load()))
    expect(doc.recipes.find(r => r.extra!.number === '01')!.extra!.parts[0]!.itemId)
      .toBe(doc.items.find(i => i.name === '星豆')!.id)
    await writeFile(supplement, JSON.stringify({notices:[notice]}))
    const standalone = run('import','--file',supplement,'--source','test','--apply')
    expect(standalone.counts.inserted).toBe(1)
    expect(JSON.stringify(standalone)).not.toContain('虚构提示')
    expect(decode(JSON.parse(await load())).notices[0]?.itemIds).toEqual([doc.items.find(i => i.name === '星豆')!.id])
    expect(await readFile(file,'utf8')).toBe(draft)
  })
  it('supports a private line-anchored substitution override and refuses stale mappings', async () => {
    const { file,supplement,load,ingest } = await cliFixture()
    const match = '说明文字，需手动选择目标。'
    await writeFile(file,source.replace('- 01 星豆可换月豆',match))
    await writeFile(supplement, JSON.stringify({rules:{15:{match,numbers:['01','02'],parts:[]}}}))
    ingest('--apply')
    const before = await load()
    expect(decode(JSON.parse(before)).recipes.every(r => r.extra?.replacement.includes(match))).toBe(true)
    await writeFile(file,source)
    expect(() => ingest('--apply')).toThrow()
    expect(await load()).toBe(before)
  })
  it('keeps the legacy list and additive commands compatible without rewriting the new arrays', async () => {
    const { ingest,run,load } = await cliFixture()
    ingest('--apply')
    const original = decode(JSON.parse(await load()))
    run('add-minefield','--name','示例避开')
    run('add-item','--name','示例项')
    run('add-recipe','--name','示例菜')
    const list = run('list')
    expect(list.minefields).toHaveLength(1)
    expect(list.recipes).toHaveLength(3)
    const next = decode(JSON.parse(await load()))
    expect(next.notices).toEqual(original.notices)
    expect(next.manuals).toEqual(original.manuals)
    expect(next.items.find(i => i.id === original.items[0]!.id)?.extra).toEqual(original.items[0]!.extra)
    expect(ingest('--apply').written).toBe(false)
  })
  it('fails closed on ambiguous quantities, aliases, malformed input, stale links and running readers', async () => {
    const { file,target,supplement,load,ingest } = await cliFixture()
    ingest('--apply')
    const previous = await load()
    for (const content of [source.replace('、熟重 1 碗',''),source.replace('星豆 8 克','豆 8 克'),
      source.replace('01 星豆','99 星豆'),source.replace('组内说明','## 意外标题')]) {
      await writeFile(file, content)
      expect(() => ingest('--apply')).toThrow()
      expect(await load()).toBe(previous)
    }
    await writeFile(file,source)
    await writeFile(supplement, JSON.stringify({ notices:[{ ...notice, itemKeys:['bad'] }] }))
    expect(() => ingest('--apply')).toThrow()
    await writeFile(supplement, '{}')
    await writeFile(join(target,'..','diet-reader.json'),JSON.stringify({format:1,pid:123}))
    expect(() => ingest('--apply')).toThrow()
    expect(await load()).toBe(previous)
  })
})

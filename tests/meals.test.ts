import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { CloudFiles, PluginHostContext } from '@toolbox/sdk'
import { MealReminders } from '../plugins/todo/src/meals/main/reminders'
import { pendingPhoto } from '../plugins/todo/src/meals/shared'
import { MealStore } from '../plugins/todo/src/meals/main'
import { decode, details, merge } from '../plugins/todo/src/meals/main/model'
import type { Meal, MealData } from '../plugins/todo/src/meals/shared'

const roots: string[] = []
const stores: MealStore[] = []
afterEach(async () => {
  await Promise.all(stores.splice(0).map(store => store.stop()))
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

const capture = { capturedAt: 1797012000000, mealType: 'dinner', note: '晚餐', jpeg: Buffer.from([255,216,1,255,217]).toString('base64') }
const image = Buffer.from(capture.jpeg, 'base64')
const hash = createHash('sha256').update(image).digest('hex')
const phone = {
  version: 1,
  records: [{ id: 'mealone', dateKey: '2026-12-11', mealType: 'dinner', capturedAt: capture.capturedAt,
    fileStem: 'dinner-1800-mealone', hash, note: '晚餐', analysis: {
      version: 1, mealId: 'mealone', dateKey: '2026-12-11', mealType: 'dinner', analyzedAt: capture.capturedAt + 1,
      summary: '一碗面', foods: ['青菜', '面条'], riskLevel: 'unknown', siboNotes: '', detailMarkdown: '记录',
      confirmed: true, inputVersion: 'phone',
    }, updatedAt: capture.capturedAt, deletedAt: null, zone: 'Asia/Shanghai' }],
} satisfies MealData

async function device() {
  const root = await mkdtemp(join(tmpdir(), 'toolbox-meals-'))
  roots.push(root)
  const dataDir = join(root, 'meals')
  const edited = vi.fn(), emit = vi.fn()
  const bag = new Map<string, string>()
  const secrets = {
    get: vi.fn(async (k: string) => bag.get(k)),
    set: async (k: string, v: string) => { bag.set(k, v) },
    delete: async (k: string) => { bag.delete(k) },
  }
  const ctx = { dataDir, emit, secrets, cloud: { active: () => true, edited } } as unknown as PluginHostContext
  const store = new MealStore(ctx, dataDir)
  stores.push(store)
  await store.start()
  const adapter = store.adapter()
  return { dataDir, ctx, edited, emit, store, adapter, secrets,
    list: () => store.list(),
    sync: async (heads: unknown[], files: CloudFiles, first = false, restore?: unknown) => {
      const before = await adapter.snapshot()
      const result = await adapter.reconcile(before, heads, first, files, restore)
      return await adapter.apply(before, result, files.check) as MealData
    } }
}
function drive() {
  const entries = new Map<string, Uint8Array>()
  const put = vi.fn(async (k: string, bytes: Uint8Array) => { entries.set(k, bytes) })
  const read = vi.fn(async (k: string) => {
    const bytes = entries.get(k)
    if (!bytes) throw Error('missing')
    return bytes
  })
  return { entries, read, put, names: () => [...entries.keys()], check: vi.fn(), preserve: vi.fn() }
}

it('accepts Android records, keeps the analysis and exports an identical daily detail', async () => {
  const a = await device(), cloud = drive()
  cloud.entries.set('b-' + hash, image)
  expect(await a.sync([phone], cloud, true)).toEqual(phone)
  expect(a.edited).not.toHaveBeenCalled()
  expect(cloud.preserve).toHaveBeenCalledOnce()
  expect(await a.store.photo(hash)).toBe(capture.jpeg)
  expect(details(phone)).toEqual([{ path: ['饮食', '2026-12'], key: 'meal.2026-12-11', title: '2026-12-11.txt',
    content: '按餐次 ID 读取，未记录不等于未进餐。旧资料可能缺少时区。\n' + JSON.stringify(phone.records[0]) }])
  expect(await a.sync([phone], cloud)).toEqual(phone)
  expect(cloud.read).toHaveBeenCalledOnce()
  expect(cloud.put).not.toHaveBeenCalled()
  await a.store.save({ ...phone.records[0], note: '配青菜' })
  expect((await a.list())[0]?.analysis).toEqual(phone.records[0]!.analysis)
  await a.store.save({ ...(await a.list())[0], jpeg: Buffer.from([255,216,2,255,217]).toString('base64') })
  expect((await a.list())[0]?.analysis).toBeNull()
  expect(a.edited).toHaveBeenCalledTimes(2)
})

it('persists offline edits, deduplicates JPEGs, propagates deletes and restores a backup', async () => {
  const a = await device(), b = await device(), cloud = drive()
  await Promise.all([a.store.save(capture), a.store.save({ ...capture, note: '第二份' })])
  const saved = await a.sync([], cloud, true)
  expect(saved.records).toHaveLength(2)
  expect(cloud.put).toHaveBeenCalledOnce()
  const original = saved.records[0]!
  expect(original.id).toMatch(/^[a-f0-9]{32}$/)
  expect(original.fileStem).toMatch(/^dinner-\d{4}-[a-f0-9]{32}$/)
  expect(await b.sync([saved], cloud, true)).toEqual(saved)
  expect(await b.store.photo(hash)).toBe(capture.jpeg)
  await b.store.save({ ...original, note: '新备注', mealType: 'lunch' })
  await expect(b.store.delete(original)).rejects.toThrow('已更改')
  const edited = await b.sync([saved], cloud)
  const current = edited.records[0]!
  expect(current.note).toBe('新备注')
  expect(current.mealType).toBe('lunch')
  await b.store.delete(current)
  const deleted = await b.sync([edited], cloud)
  expect(deleted.records[0]?.deletedAt).toEqual(deleted.records[0]?.updatedAt)
  expect(deleted.records[0]?.hash).toBeNull()
  await a.sync([edited, deleted], cloud)
  expect(await a.list()).toHaveLength(1)
  expect((await new MealStore(a.ctx, a.dataDir).adapter().snapshot())).toEqual(deleted)
  expect(await a.sync([deleted], cloud, false, saved)).toEqual(saved)
  expect(cloud.put).toHaveBeenCalledOnce()
})

it('agrees with Android for tied clocks, including confirmed analysis, note changes and deletion', () => {
  const alt = (changes: Partial<Meal>) => decode({ version: 1, records: [{ ...phone.records[0], ...changes }] })
  const newerAnalysis = alt({ analysis: { ...phone.records[0]!.analysis, confirmed: false, analyzedAt: Date.now() + 100 } })
  expect(merge([newerAnalysis, phone])).toEqual(phone)
  const changed = alt({ note: '调整', updatedAt: capture.capturedAt + 5, analysis: null })
  expect(merge([changed, phone])).toEqual(changed)
  const deleted = alt({ deletedAt: capture.capturedAt, hash: null })
  expect(merge([deleted, phone])).toEqual(deleted)
  const quote = alt({ note: '"' }), newline = alt({ note: '\n' })
  expect(merge([quote, newline])).toEqual(quote)
  expect(merge([newline, quote])).toEqual(quote)
})

it('rejects invalid images and paths, repairs corrupt files and refuses stale or cancelled commits', async () => {
  const a = await device(), cloud = drive()
  await expect(a.store.photo('../other')).rejects.toThrow()
  await expect(a.store.save({ ...capture, jpeg: 'eA==' })).rejects.toThrow()
  await expect(a.sync([phone], cloud)).rejects.toThrow('missing')
  cloud.entries.set('b-' + hash, Buffer.from([255, 216, 255, 217]))
  await expect(a.sync([phone], cloud)).rejects.toThrow('校验失败')
  expect(await a.list()).toEqual([])
  cloud.entries.set('b-' + hash, image)
  await a.sync([phone], cloud)
  await writeFile(join(a.dataDir, hash + '.jpg'), 'broken')
  await a.sync([phone], cloud)
  expect(await a.store.photo(hash)).toBe(capture.jpeg)
  await expect(a.adapter.apply(phone, { version: 1, records: [] }, () => { throw Error('cancel') })).rejects.toThrow('cancel')
  await a.store.save({ ...phone.records[0], note: '本机更改' })
  await expect(a.adapter.apply(phone, phone, cloud.check)).rejects.toThrow('已更改')
  expect((await a.list())[0]?.note).toBe('本机更改')
  expect(() => decode({ version: 1, records: [{ ...phone.records[0], hash: '../file' }] })).toThrow()
})

it('checks the remote photo when restoring from a valid archive with an empty cache', async () => {
  const a = await device(), cloud = drive()
  const key = 'b-' + hash
  cloud.entries.set(key, Buffer.from([255, 216, 2, 255, 217]))
  const files = { ...cloud, recover: async () => image }
  await expect(a.sync([], files, false, phone)).rejects.toThrow('云端餐照校验失败')
  expect(await a.list()).toEqual([])
  expect(cloud.put).not.toHaveBeenCalled()
  cloud.entries.set(key, image)
  expect(await a.sync([], files, false, phone)).toEqual(phone)
  expect(await a.store.photo(hash)).toBe(capture.jpeg)
})

it('refuses to publish invalid UTF-8 in a local note', async () => {
  const a = await device(), cloud = drive()
  const bytes = Buffer.from(JSON.stringify(phone))
  bytes[bytes.indexOf('晚餐')] = 0xff
  await writeFile(join(a.dataDir, 'meals.json'), bytes)
  await expect(a.sync([], cloud, true)).rejects.toThrow()
  expect(cloud.put).not.toHaveBeenCalled()
})

it('queues synced meals for Dot without reading a legacy webhook and syncs a guarded analysis back', async () => {
  const a = await device(), b = await device(), cloud = drive()
  await a.secrets.set('mealWebhookUrl', 'https://hooks.example.test/legacy')
  cloud.entries.set('b-' + hash, image)
  const pending: MealData = { version: 1, records: [{ ...phone.records[0]!, id: 'pending1', analysis: null }] }
  await a.sync([pending], cloud, true)
  await a.sync([pending], cloud)
  const env = { ...process.env, TOOLBOX_DATA_DIR: join(a.dataDir, '..') }
  const run = (args: string[], input?: object) => spawnSync(process.execPath, ['tools/toolbox-ctl.mjs', ...args],
    { windowsHide: true, encoding: 'utf8', env, input: JSON.stringify(input) })
  const counts = () => JSON.parse(run(['precheck-all', '--dot']).stdout)
  const job = () => JSON.parse(run(['meals', 'pending']).stdout)[0]
  const submit = (inputHash: string, summary = '合成测试餐照') => run(['meals', 'save', 'pending1'],
    { inputHash, summary, riskLevel: 'low', foods: ['青菜'] })
  expect(counts()).toEqual({ pendingMeals: 1, pendingCommands: 0, pendingFocus: 0 })
  const first = job()
  expect(first).toMatchObject({ id: 'pending1', photoPath: join(a.dataDir, hash + '.jpg') })
  await a.store.save({ ...(await a.list())[0], note: '改了备注' })
  expect(submit(first.inputHash).status).not.toBe(0)
  const current = job()
  expect(current.inputHash).not.toBe(first.inputHash)
  const settingsPath = join(env.TOOLBOX_DATA_DIR, 'settings.json')
  await writeFile(settingsPath, JSON.stringify({ dotEnabled: false }))
  expect(counts().pendingMeals).toBe(0)
  expect(run(['meals', 'pending']).status).not.toBe(0)
  expect(submit(current.inputHash).status).not.toBe(0)
  expect(run(['meals', 'list']).status).toBe(0)
  await writeFile(settingsPath, '{}')
  a.edited.mockClear()
  a.emit.mockClear()
  expect(JSON.parse(submit(current.inputHash).stdout)).toMatchObject({ ok: true, duplicate: false })
  const saved = (await a.list())[0]!
  await vi.waitFor(() => expect(a.emit).toHaveBeenCalledWith('mealsChanged', null), { timeout: 3000 })
  expect(a.edited).toHaveBeenCalledOnce()
  expect(saved.analysis).toMatchObject({ summary: '合成测试餐照', foods: ['青菜'], confirmed: false })
  expect(JSON.parse(submit(current.inputHash).stdout)).toMatchObject({ ok: true, duplicate: true })
  expect(submit(current.inputHash, '迟到的另一个结果').status).not.toBe(0)
  expect((await a.list())[0]).toEqual(saved)
  expect(counts().pendingMeals).toBe(0)
  const snapshot = await a.sync([pending], cloud)
  await b.sync([snapshot], cloud, true)
  expect((await b.list())[0]).toEqual(saved)
  expect(a.secrets.get).not.toHaveBeenCalled()
  expect(await a.secrets.get('mealWebhookUrl')).toBe('https://hooks.example.test/legacy')
}, 30_000)

it('deduplicates a confirmed text card, keeps it out of photo analysis and resumes on a real attachment', async () => {
  const a = await device(), cloud = drive()
  const card = { ...capture, card:true, requestId:'f'.repeat(32) }
  await Promise.all([a.store.save(card),a.store.save(card)])
  const records = await a.list()
  expect(records).toHaveLength(1)
  expect(records[0]?.fileStem).toMatch(/^card-/)
  await a.sync([],cloud,true)
  expect(cloud.put).toHaveBeenCalledOnce()
  const checkQueue = (pending: boolean) => {
    const env = { ...process.env, TOOLBOX_MEALS_DIR:a.dataDir, TOOLBOX_DATA_DIR:join(a.dataDir, '..') }
    const run = (...args:string[]) => spawnSync(process.execPath, args, {windowsHide:true, encoding:'utf8', env})
    for (const commands of [['tools/toolbox-ctl.mjs','meals','pending'],['tools/meal-bot.mjs','pending','--include-unknown']]) {
      const result = run(...commands)
      expect(result.status).toBe(0)
      expect(JSON.parse(result.stdout).map((m:Meal) => m.id)).toEqual(pending ? [card.requestId] : [])
    }
    expect(run('tools/toolbox-ctl.mjs','precheck-all').status).toEqual(pending ? 0 : 1)
    expect(JSON.parse(run('tools/toolbox-ctl.mjs','summary').stdout).meals.pendingCount).toBe(pending ? 1 : 0)
  }
  checkQueue(false)
  const jpeg = Buffer.from([255,216,2,255,217]).toString('base64')
  await a.store.save({ ...records[0],jpeg })
  expect((await a.list())[0]!.fileStem).not.toMatch(/^card-/)
  checkQueue(true)
  await a.store.stop()
})

const exchange = process.env.TOOLBOX_DIET_EXCHANGE
if (exchange) it('round trips production Android card, attached photo and stale replay through both pending queues', async () => {
  const a = await device(), cloud = drive()
  const env = { ...process.env, TOOLBOX_DATA_DIR:join(a.dataDir,'..'), TOOLBOX_MEALS_DIR:a.dataDir }
  const run = (...args:string[]) => spawnSync(process.execPath,args,{windowsHide:true,encoding:'utf8',env})
  function queues(photo?: Meal) {
    for (const args of [['tools/toolbox-ctl.mjs','meals','pending'],['tools/meal-bot.mjs','pending','--include-unknown']]) {
      const result = run(...args)
      expect(result.status).toBe(0)
      const rows = JSON.parse(result.stdout)
      if (photo) {
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({id:photo.id,photoPath:join(a.dataDir,photo.hash + '.jpg')})
      } else expect(rows).toEqual([])
    }
    expect(run('tools/toolbox-ctl.mjs','precheck-all').status).toBe(photo ? 0 : 1)
  }
  async function receive(kind: string) {
    const name = join(exchange!, 'mobile-' + kind)
    const bytes = await readFile(name + '.jpg')
    const document = decode(JSON.parse(await readFile(name + '.json','utf8')))
    const digest = createHash('sha256').update(bytes).digest('hex')
    expect(document.records).toHaveLength(1)
    expect(document.records[0]!.hash).toBe(digest)
    cloud.entries.set('b-' + digest,bytes)
    return document
  }
  try {
    const card = await receive('card')
    expect(card.records[0]!.fileStem).toMatch(/^card-/)
    expect(await a.sync([card],cloud,true)).toEqual(card)
    queues()
    const photo = await receive('photo')
    const actual = photo.records[0]!
    expect(actual.id).toEqual(card.records[0]!.id)
    expect(actual.fileStem).not.toMatch(/^card-/)
    expect(actual.hash).not.toEqual(card.records[0]!.hash)
    expect(await a.sync([photo],cloud)).toEqual(photo)
    queues(actual)
    expect(await a.sync([card],cloud)).toEqual(photo)
    expect(await a.list()).toEqual([actual])
    expect(Buffer.from(await a.store.photo(actual.hash),'base64')).toEqual(await readFile(join(exchange,'mobile-photo.jpg')))
    queues(actual)
    console.log('Android card → photo → stale card: 1 meal, 2 hashes verified, pending 0 → 1 → 1 in both CLIs')
  } finally { await a.store.stop() }
}, 30_000)

it('offers only the current three meals, ignores deleted or card rows, and requires an explicit choice', async () => {
  const a = await device()
  vi.useFakeTimers({toFake:['Date']})
  try {
    const at = (hour:number) => new Date(2026,11,11,hour)
    vi.setSystemTime(at(12))
    for (const [hour,kind] of [[4,null],[5,'breakfast'],[10,'breakfast'],[11,'lunch'],[15,'lunch'],
      [16,'dinner'],[20,'dinner'],[21,null],[23,null]] as const)
      expect(pendingPhoto([], '', at(hour))?.meal ?? null).toBe(kind)
    const token = '2026-12-11:lunch'
    const base = {...capture,capturedAt:at(12).getTime(),mealType:'lunch',card:true}
    await a.store.save(base)
    await a.store.save({...base,note:'另一条'})
    const rows = await a.list()
    expect(pendingPhoto(rows,'',at(12))?.cards).toHaveLength(2)
    expect(pendingPhoto(rows,token,at(12))).toBeNull()
    const jpeg = Buffer.from([255,216,3,255,217]).toString('base64')
    const edit = { ...base,card:false,jpeg,photoKey:token }
    a.store.canAttach = () => true
    await expect(a.store.save(edit)).rejects.toThrow(/状态已变化/)
    const selected = { ...rows[1],jpeg,photoKey:token }
    a.store.canAttach = () => false
    await expect(a.store.save(selected)).rejects.toThrow(/状态已变化/)
    a.store.canAttach = () => true
    vi.setSystemTime(at(16))
    await expect(a.store.save(selected)).rejects.toThrow(/状态已变化/)
    vi.setSystemTime(at(13))
    await a.store.save(selected)
    const after = await a.list()
    expect(after).toHaveLength(2)
    expect(pendingPhoto(after,'',at(13))).toBeNull()
    expect(after.find(m => m.id === selected.id)).toMatchObject({note:selected.note,capturedAt:selected.capturedAt})
    expect(pendingPhoto(after.map(m => ({...m,deletedAt:2})),'',at(13))?.cards).toHaveLength(0)
    expect(pendingPhoto(after,token,new Date(2026,11,12,13))?.cards).toHaveLength(0)
    await expect(a.store.save({...rows[0],jpeg,photoKey:token})).rejects.toThrow(/状态已变化/)
  } finally { vi.useRealTimers(); await a.store.stop() }
})

it('keeps notification opt-in and skip local, de-duplicates, rechecks late clicks, sync, work mode and restart', async () => {
  const a = await device(), b = await device(), cloud = drive()
  const at = (day:number,hour:number) => new Date(2026,11,day,hour)
  let now = at(11,8), work = false
  const notify = vi.fn<PluginHostContext['notify']>(), dismiss = vi.fn(), focus = vi.fn()
  const pickImage = vi.fn(async () => ({ type:'image/jpeg',bytes: new Uint8Array([1,2,3]) }))
  const ctx = {...a.ctx, notify, dismissNotifications:dismiss, window:{focusPlugin:focus, pickImage}} as unknown as PluginHostContext
  const file = join(a.dataDir,'photo-local.json')
  const make = () => new MealReminders(ctx,file,a.list,()=>work,()=>now)
  let alerts = make()
  try {
    await alerts.start()
    expect(notify).not.toHaveBeenCalled()
    await alerts.set(true)
    alerts.refresh()
    await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce())
    expect(focus).not.toHaveBeenCalled()
    expect(notify.mock.calls[0]![0].body).toBe('该记录这一餐了，点击选择餐照。')
    await alerts.skip('2026-12-11:breakfast')
    notify.mock.calls[0]![0].onClick!()
    expect(dismiss).toHaveBeenCalledWith(new Set(['meals:photo:2026-12-11:breakfast']))
    await alerts.stop()
    expect(focus).not.toHaveBeenCalled()
    alerts = make()
    await alerts.start()
    expect((await alerts.current())?.due).toBeNull()
    now = at(11,12)
    work = true
    alerts.refresh()
    expect(await alerts.current()).toBeNull()
    work = false
    alerts.refresh()
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(2))
    expect(focus).not.toHaveBeenCalled()
    const before = dismiss.mock.calls.length
    a.store.onChange = () => alerts.refresh()
    await b.store.save({...capture,capturedAt:now.getTime(),mealType:'lunch'})
    const remote = await b.sync([],cloud)
    await a.sync([remote],cloud)
    await vi.waitFor(() => expect(dismiss.mock.calls.length).toBeGreaterThan(before))
    notify.mock.calls[1]![0].onClick!()
    expect((await alerts.current())?.due).toBeNull()
    now = at(11,18)
    alerts.refresh()
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(3))
    now = at(12,8)
    notify.mock.calls[2]![0].onClick!()
    alerts.refresh()
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(4))
    expect(focus).not.toHaveBeenCalled()
    notify.mock.calls[3]![0].onClick!()
    await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce())
    const pick = (key:string, notes = false) => alerts.pickPhoto(key, async () => notes)
    expect(await pick('2026-12-11:dinner')).toBeNull()
    const key = '2026-12-12:breakfast'
    expect(await pick(key)).toMatchObject({type:'image/jpeg'})
    expect(await pick(key)).toBeNull()
    expect(pickImage).toHaveBeenCalledOnce()
    now = at(12,12)
    alerts.refresh()
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(5))
    notify.mock.calls[4]![0].onClick!()
    await vi.waitFor(() => expect(focus).toHaveBeenCalledTimes(2))
    expect(await pick('2026-12-12:lunch',true)).toBeNull()
    expect(pickImage).toHaveBeenCalledOnce()
    await alerts.stop()
    alerts = make()
    await alerts.start()
    await alerts.set(false)
    expect(notify).toHaveBeenCalledTimes(5)
    expect(JSON.stringify(await a.adapter.snapshot())).not.toMatch(/skipped|sent|enabled/)
  } finally { await alerts.stop(); await a.store.stop(); await b.store.stop() }
})

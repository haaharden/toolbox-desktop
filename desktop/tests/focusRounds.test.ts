import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { it, expect, vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import mobile from './fixtures/focus/mobile-fixture.json'
import desktop from './fixtures/focus/desktop-fixture.json'
import countUp from './fixtures/focus/desktop-unlimited.json'
import stopped from './fixtures/focus/mobile-unlimited.json'
import drive from '../contract/drive/focus.json'
import { scratch } from './support'
import { focusDocument, settingsDecoder, documents } from '../plugins/todo/src/model'
import { focusDays, phoneStatus, running } from '../plugins/todo/src/contracts/focus'
import { merge } from '../plugins/todo/src/main/merge'
import { TodoService } from '../plugins/todo/src/main/service'
import { accountFocus, closeExpired, focusScope, roundCommand } from '../plugins/todo/src/main/focusRounds'

const time = 1797469501000
const minute = 60_000
function fixture() {
  const docs = { focus: focusDocument({}), todos: documents.todos({}), rewards: documents.rewards({ pointsRules: { autoSince: 1 } }),
    journals: documents.journals({}), thoughts: documents.thoughts({}) }
  const local = settingsDecoder({})
  return { docs, local, cmd: (raw: unknown, now = time) => roundCommand(docs, local, now, raw) }
}

it('records a task shortcut immediately, never mutates the task or exports its identity, even after a retry', async () => {
  let now = time
  const ctx = {dataDir:await scratch(),window:{},registerHotkey:vi.fn(),emit:vi.fn(),notify:vi.fn()} as unknown as PluginHostContext
  const service = new TodoService(ctx,()=>now,'Asia/Shanghai')
  await service.start()
  try {
    const task = await service.rpc.saveTodo({ text: 'Private focus task' })
    const before = service.snapshot().docs.todos
    await service.change((_, local) => { Object.assign(local.focusLocal, {lastMinutes:42, restrict:true}) })
    const first = await service.rpc.startTodoFive({ id: task.id })
    expect(first).toMatchObject({ kind:'focus', minutes:5, restrict:false, endedAt:null })
    expect(service.snapshot().settings.taskFocus).toEqual({id:first.id, todoId:task.id})
    expect(service.snapshot().settings.focusLocal).toMatchObject({lastMinutes:42, restrict:true})
    expect(JSON.stringify(service.focusSnapshot())).not.toContain(task.id)
    await expect(service.rpc.startTodoFive({ id: task.id })).rejects.toThrow()
    now += 5 * minute
    await service.focusTick()
    await service.focusTick()
    expect(service.snapshot().settings.taskFocus).toBeUndefined()
    expect(service.focusSnapshot().sessions).toMatchObject([{id:first.id, endedAt:now}])
    expect(focusDays(service.focusSnapshot(),now,'Asia/Shanghai').values().next().value?.ms).toBe(5 * minute)
    const second = await service.rpc.startTodoFive({ id: task.id })
    now += 23_000
    await service.rpc.focusRound({action:'end',id:second.id,opId:second.opId})
    expect(focusDays(service.focusSnapshot(),now,'Asia/Shanghai').values().next().value?.ms).toBe(5 * minute + 23_000)
    expect(service.snapshot().docs.todos).toEqual(before)
    expect(service.snapshot().docs.rewards.ledger).toEqual([])
  } finally { await service.stop() }
})

it('accepts the actual Android and desktop projections and converges across permutations and replay', () => {
  const wire = focusDocument(drive.data)
  expect(JSON.stringify(focusDocument(mobile))).toBe(JSON.stringify(mobile))
  expect(JSON.stringify(focusDocument(desktop))).toBe(JSON.stringify(desktop))
  const both = merge('focus', wire, mobile, time)
  expect(both).toEqual(mobile)
  expect(merge('focus', both, wire, time)).toEqual(both)
  const cross = merge('focus', desktop, mobile, time)
  expect(merge('focus', mobile, desktop, time)).toEqual(cross)
  expect(running(cross, time + 10000)?.id).toBe('mobile-1')
  expect(cross.days[0]?.apps[0]?.name).toBe('示例应用')
  expect(() => focusDocument({ version: 2 })).toThrow()
  expect(() => focusDocument({ days: [{ ...mobile.days[0], hourlyFunSec: [1] }] })).toThrow()
})

it.each([
  { name:'fixture', pc:desktop, phone:mobile, now:Date.parse('2026-12-18T00:00:00+08:00') },
  { name:'unlimited', pc:countUp, phone:stopped, now:stopped.sessions[0]!.updatedAt+1 },
])('matches Android production codec, merge and recorded durations for $name', async ({name,pc,phone,now}) => {
  const {docs,local} = fixture()
  docs.focus = merge('focus', pc, phone, now)
  expect(merge('focus', phone, pc, now)).toEqual(docs.focus)
  expect(merge('focus', docs.focus, pc, now)).toEqual(docs.focus)
  expect(local.focusLocal.paid).toEqual([])
  const totals = [...focusDays(docs.focus,now,'Asia/Shanghai')].map(([day,value]) => day + '=' + value.ms)
  const classpath = process.env.TOOLBOX_INTEROP_CLASSPATH
  if (classpath) {
    const {stdout} = await promisify(execFile)('java',['@'+classpath,'tests/fixtures/focus/FocusWire.java',
      `tests/fixtures/focus/desktop-${name}.json`,
      `tests/fixtures/focus/mobile-${name}.json`,String(now)],{windowsHide:true})
    const [merged,...durations] = stdout.trim().split(/\r?\n/)
    expect(JSON.parse(merged!)).toEqual(docs.focus)
    expect(durations.sort()).toEqual(totals.sort())
    console.log('Android production codec, merge and focus durations matched desktop', durations.length)
  }
})

it('keeps the original count-up operation at and after the phone deadline, including late receipts', () => {
  const {docs,local,cmd} = fixture()
  docs.focus = focusDocument(countUp)
  expect(JSON.stringify(docs.focus)).toBe(JSON.stringify(countUp))
  const s = docs.focus.sessions[0]!, cutoff = s.endsAt
  const op = {id:s.id, opId:s.opId}
  docs.focus.ack = {sessionId:s.id,opId:s.opId,status:'applied',at:cutoff-1}
  expect(phoneStatus(docs.focus,cutoff-1,true)).toBe('已生效')
  for (const now of [cutoff-1,cutoff,cutoff+1,cutoff+60*minute]) {
    expect(closeExpired(docs.focus,now)).toBeUndefined()
    accountFocus(docs,local,now)
    expect(running(docs.focus,now)).toEqual(countUp.sessions[0])
    expect(local.focusLocal.lastResult).toBeNull()
    expect(local.focusLocal.paid).toEqual([])
    if (now >= cutoff) expect(phoneStatus(docs.focus,now,true)).toBe('本轮保护已到期')
  }
  docs.focus.ack.at = cutoff+1
  expect(phoneStatus(docs.focus,cutoff+1,true)).toBe('本轮保护已到期')
  docs.focus.ack.status = 'released'
  expect(phoneStatus(docs.focus,cutoff+1,true)).toBe('本轮已解除')
  expect(phoneStatus(docs.focus,cutoff+1,false)).toBe('本轮保护已到期')
  expect(phoneStatus(docs.focus,cutoff+90_002,true)).toBe('本轮保护已到期')
  docs.focus.ack.opId = 'obsolete'
  expect(phoneStatus(docs.focus,cutoff+1,true)).toBe('本轮保护已到期')
  expect(() => cmd({...op,action:'extend',minutes:5},cutoff+1)).toThrow()
  expect(() => cmd({action:'break'},cutoff+1)).toThrow()
  const end = cutoff+60*minute
  cmd({...op,action:'end'},end)
  cmd({...op,action:'end'},end+1)
  expect(s.endedAt).toBe(end)
  expect(s.revision).toBe(2)
  expect(s.endsAt).toBe(cutoff)
  expect(focusDocument(docs.focus)).toEqual(docs.focus)
  expect(local.focusLocal.lastResult).toEqual({id:s.id,at:end,points:0})
  const days = focusDays(docs.focus,end+1,'Asia/Shanghai')
  expect([...days.values()].map(row => [row.ms/minute,row.count])).toEqual([[25,1],[755,0]])
  expect(days.get('2026-12-18')!.hours[12]).toBe(35*minute)
  expect(() => focusDocument({sessions:[{...s,minutes:720}]})).toThrow()
  expect(() => focusDocument({sessions:[{...s,endsAt:end}]})).toThrow()
  const old = focusDocument({sessions:[{...s,endedAt:cutoff,updatedAt:cutoff}]})
  expect(running(merge('focus',old,countUp,end),end)).toBeUndefined()
  expect(merge('focus',docs.focus,old,end).sessions[0]!.endedAt).toBe(cutoff)
})

it('does not settle a count-up day at 12 hours, including after overlap or a delayed first sync', () => {
  const {docs,local} = fixture()
  const now = mobile.sessions[1]!.endsAt+1
  docs.focus = merge('focus', desktop, mobile, now)
  expect(running(docs.focus,now)?.id).toBe('mobile-1')
  const midnight = Date.parse('2026-12-18T00:00:00+08:00')
  accountFocus(docs,local,midnight)
  expect(docs.rewards.ledger).toEqual([])
  const newer = {...desktop.sessions[0],id:'next-round',startedAt:midnight,updatedAt:midnight,endsAt:midnight+25*minute}
  docs.focus = merge('focus', docs.focus, {sessions:[newer]}, midnight)
  const after = midnight+26*minute
  accountFocus(docs,local,after)
  expect(running(merge('focus',docs.focus,mobile,after),after)).toBeUndefined()
  expect(focusDays(docs.focus,after,'Asia/Shanghai').get('2026-12-18')?.ms).toBe(25*minute)
  expect(local.focusLocal.lastResult?.points).toBe(0)
})

it('keeps a multi-week round running without reissuing daily credits after the rolling ledger trims', () => {
  const {docs,local} = fixture()
  docs.focus = focusDocument(countUp)
  const now = Date.parse('2027-01-22T00:00:00+08:00')
  local.focusLocal.paid = ['focus-v1:2026-12-17:m1']
  accountFocus(docs,local,now)
  expect(docs.rewards.ledger).toEqual([])
  expect(local.focusLocal.paid).toEqual(['focus-v1:2026-12-17:m1'])
  const restart = settingsDecoder(JSON.parse(JSON.stringify(local)))
  accountFocus(docs,restart,now+minute)
  expect(docs.rewards.ledger).toEqual([])
  expect(running(docs.focus,now+minute)).toEqual(countUp.sessions[0])
  expect(restart.focusLocal.lastResult).toBeNull()
})

it('does not arm an expired timer or notify after restart, then applies and persists the Android stop once', async () => {
  let now = countUp.sessions[0]!.startedAt
  const ctx = {dataDir:await scratch(),window:{},registerHotkey:vi.fn(),emit:vi.fn(),notify:vi.fn()} as unknown as PluginHostContext
  // The device clock still shows the 17th in UTC when the rewards day rolls over.
  const first = new TodoService(ctx,()=>now,'UTC')
  await first.start()
  try {
    await first.change(d => { d.focus = focusDocument(countUp) })
    now += 25*minute
    await first.reminderTick()
    expect(first.snapshot().docs.rewards.ledger).toEqual([])
  } finally { await first.stop() }
  now = countUp.sessions[0]!.endsAt+1
  const second = new TodoService(ctx,()=>now,'Asia/Shanghai')
  await second.start()
  try {
    second.hostActivity('suspend')
    second.hostActivity('resume')
    await second.focusTick()
    expect(second['focusTimer']).toBeUndefined()
    expect(second.focusSnapshot()).toEqual(countUp)
    expect(second.snapshot().settings.focusLocal.lastResult).toBeNull()
    expect(ctx.notify).not.toHaveBeenCalledWith(expect.objectContaining({key:'focus-round'}))
    now = stopped.sessions[0]!.updatedAt+1
    const adapter = focusScope(second)
    const before = second.focusSnapshot()
    const check = vi.fn()
    const merged = await adapter.reconcile(before,[stopped,countUp,stopped],false,
      {check,names:()=>[],read:vi.fn(),put:vi.fn()})
    await adapter.apply(before,merged,check)
    expect(second.focusSnapshot()).toEqual(stopped)
    expect(second.snapshot().settings.focusLocal.lastResult?.points).toBe(0)
    expect(second.snapshot().docs.rewards.ledger).toEqual([])
  } finally { await second.stop() }
  const restored = new TodoService(ctx,()=>now,'Asia/Shanghai')
  await restored.start()
  try {
    expect(restored.focusSnapshot()).toEqual(stopped)
    expect(running(restored.focusSnapshot(),now)).toBeUndefined()
    expect(restored.snapshot().docs.rewards.ledger).toEqual([])
  } finally { await restored.stop() }
})

it('downgrades stale, future, mismatched, withdrawn, disabled and offline receipts', () => {
  const data = focusDocument(drive.data)
  expect(phoneStatus(data, time, true)).toBe('已生效')
  expect(phoneStatus(data, time, false)).toBe('离线或未确认')
  expect(phoneStatus(data, time + 90001, true)).toBe('离线或未确认')
  expect(phoneStatus(data, time - 1, true)).toBe('同步中')
  data.ack!.status = 'permission'
  expect(phoneStatus(data, time, true)).toBe('缺权限')
  data.ack!.status = 'disabled'
  expect(phoneStatus(data, time, true)).toBe('未开启')
  data.ack!.status = 'applied'
  data.sessions[0]!.opId = 'other'
  expect(phoneStatus(data, time, true)).toBe('同步中')
  data.ack!.opId = 'other'
  data.ack!.sessionId = 'wrong'
  expect(phoneStatus(data, time, true)).toBe('同步中')
})

it('never enforces a hidden restriction or clears the full-view preference in privacy mode', () => {
  const { docs, cmd, local } = fixture()
  local.tasksFolded = true
  local.focusLocal.restrict = true
  cmd({ action:'begin', minutes:25, restrict:true })
  expect(docs.focus.sessions[0]?.restrict).toBe(false)
  expect(local.focusLocal.restrict).toBe(true)
})

it('rejects invalid durations, extends once per operation and cannot reanimate an ended session', () => {
  const { docs, cmd, local } = fixture()
  for (const minutes of [0,721,1.5,'20',-1]) expect(() => cmd({action:'begin', minutes, restrict:true})).toThrow()
  cmd({action:'begin',minutes:25,restrict:true})
  expect(local.focusLocal).toMatchObject({lastMinutes:25, restrict:true})
  const s = docs.focus.sessions[0]!
  const old = structuredClone(docs.focus)
  const ext = {action:'extend',id:s.id,opId:s.opId,minutes:5}
  cmd(ext)
  expect(() => cmd(ext)).toThrow()
  expect(s.endsAt).toBe(time + 30 * minute)
  const stale = structuredClone(docs.focus)
  stale.sessions[0]!.revision = 9
  cmd({action:'end',id:s.id,opId:s.opId}, time + 26 * minute)
  expect(merge('focus', stale, docs.focus, time)).toEqual(docs.focus)
  expect(merge('focus', docs.focus, old, time)).toEqual(docs.focus)
  expect(docs.rewards.ledger).toEqual([])
  cmd({action:'break'}, time + 27 * minute)
  expect(running(docs.focus,time+28*minute)?.restrict).toBe(false)
  expect(running(docs.focus,time+32*minute)).toBeUndefined()
  expect(focusDays(docs.focus,time+33*minute,'UTC').values().next().value?.ms).toBe(26*minute)
})

it('clips overlapping devices across midnight and keeps the historic ledger unchanged', () => {
  const { docs, local } = fixture()
  const start = Date.parse('2026-12-30T23:35:00+08:00')
  const first = { ...desktop.sessions[0], startedAt:start, updatedAt:start, endsAt:start+75*minute }
  const second = { ...first, id:'other', startedAt:start+10*minute, updatedAt:start+10*minute }
  docs.focus = focusDocument({sessions:[first,second]})
  const now = start+80*minute
  accountFocus(docs,local,now)
  const days = focusDays(docs.focus,now,'Asia/Shanghai')
  expect([...days.values()].map(d => [d.ms/minute,d.count])).toEqual([[25,2],[50,0]])
  expect(docs.rewards.ledger).toEqual([])
})

it('leaves even previously enabled scoring dormant on completion and early stops', () => {
  const {docs,local,cmd} = fixture()
  expect(() => cmd({action:'settings',settings:{enabled:true},ai:false})).toThrow()
  cmd({action:'begin',minutes:240,restrict:false})
  accountFocus(docs,local,time+240*minute)
  expect(local.focusLocal.lastResult?.points).toBe(0)
  cmd({action:'begin',minutes:15,restrict:true},time+241*minute)
  const s = running(docs.focus,time+241*minute)!
  cmd({action:'end',id:s.id,opId:s.opId},time+242*minute)
  expect(local.focusLocal.lastResult?.points).toBe(0)
  expect(docs.rewards.ledger).toEqual([])
})

it('recovers a timed session after offline restart, redacts work state and leaves todos unchanged', async () => {
  let now = time
  const ctx = { dataDir: await scratch(), window:{}, registerHotkey:vi.fn(), emit:vi.fn(), notify:vi.fn() } as unknown as PluginHostContext
  const first = new TodoService(ctx,()=>now)
  await first.start()
  const before = first.snapshot().docs.todos
  await first.rpc.focusRound({action:'begin',minutes:25,restrict:true})
  await first.stop()
  now += 35 * minute
  const second = new TodoService(ctx,()=>now)
  await second.start()
  try {
    await second.focusTick()
    expect(second.focusSnapshot().sessions[0]?.endedAt).toBe(time + 25*minute)
    expect(second.snapshot().docs.rewards.ledger).toEqual([])
    expect(second.snapshot().docs.todos).toEqual(before)
    await second.change(d => { d.focus.days = focusDocument(mobile).days })
    const work = await second.configure({tasksFolded:true})
    expect(work.docs.focus.days).toHaveLength(0)
    expect(work.settings.focusLocal.paid).toEqual([])
    expect(work.docs.rewards.ledger).toEqual([])
    await expect(second.rpc.focusRound({action:'settings',settings:{},ai:true})).rejects.toThrow()
    await second.rpc.focusRound({action:'begin',minutes:null,restrict:false})
    const runningData = second.focusSnapshot()
    expect(running(runningData, now+720*minute)?.minutes).toBeNull()
    expect(closeExpired(runningData, now+720*minute)).toBeUndefined()
  } finally { await second.stop() }
})

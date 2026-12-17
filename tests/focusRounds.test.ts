import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { it, expect, vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import mobile from './fixtures/focus/mobile-fixture.json'
import desktop from './fixtures/focus/desktop-fixture.json'
import drive from '../contract/drive/focus.json'
import { scratch } from './support'
import { focusDocument, settingsDecoder, documents } from '../plugins/todo/src/model'
import { focusDays, phoneStatus, running } from '../plugins/todo/src/contracts/focus'
import { merge, mergeLedger } from '../plugins/todo/src/main/merge'
import { TodoService } from '../plugins/todo/src/main/service'
import { accountFocus, closeExpired, roundCommand, settleRounds } from '../plugins/todo/src/main/focusRounds'
import { addDays } from '../plugins/todo/src/dates'

const time = 1797469501000
const minute = 60_000
function fixture() {
  const docs = { focus: focusDocument({}), todos: documents.todos({}), rewards: documents.rewards({}),
    journals: documents.journals({}), thoughts: documents.thoughts({}) }
  const local = settingsDecoder({})
  return { docs, local, cmd: (raw: unknown, now = time) => roundCommand(docs, local, now, raw) }
}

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

it('derives the same merged sessions and capped slots as the Android production codec and engine', async () => {
  const {docs,local} = fixture()
  const now = 1797512710002
  docs.focus = merge('focus', desktop, mobile, now)
  expect(settleRounds(docs,local,now)).toBe(48)
  expect(settleRounds(docs,local,now)).toBe(0)
  const classpath = process.env.TOOLBOX_INTEROP_CLASSPATH
  if (classpath) {
    const {stdout} = await promisify(execFile)('java',['@'+classpath,'tests/fixtures/focus/FocusWire.java',
      'tests/fixtures/focus/desktop-fixture.json','tests/fixtures/focus/mobile-fixture.json',String(now)],{windowsHide:true})
    const [merged,...credits] = stdout.trim().split(/\r?\n/)
    expect(JSON.parse(merged!)).toEqual(docs.focus)
    expect(credits.sort()).toEqual(docs.rewards.ledger.map(r => r.id + '=' + r.pointsDelta).sort())
    console.log('Android production codec, merge and awards matched desktop, slots',credits.length)
  }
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
  expect(docs.rewards.ledger[0]?.pointsDelta).toBe(3)
  cmd({action:'break'}, time + 27 * minute)
  expect(running(docs.focus,time+28*minute)?.restrict).toBe(false)
  expect(running(docs.focus,time+32*minute)).toBeUndefined()
  expect(focusDays(docs.focus,time+33*minute,'UTC').values().next().value?.ms).toBe(26*minute)
})

it('clips overlapping devices and crosses midnight without duplicate credit after pruning, revocation or merge', () => {
  const { docs, local } = fixture()
  const start = Date.parse('2026-12-30T23:35:00+08:00')
  const first = { ...desktop.sessions[0], startedAt:start, updatedAt:start, endsAt:start+75*minute }
  const second = { ...first, id:'other', startedAt:start+10*minute, updatedAt:start+10*minute }
  docs.focus = focusDocument({sessions:[first,second]})
  const now = start+80*minute
  accountFocus(docs,local,now)
  const days = focusDays(docs.focus,now,'Asia/Shanghai')
  expect([...days.values()].map(d => [d.ms/minute,d.count])).toEqual([[25,2],[50,0]])
  expect(docs.rewards.ledger).toHaveLength(3)
  const paid = structuredClone(docs.rewards.ledger)
  expect(mergeLedger(paid,paid)).toHaveLength(3)
  docs.rewards.ledger = []
  expect(settleRounds(docs,local,now)).toBe(0)
  docs.rewards.ledger = paid.map(r => ({...r,revokedAt:now+1}))
  expect(settleRounds(docs,settingsDecoder({}),now)).toBe(0)
})

it('requires observed full days and opt-in goals, caps credits and does not infer missing metrics', () => {
  const { docs, local } = fixture()
  const now = Date.parse('2026-12-18T12:00:00+08:00')
  const rows = Array.from({length:8},(_,i) => ({...mobile.days[0],day:addDays('2026-12-09',i)}))
  docs.focus = focusDocument({settings:{unlockGoal:30,funGoalMin:25,bedtimeGoal:true,cap:10},days:rows})
  const last = docs.focus.days.at(-1)!
  last.complete = false
  expect(settleRounds(docs,local,now)).toBe(0)
  last.complete = true
  last.funSec = null
  expect(settleRounds(docs,local,now)).toBe(5)
  last.funSec = 1200
  last.bedtimeMet = true
  expect(settleRounds(docs,local,now)).toBe(5)
  expect(settleRounds(docs,local,now)).toBe(0)
})

it('honors disabled points and cumulative daily bonuses, with no points for giving up', () => {
  const {docs,local,cmd} = fixture()
  cmd({action:'settings',settings:{enabled:false},ai:false})
  cmd({action:'begin',minutes:240,restrict:false})
  accountFocus(docs,local,time+240*minute)
  expect(docs.rewards.ledger).toHaveLength(0)
  const next = fixture()
  next.cmd({action:'begin',minutes:240,restrict:false})
  accountFocus(next.docs,next.local,time+240*minute)
  expect(next.local.focusLocal.lastResult?.points).toBe(42)
  expect(next.docs.rewards.ledger).toHaveLength(11)
  next.cmd({action:'begin',minutes:15,restrict:true},time+241*minute)
  const s = running(next.docs.focus,time+241*minute)!
  next.cmd({action:'end',id:s.id,opId:s.opId},time+242*minute)
  expect(next.local.focusLocal.lastResult?.points).toBe(0)
  expect(next.docs.rewards.ledger).toHaveLength(11)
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
    expect(second.snapshot().docs.rewards.ledger).toHaveLength(1)
    expect(second.snapshot().docs.todos).toEqual(before)
    await second.change(d => { d.focus.days = focusDocument(mobile).days })
    const work = await second.configure({tasksFolded:true})
    expect(work.docs.focus.days).toHaveLength(0)
    expect(work.settings.focusLocal.paid).toEqual([])
    expect(work.docs.rewards.ledger).toEqual([])
    await expect(second.rpc.focusRound({action:'settings',settings:{},ai:true})).rejects.toThrow()
    await second.rpc.focusRound({action:'begin',minutes:null,restrict:false})
    const runningData = second.focusSnapshot()
    expect(closeExpired(runningData, now+720*minute)).toBeTruthy()
    expect(closeExpired(runningData, now+720*minute)).toBeUndefined()
  } finally { await second.stop() }
})

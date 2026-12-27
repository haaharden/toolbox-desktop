import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { FocusSummary } from '../plugins/todo/src/ui/focusSummary'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { writeFile, readFile } from 'node:fs/promises'
import { it,expect,vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import { TodoService } from '../plugins/todo/src/main/service'
import { addDays, dayKey, wallToEpoch } from '../plugins/todo/src/dates'
import { focusDocument } from '../plugins/todo/src/model'
import { focusReport, reflectionSummary } from '../plugins/todo/src/contracts/focusReport'
import { reviewInputs } from '../plugins/todo/src/core/focusReview.mjs'
import stopped from './fixtures/focus/mobile-unlimited.json'
import mobile from './fixtures/focus/mobile-fixture.json'
import { scratch } from './support'

it('reports actual count-up time beyond phone expiry with a bounded review history', () => {
  const data = focusDocument(stopped)
  const now = Date.parse('2026-12-19T00:00:00+08:00')
  const summary = reflectionSummary(data,'2026-12-18',now)
  expect(summary.report.focus).toBe(755*60)
  expect(summary.report.hours[12]?.focus).toBe(35*60)
  expect(reviewInputs(data,now)[0]).toMatchObject({id:'daily:2026-12-18',days:[{focusSec:755*60,count:0}]})
  const s = data.sessions[0]!
  s.endedAt = null
  const later = Date.parse('2027-02-19T00:00:00+08:00')
  const inputs = reviewInputs(data,later)
  expect(inputs).toHaveLength(32)
  expect(inputs.at(-1)).toMatchObject({days:[{focusSec:86400,count:0}]})
  expect(focusReport(data,'2027-02-18','2027-02-18',later)?.focus).toBe(86400)
})

it('honors missing days and partial measurements, supports hourly peak and application rankings', () => {
  const data = focusDocument(mobile)
  const now = Date.parse('2026-12-20T01:00:00Z')
  const stats = focusReport(data, '2026-12-10','2026-12-16', now)!
  expect(stats.metric('funSec')).toEqual({value:1200,count:1})
  expect(stats.metric('screenSec').value).toBe(8400)
  expect(stats.apps[0]?.opens).toBe(3)
  expect(stats.peak?.label).toBe('18 时')
  expect(stats.compare('funSec')).toBeNull()
  expect(reflectionSummary(data,'2026-12-17',now).unlocks).toBeNull()
  expect(focusReport(data,'2026-12-20','2026-12-01',now)).toBeUndefined()
})

it('runs the real toolbox-ctl pending and idempotent save path, rejecting changed input and masking work profiles',async () => {
  const dataDir = await scratch()
  const ctx = {dataDir, window:{},notify:vi.fn(),registerHotkey:vi.fn(),emit:vi.fn()} as unknown as PluginHostContext
  const svc = new TodoService(ctx)
  const cli = async (...args:string[]) => JSON.parse((await promisify(execFile)(process.execPath,
    ['tools/toolbox-ctl.mjs',...args],{env:{...process.env,TOOLBOX_DATA_DIR:dataDir},windowsHide:true})).stdout)
  const run = (...args:string[]) => cli('focus', ...args)
  const counts = () => cli('precheck-all', '--dot')
  await svc.start()
  try {
    expect((await run('pending')).enabled).toBe(false)
    expect(await counts()).toEqual({ pendingMeals: 0, pendingCommands: 0, pendingFocus: 0 })
    await expect(run('precheck')).rejects.toMatchObject({code:1})
    const today = dayKey(Date.now(),'Asia/Shanghai')
    const rows = Array.from({length:15},(_,i) => {
      const day = addDays(today,i-15)
      return {...mobile.days[0],day,updatedAt:wallToEpoch(addDays(day,1),'00:00','Asia/Shanghai')}
    })
    await svc.change((docs,settings) => {
      docs.focus = focusDocument({days:rows})
      settings.focusLocal.ai = true
    })
    const journals = await readFile(join(dataDir,'journals.json'),'utf8')
    const {pending} = await run('pending')
    expect((await counts()).pendingFocus).toBe(pending.length)
    expect(pending.some((j:{id:string})=>j.id.startsWith('weekly:'))).toBe(true)
    expect(pending[0].input.baseline).toEqual({unlocks:24,funSec:1200})
    expect(JSON.stringify(pending)).not.toMatch(/示例应用|name|apps|sessions|opId|journals/)
    const save = async (job:{id:string;inputHash:string},summary:string) => {
      const path = join(dataDir,'input.json')
      await writeFile(path,JSON.stringify({id:job.id,inputHash:job.inputHash,summary,suggestions:['明天先试一轮 15 分钟专注。']}))
      return run('save','--json-file',path)
    }
    const first = pending[0]
    await expect(save(first,'')).rejects.toThrow()
    expect((await save(first,'回填测试')).duplicate).toBe(false)
    expect((await save(first,'重复')).duplicate).toBe(true)
    const week = pending.find((j:{id:string})=>j.id.startsWith('weekly:'))
    await save(week,'每周回填测试')
    await svc.receiveFocusReviews()
    expect(svc.focusSnapshot().reviews.map(r=>r.summary)).toEqual(['回填测试','每周回填测试'])
    const html = renderToStaticMarkup(createElement(FocusSummary,{ state:svc.view(), date:week.id.split(':')[1] }))
    expect(html).toContain('每周复盘')
    expect(html).toContain('每周回填测试')
    expect(await readFile(join(dataDir,'journals.json'),'utf8')).toBe(journals)
    expect((await run('precheck')).pending).toBe(pending.length-2)
    await svc.change(d => { d.focus.days.at(-1)!.unlocks = 10 })
    await expect(save(first,'过期')).rejects.toThrow()
    await svc.change((_docs, settings) => { settings.dotEnabled = false })
    expect((await run('pending')).enabled).toBe(false)
    expect((await counts()).pendingFocus).toBe(0)
    await expect(save(week,'已禁用 Dot')).rejects.toThrow()
    await svc.change((_docs, settings) => { settings.dotEnabled = true })
    await svc.configure({tasksFolded:true})
    expect((await run('pending')).pending).toHaveLength(0)
    expect((await counts()).pendingFocus).toBe(0)
    expect(svc.view().docs.focus.reviews).toHaveLength(0)
    await expect(save(week,'工作档')).rejects.toThrow()
  } finally { await svc.stop() }
}, 30_000)

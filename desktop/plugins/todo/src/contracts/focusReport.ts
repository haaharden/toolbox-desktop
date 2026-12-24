import { addDays, dayMs, isDateKey } from '../dates'
import type { FocusData, PhoneDay } from '../model'
import type { Documents } from '../model'
import { completeDay, focusDays } from './focus'
import { isDistractionApp } from './focusApps'
import { isPeaceRedemptionEntry } from './pointsRules'

type Metric = 'screenSec' | 'funSec' | 'unlocks' | 'giveUps' | 'longestSec' | 'focusOpens'
export function focusReport(data: FocusData, from: string, to: string, now: number) {
  if (!isDateKey(from) || !isDateKey(to)) return
  const length = (Date.parse(to)-Date.parse(from))/dayMs + 1
  if (length < 1 || length > 366) return
  const stats = focusDays(data, now, undefined, {from:addDays(from,-length),to})
  const mobile = new Map(data.days.map(d => [d.day,d]))
  const range = (start: string, n: number) => Array.from({ length:n },(_,i) => {
    const day = addDays(start,i), phone = mobile.get(day)
    return { day, phone, focus:stats.get(day), complete:phone && completeDay(phone, now) }
  })
  const days = range(from,length)
  const previous = range(addDays(from,-length),length)
  const rows = days.flatMap(d => d.phone ?? [])
  const metric = (key: Metric) => {
    const values = rows.flatMap(d => d[key] ?? [])
    return { count:values.length, value:values.length ? key === 'longestSec' ? Math.max(...values) : values.reduce((a,b) => a+b,0) : null }
  }
  const all = days.flatMap(d => d.focus ?? [])
  const sum = (values: (number | undefined)[]) => values.some(v => v !== undefined) ?
    values.reduce<number>((n,v) => n + (v ?? 0),0) : null
  const hours = Array.from({length:24}, (_,i) => ({
    label: i + ' 时', focus: sum(all.map(d => d.hours[i]! / 1000)), fun:sum(rows.map(d => d.hourlyFunSec?.[i])),
  }))
  const peak = hours.filter(h => h.fun).sort((a,b) => b.fun!-a.fun!)[0]
  const apps = new Map<string, PhoneDay['apps'][number]>()
  for (const row of rows) for (const app of row.apps) {
    const a = apps.get(app.name) ?? {name:app.name,seconds:0,opens:0,giveUps:0}
    a.seconds += app.seconds
    a.opens += app.opens
    a.giveUps += app.giveUps
    apps.set(app.name,a)
  }
  const compare = (key: 'funSec' | 'unlocks' | 'focus') => {
    const total = (period:typeof days) => {
      const values = period.map(d => key === 'focus' ? d.focus && d.focus.ms / 1000 : d.complete ? d.phone?.[key] : null)
      if (values.some(v => v == null)) return null
      return values.reduce<number>((n,v) => n + v!, 0)
    }
    const current = total(days), past = total(previous)
    return current === null || past === null ? null : current-past
  }
  return { days, previous, metric, hours, peak, apps:[...apps.values()], compare, length, rows,
    complete:days.filter(d => d.complete).length, count:sum(all.map(d => d.count)),
    focus:sum(all.map(d => d.ms / 1000)), measured:all.length }
}

export function reflectionSummary(data: FocusData, date: string, now: number) {
  const report = focusReport(data,date,date,now)!
  const past = focusReport(data,addDays(date,-7),addDays(date,-1),now)!
  const average = (key: 'funSec' | 'unlocks') => {
    const m = past.metric(key)
    return past.complete === 7 && m.count === 7 ? Math.round(m.value! / 7) : null
  }
  return { report, past, unlocks:average('unlocks'), fun:average('funSec'),
    focus:past.measured === 7 ? Math.round(past.focus! / 7) : null }
}

export function reflectionMetrics(docs: Documents, date: string, now = Date.now()) {
  const report = focusReport(docs.focus, date, date, now)!
  const computer = report.apps.filter(app => isDistractionApp(app.name))
  const ledger = docs.rewards.ledger.filter(row => row.revokedAt === null && row.dayKey === date)
  const sedentaryRecovery = ledger.filter(row => row.sourceKey?.startsWith('sedentary-rest:')).length
  const startFive = ledger.filter(row => row.sourceKey?.startsWith('focus-start-5m:')).length
  const guardReleases = ledger.filter(row => isPeaceRedemptionEntry(row) || /解除|peace/i.test(row.title + row.detail)).length
  const guardTriggers = ledger.filter(row => !isPeaceRedemptionEntry(row) && /防沉迷|拦截|guard/i.test(row.title + row.detail)).length
  const dayExerciseMinutes = docs.journals.dailyCheckins.filter(row => row.deletedAt === null && row.dateKey === date)
    .reduce((max, row) => Math.max(max, (row.aerobicMinutes ?? 0) + (row.anaerobicMinutes ?? 0)), 0)
  const focusMinutes = Math.round((report.focus ?? 0) / 60)
  const computerMinutes = Math.round(computer.reduce((n, app) => n + app.seconds, 0) / 60)
  const phoneUnlocks = report.metric('unlocks').value ?? 0
  const totalMinutes = focusMinutes + dayExerciseMinutes + Math.round((report.metric('funSec').value ?? 0) / 60)
  return { focusMinutes, focusCount: report.count ?? 0, sedentaryRecovery, exerciseMinutes: dayExerciseMinutes,
    phoneUnlocks, computerOpens: computer.reduce((n, app) => n + app.opens, 0), computerMinutes,
    totalMinutes, guardTriggers, guardReleases, startFive }
}

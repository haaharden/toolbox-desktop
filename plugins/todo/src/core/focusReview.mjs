// Deliberately shared with the standalone toolbox-ctl entry point. Only numeric
// aggregates and calendar keys cross the AI boundary, even when app sharing is on.
const dayMs = 86400000
const offset = 8 * 3600000
const dayOf = ms => new Date(ms + offset).toISOString().slice(0,10)
const midnight = day => Date.parse(day + 'T00:00:00+08:00')
const shift = (day, n) => dayOf(midnight(day) + n * dayMs)
const number = value => Number.isSafeInteger(value) && value >= 0 ? value : null

export function reviewInputs(data, now) {
  if (data?.version !== 1) return []
  const today = dayOf(now)
  // Up to 28 report dates, six preceding days in a week and seven comparison days.
  const earliest = midnight(today) - (28 + 6 + 7) * dayMs
  const measured = new Map()
  const sessions = [...data.sessions].sort((a,b) => a.startedAt-b.startedAt || (a.id < b.id ? -1 : 1))
  for (const [i,s] of sessions.entries()) {
    if (s.kind !== 'focus' || !number(s.startedAt) || !number(s.endsAt) || s.endsAt-s.startedAt > 43200000) continue
    if (s.minutes === null && s.endsAt-s.startedAt !== 43200000) continue
    const deadline = s.minutes === null ? Infinity : s.endsAt
    const end = Math.min(now,deadline,s.endedAt ?? Infinity,sessions[i+1]?.startedAt ?? Infinity)
    for (let at = Math.max(earliest,s.startedAt); at < end;) {
      const key = dayOf(at), next = Math.min(end, midnight(key)+dayMs)
      const row = measured.get(key) ?? { focusMs:0, count:0 }
      row.focusMs += next-at
      if (at === s.startedAt) row.count++
      measured.set(key,row)
      at = next
    }
  }
  const phone = new Map(data.days.map(d => [d.day,d]))
  const daily = day => {
    const stats = measured.get(day), d = phone.get(day)
    const hours = d?.hourlyFunSec
    const peak = Array.isArray(hours) && hours.length === 24 && hours.every(h => number(h) !== null) ? Math.max(...hours) : 0
    return {
      day, focusSec: stats ? Math.floor(stats.focusMs/1000) : null, count: stats?.count ?? null,
      complete: d?.complete === true, screenSec:number(d?.screenSec), funSec:number(d?.funSec),
      unlocks:number(d?.unlocks), giveUps:number(d?.giveUps), longestSec:number(d?.longestSec),
      focusOpens:number(d?.focusOpens), bedtimeMet:typeof d?.bedtimeMet === 'boolean' ? d.bedtimeMet : null,
      peakHour: peak > 0 ? hours.indexOf(peak) : null,
    }
  }
  const history = data.days.filter(d => d.day < today && d.complete && number(d.unlocks) !== null && number(d.funSec) !== null)
  const inputs = []
  const add = (kind, end) => {
    const start = shift(end,kind === 'daily' ? 0 : -6)
    const days = Array.from({length:kind === 'daily' ? 1 : 7},(_,i) => daily(shift(start,i)))
    if (!days.some(d => d.focusSec !== null || d.screenSec !== null || d.funSec !== null || d.unlocks !== null)) return
    const previous = Array.from({length:7},(_,i) => daily(shift(start,i-7)))
    const base = history.filter(d => d.day < start).slice(0,7)
    const baseline = base.length !== 7 ? null : {
      unlocks:Math.round(base.reduce((n,d) => n+d.unlocks,0)/7),
      funSec:Math.round(base.reduce((n,d) => n+d.funSec,0)/7),
    }
    const s = data.settings
    inputs.push({id:kind+':'+end, days, previous, baseline,
      goals:{unlocks:number(s.unlockGoal), funMin:number(s.funGoalMin), bedtime:s.bedtimeGoal === true}})
  }
  for (let n=1; n<=28; n++) {
    const day = shift(today,-n)
    add('daily',day)
    if (new Date(day+'T00:00:00Z').getUTCDay() === 0) add('weekly',day)
  }
  return inputs
}

export function checkReview(input) {
  const {id, inputHash, summary, suggestions} = input ?? {}
  if (typeof id !== 'string' || !/^(daily|weekly):\d{4}-\d{2}-\d{2}$/.test(id) ||
      typeof inputHash !== 'string' || !/^[a-f0-9]{64}$/.test(inputHash) ||
      typeof summary !== 'string' || !summary.trim() || summary.length > 1000 ||
      !Array.isArray(suggestions) || ![1,2].includes(suggestions.length) ||
      suggestions.some(s => typeof s !== 'string' || !s.trim() || s.length > 200)) {
    throw Error('需提供有效的 id、inputHash、summary 和 1 至 2 条 suggestions')
  }
  return {id,inputHash,summary:summary.trim(),suggestions:suggestions.map(s => s.trim())}
}

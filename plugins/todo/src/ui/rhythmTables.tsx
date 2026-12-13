import { useState } from 'react'
import { Button, IconButton, Input, TimePicker } from '@toolbox/ui'
import { addDays } from '../dates'
import { live } from '../model'
import type { Habit } from '../model'
import { DragGrip, DropLine, sortByOrder, useSortableList } from './dnd'
import { Icon } from './icons'
import { muted, PointBadge, reveal, weekdayLabels } from './shared'
import type { Call, ViewProps } from './shared'

export type RhythmKind = 'daily' | 'weekly' | 'monthly'

const QUICK_TIMES = ['07:30', '08:30', '09:00', '12:30', '18:00', '20:00', '21:30'] as const
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const
const MONTH_DAY_PRESETS = [1, 5, 10, 15, 20, 25, -1] as const

function weekMonday(date: string) {
  const wd = new Date(date + 'T00:00:00Z').getUTCDay()
  return addDays(date, -((wd + 6) % 7))
}

function daysOfWeekFromMonday(monday: string) {
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i))
}

function recentMonths(today: string, count: number) {
  const [y0 = 2026, m0 = 1] = today.split('-').map(Number)
  const list: { key: string; label: string }[] = []
  for (let offset = count - 1; offset >= 0; offset--) {
    const d = new Date(Date.UTC(y0, m0 - 1 - offset, 1))
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
    const label = offset === 0 ? '本月' : `${d.getUTCMonth() + 1}月`
    list.push({ key, label })
  }
  return list
}

function habitStreak(habit: Habit, today: string) {
  const dates = new Set(habit.completedDates)
  let count = 0
  for (let i = 0; i <= dates.size + 7; i++) {
    const date = addDays(today, -i)
    if (dates.has(date)) count++
    else if (i !== 0) break
  }
  return count
}

function formatSchedule(habit: Habit): string {
  if (habit.frequencyKind === 'daily') return '每天'
  if (habit.frequencyKind === 'weeklyCount') return `每周 ${Math.max(1, habit.weeklyTarget)} 次`
  if (habit.frequencyKind === 'monthly') {
    const days = habit.monthDays.length > 0 ? habit.monthDays : [1]
    return '每月 ' + days.map(d => (d === -1 ? '月末' : `${d}日`)).join('、')
  }
  const sorted = [...new Set(habit.weekdays)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
  if (sorted.length === 0 || sorted.length === 7) return '每天'
  if (sorted.join(',') === '1,2,3,4,5') return '工作日'
  if (sorted.join(',') === '6,0') return '周末'
  return '每周' + sorted.map(d => weekdayLabels[d]).join('、')
}

function nextReminderPreview(habit: Habit, today: string): string | null {
  if (!habit.reminderTime) return null
  if (habit.frequencyKind === 'daily') {
    return (habit.completedDates.includes(today) ? '明日 ' : '今日 ') + habit.reminderTime
  }
  if (habit.frequencyKind === 'weekdays') {
    const set = new Set(habit.weekdays.length ? habit.weekdays : [0, 1, 2, 3, 4, 5, 6])
    for (let i = 0; i < 8; i++) {
      const d = addDays(today, i)
      const wd = new Date(d + 'T00:00:00Z').getUTCDay()
      if (!set.has(wd)) continue
      if (i === 0 && habit.completedDates.includes(today)) continue
      return (i === 0 ? '今天 ' : i === 1 ? '明天 ' : `周${weekdayLabels[wd]} `) + habit.reminderTime
    }
  }
  if (habit.frequencyKind === 'monthly') {
    const targets = habit.monthDays.length ? habit.monthDays : [1]
    for (let i = 0; i < 65; i++) {
      const d = addDays(today, i)
      const [y = 2026, m = 1, day = 1] = d.split('-').map(Number)
      const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
      const hit = targets.some(t => t === day || (day === lastDay && (t === -1 || t > lastDay)))
      if (!hit) continue
      if (habit.completedDates.some(c => c.slice(0, 7) === d.slice(0, 7))) continue
      return (i === 0 ? '今天 ' : `${m}月${day}日 `) + habit.reminderTime
    }
  }
  return habit.reminderTime
}

function InlineReminderPill({ habit, call, onOpenChange }: {
  habit: Habit
  call: Call
  onOpenChange: (open: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  return <TimePicker name={'rhythmReminder:' + habit.id} value={habit.reminderTime ?? ''} clearable disabled={busy}
    quickTimes={QUICK_TIMES} suggestedTime="20:00" onOpenChange={onOpenChange}
    aria-label={`${habit.name} 提醒时间`}
    onChange={next => {
      const normalized = next || null
      if (normalized === habit.reminderTime) return
      setBusy(true)
      void call('saveHabit', { id: habit.id, reminderTime: normalized }).catch(() => {}).finally(() => setBusy(false))
    }}
    renderTrigger={({ open, toggle, ref, triggerAttrs }) => <button ref={ref} type="button" disabled={busy}
      data-no-drag data-habit-reminder={habit.id} draggable={false} {...triggerAttrs}
      onClick={e => { e.stopPropagation(); toggle() }}
      className={'inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-1 rounded-full border border-solid px-2 font-[inherit] text-[11px] leading-none font-medium tabular-nums transition-colors ' +
        (open || habit.strongAlert
          ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
          : habit.reminderTime
            ? 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]'
            : 'border-dashed border-[var(--tb-border)] bg-transparent text-[var(--tb-subtle)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]')}>
      <Icon name={habit.strongAlert ? 'bell' : 'clock'} className="size-3" />
      <span>{habit.reminderTime ? `${formatSchedule(habit)} ${habit.reminderTime}` : `${formatSchedule(habit)} · 设提醒`}</span>
    </button>} />
}

export function RhythmTableView({ kind, state, call, open, toast }: ViewProps & { kind: RhythmKind }) {
  const [title, setTitle] = useState('')
  const [time, setTime] = useState(kind === 'daily' ? '09:00' : kind === 'weekly' ? '20:00' : '10:00')
  const [points, setPoints] = useState(kind === 'daily' ? '5' : kind === 'weekly' ? '15' : '20')
  const [strongAlert, setStrongAlert] = useState(false)
  const [pickedWeekdays, setPickedWeekdays] = useState<number[]>([0])
  const [pickedMonthDays, setPickedMonthDays] = useState<number[]>([1])
  const [adding, setAdding] = useState(false)
  const [pendingIds, setPendingIds] = useState<string[]>([])
  const [openPickerId, setOpenPickerId] = useState<string | null>(null)

  const today = state.today
  const allHabits = sortByOrder(state.docs.todos.habits.filter(h => live(h) && !h.archived))
  const items = allHabits.filter(h =>
    kind === 'daily' ? h.frequencyKind === 'daily'
      : kind === 'weekly' ? (h.frequencyKind === 'weekdays' || h.frequencyKind === 'weeklyCount')
        : h.frequencyKind === 'monthly',
  )

  const sortable = useSortableList('rhythm:' + kind, items.map(h => h.id), nextIds => {
    void call('reorder', { kind: 'habit', ids: nextIds }).catch(() => {})
  })

  const thisMonday = weekMonday(today)
  const currentWeekDays = daysOfWeekFromMonday(thisMonday)
  const recentWeeks = [3, 2, 1, 0].map(offset => {
    const mon = addDays(thisMonday, -offset * 7)
    return {
      monday: mon,
      days: daysOfWeekFromMonday(mon),
      label: offset === 0 ? '本周' : offset === 1 ? '上周' : `W-${offset}`,
      isCurrent: offset === 0,
    }
  })
  const months = recentMonths(today, 6)

  const toggleDayCheck = (habit: Habit, day: string) => {
    if (day > today || pendingIds.includes(habit.id)) return
    setPendingIds(prev => [...prev, habit.id])
    void call('checkHabit', { id: habit.id, day }).catch(() => {}).finally(() => {
      setPendingIds(prev => prev.filter(id => id !== habit.id))
    })
  }

  const togglePeriodCheck = (habit: Habit, periodDays: string[]) => {
    if (pendingIds.includes(habit.id)) return
    const existing = periodDays.find(d => habit.completedDates.includes(d))
    const targetDay = existing ?? today
    toggleDayCheck(habit, targetDay)
  }

  const toggleMonthCheck = (habit: Habit, monthKey: string) => {
    if (pendingIds.includes(habit.id)) return
    const existing = habit.completedDates.find(d => d.slice(0, 7) === monthKey)
    const targetDay = existing ?? today
    toggleDayCheck(habit, targetDay)
  }

  async function submitNew() {
    const clean = title.trim()
    if (!clean || adding) return
    const pts = Number.parseInt(points, 10)
    const rewardPoints = Number.isSafeInteger(pts) ? pts : 0
    setAdding(true)
    try {
      await call('saveHabit', {
        name: clean,
        frequencyKind: kind === 'daily' ? 'daily' : kind === 'weekly' ? 'weekdays' : 'monthly',
        weekdays: kind === 'weekly' ? (pickedWeekdays.length ? pickedWeekdays : [0]) : [],
        monthDays: kind === 'monthly' ? (pickedMonthDays.length ? pickedMonthDays : [1]) : [],
        reminderTime: time || null,
        strongAlert: Boolean(time) && strongAlert,
        rewardPoints,
      })
      setTitle('')
      toast?.('已加入并开启自动提醒')
    } catch { /* RPC wrapper shows error */ }
    finally { setAdding(false) }
  }

  const placeholder = kind === 'daily'
    ? '写下每天要坚持的小习惯（提醒不加分，打卡才加分）…'
    : kind === 'weekly'
      ? '写下每周固定推进的规划（如周日复盘、力量训练）…'
      : '写下每月固定日期的规划（如1日对账、月末复盘）…'

  const metaTitle = kind === 'daily' ? '每日习惯表' : kind === 'weekly' ? '每周规划表' : '每月规划表'

  return <div data-rhythm-view={kind} className="grid min-w-0 gap-4">
    {/* Quick Repeat-Reminder Composer */}
    <form className="grid min-w-0 gap-2.5 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface)] p-3.5 shadow-[var(--tb-shadow-sm)]"
      onSubmit={e => { e.preventDefault(); void submitNew() }}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Input value={title} onChange={e => setTitle(e.currentTarget.value)} placeholder={placeholder}
          aria-label={'新建' + metaTitle} disabled={adding}
          className="min-w-[200px] flex-1 !py-1.5 !text-[13.5px]" />
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <TimePicker compact name={'newRhythmTime:' + kind} value={time} onChange={setTime} clearable
            quickTimes={QUICK_TIMES} suggestedTime="20:00" placeholder="提醒时间" />
          <label className="inline-flex h-[32px] items-center gap-1 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2 text-[12px] text-[var(--tb-muted)]">
            <span>积分</span>
            <input type="number" value={points} onChange={e => setPoints(e.currentTarget.value)} aria-label="完成加分"
              className="w-11 border-0 bg-transparent text-right font-[inherit] text-[12px] font-medium tabular-nums text-[var(--tb-text)] outline-none" />
          </label>
          {time && <button type="button" aria-pressed={strongAlert} onClick={() => setStrongAlert(v => !v)}
            className={'inline-flex h-[32px] cursor-pointer items-center gap-1 rounded-[8px] border border-solid px-2 font-[inherit] text-[11.5px] transition-colors ' +
              (strongAlert
                ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-medium text-[var(--tb-warm)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            <Icon name="bell" className="size-3" />强提醒
          </button>}
          <Button type="submit" tone="primary" disabled={adding || !title.trim()} className="!min-h-[32px] !px-3 !text-[12.5px]">
            <Icon name="plus" className="size-3.5" />加入
          </Button>
        </div>
      </div>

      {kind === 'weekly' && <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11.5px] text-[var(--tb-muted)]">每周重复日：</span>
        {WEEKDAY_ORDER.map(day => {
          const on = pickedWeekdays.includes(day)
          return <button key={day} type="button" aria-pressed={on}
            onClick={() => setPickedWeekdays(prev => prev.includes(day) ? (prev.length > 1 ? prev.filter(x => x !== day) : prev) : [...prev, day])}
            className={'cursor-pointer rounded-full border border-solid px-2.5 py-0.5 font-[inherit] text-[11.5px] transition-colors ' +
              (on
                ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            周{weekdayLabels[day]}
          </button>
        })}
      </div>}

      {kind === 'monthly' && <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11.5px] text-[var(--tb-muted)]">每月重复日：</span>
        {MONTH_DAY_PRESETS.map(day => {
          const on = pickedMonthDays.includes(day)
          return <button key={day} type="button" aria-pressed={on}
            onClick={() => setPickedMonthDays(prev => prev.includes(day) ? (prev.length > 1 ? prev.filter(x => x !== day) : prev) : [...prev, day])}
            className={'cursor-pointer rounded-full border border-solid px-2.5 py-0.5 font-[inherit] text-[11.5px] transition-colors ' +
              (on
                ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            {day === -1 ? '每月末' : `${day}日`}
          </button>
        })}
      </div>}

      <p className="m-0 text-[11.5px] text-[var(--tb-muted)]">
        到选定时间会自动弹窗与手机提醒；不自动塞进今日待办，也不因提醒加分——只有点击完成才计入积分。
      </p>
    </form>

    {/* Rhythm Table List */}
    <div className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
      <header className="flex items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[14px] font-semibold text-[var(--tb-text)]">{metaTitle}</h2>
          <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">{items.length}</span>
        </div>
        <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px]"
          onClick={() => open({ type: 'habit', date: kind === 'weekly' ? 'weekdays' : kind })}>
          <Icon name="plus" className="size-3.5" />完整新建
        </Button>
      </header>

      {items.length === 0 ? <div className="px-4 py-7 text-center">
        <p className={muted + ' m-0 text-[13px]'}>
          {kind === 'daily' ? '还没有每日习惯，在上方输入一项开始每日打卡。'
            : kind === 'weekly' ? '还没有每周规划，在上方选好周几和提醒时间即可自动循环提醒。'
              : '还没有每月规划，在上方选好每月几号或月末即可自动按月提醒。'}
        </p>
      </div> : <div className="divide-y divide-[var(--tb-border-subtle)]">
        {items.map(habit => {
          const dragging = sortable.isDragging(habit.id)
          const pickerOpen = openPickerId === habit.id
          const streak = habitStreak(habit, today)
          const nextHint = nextReminderPreview(habit, today)
          return <div key={habit.id} data-habit-id={habit.id}
            {...sortable.itemProps(habit.id, { disabled: pickerOpen })}
            className={'group/row relative flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 pr-4 pl-6 transition-colors hover:bg-[var(--tb-row-hover)] ' + (dragging ? 'opacity-40' : '')}>
            <DropLine position={sortable.dropPosition(habit.id)} />
            {items.length > 1 && <DragGrip className="!left-[5px]" />}
            <div className="grid min-w-[180px] flex-1 gap-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 font-medium text-[14px] text-[var(--tb-text)] [overflow-wrap:anywhere]">{habit.name}</span>
                <PointBadge points={habit.rewardPoints} />
                <IconButton label={'编辑 ' + habit.name} className={'!size-6 !min-h-6 !p-0 ' + reveal}
                  onClick={() => open({ type: 'habit', id: habit.id })}><Icon name="edit" className="size-3.5" /></IconButton>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--tb-muted)]">
                <InlineReminderPill habit={habit} call={call}
                  onOpenChange={isOpen => setOpenPickerId(cur => isOpen ? habit.id : cur === habit.id ? null : cur)} />
                {kind === 'daily' && streak > 0 && <span className="inline-flex items-center gap-0.5 font-medium tabular-nums text-[var(--tb-warm)]">
                  <Icon name="flame" className="size-3" />连打 {streak} 天
                </span>}
                {nextHint && <span className="tabular-nums text-[var(--tb-subtle)]">下次：{nextHint}</span>}
              </div>
            </div>

            {/* Right Matrix */}
            {kind === 'daily' && <div className="flex shrink-0 items-center gap-1.5">
              {currentWeekDays.map((day, idx) => {
                const done = habit.completedDates.includes(day)
                const isToday = day === today
                const isFuture = day > today
                const label = weekdayLabels[(idx + 1) % 7]
                return <div key={day} className="flex flex-col items-center gap-0.5">
                  <span className={'text-[10px] ' + (isToday ? 'font-semibold text-[var(--tb-warm)]' : 'text-[var(--tb-subtle)]')}>{label}</span>
                  <button type="button" disabled={isFuture || pendingIds.includes(habit.id)}
                    aria-label={`${habit.name} ${day} ${done ? '已完成' : '未完成'}`}
                    onClick={() => toggleDayCheck(habit, day)}
                    className={'grid size-6 place-items-center rounded-[7px] border border-solid text-[11px] font-bold transition-colors ' +
                      (isFuture ? 'cursor-default border-[var(--tb-border-subtle)] bg-transparent opacity-35'
                        : done
                          ? (isToday ? 'cursor-pointer border-[var(--tb-success)] bg-[var(--tb-success)] text-white'
                            : 'cursor-pointer border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] text-[var(--tb-success)]')
                          : (isToday ? 'cursor-pointer border-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/50 text-transparent hover:bg-[var(--tb-warm-surface)]'
                            : 'cursor-pointer border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] text-transparent hover:border-[var(--tb-text)]/40'))}>
                    {done ? '✓' : '·'}
                  </button>
                </div>
              })}
            </div>}

            {kind === 'weekly' && <div className="flex shrink-0 items-center gap-1.5">
              {recentWeeks.map(wk => {
                const done = wk.days.some(d => habit.completedDates.includes(d))
                return <div key={wk.monday} className="flex flex-col items-center gap-0.5">
                  <span className={'text-[10px] ' + (wk.isCurrent ? 'font-semibold text-[var(--tb-warm)]' : 'text-[var(--tb-subtle)]')}>{wk.label}</span>
                  <button type="button" disabled={!wk.isCurrent || pendingIds.includes(habit.id)}
                    aria-label={`${habit.name} ${wk.label} ${done ? '已完成' : '未完成'}`}
                    onClick={() => wk.isCurrent && togglePeriodCheck(habit, wk.days)}
                    className={'grid size-6 place-items-center rounded-[7px] border border-solid text-[11px] font-bold transition-colors ' +
                      (done
                        ? (wk.isCurrent ? 'cursor-pointer border-[var(--tb-success)] bg-[var(--tb-success)] text-white'
                          : 'border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] text-[var(--tb-success)]')
                        : (wk.isCurrent ? 'cursor-pointer border-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/50 text-transparent hover:bg-[var(--tb-warm-surface)]'
                          : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-transparent opacity-55'))}>
                    {done ? '✓' : '·'}
                  </button>
                </div>
              })}
            </div>}

            {kind === 'monthly' && <div className="flex shrink-0 items-center gap-1.5">
              {months.map((mo, idx) => {
                const isCurrent = idx === months.length - 1
                const done = habit.completedDates.some(d => d.slice(0, 7) === mo.key)
                return <div key={mo.key} className="flex flex-col items-center gap-0.5">
                  <span className={'text-[10px] ' + (isCurrent ? 'font-semibold text-[var(--tb-warm)]' : 'text-[var(--tb-subtle)]')}>{mo.label}</span>
                  <button type="button" disabled={!isCurrent || pendingIds.includes(habit.id)}
                    aria-label={`${habit.name} ${mo.label} ${done ? '已完成' : '未完成'}`}
                    onClick={() => isCurrent && toggleMonthCheck(habit, mo.key)}
                    className={'grid size-6 place-items-center rounded-[7px] border border-solid text-[11px] font-bold transition-colors ' +
                      (done
                        ? (isCurrent ? 'cursor-pointer border-[var(--tb-success)] bg-[var(--tb-success)] text-white'
                          : 'border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] text-[var(--tb-success)]')
                        : (isCurrent ? 'cursor-pointer border-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/50 text-transparent hover:bg-[var(--tb-warm-surface)]'
                          : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-transparent opacity-55'))}>
                    {done ? '✓' : '·'}
                  </button>
                </div>
              })}
            </div>}
          </div>
        })}
      </div>}
    </div>
  </div>
}

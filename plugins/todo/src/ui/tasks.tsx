import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Button, Checkbox, DatePicker, IconButton, Input, TimePicker } from '@toolbox/ui'
import { addDays, dayKey, defaultTodoReminder, localZone, reminderDisplay, scheduledTodoDay } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { Icon } from './icons'
import { TodayReflections } from './reflections'
import { appendGroup, dividers, formatMonthDay, formatWeekday, localTime, muted, PointBadge, quiet, reveal, Section, weekdayLabels } from './shared'
import type { Call, Open, OpenDrawer, ViewProps } from './shared'

export const ranges = { today: '今日', week: '本周', future: '未来' } as const
export type TaskRange = keyof typeof ranges
// Undefined follows the clock, null disables the reminder, and a selection holds both fields.
export type QuickReminder = ReturnType<typeof defaultTodoReminder> | null | undefined
const quickDays = { today: 0, week: 1, future: 15 } as const
const focusTargets = [
  { minutes: 0, label: '自由' },
  { minutes: 25, label: '25m' },
  { minutes: 45, label: '45m' },
] as const

export function taskDay(task: Todo, all?: ReadonlyMap<string, Todo>): string | null {
  const date = scheduledTodoDay(task)
  if (date !== null || task.planScope !== null) return date
  const parent = task.parentId && all?.get(task.parentId)
  return parent ? scheduledTodoDay(parent) : null
}
export function taskRange(task: Todo, today: string, all?: ReadonlyMap<string, Todo>): TaskRange {
  const date = taskDay(task, all)
  return date === null || date > addDays(today, 7) ? 'future' : date > today ? 'week' : 'today'
}

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  return minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm' : minutes + 'm'
}
function stopwatch(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
}

function FocusHero({ tracker, call, open }: { tracker: Snapshot['settings']['focusTracker']; call: Call; open: Open }) {
  const [now, setNow] = useState(Date.now)
  const [pending, setPending] = useState(false)
  const [targetMinutes, setTargetMinutes] = useState<number>(0)
  const running = tracker.runningStartedAt !== null
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 350)
    return () => clearInterval(timer)
  }, [running])

  const elapsed = tracker.runningStartedAt === null ? 0 : Math.max(0, Math.floor((now - tracker.runningStartedAt) / 1000))
  const todayTotal = tracker.todaySeconds + elapsed
  const monthTotal = tracker.monthSeconds + elapsed
  const projectedPoints = Math.floor(todayTotal / 60) * tracker.pointsPerMinute
  const hint = '明日自动按 ' + tracker.pointsPerMinute + ' 分/分钟结算积分，月末清零。点击调整。'

  const progressRatio = running && targetMinutes > 0
    ? Math.min(1, elapsed / (targetMinutes * 60))
    : Math.min(1, todayTotal / (120 * 60))
  const reachedTarget = running && targetMinutes > 0 && elapsed >= targetMinutes * 60

  return <section data-standalone-focus aria-label="专注计时"
    className={'relative overflow-hidden rounded-[14px] border border-solid p-4 shadow-[var(--tb-shadow-sm)] transition-[border-color,background-color,box-shadow] duration-200 @min-[700px]/workspace:px-5 @min-[700px]/workspace:py-4.5 ' +
      (running
        ? 'border-[var(--tb-warm-border)] bg-[linear-gradient(115deg,var(--tb-warm-surface)_0%,var(--tb-surface)_58%)]'
        : 'border-[var(--tb-border)] bg-[var(--tb-surface)]')}>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-3.5">
      <div className="flex min-w-0 flex-wrap items-center gap-3.5">
        <Button tone={running ? 'neutral' : 'warm'} data-focus-toggle disabled={pending}
          className={'!min-h-[42px] !rounded-[10px] !px-5 !text-[14px] !tracking-[0.01em] ' +
            (running ? '!border-[var(--tb-warm-border)] !bg-[var(--tb-surface)] !font-semibold !text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)]' : '')}
          onClick={() => {
            setPending(true)
            void call('standaloneFocus', { action: running ? 'stop' : 'start' }).finally(() => setPending(false)).catch(() => {})
          }}>
          {running
            ? <span aria-hidden="true" className="tb-focus-pulse size-2 shrink-0 rounded-full bg-[var(--tb-warm)]" />
            : <Icon name="play" filled className="size-3.5" />}
          <span>{running ? '停止专注' : '开始专注'}</span>
        </Button>

        <div className="grid min-w-0 gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {running ? <>
              <span className="font-[family-name:var(--tb-display)] text-[26px] leading-none font-semibold tracking-[-0.025em] text-[var(--tb-text)] tabular-nums">
                {stopwatch(elapsed)}
              </span>
              {reachedTarget && <span className="inline-flex items-center rounded-full border border-solid border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] px-2 py-0.5 text-[11.5px] font-semibold text-[var(--tb-success)]">
                已达 {targetMinutes}m 目标
              </span>}
            </> : <span className="font-[family-name:var(--tb-display)] text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">
              专注时段
            </span>}
            {tracker.pointsPerMinute > 0 && <span className="inline-flex items-center rounded-full border border-solid border-[var(--tb-gold-border)] bg-[var(--tb-gold-surface)] px-2 py-0.5 text-[11.5px] leading-none font-semibold tabular-nums text-[var(--tb-gold)]">
              {projectedPoints > 0 ? `今日预计 +${projectedPoints}分` : `${tracker.pointsPerMinute} 分/分钟`}
            </span>}
          </div>
          <button data-focus-rate type="button" onClick={() => open({ type: 'focusRate' })} title={hint} aria-label={'调整专注积分。' + hint}
            className="inline-flex w-fit max-w-full cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-1 py-0.5 -ml-1 text-left font-[inherit] text-[12.5px] tabular-nums text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
            <Icon name="clock" className="size-3.5 shrink-0 text-[var(--tb-subtle)]" />
            <span className="whitespace-nowrap">今日 {duration(todayTotal)} · 本月 {duration(monthTotal)}</span>
          </button>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div role="group" aria-label="专注节奏参考"
          className="inline-flex items-center gap-0.5 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[3px]">
          {focusTargets.map(option => {
            const active = targetMinutes === option.minutes
            return <button key={option.minutes} type="button" aria-pressed={active} onClick={() => setTargetMinutes(option.minutes)}
              className={'min-h-[26px] cursor-pointer rounded-[6px] border-0 px-2.5 py-0.5 font-[inherit] text-[12px] tabular-nums transition-[background-color,color] duration-150 ' +
                (active
                  ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)]'
                  : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
              {option.label}
            </button>
          })}
        </div>
      </div>
    </div>

    {(running || todayTotal > 0) && <div aria-hidden="true" className="mt-3.5 h-[3px] w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
      <div className={'h-full rounded-full transition-[width] duration-300 ' + (reachedTarget ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-warm)]')}
        style={{ width: `${Math.max(progressRatio > 0 ? 3 : 0, Math.round(progressRatio * 100))}%` }} />
    </div>}
  </section>
}

function TaskRow({ task, childrenRows, call, openDrawer, planName, move, toast }: {
  task: Todo; childrenRows?: Todo[]; call: Call; openDrawer: OpenDrawer; planName: (item: Todo) => string | undefined; move: boolean; toast: ViewProps['toast']
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(task.text)
  const [pending, setPending] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const open = () => openDrawer({ kind: 'todo', id: task.id })
  useEffect(() => () => clearTimeout(timer.current), [])
  const save = () => {
    const text = draft.trim()
    setEditing(false)
    if (text && text !== task.text) void call('quickPatchTodo', { id: task.id, patch: { text } }).catch(() => {})
  }
  const reminderTime = task.reminder && reminderDisplay(task.reminder)
  const plan = planName(task)
  return <div data-todo-id={task.id} data-todo-row className="min-w-0">
    <div className="group/row grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 rounded-[10px] px-3 py-3 transition-[background-color,box-shadow] duration-150 hover:bg-[var(--tb-surface)] hover:shadow-[var(--tb-shadow-xs)]" onClick={open}>
      <div className="pt-[3px]" onClick={e => e.stopPropagation()}>
        <Checkbox tone={task.done ? 'success' : 'default'} aria-label={(task.done ? '重新打开 ' : '完成 ') + task.text} checked={task.done} disabled={pending} onChange={e => {
          const done = e.currentTarget.checked
          setPending(true)
          void call('toggleTodo', { id: task.id, done }).then(() => { if (done) toast?.('已完成') }, () => {}).finally(() => setPending(false))
        }} />
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {editing ? <form className="min-w-[min(12rem,100%)] flex-1" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); save() }}>
          <Input name="inlineTitle" aria-label="编辑待办标题" value={draft} autoFocus className="w-full min-w-0 !py-1"
            onFocus={e => e.currentTarget.select()} onChange={e => setDraft(e.currentTarget.value)} onBlur={save}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(false) } }} />
        </form> : <button type="button" data-task-title className={'min-w-[min(10rem,100%)] flex-1 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[14.5px] leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere] ' + (task.done ? 'text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]' : 'font-normal text-[var(--tb-text)]')}
          onClick={e => { e.stopPropagation(); clearTimeout(timer.current); if (!e.detail) open(); else if (e.detail === 1) timer.current = setTimeout(open, 240) }}
          onDoubleClick={e => { e.stopPropagation(); clearTimeout(timer.current); setDraft(task.text); setEditing(true) }}>{task.text}</button>}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[12px] text-[var(--tb-muted)]">
          {task.reminder && <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2 py-0.5 text-[11.5px] leading-none tabular-nums text-[var(--tb-muted)]">
            <Icon name="clock" className="size-3 text-[var(--tb-subtle)]" />
            {reminderTime != null ? localTime.format(reminderTime) : task.reminder.time}
          </span>}
          {plan && <span className="max-w-[12rem] truncate rounded-full bg-[var(--tb-surface-2)] px-2 py-0.5 text-[11.5px] leading-none text-[var(--tb-muted)]" title={plan}>{plan}</span>}
          <PointBadge points={task.rewardPoints} />
          {move && !task.done && <Button tone="quiet" className={quiet + ' ' + reveal + ' !text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)]'} onClick={e => {
            e.stopPropagation()
            void call('postpone', { ids: [task.id, ...(childrenRows ?? []).filter(row => !row.done).map(row => row.id)] }).then(() => toast?.('已移到今日'), () => {})
          }}>→ 今日</Button>}
        </div>
      </div>
    </div>
    {childrenRows && childrenRows.length > 0 && <div className="ml-6 mt-0.5 min-w-0 border-0 border-l-2 border-solid border-[var(--tb-border)] pl-2">
      {childrenRows.map(child => <TaskRow key={child.id} task={child} {...{ call, openDrawer, planName, move, toast }} />)}
    </div>}
  </div>
}

function habitStreak(habit: Habit, today: string) {
  const dates = new Set(habit.completedDates)
  const due = (date: string) => habit.frequencyKind !== 'weekdays' || habit.weekdays.includes(new Date(date + 'T00:00:00Z').getUTCDay())
  let count = 0
  for (let i = 0; i <= dates.size * 7 + 7; i++) {
    const date = addDays(today, -i)
    if (!due(date)) continue
    if (dates.has(date)) count++
    else if (i !== 0) break
  }
  return count
}

function HabitList({ state, call, open }: ViewProps) {
  const habits = state.docs.todos.habits.filter(row => live(row) && !row.archived)
  const doneCount = habits.filter(habit => habit.completedDates.includes(state.today)).length
  const [pending, setPending] = useState<string[]>([])
  return <Section title="每日习惯" count={habits.length ? undefined : 0}
    actions={<div className="flex items-center gap-1.5">
      {habits.length > 0 && <span className="text-[12px] font-medium tabular-nums text-[var(--tb-muted)]">{doneCount}/{habits.length}</span>}
      <Button tone="quiet" className={quiet} onClick={() => open({ type: 'habit' })}><Icon name="plus" />新建习惯</Button>
    </div>}>
    {!habits.length && <p className={muted + ' rounded-[10px] border border-dashed border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] px-3.5 py-3 text-[13px]'}>添加每天想坚持的小事，打卡会自动累计连胜。</p>}
    {habits.length > 0 && <div className="grid min-w-0 gap-1">{habits.map(habit => {
      const checked = habit.completedDates.includes(state.today)
      const streak = habitStreak(habit, state.today)
      return <div key={habit.id} data-habit-id={habit.id}
        className={'group/row flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 rounded-[9px] px-2.5 py-2 transition-colors ' +
          (checked ? 'bg-[var(--tb-success-surface)]/55' : 'hover:bg-[var(--tb-nav-hover)]')}>
        <Checkbox shape="circle" tone="success" aria-label={'打卡 ' + habit.name} checked={checked} disabled={pending.includes(habit.id)} onChange={() => {
          setPending(ids => [...ids, habit.id])
          void call('checkHabit', { id: habit.id, day: state.today }).catch(() => {}).finally(() => setPending(ids => ids.filter(id => id !== habit.id)))
        }} />
        <span className={'min-w-[min(5em,100%)] flex-1 text-[13.5px] leading-[1.45] [overflow-wrap:anywhere] ' + (checked ? 'font-medium text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]' : 'font-medium text-[var(--tb-text)]')}>{habit.name}</span>
        <span className={'inline-flex items-center gap-0.5 text-[11.5px] font-medium tabular-nums ' + (streak > 0 ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-subtle)]')}>
          {streak > 0 && <Icon name="flame" className="size-3" />}
          {streak} 天
        </span>
        <PointBadge points={habit.rewardPoints} />
        <IconButton label={'编辑习惯 ' + habit.name} className={quiet + ' ' + reveal} onClick={() => open({ type: 'habit', id: habit.id })}><Icon name="edit" /></IconButton>
      </div>
    })}</div>}
  </Section>
}

function QuickAdd({ call, input, range, draft, onDraft, selection, onReminder, focusRequest }: {
  call: Call; input: RefObject<HTMLInputElement | null>; range: TaskRange; draft: string; onDraft: (next: string) => void
  selection: QuickReminder; onReminder: (next: QuickReminder) => void; focusRequest: number
}) {
  const [adding, setAdding] = useState(false)
  const [clock, setClock] = useState(Date.now)
  const [timeOpen, setTimeOpen] = useState(false)
  const reminder = selection === undefined ? defaultTodoReminder(clock, quickDays[range]) : selection
  useEffect(() => { if (focusRequest) input.current?.focus() }, [focusRequest, input])
  useEffect(() => {
    // Let a time draft survive a minute boundary without the clock replacing the value underneath it.
    if (timeOpen) return
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      const now = Date.now()
      setClock(now)
      timer = setTimeout(refresh, 60_000 - now % 60_000)
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { clearTimeout(timer); window.removeEventListener('focus', refresh) }
  }, [selection, timeOpen, range])

  async function add() {
    const text = draft.trim()
    if (!text || adding) return
    setAdding(true)
    try {
      const now = Date.now()
      const chosen = selection === undefined ? defaultTodoReminder(now, quickDays[range]) : selection
      const planTarget = chosen?.date ?? addDays(dayKey(now), quickDays[range])
      await call('saveTodo', { text, planScope: 'day', planTarget, reminder: chosen && { ...chosen, timeZone: localZone } })
      onDraft('')
      onReminder(undefined)
      setClock(Date.now())
      input.current?.focus()
    } catch { /* The RPC wrapper shows the error. */ }
    finally { setAdding(false) }
  }

  const placeholder = range === 'today' ? '添加今日待办，按 Enter 快速录入…'
    : range === 'week' ? '添加本周待办…'
      : '添加未来待办…'
  const chip = '!bg-[var(--tb-surface-subtle)] !border-[var(--tb-border)] hover:!border-[var(--tb-border-strong)]'
  return <form data-quick-add
    className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[12px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] p-2 shadow-[var(--tb-shadow-sm)] transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--tb-warm)] focus-within:ring-3 focus-within:ring-[var(--tb-warm-surface)]"
    onSubmit={event => { event.preventDefault(); void add() }}>
    <div className="group flex min-w-0 flex-1 basis-48 items-center gap-1.5 pl-2 max-sm:basis-full">
      <Icon name="plus" className="size-4 text-[var(--tb-muted)] transition-colors group-focus-within:text-[var(--tb-warm)]" />
      <Input ref={input} aria-label="添加待办" placeholder={placeholder} value={draft} readOnly={adding} onChange={event => onDraft(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          if (!event.repeat) event.currentTarget.form?.requestSubmit()
        }}
        className="flex-1 !border-0 !bg-transparent !px-1 !py-1.5 !text-[14.5px] !shadow-none !ring-0" />
    </div>
    <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5">
      {reminder ? <>
        <DatePicker compact className={chip} name="quickReminderDate" aria-label={'提醒日期 ' + reminder.date} value={reminder.date} today={dayKey(clock)}
          disabled={adding} onChange={date => onReminder({ ...reminder, date })} />
        <TimePicker compact className={chip} name="quickReminderTime" aria-label={'提醒时间 ' + reminder.time} value={reminder.time}
          disabled={adding} onOpenChange={setTimeOpen} onChange={time => onReminder({ ...reminder, time })} />
        <IconButton label="清除提醒" disabled={adding} onClick={() => { setTimeOpen(false); onReminder(null); input.current?.focus() }}>
          <Icon name="close" className="size-3.5" />
        </IconButton>
      </> : <Button tone="quiet" disabled={adding} className="!min-h-[30px] !px-2.5 !py-1 !text-[12px]" onClick={() => onReminder(undefined)}>
        <Icon name="clock" className="size-3.5" />+30 分钟提醒
      </Button>}
      <Button type="submit" tone="primary" disabled={adding || !draft.trim()} className="!min-h-[32px] !px-3.5 !py-1">添加</Button>
    </div>
  </form>
}

export function Tasks({ state, call, open, toast, openDrawer, input, range, onRange, draft, onDraft, selection, onReminder, manageReflections, focusRequest }: ViewProps & {
  openDrawer: OpenDrawer; input: RefObject<HTMLInputElement | null>; range: TaskRange; onRange: (next: TaskRange) => void
  draft: string; onDraft: (next: string) => void; selection: QuickReminder; onReminder: (next: QuickReminder) => void
  manageReflections: () => void; focusRequest: number
}) {
  const [moving, setMoving] = useState(false)
  const { today } = state
  const all = state.docs.todos.todos.filter(live)
  const byId = new Map(all.map(row => [row.id, row]))
  const grouped: Record<TaskRange, Todo[]> = { today: [], week: [], future: [] }
  for (const task of all) if (!task.done) grouped[taskRange(task, today, byId)].push(task)
  const planNames = new Map(state.docs.todos.plans.filter(live).map(plan => [plan.id, plan.title]))
  const planName = (row: Todo) => planNames.get(row.planId ?? '')
  const overdue = grouped.today.filter(row => (taskDay(row, byId) ?? today) < today)
  const completed = all.filter(row => row.done && (row.doneAt !== null ? dayKey(row.doneAt) : taskDay(row, byId)) === today)
  const ordered = (items: Todo[]) => [...items].sort((a, b) => {
    const aDate = taskDay(a, byId) ?? '9999', bDate = taskDay(b, byId) ?? '9999'
    return aDate < bDate ? -1 : aDate > bDate ? 1 : b.createdAt - a.createdAt
  })
  const renderList = (items: Todo[], move = false) => {
    const map = new Map(items.map(row => [row.id, row]))
    const children = new Map<string, Todo[]>()
    const parents = ordered(items).filter(row => {
      if (!row.parentId || !map.has(row.parentId) || map.get(row.parentId)?.parentId) return true
      appendGroup(children, row.parentId, row)
      return false
    })
    return <div className={'min-w-0 grid gap-0.5 ' + dividers}>{parents.map(task => <TaskRow key={task.id} task={task} childrenRows={children.get(task.id)}
      {...{ call, openDrawer, move, planName, toast }} />)}</div>
  }
  const sections = new Map<string, Todo[]>()
  if (range !== 'today') for (const task of ordered(grouped[range])) {
    const date = taskDay(task, byId)
    const label = !date ? '未定日期' : range === 'future' ? (date.slice(0, 7) === today.slice(0, 7) ? '本月' : '更远 · ' + date.slice(0, 7))
      : date === addDays(today, 1) ? '明天' : '周' + weekdayLabels[new Date(date + 'T00:00:00Z').getUTCDay()] + ' ' + date.slice(5)
    appendGroup(sections, label, task)
  }

  const todayDoneCount = completed.length
  const todayPendingCount = grouped.today.length
  const heroTitle = range === 'today' ? formatMonthDay(today) : range === 'week' ? '本周安排' : '未来与待定'
  const heroSub = range === 'today'
    ? `已完成 ${todayDoneCount} 项 · 剩余 ${todayPendingCount} 项`
    : range === 'week'
      ? `未来 7 天待办 · 共 ${grouped.week.length} 项`
      : `更远排期与未定日期 · 共 ${grouped.future.length} 项`

  return <div data-tasks-view={range} className="grid min-w-0 gap-5">
    <header className="flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="grid min-w-0 gap-1">
        <div className="flex min-w-0 flex-wrap items-baseline gap-2.5">
          <h1 className="m-0 font-[family-name:var(--tb-display)] text-[24px] leading-[1.2] font-semibold tracking-[-0.02em] text-[var(--tb-text)]">
            {heroTitle}
          </h1>
          {range === 'today' && <span className="text-[14px] font-medium text-[var(--tb-muted)]">{formatWeekday(today)}</span>}
        </div>
        <p className="m-0 text-[13px] leading-[1.45] tabular-nums text-[var(--tb-muted)]">{heroSub}</p>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div role="group" aria-label="待办日期范围" className="inline-flex max-w-full flex-wrap gap-0.5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[3px]">
          {(Object.keys(ranges) as TaskRange[]).map(key => {
            const active = range === key
            return <button key={key} type="button" data-task-range={key} aria-pressed={active}
              className={'inline-flex min-h-[30px] cursor-pointer items-baseline gap-1.5 rounded-[7px] border-0 px-3 py-1 font-[inherit] text-[13px] transition-[background-color,color,box-shadow] duration-150 ' +
                (active
                  ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)]'
                  : 'bg-transparent font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}
              onClick={() => onRange(key)}>
              {ranges[key]}
              <span className={'text-[11.5px] font-medium tabular-nums ' + (active ? 'text-[var(--tb-text)]/75' : 'text-[var(--tb-subtle)]')}>{grouped[key].length}</span>
            </button>
          })}
        </div>
        <Button tone="neutral" className="!min-h-[34px] !px-3 !text-[12.5px]" onClick={() => open({ type: 'todo' })}><Icon name="plus" className="size-3.5" />新建待办</Button>
      </div>
    </header>

    {range === 'today' && <FocusHero tracker={state.settings.focusTracker} {...{ call, open }} />}

    <QuickAdd {...{ call, input, range, draft, onDraft, selection, onReminder, focusRequest }} />

    {range === 'today' ? <div className="grid min-w-0 items-start gap-6 @min-[960px]/workspace:grid-cols-[minmax(0,1fr)_344px]">
      <section className="grid min-w-0 gap-3.5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">今日待办</h2>
            <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11.5px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">
              {grouped.today.length}
            </span>
          </div>
          {todayDoneCount > 0 && todayPendingCount > 0 && <span className="text-[12px] tabular-nums text-[var(--tb-subtle)]">
            今日进度 {todayDoneCount}/{todayDoneCount + todayPendingCount}
          </span>}
        </div>

        {overdue.length > 0 && <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[10px] border border-solid border-[var(--tb-warning)]/25 bg-[var(--tb-warning-surface)] px-3.5 py-2 text-[13px] text-[var(--tb-warning)]">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Icon name="alert" className="size-3.5" />
            {overdue.length} 项待顺延
          </span>
          <Button tone="neutral" className="!min-h-7 !border-[var(--tb-warning)]/30 !bg-[var(--tb-surface)] !px-2.5 !py-0.5 !text-[12px] !text-[var(--tb-warning)]" disabled={moving} onClick={() => {
            setMoving(true)
            void call('postpone', { ids: overdue.map(row => row.id) }).then(() => toast?.('已顺延今日'), () => {}).finally(() => setMoving(false))
          }}>顺延今日</Button>
        </div>}

        {grouped.today.length ? renderList(grouped.today) : <div className="grid min-w-0 justify-items-start gap-3 rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-6 py-7 shadow-[var(--tb-shadow-sm)]">
          <div className={'grid size-10 place-items-center rounded-[11px] border border-solid ' +
            (todayDoneCount > 0
              ? 'border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
              : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
            <Icon name={todayDoneCount > 0 ? 'check' : 'today'} className="size-5" />
          </div>
          <div className="grid gap-1">
            <h3 className="m-0 font-[family-name:var(--tb-display)] text-[16px] font-semibold text-[var(--tb-text)]">
              {todayDoneCount > 0 ? '今日待办已清空' : '今天还没有待办'}
            </h3>
            <p className="m-0 max-w-[44ch] text-[13.5px] leading-[1.6] text-[var(--tb-muted)]">
              {todayDoneCount > 0
                ? `今天已完成 ${todayDoneCount} 项任务。可以进入一段专注时段，或看看本周安排。`
                : '在上方输入框快速记下今天最重要的事，或从本周安排里挑几项移到今天。'}
            </p>
          </div>
          {grouped.week.length > 0 && <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <Button tone="neutral" className="!min-h-8 !text-[12.5px]" onClick={() => onRange('week')}>
              查看本周 {grouped.week.length} 项
            </Button>
          </div>}
        </div>}

        {completed.length > 0 && <details className="group/done min-w-0 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-3 py-2">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-1 py-1 text-[13px] font-medium text-[var(--tb-muted)] select-none hover:text-[var(--tb-text)]">
            <Icon name="chevron" className="size-3.5 text-[var(--tb-subtle)] transition-transform duration-150 group-open/done:rotate-90" />
            <span>已完成 ({completed.length})</span>
          </summary>
          <div className="mt-1.5 border-0 border-t border-solid border-[var(--tb-border)] pt-1.5">
            {renderList(completed)}
          </div>
        </details>}
      </section>

      <aside className="grid min-w-0 gap-5 rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-5 shadow-[var(--tb-shadow-sm)]">
        <HabitList {...{ state, call, open, toast }} />
        <div className="border-0 border-t border-solid border-[var(--tb-border)] pt-5">
          <TodayReflections {...{ state, call, open, toast }} manage={manageReflections} />
        </div>
      </aside>
    </div> : <div className="grid min-w-0 gap-5">
      {!sections.size && <div className="grid min-w-0 justify-items-start gap-2 rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-6 py-7 shadow-[var(--tb-shadow-sm)]">
        <h3 className="m-0 font-[family-name:var(--tb-display)] text-[15.5px] font-semibold text-[var(--tb-text)]">这段时间还没有待办</h3>
        <p className={muted}>在上方输入新待办，自动排入当前时间段。</p>
      </div>}
      {[...sections].map(([label, tasks]) => <div key={label} className="rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-4 shadow-[var(--tb-shadow-sm)]">
        <Section title={label} count={tasks.length}>{renderList(tasks, true)}</Section>
      </div>)}
    </div>}
  </div>
}

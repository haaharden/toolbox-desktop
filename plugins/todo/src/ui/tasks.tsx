import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Button, Checkbox, IconButton, Input } from '@toolbox/ui'
import { addDays, dayKey, reminderDisplay, scheduledTodoDay } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { Icon } from './icons'
import { TodayReflections } from './reflections'
import { appendGroup, dividers, localTime, muted, PointBadge, quiet, reveal, Section, weekdayLabels } from './shared'
import type { Call, Open, OpenDrawer, ViewProps } from './shared'

export const ranges = { today: '今日', week: '本周', future: '未来' } as const
export type TaskRange = keyof typeof ranges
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

function FocusControl({ tracker, call, open }: { tracker: Snapshot['settings']['focusTracker']; call: Call; open: Open }) {
  const [now, setNow] = useState(Date.now)
  const [pending, setPending] = useState(false)
  const running = tracker.runningStartedAt !== null
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 350)
    return () => clearInterval(timer)
  }, [running])
  const elapsed = tracker.runningStartedAt === null ? 0 : Math.max(0, Math.floor((now - tracker.runningStartedAt) / 1000))
  const hint = '明日自动按 ' + tracker.pointsPerMinute + ' 分/分钟结算积分，月末清零。点击调整。'
  return <div data-standalone-focus className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
    <Button tone="neutral" data-focus-toggle disabled={pending} className={quiet} onClick={() => {
      setPending(true)
      void call('standaloneFocus', { action: running ? 'stop' : 'start' }).finally(() => setPending(false)).catch(() => {})
    }}>
      {running ? <span className="size-1.5 shrink-0 rounded-full bg-[var(--tb-warm)]" /> : <Icon name="play" className="size-3" />}
      <span className="tabular-nums">{running ? '停止专注 ' + stopwatch(elapsed) : '开始专注'}</span>
    </Button>
    <button data-focus-rate type="button" onClick={() => open({ type: 'focusRate' })} title={hint} aria-label={'调整专注积分。' + hint}
      className="max-w-full cursor-pointer rounded-md border-0 bg-transparent px-1 py-1 text-[11px] tabular-nums text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
      今日 {duration(tracker.todaySeconds + elapsed)} · 本月 {duration(tracker.monthSeconds + elapsed)}
    </button>
  </div>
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
    <div className="group/row grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 rounded-md px-2 py-2.5 hover:bg-[var(--tb-nav-hover)]" onClick={open}>
      <div className="pt-0.5" onClick={e => e.stopPropagation()}>
        <Checkbox aria-label={(task.done ? '重新打开 ' : '完成 ') + task.text} checked={task.done} disabled={pending} onChange={e => {
          const done = e.currentTarget.checked
          setPending(true)
          void call('toggleTodo', { id: task.id, done }).then(() => { if (done) toast?.('已完成') }, () => {}).finally(() => setPending(false))
        }} />
      </div>
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
        {editing ? <form className="min-w-[min(12rem,100%)] flex-1" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); save() }}>
          <Input name="inlineTitle" aria-label="编辑待办标题" value={draft} autoFocus className="w-full min-w-0 !py-1"
            onFocus={e => e.currentTarget.select()} onChange={e => setDraft(e.currentTarget.value)} onBlur={save}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(false) } }} />
        </form> : <button type="button" data-task-title className={'min-w-[min(10rem,100%)] flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-[14px] leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] ' + (task.done ? 'text-[var(--tb-muted)] line-through' : 'text-[var(--tb-text)]')}
          onClick={e => { e.stopPropagation(); clearTimeout(timer.current); if (!e.detail) open(); else if (e.detail === 1) timer.current = setTimeout(open, 240) }}
          onDoubleClick={e => { e.stopPropagation(); clearTimeout(timer.current); setDraft(task.text); setEditing(true) }}>{task.text}</button>}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-[var(--tb-muted)]">
          {task.reminder && <span className="inline-flex shrink-0 items-center gap-1 tabular-nums"><Icon name="clock" className="size-3" />{reminderTime != null ? localTime.format(reminderTime) : task.reminder.time}</span>}
          {plan && <span className="max-w-[12rem] truncate" title={plan}>{plan}</span>}
          <PointBadge points={task.rewardPoints} />
          {move && !task.done && <Button tone="quiet" className={quiet + ' ' + reveal} onClick={e => {
            e.stopPropagation()
            void call('postpone', { ids: [task.id, ...(childrenRows ?? []).filter(row => !row.done).map(row => row.id)] }).then(() => toast?.('已移到今日'), () => {})
          }}>→ 今日</Button>}
        </div>
      </div>
    </div>
    {childrenRows && childrenRows.length > 0 && <div className="ml-5 min-w-0 border-0 border-l border-solid border-[var(--tb-border)] pl-1">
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
  const [pending, setPending] = useState<string[]>([])
  return <Section title="每日习惯" actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'habit' })}><Icon name="plus" />新建习惯</Button>}>
    {!habits.length && <p className={muted}>添加想坚持的小事。</p>}
    <div className={dividers}>{habits.map(habit => <div key={habit.id} data-habit-id={habit.id} className="group/row flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-2">
      <Checkbox shape="circle" aria-label={'打卡 ' + habit.name} checked={habit.completedDates.includes(state.today)} disabled={pending.includes(habit.id)} onChange={() => {
        setPending(ids => [...ids, habit.id])
        void call('checkHabit', { id: habit.id, day: state.today }).catch(() => {}).finally(() => setPending(ids => ids.filter(id => id !== habit.id)))
      }} />
      <span className="min-w-[min(5em,100%)] flex-1 text-[13px] [overflow-wrap:anywhere]">{habit.name}</span>
      <span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{habitStreak(habit, state.today)} 天</span>
      <PointBadge points={habit.rewardPoints} />
      <IconButton label={'编辑习惯 ' + habit.name} className={quiet} onClick={() => open({ type: 'habit', id: habit.id })}><Icon name="edit" /></IconButton>
    </div>)}</div>
  </Section>
}

export function Tasks({ state, call, open, toast, openDrawer, input, range, onRange, draft, onDraft, manageReflections, focusRequest }: ViewProps & {
  openDrawer: OpenDrawer; input: RefObject<HTMLInputElement | null>; range: TaskRange; onRange: (next: TaskRange) => void
  draft: string; onDraft: (next: string) => void; manageReflections: () => void; focusRequest: number
}) {
  const [adding, setAdding] = useState(false)
  const [moving, setMoving] = useState(false)
  const { today } = state
  useEffect(() => { if (focusRequest) input.current?.focus() }, [focusRequest, input])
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
    return <div className={'min-w-0 ' + dividers}>{parents.map(task => <TaskRow key={task.id} task={task} childrenRows={children.get(task.id)}
      {...{ call, openDrawer, move, planName, toast }} />)}</div>
  }
  const sections = new Map<string, Todo[]>()
  if (range !== 'today') for (const task of ordered(grouped[range])) {
    const date = taskDay(task, byId)
    const label = !date ? '未定日期' : range === 'future' ? (date.slice(0, 7) === today.slice(0, 7) ? '本月' : '更远 · ' + date.slice(0, 7))
      : date === addDays(today, 1) ? '明天' : '周' + weekdayLabels[new Date(date + 'T00:00:00Z').getUTCDay()] + ' ' + date.slice(5)
    appendGroup(sections, label, task)
  }
  async function add() {
    const text = draft.trim()
    if (!text || adding) return
    setAdding(true)
    try {
      const planTarget = addDays(today, range === 'today' ? 0 : range === 'week' ? 1 : 15)
      await call('saveTodo', { text, planScope: 'day', planTarget })
      onDraft('')
      input.current?.focus()
    } catch { /* The RPC wrapper shows the error. */ }
    finally { setAdding(false) }
  }
  return <div data-tasks-view={range} className="grid min-w-0 gap-4">
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div role="group" aria-label="待办日期范围" className="inline-flex max-w-full flex-wrap gap-0.5 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[3px]">
        {(Object.keys(ranges) as TaskRange[]).map(key => <button key={key} type="button" data-task-range={key} aria-pressed={range === key}
          className={'inline-flex min-h-7 cursor-pointer items-baseline gap-1.5 rounded-[6px] border-0 px-2.5 py-1 font-[inherit] text-[13px] ' +
            (range === key ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)]' : 'bg-transparent text-[var(--tb-muted)]')}
          onClick={() => onRange(key)}>{ranges[key]}<span className="text-[11px] font-normal tabular-nums text-[var(--tb-muted)]">{grouped[key].length}</span></button>)}
      </div>
      <FocusControl tracker={state.settings.focusTracker} {...{ call, open }} />
    </header>
    <form className="flex min-w-0 items-center gap-1.5 rounded-[9px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] p-1" onSubmit={e => { e.preventDefault(); void add() }}>
      <Icon name="plus" className="ml-2 shrink-0 text-[var(--tb-muted)]" />
      <Input ref={input} aria-label="添加待办" placeholder="添加待办…" value={draft} readOnly={adding} onChange={e => onDraft(e.currentTarget.value)}
        className="min-w-0 flex-1 !border-0 !bg-transparent !shadow-none" />
      {draft.trim() && <Button type="submit" tone="quiet" disabled={adding} className={quiet}>添加 ↵</Button>}
    </form>
    {range === 'today' ? <div className="grid min-w-0 items-start gap-5 @min-[960px]/workspace:grid-cols-[minmax(0,1fr)_312px]">
      <section className="grid min-w-0 gap-2">
        <h2 className="m-0 text-sm font-semibold">今日待办</h2>
        {overdue.length > 0 && <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 rounded-[7px] bg-[var(--tb-surface-2)] px-2.5 py-1 text-[12px] text-[var(--tb-muted)]">
          <span>{overdue.length} 项待顺延</span><Button tone="quiet" className={quiet} disabled={moving} onClick={() => {
            setMoving(true)
            void call('postpone', { ids: overdue.map(row => row.id) }).then(() => toast?.('已顺延今日'), () => {}).finally(() => setMoving(false))
          }}>顺延今日</Button>
        </div>}
        {grouped.today.length ? renderList(grouped.today) : <p className={muted + ' py-3'}>今天没有待办。</p>}
        {completed.length > 0 && <details className="min-w-0 border-0 border-t border-solid border-[var(--tb-border)] pt-2">
          <summary className="cursor-pointer px-2 py-1 text-[12px] text-[var(--tb-muted)]">已完成 ({completed.length})</summary>
          {renderList(completed)}
        </details>}
      </section>
      <aside className="grid min-w-0 gap-5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5">
        <HabitList {...{ state, call, open, toast }} />
        <div className="border-0 border-t border-solid border-[var(--tb-border)] pt-3">
          <TodayReflections {...{ state, call, open, toast }} manage={manageReflections} />
        </div>
      </aside>
    </div> : <div className="grid min-w-0 gap-4">
      {!sections.size && <p className={muted + ' py-3'}>这段时间还没有待办。</p>}
      {[...sections].map(([label, tasks]) => <Section key={label} title={label}>{renderList(tasks, true)}</Section>)}
    </div>}
  </div>
}

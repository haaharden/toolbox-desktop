import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Button, Checkbox, DatePicker, formatElapsedTime, IconButton, Input, TimePicker } from '@toolbox/ui'
import { addDays, dayKey, defaultTodoReminder, localZone, reminderDisplay, scheduledTodoDay, wallParts } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { DragGrip, DropLine, sortByOrder, useSortableList } from './dnd'
import { Icon } from './icons'
import { QuickPoints } from './quickPoints'
import { TodayReflections } from './reflections'
import { appendGroup, dividers, formatMonthDay, formatWeekday, listCard, localTime, muted, PointBadge, quiet, reveal, Section, weekdayLabels } from './shared'
import type { Call, Open, OpenDrawer, ViewProps } from './shared'

export const ranges = { today: '今日', week: '本周', future: '未来' } as const
export type TaskRange = keyof typeof ranges
// Undefined follows the clock, null disables the reminder, and a selection holds both fields.
export type QuickReminder = ReturnType<typeof defaultTodoReminder> | null | undefined
const quickDays = { today: 0, week: 1, future: 15 } as const

export function taskDay(task: Todo, all?: ReadonlyMap<string, Todo>, zone = localZone): string | null {
  const date = scheduledTodoDay(task, zone)
  if (date !== null || task.planScope !== null) return date
  const parent = task.parentId && all?.get(task.parentId)
  return parent ? scheduledTodoDay(parent, zone) : null
}
export function taskRange(task: Todo, today: string, all?: ReadonlyMap<string, Todo>): TaskRange {
  const date = taskDay(task, all)
  return date === null || date > addDays(today, 7) ? 'future' : date > today ? 'week' : 'today'
}

function taskReminderSort(task: Todo, zone = localZone): { has: 0 | 1; epoch: number; time: string } {
  if (!task.reminder) return { has: 1, epoch: Infinity, time: '' }
  const epoch = reminderDisplay(task.reminder)
  const time = epoch !== null ? wallParts(epoch, zone).time : task.reminder.time
  return { has: 0, epoch: epoch ?? Infinity, time }
}

export function compareTodoSchedule(a: Todo, b: Todo, byId?: ReadonlyMap<string, Todo>, zone = localZone) {
  const aDate = taskDay(a, byId, zone) ?? '9999'
  const bDate = taskDay(b, byId, zone) ?? '9999'
  if (aDate !== bDate) return aDate < bDate ? -1 : 1
  const aRem = taskReminderSort(a, zone)
  const bRem = taskReminderSort(b, zone)
  if (aRem.has !== bRem.has) return aRem.has - bRem.has
  if (aRem.has === 0) {
    if (aRem.epoch !== bRem.epoch) return aRem.epoch - bRem.epoch
    if (aRem.time !== bRem.time) return aRem.time < bRem.time ? -1 : 1
  }
  return b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

export function sortTasks(rows: readonly Todo[], byId?: ReadonlyMap<string, Todo>, allowReorder = true, zone = localZone): Todo[] {
  const compareSchedule = (a: Todo, b: Todo) => compareTodoSchedule(a, b, byId, zone)
  if (!allowReorder) return [...rows].sort(compareSchedule)
  const manual = rows.filter(row => row.sortOrder !== undefined)
    .sort((a, b) => a.sortOrder! - b.sortOrder! || compareSchedule(a, b))
  const auto = rows.filter(row => row.sortOrder === undefined).sort(compareSchedule)
  if (!manual.length) return auto
  if (!auto.length) return manual
  const result = [...manual]
  for (const item of auto) {
    const index = result.findIndex(existing => compareSchedule(item, existing) < 0)
    if (index === -1) result.push(item)
    else result.splice(index, 0, item)
  }
  return result
}

function duration(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  return minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + minutes % 60 + 'm' : minutes + 'm'
}

function FocusWidget({ tracker, hudHidden, call, open }: { hudHidden: boolean; tracker: Snapshot['settings']['focusTracker']; call: Call; open: Open }) {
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
  const sessionStart = tracker.sessionStartedAt ?? tracker.runningStartedAt
  const sessionSeconds = sessionStart === null ? 0 : Math.max(0, Math.floor((now - sessionStart) / 1000))
  const todayTotal = tracker.todaySeconds + elapsed
  const monthTotal = tracker.monthSeconds + elapsed
  const projectedPoints = Math.floor(todayTotal / 60) * tracker.pointsPerMinute
  const hint = '明日自动按 ' + tracker.pointsPerMinute + ' 分/分钟结算积分，月末清零。点击调整。'
  const progressRatio = Math.min(1, todayTotal / (120 * 60))

  return <section data-standalone-focus aria-label="专注计时"
    className={'relative overflow-hidden rounded-[var(--tb-radius)] border border-solid px-3.5 py-3 shadow-[var(--tb-shadow-sm)] transition-[border-color,background-color,box-shadow] duration-200 ' +
      (running
        ? 'border-[var(--tb-warm-border)] bg-[linear-gradient(115deg,var(--tb-warm-surface)_0%,var(--tb-surface)_64%)]'
        : 'border-[var(--tb-border)] bg-[var(--tb-surface)]')}>
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <Button tone={running ? 'neutral' : 'warm'} data-focus-toggle disabled={pending}
        className={'!min-h-[34px] !rounded-[9px] !px-3.5 !py-1 !text-[13px] !tracking-[0.01em] ' +
          (running ? '!border-[var(--tb-warm-border)] !bg-[var(--tb-surface)] !font-semibold !text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)]' : '')}
        onClick={() => {
          setPending(true)
          void call('standaloneFocus', { action: running ? 'stop' : 'start' }).finally(() => setPending(false)).catch(() => {})
        }}>
        {running
          ? <span aria-hidden="true" className="tb-focus-pulse size-2 shrink-0 rounded-full bg-[var(--tb-warm)]" />
          : <Icon name="play" filled className="size-3" />}
        <span>{running ? '停止专注' : '开始专注'}</span>
      </Button>

      {running && hudHidden && <Button tone="quiet" onClick={() => { void call('showFocusHud').catch(() => {}) }}>
        <Icon name="eye" className="size-3.5" />显示浮窗
      </Button>}

      <div className="flex min-w-0 flex-1 flex-col items-end gap-0.5 text-right">
        {running ? <span className="font-[family-name:var(--tb-display)] text-[20px] leading-none font-semibold tracking-[-0.025em] text-[var(--tb-text)] tabular-nums">
          {formatElapsedTime(sessionSeconds)}
        </span> : tracker.pointsPerMinute > 0 && <span className="text-[11px] leading-none font-medium tabular-nums text-[var(--tb-gold)]">
          {projectedPoints > 0 ? `预计 +${projectedPoints}分` : `${tracker.pointsPerMinute} 分/分钟`}
        </span>}
        <button data-focus-rate type="button" onClick={() => open({ type: 'focusRate' })} title={hint} aria-label={'调整专注积分。' + hint}
          className="-mr-1 inline-flex max-w-full cursor-pointer items-center gap-1 rounded-[6px] border-0 bg-transparent px-1 py-0.5 text-right font-[inherit] text-[12px] leading-tight tabular-nums text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
          <Icon name="clock" className="size-3 shrink-0 text-[var(--tb-subtle)]" />
          <span className="truncate">今日 {duration(todayTotal)} · 本月 {duration(monthTotal)}</span>
        </button>
      </div>
    </div>

    {(running || todayTotal > 0) && <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--tb-surface-2)]">
      <div className="h-full bg-[var(--tb-warm)] transition-[width] duration-300"
        style={{ width: `${Math.max(progressRatio > 0 ? 4 : 0, Math.round(progressRatio * 100))}%` }} />
    </div>}
  </section>
}

function TaskRow({ task, childrenRows, call, openDrawer, planName, move, toast, sortable, onReorderSubtasks }: {
  task: Todo
  childrenRows?: Todo[]
  call: Call
  openDrawer: OpenDrawer
  planName: (item: Todo) => string | undefined
  move: boolean
  toast: ViewProps['toast']
  sortable?: ReturnType<typeof useSortableList>
  onReorderSubtasks?: (nextIds: string[]) => void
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
  const subList = childrenRows ?? []
  const subSort = useSortableList('todo:sub:' + task.id, subList.map(row => row.id), nextIds => onReorderSubtasks?.(nextIds), !onReorderSubtasks)
  const dragging = sortable?.isDragging(task.id) ?? false
  const dropPos = sortable?.dropPosition(task.id) ?? null
  const canDrag = Boolean(sortable) && !editing

  return <div data-todo-id={task.id} data-todo-row
    {...(sortable ? sortable.itemProps(task.id, { disabled: editing }) : {})}
    className={'relative min-w-0 transition-opacity duration-150 ' + (dragging ? 'opacity-40' : '')}>
    <DropLine position={dropPos} />
    <div className={'group/row relative grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 py-2.5 pr-3.5 pl-4 transition-colors duration-100 hover:bg-[var(--tb-row-hover)] ' +
      (canDrag ? 'active:cursor-grabbing' : '')}
      onClick={open}>
      {canDrag && <DragGrip className="!top-[19px] !translate-y-0" />}
      <div className="mt-[2.5px]" onClick={e => e.stopPropagation()}>
        <Checkbox tone={task.done ? 'success' : 'default'} aria-label={(task.done ? '重新打开 ' : '完成 ') + task.text} checked={task.done} disabled={pending} onChange={e => {
          const done = e.currentTarget.checked
          setPending(true)
          void call('toggleTodo', { id: task.id, done }).then(() => { if (done) toast?.('已完成') }, () => {}).finally(() => setPending(false))
        }} />
      </div>
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        {editing ? <form className="min-w-[min(12rem,100%)] flex-1" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); save() }}>
          <Input name="inlineTitle" aria-label="编辑待办标题" value={draft} autoFocus className="w-full min-w-0 !py-0.5 !text-[14px]"
            onFocus={e => e.currentTarget.select()} onChange={e => setDraft(e.currentTarget.value)} onBlur={save}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setEditing(false) } }} />
        </form> : <button type="button" data-task-title
          className={'min-w-[min(9rem,100%)] flex-1 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[14px] leading-[22px] whitespace-pre-wrap [overflow-wrap:anywhere] ' +
            (task.done ? 'text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]' : 'font-normal text-[var(--tb-text)]')}
          onClick={e => { e.stopPropagation(); clearTimeout(timer.current); if (!e.detail) open(); else if (e.detail === 1) timer.current = setTimeout(open, 220) }}
          onDoubleClick={e => { e.stopPropagation(); clearTimeout(timer.current); setDraft(task.text); setEditing(true) }}>{task.text}</button>}
        <div className="mt-[1px] ml-auto flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-1.5 text-[11.5px] text-[var(--tb-muted)]">
          {task.reminder && <span title={task.strongAlert ? '手机闹钟级强提醒' : '普通提醒'} data-reminder-kind={task.strongAlert ? 'alarm' : 'normal'}
            className={'inline-flex shrink-0 items-center gap-1 rounded-full border border-solid px-2 py-[2px] text-[11px] leading-tight tabular-nums ' +
              (task.strongAlert ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-medium text-[var(--tb-warm)]' :
                'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
            <Icon name={task.strongAlert ? 'bell' : 'clock'} className="size-3" />
            {task.strongAlert && '强提醒'}
            {reminderTime != null ? localTime.format(reminderTime) : task.reminder.time}
          </span>}
          {plan && <span className="max-w-[12rem] truncate rounded-full bg-[var(--tb-surface-2)] px-2 py-[2px] text-[11px] leading-tight text-[var(--tb-muted)]" title={plan}>{plan}</span>}
          <PointBadge points={task.rewardPoints} />
          {move && !task.done && <Button tone="quiet" className="!min-h-[24px] !-my-[1px] !gap-1 !rounded-[7px] !px-2 !py-0 !text-[11.5px] !font-medium !text-[var(--tb-subtle)] transition-[color,background-color] duration-150 group-hover/row:!text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)] hover:!text-[var(--tb-warm)]" onClick={e => {
            e.stopPropagation()
            void call('postpone', { ids: [task.id, ...subList.filter(row => !row.done).map(row => row.id)] }).then(() => toast?.('已移到今日'), () => {})
          }}>→ 今日</Button>}
        </div>
      </div>
    </div>
    {subList.length > 0 && <div className={'min-w-0 border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/55 pl-6 ' + dividers}>
      {subList.map(child => <TaskRow key={child.id} task={child} sortable={subList.length > 1 ? subSort : undefined}
        {...{ call, openDrawer, planName, move, toast }} />)}
    </div>}
  </div>
}

function TaskGroupList({ groupKey, items, move = false, byId, call, openDrawer, planName, toast, allowReorder = true }: {
  groupKey: string
  items: Todo[]
  move?: boolean
  byId: ReadonlyMap<string, Todo>
  call: Call
  openDrawer: OpenDrawer
  planName: (item: Todo) => string | undefined
  toast: ViewProps['toast']
  allowReorder?: boolean
}) {
  const ordered = (rows: Todo[]) => sortTasks(rows, byId, allowReorder)

  const map = new Map(items.map(row => [row.id, row]))
  const children = new Map<string, Todo[]>()
  const parents = ordered(items).filter(row => {
    if (!row.parentId || !map.has(row.parentId) || map.get(row.parentId)?.parentId) return true
    appendGroup(children, row.parentId, row)
    return false
  })
  const reorder = (nextIds: string[]) => { void call('reorder', { kind: 'todo', ids: nextIds }).catch(() => {}) }
  const sortable = useSortableList(groupKey, parents.map(row => row.id), reorder, !allowReorder)

  return <div className={'min-w-0 ' + dividers}>
    {parents.map(task => <TaskRow key={task.id} task={task} childrenRows={children.get(task.id)}
      sortable={allowReorder && parents.length > 1 ? sortable : undefined}
      onReorderSubtasks={allowReorder ? reorder : undefined}
      {...{ call, openDrawer, move, planName, toast }} />)}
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

const HABIT_QUICK_TIMES = ['07:30', '08:30', '09:00', '12:30', '18:00', '21:00'] as const

function HabitReminderPill({ habit, checked, call, onOpenChange }: {
  habit: Habit; checked: boolean; call: Call; onOpenChange: (open: boolean) => void
}) {
  const [busy, setBusy] = useState(false)
  if (!habit.reminderTime) return null
  return <TimePicker name={'habitReminder:' + habit.id} value={habit.reminderTime} clearable disabled={busy}
    quickTimes={HABIT_QUICK_TIMES} suggestedTime="09:00" onOpenChange={onOpenChange}
    aria-label={`${habit.name} 提醒时间 ${habit.reminderTime}，点击修改或清除`}
    onChange={next => {
      const normalized = next || null
      if (normalized === habit.reminderTime) return
      setBusy(true)
      void call('saveHabit', { id: habit.id, reminderTime: normalized }).catch(() => {}).finally(() => setBusy(false))
    }}
    renderTrigger={({ open, toggle, ref, triggerAttrs }) => <button ref={ref} type="button" disabled={busy}
      data-no-drag data-habit-reminder={habit.id} draggable={false} {...triggerAttrs}
      title={`每日 ${habit.reminderTime} 提醒，点击修改或清除`}
      onClick={event => { event.stopPropagation(); toggle() }}
      className={'inline-flex h-[20px] shrink-0 cursor-pointer items-center gap-1 rounded-full border border-solid px-1.5 font-[inherit] text-[10.5px] leading-none font-medium tabular-nums transition-[background-color,border-color,color,opacity] duration-150 disabled:cursor-default disabled:opacity-50 ' +
        (open
          ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
          : checked
            ? 'border-[var(--tb-border)]/80 bg-[var(--tb-surface-subtle)]/70 text-[var(--tb-subtle)] opacity-75 hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)] hover:opacity-100'
            : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]')}>
      <Icon name="clock" className={'size-2.5 ' + (open ? 'text-[var(--tb-warm)]' : checked ? 'text-[var(--tb-subtle)]' : 'text-[var(--tb-warm)]/80')} />
      <span>{habit.reminderTime}</span>
    </button>} />
}

function HabitList({ state, call, open }: ViewProps) {
  const habits = sortByOrder(state.docs.todos.habits.filter(row => live(row) && !row.archived))
  const doneCount = habits.filter(habit => habit.completedDates.includes(state.today)).length
  const [pending, setPending] = useState<string[]>([])
  const [openPickerId, setOpenPickerId] = useState<string | null>(null)
  const sortable = useSortableList('habit:active', habits.map(h => h.id), nextIds => {
    void call('reorder', { kind: 'habit', ids: nextIds }).catch(() => {})
  })
  return <Section title="每日习惯" count={habits.length ? undefined : 0}
    actions={<div className="flex items-center gap-1">
      {habits.length > 0 && <span className="pr-1 text-[11.5px] font-medium tabular-nums text-[var(--tb-muted)]">{doneCount}/{habits.length}</span>}
      <Button tone="quiet" className={quiet} onClick={() => open({ type: 'habit' })}><Icon name="plus" />新建</Button>
    </div>}>
    {!habits.length && <p className={muted + ' rounded-[9px] border border-dashed border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] px-3 py-2.5 text-[12.5px]'}>添加每天想坚持的小事，打卡会自动累计连胜。</p>}
    {habits.length > 0 && <div className="grid min-w-0 gap-0.5">{habits.map(habit => {
      const checked = habit.completedDates.includes(state.today)
      const streak = habitStreak(habit, state.today)
      const dragging = sortable.isDragging(habit.id)
      const pickerOpen = openPickerId === habit.id
      return <div key={habit.id} data-habit-id={habit.id}
        {...sortable.itemProps(habit.id, { disabled: pickerOpen })}
        className={'group/row relative flex min-w-0 items-center gap-1.5 rounded-[8px] py-1.5 pr-1.5 pl-2.5 transition-[background-color,opacity] duration-100 ' +
          (dragging ? 'opacity-40 ' : '') +
          (checked ? 'bg-[var(--tb-success-surface)]/50' : 'hover:bg-[var(--tb-nav-hover)]')}>
        <DropLine position={sortable.dropPosition(habit.id)} />
        {habits.length > 1 && <DragGrip className="!left-[1px]" />}
        <Checkbox shape="circle" tone="success" aria-label={'打卡 ' + habit.name} checked={checked} disabled={pending.includes(habit.id)} onChange={() => {
          setPending(ids => [...ids, habit.id])
          void call('checkHabit', { id: habit.id, day: state.today }).catch(() => {}).finally(() => setPending(ids => ids.filter(id => id !== habit.id)))
        }} />
        <span className={'min-w-0 flex-1 pl-0.5 text-[13.5px] leading-[1.45] [overflow-wrap:anywhere] ' + (checked ? 'font-normal text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]' : 'font-medium text-[var(--tb-text)]')}>{habit.name}</span>
        <HabitReminderPill habit={habit} checked={checked} call={call} onOpenChange={isOpen => setOpenPickerId(current => isOpen ? habit.id : current === habit.id ? null : current)} />
        <span className={'inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium tabular-nums ' + (streak > 0 ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-subtle)]')}>
          {streak > 0 && <Icon name="flame" className="size-3" />}
          {streak} 天
        </span>
        <PointBadge points={habit.rewardPoints} />
        <IconButton label={'编辑习惯 ' + habit.name} className={'!size-6 !min-h-6 !p-0 ' + reveal} onClick={() => open({ type: 'habit', id: habit.id })}><Icon name="edit" className="size-3.5" /></IconButton>
      </div>
    })}</div>}
  </Section>
}

function QuickComposer({ call, input, range, draft, onDraft, selection, onReminder, onClose }: {
  call: Call
  input: RefObject<HTMLInputElement | null>
  range: TaskRange
  draft: string
  onDraft: (next: string) => void
  selection: QuickReminder
  onReminder: (next: QuickReminder) => void
  onClose: () => void
}) {
  const [adding, setAdding] = useState(false)
  const [clock, setClock] = useState(Date.now)
  const [timeOpen, setTimeOpen] = useState(false)
  const reminder = selection === undefined ? defaultTodoReminder(clock, quickDays[range]) : selection

  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [input])

  useEffect(() => {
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

  const placeholder = range === 'today' ? '输入今日待办，Enter 立即添加…'
    : range === 'week' ? '输入本周待办…'
      : '输入未来待办…'

  return <form data-quick-add
    className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[11px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface)] p-1.5 shadow-[var(--tb-shadow-sm)] ring-2 ring-[var(--tb-warm-surface)]"
    onSubmit={event => { event.preventDefault(); void add() }}>
    <div className="group flex min-w-0 flex-1 basis-44 items-center gap-1.5 pl-2 max-sm:basis-full">
      <Icon name="plus" className="size-3.5 text-[var(--tb-warm)]" />
      <Input ref={input} aria-label="添加待办" placeholder={placeholder} value={draft} readOnly={adding} onChange={event => onDraft(event.currentTarget.value)}
        onKeyDown={event => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            if (!draft.trim()) onClose()
            else onDraft('')
            return
          }
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
          event.preventDefault()
          if (!event.repeat) event.currentTarget.form?.requestSubmit()
        }}
        className="flex-1 !border-0 !bg-transparent !px-1 !py-1 !text-[14px] !shadow-none !ring-0" />
    </div>
    <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1.5">
      {reminder ? <div className="inline-flex max-w-full items-center gap-0.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-[2px]">
        <DatePicker compact className="!border-0 !bg-transparent !shadow-none" name="quickReminderDate" aria-label={'提醒日期 ' + reminder.date} value={reminder.date} today={dayKey(clock)}
          disabled={adding} onChange={date => onReminder({ ...reminder, date })} />
        <span aria-hidden="true" className="h-3.5 w-px bg-[var(--tb-border)]" />
        <TimePicker compact className="!border-0 !bg-transparent !shadow-none" name="quickReminderTime" aria-label={'提醒时间 ' + reminder.time} value={reminder.time}
          disabled={adding} onOpenChange={setTimeOpen} onChange={time => onReminder({ ...reminder, time })} />
        <IconButton label="清除提醒" title="清除提醒" className="!size-6 !rounded-[6px]" disabled={adding} onClick={() => { setTimeOpen(false); onReminder(null); input.current?.focus() }}>
          <Icon name="close" className="size-3" />
        </IconButton>
      </div> : <Button tone="quiet" disabled={adding} className="!min-h-[26px] !px-2 !py-0.5 !text-[11.5px]" onClick={() => onReminder(undefined)}>
        <Icon name="clock" className="size-3" />+30 分钟提醒
      </Button>}
      <Button type="submit" tone="primary" disabled={adding || !draft.trim()} className="!min-h-[28px] !px-3 !py-0.5 !text-[12.5px]">添加</Button>
      <IconButton label="收起添加栏" title="收起 (Esc)" className="!size-7" disabled={adding} onClick={onClose}>
        <Icon name="close" className="size-3.5" />
      </IconButton>
    </div>
  </form>
}

export function Tasks({ state, call, open, toast, openDrawer, input, range, onRange, draft, onDraft, selection, onReminder, manageReflections, manageRules, focusRequest }: ViewProps & {
  openDrawer: OpenDrawer; input: RefObject<HTMLInputElement | null>; range: TaskRange; onRange: (next: TaskRange) => void
  draft: string; onDraft: (next: string) => void; selection: QuickReminder; onReminder: (next: QuickReminder) => void
  manageReflections: () => void; manageRules: () => void; focusRequest: number
}) {
  const [moving, setMoving] = useState(false)
  const [composerOpen, setComposerOpen] = useState(() => Boolean(draft.trim()))
  const handledFocus = useRef(0)

  useEffect(() => {
    if (focusRequest > handledFocus.current) {
      handledFocus.current = focusRequest
      setComposerOpen(true)
      requestAnimationFrame(() => input.current?.focus())
    }
  }, [focusRequest, input])

  const showComposer = composerOpen || Boolean(draft.trim())

  const { today } = state
  const all = state.docs.todos.todos.filter(live)
  const byId = new Map(all.map(row => [row.id, row]))
  const grouped: Record<TaskRange, Todo[]> = { today: [], week: [], future: [] }
  for (const task of all) if (!task.done) grouped[taskRange(task, today, byId)].push(task)
  const planNames = new Map(state.docs.todos.plans.filter(live).map(plan => [plan.id, plan.title]))
  const planName = (row: Todo) => planNames.get(row.planId ?? '')
  const overdue = grouped.today.filter(row => (taskDay(row, byId) ?? today) < today)
  const completed = all.filter(row => row.done && (row.doneAt !== null ? dayKey(row.doneAt) : taskDay(row, byId)) === today)

  const sections = new Map<string, Todo[]>()
  if (range !== 'today') {
    const dated = sortTasks(grouped[range], byId, false)
    for (const task of dated) {
      const date = taskDay(task, byId)
      const label = !date ? '未定日期' : range === 'future' ? (date.slice(0, 7) === today.slice(0, 7) ? '本月' : '更远 · ' + date.slice(0, 7))
        : date === addDays(today, 1) ? '明天' : '周' + weekdayLabels[new Date(date + 'T00:00:00Z').getUTCDay()] + ' ' + date.slice(5)
      appendGroup(sections, label, task)
    }
  }

  const todayDoneCount = completed.length
  const todayPendingCount = grouped.today.length
  const todayTotalCount = todayDoneCount + todayPendingCount

  const openComposer = () => {
    setComposerOpen(true)
    requestAnimationFrame(() => input.current?.focus())
  }

  const rangeHeader = <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
      <div role="group" aria-label="待办日期范围"
        className="inline-flex max-w-full flex-wrap gap-0.5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[3px]">
        {(Object.keys(ranges) as TaskRange[]).map(key => {
          const active = range === key
          return <button key={key} type="button" data-task-range={key} aria-pressed={active}
            className={'inline-flex min-h-[28px] cursor-pointer items-baseline gap-1.5 rounded-[7px] border-0 px-3 py-1 font-[inherit] text-[13px] transition-[background-color,color,box-shadow] duration-150 ' +
              (active
                ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
                : 'bg-transparent font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}
            onClick={() => onRange(key)}>
            {ranges[key]}
            <span className={'text-[11.5px] font-medium tabular-nums ' + (active ? 'text-[var(--tb-text)]/80' : 'text-[var(--tb-subtle)]')}>{grouped[key].length}</span>
          </button>
        })}
      </div>

      {range === 'today' && <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--tb-muted)]">
        <span className="font-medium text-[var(--tb-text)]/85">{formatMonthDay(today)}</span>
        <span className="text-[var(--tb-subtle)]">{formatWeekday(today)}</span>
        {todayDoneCount > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tb-success-surface)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--tb-success)]">
          <Icon name="check" className="size-3" />
          {todayDoneCount}/{todayTotalCount}
        </span>}
      </div>}
    </div>

    <div className="flex shrink-0 items-center gap-1.5">
      <Button tone="primary" data-quick-add-trigger title="添加待办 (N / Ctrl+N)"
        className="!min-h-[30px] !rounded-[8px] !px-2.5 !py-1 !text-[12.5px]"
        onClick={openComposer}>
        <Icon name="plus" className="size-3.5" />添加
      </Button>
      <IconButton label="完整新建待办" title="完整新建待办（重复/规划/积分）"
        className="!size-[30px] !border-[var(--tb-border)] !bg-[var(--tb-surface)] hover:!border-[var(--tb-border-strong)]"
        onClick={() => open({ type: 'todo' })}>
        <Icon name="more" className="size-3.5" />
      </IconButton>
    </div>
  </div>

  const composerNode = showComposer && <QuickComposer {...{ call, input, range, draft, onDraft, selection, onReminder }}
    onClose={() => { setComposerOpen(false); if (!draft.trim()) onReminder(undefined) }} />

  return <div data-tasks-view={range} className="grid min-w-0 gap-4">
    {range === 'today' ? <div className="grid min-w-0 items-start gap-5 @min-[920px]/workspace:grid-cols-[minmax(0,1fr)_332px]">
      <section className="grid min-w-0 gap-3">
        {rangeHeader}
        {composerNode}

        {overdue.length > 0 && <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[10px] border border-solid border-[var(--tb-warning)]/25 bg-[var(--tb-warning-surface)] px-3.5 py-2 text-[12.5px] text-[var(--tb-warning)]">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Icon name="alert" className="size-3.5" />
            {overdue.length} 项待顺延
          </span>
          <Button tone="neutral" className="!min-h-[26px] !border-[var(--tb-warning)]/30 !bg-[var(--tb-surface)] !px-2.5 !py-0.5 !text-[12px] !text-[var(--tb-warning)]" disabled={moving} onClick={() => {
            setMoving(true)
            void call('postpone', { ids: overdue.map(row => row.id) }).then(() => toast?.('已顺延今日'), () => {}).finally(() => setMoving(false))
          }}>顺延今日</Button>
        </div>}

        {grouped.today.length ? <div className={listCard}>
          <TaskGroupList groupKey="todo:today" items={grouped.today} {...{ byId, call, openDrawer, planName, toast }} />
        </div> : <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-3.5 shadow-[var(--tb-shadow-sm)]">
          <div className="flex min-w-0 items-center gap-3">
            <span className={'grid size-8 shrink-0 place-items-center rounded-[9px] border border-solid ' +
              (todayDoneCount > 0
                ? 'border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
              <Icon name={todayDoneCount > 0 ? 'check' : 'today'} className="size-4" />
            </span>
            <div className="grid min-w-0 gap-0.5">
              <span className="text-[14px] font-semibold text-[var(--tb-text)]">
                {todayDoneCount > 0 ? '今日待办已清空' : '今日暂无待办'}
              </span>
              <span className="text-[12.5px] text-[var(--tb-muted)]">
                {todayDoneCount > 0 ? `已完成 ${todayDoneCount} 项，按 N 随时补充或看看本周安排。` : '按 N 快速添加，或从本周安排里挑几项移到今天。'}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {grouped.week.length > 0 && <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => onRange('week')}>
              本周 {grouped.week.length} 项
            </Button>}
            <Button tone="quiet" className={quiet + ' !text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)]'} onClick={openComposer}>
              <Icon name="plus" className="size-3.5" />记一件
            </Button>
          </div>
        </div>}

        {completed.length > 0 && <details className="group/done min-w-0 overflow-hidden rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2 text-[12.5px] font-medium text-[var(--tb-muted)] select-none transition-colors hover:text-[var(--tb-text)]">
            <Icon name="chevron" className="size-3.5 text-[var(--tb-subtle)] transition-transform duration-150 group-open/done:rotate-90" />
            <span>今日已完成</span>
            <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-[var(--tb-muted)]">{completed.length}</span>
          </summary>
          <div className="border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface)]/55">
            <TaskGroupList groupKey="todo:done" items={completed} allowReorder={false} {...{ byId, call, openDrawer, planName, toast }} />
          </div>
        </details>}
        <QuickPoints {...{ state, call, open, toast, manageRules }} />
      </section>

      <aside className="grid min-w-0 gap-3.5">
        <FocusWidget tracker={state.settings.focusTracker} hudHidden={state.focusHudHidden} {...{ call, open }} />
        <div className="grid min-w-0 gap-4 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-4 shadow-[var(--tb-shadow-sm)]">
          <HabitList {...{ state, call, open, toast }} />
          <div className="border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-3.5">
            <TodayReflections {...{ state, call, open, toast }} manage={manageReflections} />
          </div>
        </div>
      </aside>
    </div> : <div className="grid min-w-0 gap-3.5">
      {rangeHeader}
      {composerNode}
      {!sections.size ? <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-4 shadow-[var(--tb-shadow-sm)]">
        <div className="grid gap-0.5">
          <span className="text-[14px] font-semibold text-[var(--tb-text)]">这段时间还没有待办</span>
          <span className="text-[12.5px] text-[var(--tb-muted)]">点击「添加」或按 N 安排新任务。</span>
        </div>
        <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={openComposer}><Icon name="plus" className="size-3.5" />添加待办</Button>
      </div> : <div data-task-sections className="grid min-w-0 gap-3.5">
        {[...sections].map(([label, tasks]) => <div key={label} className={listCard}>
          <div className="flex items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-4 py-2.5">
            <h3 className="m-0 font-[family-name:var(--tb-display)] text-[13px] font-semibold tracking-[-0.005em] text-[var(--tb-text)]">{label}</h3>
            <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{tasks.length}</span>
          </div>
          <TaskGroupList groupKey={'todo:sec:' + range + ':' + label} items={tasks} move {...{ byId, call, openDrawer, planName, toast }} />
        </div>)}
      </div>}
    </div>}
  </div>
}

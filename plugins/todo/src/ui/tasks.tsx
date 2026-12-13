import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Button, Checkbox, DatePicker, formatElapsedTime, IconButton, Input, TimePicker } from '@toolbox/ui'
import { addDays, dayKey, defaultTodoReminder, localZone, reminderDisplay, scheduledTodoDay, wallParts } from '../dates'
import { live } from '../model'
import type { Snapshot, Todo } from '../model'
import { DragGrip, DropLine, useSortableList } from './dnd'
import { Icon } from './icons'
import { QuickPoints } from './quickPoints'
import { TodayReflections } from './reflections'
import { appendGroup, dividers, formatMonthDay, formatWeekday, listCard, localTime, PointBadge, quiet } from './shared'
import type { Call, Open, OpenDrawer, ViewProps } from './shared'

export const ranges = { today: '今日', week: '周任务', future: '未来' } as const
export type TaskRange = keyof typeof ranges
// Undefined follows the clock, null disables the reminder, and a selection holds both fields.
export type QuickReminder = ReturnType<typeof defaultTodoReminder> | null | undefined
const quickDays = { today: 0, week: 0, future: 1 } as const
const WEEKDAY_NAMES_MON = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const

function weekMondayOf(date: string): string {
  const wd = new Date(date + 'T00:00:00Z').getUTCDay()
  return addDays(date, -((wd + 6) % 7))
}

function diffDaysUtc(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000)
}

function todoOccursOnDay(task: Todo, day: string, byId: ReadonlyMap<string, Todo>): boolean {
  const direct = taskDay(task, byId)
  if (direct === day) return true
  const rem = task.reminder
  if (!rem || rem.repeat.kind === 'none') return false
  const activeStart = rem.nextAt != null ? dayKey(rem.nextAt, localZone) : rem.date
  const anchor = rem.date || activeStart
  if (!anchor || !activeStart || day < activeStart) return false
  const interval = Math.max(1, rem.repeat.interval || 1)
  const kind = rem.repeat.kind
  if (kind === 'daily') {
    const diff = diffDaysUtc(anchor, day)
    return diff >= 0 && diff % interval === 0
  }
  if (kind === 'weekly') {
    const weekDiff = Math.floor(diffDaysUtc(weekMondayOf(anchor), weekMondayOf(day)) / 7)
    if (weekDiff < 0 || weekDiff % interval !== 0) return false
    const wd = new Date(day + 'T00:00:00Z').getUTCDay()
    const anchorWd = new Date(anchor + 'T00:00:00Z').getUTCDay()
    const allowed = rem.repeat.weekdays.length > 0 ? rem.repeat.weekdays : [anchorWd]
    return allowed.includes(wd)
  }
  const [ay = 2026, am = 1, ad = 1] = anchor.split('-').map(Number)
  const [ty = 2026, tm = 1, td = 1] = day.split('-').map(Number)
  if (kind === 'monthly') {
    const monthDiff = (ty - ay) * 12 + (tm - am)
    if (monthDiff < 0 || monthDiff % interval !== 0) return false
    const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate()
    return td === Math.min(ad, lastDay)
  }
  if (kind === 'yearly') {
    const yearDiff = ty - ay
    if (yearDiff < 0 || yearDiff % interval !== 0 || tm !== am) return false
    const lastDay = new Date(Date.UTC(ty, tm, 0)).getUTCDate()
    return td === Math.min(ad, lastDay)
  }
  return false
}

export function taskDay(task: Todo, all?: ReadonlyMap<string, Todo>, zone = localZone): string | null {
  const date = scheduledTodoDay(task, zone)
  if (date !== null || task.planScope !== null) return date
  const parent = task.parentId && all?.get(task.parentId)
  return parent ? scheduledTodoDay(parent, zone) : null
}
export function taskRange(task: Todo, today: string, all?: ReadonlyMap<string, Todo>): TaskRange {
  const date = taskDay(task, all)
  return date === null || date > today ? 'future' : 'today'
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

const TASKS_FOLDED_KEY = 'tb:tasks:folded'
const TASKS_PRIVACY_KEY = 'tb:tasks:privacy'
function readFlag(key: string) {
  try { return localStorage.getItem(key) === '1' } catch { return false }
}
function maskPreview(text: string): string {
  const chars = Array.from(text.trim())
  if (chars.length <= 2) return chars.join('')
  const keep = chars.length <= 4 ? 2 : 4
  return chars.slice(0, keep).join('') + '···'
}

function TaskRow({ task, childrenRows, call, openDrawer, planName, toast, sortable, onReorderSubtasks, privacyPeek = false, projectedFuture = false }: {
  task: Todo
  childrenRows?: Todo[]
  call: Call
  openDrawer: OpenDrawer
  planName: (item: Todo) => string | undefined
  toast: ViewProps['toast']
  sortable?: ReturnType<typeof useSortableList>
  onReorderSubtasks?: (nextIds: string[]) => void
  privacyPeek?: boolean
  projectedFuture?: boolean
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
    <div className={'group/row relative grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 py-2.5 pr-3.5 pl-6 transition-colors duration-100 hover:bg-[var(--tb-row-hover)] ' +
      (canDrag ? 'active:cursor-grabbing' : '')}
      onClick={open}>
      {canDrag && <DragGrip className="!top-[14px] !translate-y-0" />}
      <div className="mt-[2.5px]" onClick={e => e.stopPropagation()}>
        {projectedFuture ? <span title="未来重复预告（点击任务可编辑）"
          className="inline-flex size-4 items-center justify-center rounded-[5px] border border-dashed border-[var(--tb-border-strong)] text-[10px] text-[var(--tb-subtle)]">↻</span>
          : <Checkbox tone={task.done ? 'success' : 'default'} aria-label={(task.done ? '重新打开 ' : '完成 ') + task.text} checked={task.done} disabled={pending} onChange={e => {
            const done = e.currentTarget.checked
            setPending(true)
            void call('toggleTodo', { id: task.id, done }).then(() => { if (done) toast?.('已完成') }, () => {}).finally(() => setPending(false))
          }} />}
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
          onDoubleClick={e => { e.stopPropagation(); clearTimeout(timer.current); setDraft(task.text); setEditing(true) }}>{privacyPeek ? maskPreview(task.text) : task.text}</button>}
        <div className="mt-[1px] ml-auto flex min-w-0 shrink-0 flex-wrap items-center justify-end gap-1.5 text-[11.5px] text-[var(--tb-muted)] empty:hidden">
          {task.reminder && <span title={task.strongAlert ? '手机闹钟级强提醒' : '普通提醒'} data-reminder-kind={task.strongAlert ? 'alarm' : 'normal'}
            className={'inline-flex shrink-0 items-center gap-1 rounded-full border border-solid px-2 py-[2px] text-[11px] leading-tight tabular-nums ' +
              (task.strongAlert ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-medium text-[var(--tb-warm)]' :
                'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
            {task.strongAlert ? <Icon name="bell" className="size-3" /> : <Icon name="clock" className="size-3 text-[var(--tb-subtle)]" />}
            {task.strongAlert && '强提醒'}
            {reminderTime != null ? localTime.format(reminderTime) : task.reminder.time}
          </span>}
          {plan && !privacyPeek && <span className="max-w-[12rem] truncate rounded-full bg-[var(--tb-surface-2)] px-2 py-[2px] text-[11px] leading-tight text-[var(--tb-muted)]" title={plan}>{plan}</span>}
          <PointBadge points={task.rewardPoints} />
        </div>
      </div>
    </div>
    {subList.length > 0 && <div className={'min-w-0 border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/55 pl-6 ' + dividers}>
      {subList.map(child => <TaskRow key={child.id} task={child} sortable={subList.length > 1 ? subSort : undefined}
        {...{ call, openDrawer, planName, toast, privacyPeek }} />)}
    </div>}
  </div>
}

function TaskGroupList({ groupKey, items, byId, call, openDrawer, planName, toast, allowReorder = true, privacyPeek = false, occurrenceDay }: {
  groupKey: string
  items: Todo[]
  byId: ReadonlyMap<string, Todo>
  call: Call
  openDrawer: OpenDrawer
  planName: (item: Todo) => string | undefined
  toast: ViewProps['toast']
  allowReorder?: boolean
  privacyPeek?: boolean
  occurrenceDay?: string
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
    {parents.map(task => {
      const directDay = occurrenceDay ? taskDay(task, byId) : null
      const projectedFuture = Boolean(
        occurrenceDay && task.reminder && task.reminder.repeat.kind !== 'none' && directDay && occurrenceDay !== directDay,
      )
      return <TaskRow key={task.id} task={task} childrenRows={children.get(task.id)}
        sortable={allowReorder && parents.length > 1 ? sortable : undefined}
        onReorderSubtasks={allowReorder ? reorder : undefined}
        projectedFuture={projectedFuture}
        {...{ call, openDrawer, planName, toast, privacyPeek }} />
    })}
  </div>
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

  const placeholder = range === 'today' ? '输入今日待办，Enter 立即添加…' : '输入未来待办，Enter 立即添加…'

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
  const [tasksFolded, setTasksFolded] = useState(() => readFlag(TASKS_FOLDED_KEY))
  const [privacyPeek, setPrivacyPeek] = useState(() => readFlag(TASKS_PRIVACY_KEY))
  const [weekOffset, setWeekOffset] = useState(0)
  const [weekAddDay, setWeekAddDay] = useState<string | null>(null)
  const [weekAddText, setWeekAddText] = useState('')
  const [weekAdding, setWeekAdding] = useState(false)
  const handledFocus = useRef(0)

  const toggleFolded = () => {
    setTasksFolded(prev => {
      const next = !prev
      try { localStorage.setItem(TASKS_FOLDED_KEY, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }
  const togglePrivacy = () => {
    setPrivacyPeek(prev => {
      const next = !prev
      try { localStorage.setItem(TASKS_PRIVACY_KEY, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }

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

  const viewedMonday = addDays(weekMondayOf(today), weekOffset * 7)
  const viewedWeekDays = Array.from({ length: 7 }, (_, i) => addDays(viewedMonday, i))
  const weekTasksByDay = viewedWeekDays.map((day, idx) => {
    const rows = sortTasks(
      all.filter(task => !task.done && task.parentId === null && todoOccursOnDay(task, day, byId)),
      byId,
      false,
    )
    return { day, weekdayLabel: WEEKDAY_NAMES_MON[idx]!, tasks: rows }
  })
  const viewedWeekTaskCount = weekTasksByDay.reduce((sum, d) => sum + d.tasks.length, 0)
  grouped.week = weekTasksByDay.flatMap(d => d.tasks)

  const planNames = new Map(state.docs.todos.plans.filter(live).map(plan => [plan.id, plan.title]))
  const planName = (row: Todo) => planNames.get(row.planId ?? '')
  const overdue = grouped.today.filter(row => (taskDay(row, byId) ?? today) < today)
  const completed = all.filter(row => row.done && (row.doneAt !== null ? dayKey(row.doneAt) : taskDay(row, byId)) === today)

  const sections = new Map<string, Todo[]>()
  if (range === 'future') {
    const dated = sortTasks(grouped.future, byId, false)
    const tomorrow = addDays(today, 1)
    const weekEnd = addDays(today, 7)
    for (const task of dated) {
      const date = taskDay(task, byId)
      const label = !date ? '未定日期'
        : date === tomorrow ? '明天'
          : date <= weekEnd ? '近七日'
            : date.slice(0, 7) === today.slice(0, 7) ? '本月'
              : '更远 · ' + date.slice(0, 7)
      appendGroup(sections, label, task)
    }
  }

  async function addWeekDayTask(day: string) {
    const text = weekAddText.trim()
    if (!text || weekAdding) return
    setWeekAdding(true)
    try {
      await call('saveTodo', { text, planScope: 'day', planTarget: day, reminder: null })
      setWeekAddText('')
      setWeekAddDay(null)
    } catch { /* RPC wrapper shows error */ }
    finally { setWeekAdding(false) }
  }

  const weekLabel = weekOffset === 0 ? '本周'
    : weekOffset === 1 ? '下周'
      : weekOffset === -1 ? '上周'
        : weekOffset > 1 ? `${weekOffset}周后` : `${Math.abs(weekOffset)}周前`
  const weekSpanText = `${formatMonthDay(viewedWeekDays[0]!)} – ${formatMonthDay(viewedWeekDays[6]!)}`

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
            <span className={'text-[11.5px] font-medium tabular-nums ' + (active ? 'text-[var(--tb-text)]/80' : 'text-[var(--tb-subtle)]')}>
              {key === 'week' ? viewedWeekTaskCount : grouped[key].length}
            </span>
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
      <IconButton label={privacyPeek ? '关闭防窥简显' : '开启防窥简显（只看前几个字）'}
        title={privacyPeek ? '已开启防窥简显（只显示前几个字），点击恢复全文' : '防窥简显：只显示待办前几个字'}
        data-tasks-privacy-toggle aria-pressed={privacyPeek}
        className={'!size-[30px] !border ' + (privacyPeek
          ? '!border-[var(--tb-warm-border)] !bg-[var(--tb-warm-surface)] !text-[var(--tb-warm)]'
          : '!border-[var(--tb-border)] !bg-[var(--tb-surface)] hover:!border-[var(--tb-border-strong)]')}
        onClick={togglePrivacy}>
        <Icon name="eye" className="size-3.5" />
      </IconButton>
      <IconButton label={tasksFolded ? '展开待办列表' : '一键折叠待办'}
        title={tasksFolded ? '点击展开待办列表' : '一键折叠待办列表'}
        data-tasks-fold-toggle aria-pressed={tasksFolded}
        className={'!size-[30px] !border ' + (tasksFolded
          ? '!border-[var(--tb-warm-border)] !bg-[var(--tb-warm-surface)] !text-[var(--tb-warm)]'
          : '!border-[var(--tb-border)] !bg-[var(--tb-surface)] hover:!border-[var(--tb-border-strong)]')}
        onClick={toggleFolded}>
        <Icon name="chevron" className={'size-3.5 transition-transform duration-150 ' + (tasksFolded ? '' : 'rotate-90')} />
      </IconButton>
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

        {grouped.today.length ? (tasksFolded ? <button type="button" data-tasks-folded-bar onClick={toggleFolded}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-2.5 text-left font-[inherit] text-[13px] text-[var(--tb-muted)] shadow-[var(--tb-shadow-sm)] transition-colors hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]">
          <span className="inline-flex items-center gap-2 font-medium text-[var(--tb-text)]">
            <Icon name="chevron" className="size-3.5 text-[var(--tb-subtle)]" />
            今日待办已折叠
          </span>
          <span className="text-[12px] tabular-nums">{grouped.today.length} 项 · 点击展开</span>
        </button> : <div className={listCard}>
          <TaskGroupList groupKey="todo:today" items={grouped.today} {...{ byId, call, openDrawer, planName, toast, privacyPeek }} />
        </div>) : <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-3.5 shadow-[var(--tb-shadow-sm)]">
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
                {todayDoneCount > 0 ? `已完成 ${todayDoneCount} 项，按 N 随时补充或看看未来安排。` : '按 N 快速添加，或从未来安排里挑几项移到今天。'}
              </span>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {grouped.future.length > 0 && <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => onRange('future')}>
              未来 {grouped.future.length} 项
            </Button>}
            <Button tone="quiet" className={quiet + ' !text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)]'} onClick={openComposer}>
              <Icon name="plus" className="size-3.5" />记一件
            </Button>
          </div>
        </div>}

        {completed.length > 0 && <details className="group/done min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-[12.5px] font-medium text-[var(--tb-muted)] select-none transition-colors hover:text-[var(--tb-text)]">
            <Icon name="chevron" className="size-3.5 text-[var(--tb-subtle)] transition-transform duration-150 group-open/done:rotate-90" />
            <span>今日已完成</span>
            <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-[var(--tb-muted)]">{completed.length}</span>
          </summary>
          <div className="border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/55">
            <TaskGroupList groupKey="todo:done" items={completed} allowReorder={false} {...{ byId, call, openDrawer, planName, toast, privacyPeek }} />
          </div>
        </details>}
      </section>

      <aside className="grid min-w-0 gap-3.5">
        <FocusWidget tracker={state.settings.focusTracker} hudHidden={state.focusHudHidden} {...{ call, open }} />
        <QuickPoints {...{ state, call, open, toast, manageRules }} />
        <div className="grid min-w-0 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-3.5 shadow-[var(--tb-shadow-sm)]">
          <TodayReflections {...{ state, call, open, toast }} manage={manageReflections} />
        </div>
      </aside>
    </div> : range === 'week' ? <div data-week-schedule className="grid min-w-0 gap-3.5">
      {rangeHeader}
      {composerNode}

      {/* Week Switcher Bar: 上周 / 本周 / 下周 */}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3.5 py-2.5 shadow-[var(--tb-shadow-sm)]">
        <div className="flex items-center gap-1.5">
          <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => setWeekOffset(v => v - 1)}>
            <Icon name="back" className="size-3.5" />上一周
          </Button>
          <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => setWeekOffset(v => v + 1)}>
            下一周<Icon name="chevron" className="size-3.5" />
          </Button>
          {weekOffset !== 0 && <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px] !text-[var(--tb-warm)]" onClick={() => setWeekOffset(0)}>
            回到本周
          </Button>}
        </div>
        <div className="flex items-baseline gap-2">
          <span className="font-[family-name:var(--tb-display)] text-[14px] font-semibold text-[var(--tb-text)]">{weekLabel}</span>
          <span className="text-[12px] tabular-nums text-[var(--tb-muted)]">{weekSpanText}</span>
          <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">{viewedWeekTaskCount} 项</span>
        </div>
      </div>

      {/* Monday -> Sunday 7-day breakdown */}
      <div className="grid min-w-0 gap-2.5">
        {weekTasksByDay.map(({ day, weekdayLabel, tasks }) => {
          const isTodayDay = day === today
          const isPast = day < today
          const addingHere = weekAddDay === day
          return <div key={day} data-week-day={day}
            className={'min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)] ' +
              (isTodayDay ? 'border-[var(--tb-warm-border)]' : 'border-[var(--tb-border)]')}>
            <div className={'flex items-center justify-between gap-2 px-4 py-2 ' +
              (isTodayDay ? 'bg-[var(--tb-warm-surface)]/55' : 'bg-[var(--tb-surface-subtle)]/70') +
              (tasks.length > 0 || addingHere ? ' border-0 border-b border-solid border-[var(--tb-border-subtle)]' : '')}>
              <div className="flex min-w-0 items-center gap-2">
                <span className={'font-[family-name:var(--tb-display)] text-[13.5px] font-semibold ' +
                  (isTodayDay ? 'text-[var(--tb-warm)]' : isPast ? 'text-[var(--tb-muted)]' : 'text-[var(--tb-text)]')}>
                  {weekdayLabel}
                </span>
                <span className="text-[12px] tabular-nums text-[var(--tb-muted)]">{formatMonthDay(day)}</span>
                {isTodayDay && <span className="rounded-full bg-[var(--tb-warm)] px-1.5 py-[1px] text-[10px] font-semibold text-white">今天</span>}
                {tasks.length > 0 && <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">{tasks.length}</span>}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" onClick={() => { setWeekAddDay(addingHere ? null : day); setWeekAddText('') }}
                  title={'在' + weekdayLabel + '快速添加待办'}
                  className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded-[6px] border-0 bg-transparent px-1.5 font-[inherit] text-[11.5px] text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
                  <Icon name="plus" className="size-3" />添加
                </button>
                <IconButton label={'在' + weekdayLabel + '完整新建'} title="完整新建（可设重复/提醒）"
                  className="!size-6 !min-h-6 !p-0 text-[var(--tb-subtle)] hover:text-[var(--tb-text)]"
                  onClick={() => open({ type: 'todo', date: day })}>
                  <Icon name="more" className="size-3" />
                </IconButton>
              </div>
            </div>

            {addingHere && <form className="flex items-center gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/40 px-4 py-2"
              onSubmit={e => { e.preventDefault(); void addWeekDayTask(day) }}>
              <Input autoFocus value={weekAddText} onChange={e => setWeekAddText(e.currentTarget.value)}
                placeholder={`安排到 ${weekdayLabel} (${formatMonthDay(day)})，Enter 保存…`}
                disabled={weekAdding} className="min-w-0 flex-1 !py-1 !text-[13px]" />
              <Button type="submit" tone="primary" disabled={weekAdding || !weekAddText.trim()} className="!min-h-7 !px-2.5 !text-[12px]">加入</Button>
              <IconButton label="取消" className="!size-6" onClick={() => { setWeekAddDay(null); setWeekAddText('') }}><Icon name="close" className="size-3" /></IconButton>
            </form>}

            {tasks.length === 0 ? (!addingHere && <div className="px-4 py-2 text-[12px] text-[var(--tb-subtle)]">暂无安排</div>)
              : tasksFolded ? <div className="px-4 py-2 text-[12px] text-[var(--tb-muted)]">{tasks.length} 项待办（已折叠）</div>
                : <TaskGroupList groupKey={'todo:week:' + day} items={tasks} allowReorder={false} occurrenceDay={day} {...{ byId, call, openDrawer, planName, toast, privacyPeek }} />}
          </div>
        })}
      </div>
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
          <button type="button" onClick={tasksFolded ? toggleFolded : undefined}
            className={'flex w-full items-center justify-between gap-2 border-0 bg-[var(--tb-surface-subtle)]/70 px-4 py-2.5 text-left font-[inherit] ' +
              (tasksFolded ? 'cursor-pointer hover:bg-[var(--tb-surface-subtle)]' : 'border-b border-solid border-[var(--tb-border-subtle)]')}>
            <h3 className="m-0 font-[family-name:var(--tb-display)] text-[13px] font-semibold tracking-[-0.005em] text-[var(--tb-text)]">{label}</h3>
            <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{tasks.length}</span>
          </button>
          {!tasksFolded && <TaskGroupList groupKey={'todo:sec:' + range + ':' + label} items={tasks} {...{ byId, call, openDrawer, planName, toast, privacyPeek }} />}
        </div>)}
      </div>}
    </div>}
  </div>
}

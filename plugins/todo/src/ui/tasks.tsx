import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Button, Checkbox, DatePicker, motionEnabled, SegmentTrack, Strike, IconButton, Input, TimePicker } from '@toolbox/ui'
import { dayKey, defaultTodoReminder, localZone, reminderDisplay } from '../dates'
import { sortTasks, taskDay, taskLists } from '../domain/taskSchedule'
import { running } from '../contracts/focus'
import { live } from '../model'
import type { Snapshot, Todo } from '../model'
import { DragGrip, DropLine, useSortableList } from './dnd'
import { Icon } from './icons'
import { FocusWidget } from './focusTimer'
import { RhythmTableView, type RhythmKind } from './rhythmTables'
import { appendGroup, dividers, formatMonthDay, formatWeekday, listCard, localTime, quiet } from './shared'
import type { Call, OpenDrawer, ViewProps } from './shared'

export const ranges = { today: '今日', week: '周任务', future: '所有', habits: '习惯' } as const
export type TaskRange = keyof typeof ranges
export type QuickReminder = ReturnType<typeof defaultTodoReminder> | undefined
const dateHeader = 'rounded-t-[calc(var(--tb-radius)-1px)] border-0 border-solid border-[var(--tb-border-subtle)]'
const WEEKDAY_NAMES_MON = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'] as const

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

type TaskFocus = { start?: (id: string) => void; activeId?: string }

function TaskRow({ task, childrenRows, call, openDrawer, planName, toast, focus, sortable, onReorderSubtasks, privacyPeek = false, projectedFuture = false }: {
  task: Todo
  childrenRows?: Todo[]
  call: Call
  openDrawer: OpenDrawer
  planName: (item: Todo) => string | undefined
  toast: ViewProps['toast']
  focus?: TaskFocus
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
  const title = privacyPeek ? maskPreview(task.text) : task.text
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
          : <Checkbox tone={task.done ? 'success' : 'default'} aria-label={(task.done ? '重新打开 ' : '完成 ') + title} checked={task.done} disabled={pending} onChange={e => {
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
            (task.done ? 'text-[var(--tb-muted)]' : 'font-normal text-[var(--tb-text)]')}
          onClick={e => { e.stopPropagation(); clearTimeout(timer.current); if (!e.detail) open(); else if (e.detail === 1) timer.current = setTimeout(open, 220) }}
          onDoubleClick={e => { e.stopPropagation(); clearTimeout(timer.current); setDraft(task.text); setEditing(true) }}>
          <Strike done={task.done}>{title}</Strike>
        </button>}
        <div className="ml-auto flex max-w-full min-w-0 flex-wrap items-center justify-end gap-1.5 text-[11.5px] text-[var(--tb-muted)] empty:hidden">
          {task.reminder && <span title={task.strongAlert ? '手机闹钟级强提醒' : '普通提醒'} data-reminder-kind={task.strongAlert ? 'alarm' : 'normal'}
            className={'inline-flex shrink-0 items-center gap-1 rounded-full border border-solid px-2 py-[2px] text-[11px] leading-tight tabular-nums ' +
              (task.strongAlert ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-medium text-[var(--tb-warm)]' :
                'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
            {task.strongAlert ? <Icon name="bell" className="size-3" /> : <Icon name="clock" className="size-3 text-[var(--tb-subtle)]" />}
            {task.strongAlert && '强提醒'}
            {reminderTime != null ? localTime.format(reminderTime) : task.reminder.time}
          </span>}
          {plan && !privacyPeek && <span className="max-w-[12rem] truncate rounded-full bg-[var(--tb-surface-2)] px-2 py-[2px] text-[11px] leading-tight text-[var(--tb-muted)]" title={plan}>{plan}</span>}
          {focus?.activeId === task.id && !projectedFuture &&
            <span role="status" data-todo-focus-active className="inline-flex items-center gap-1 py-0.5 font-medium text-[var(--tb-warm)]">
              <Icon name="focus" className="size-3.5" />专注中
            </span>}
          {focus?.start && !task.done && !projectedFuture &&
            <IconButton data-todo-start-five label={'专注 5 分钟 · ' + title}
              title="专注 5 分钟" disabled={pending} className="!size-[24px] !rounded-md !text-[var(--tb-muted)] hover:!text-[var(--tb-warm)]"
              onClick={event => {
                event.stopPropagation()
                clearTimeout(timer.current)
                focus.start?.(task.id)
              }}>
              <Icon name="play" className="size-4" />
            </IconButton>}
          <IconButton label={task.hideable ? '取消私密标记' : '标记为私密'} title={task.hideable ? '取消私密标记' : '开启隐私遮挡时隐藏此待办及其子项'}
            data-todo-hideable aria-pressed={Boolean(task.hideable)} disabled={pending}
            className={'!size-[22px] !rounded-md ' + (task.hideable
              ? '!bg-[var(--tb-warm-surface)] !text-[var(--tb-warm)]'
              : '!text-[var(--tb-subtle)] hover:!text-[var(--tb-text)]')}
            onClick={event => {
              event.stopPropagation()
              clearTimeout(timer.current)
              setPending(true)
              void call('quickPatchTodo', { id: task.id, patch: { hideable: !task.hideable } })
                .catch(() => {}).finally(() => setPending(false))
            }}>
            <Icon name="eyeOff" className="size-3.5" />
          </IconButton>
        </div>
      </div>
    </div>
    {subList.length > 0 && <div className={'min-w-0 border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/55 pl-6 ' + dividers}>
      {subList.map(child => <TaskRow key={child.id} task={child} sortable={subList.length > 1 ? subSort : undefined}
        {...{ call, openDrawer, planName, toast, privacyPeek, focus }} />)}
    </div>}
  </div>
}

function TaskGroupList({ groupKey, items, byId, call, openDrawer, planName, toast, focus, allowReorder = true, privacyPeek = false, occurrenceDay }: {
  groupKey: string
  items: Todo[]
  byId: ReadonlyMap<string, Todo>
  call: Call
  openDrawer: OpenDrawer
  planName: (item: Todo) => string | undefined
  toast: ViewProps['toast']
  focus?: TaskFocus
  allowReorder?: boolean
  privacyPeek?: boolean
  occurrenceDay?: string
}) {
  const { parents, children } = useMemo(() => {
    const map = new Map(items.map(row => [row.id, row]))
    const children = new Map<string, Todo[]>()
    const parents = sortTasks(items, byId, allowReorder).filter(row => {
      if (!row.parentId || !map.has(row.parentId) || map.get(row.parentId)?.parentId) return true
      appendGroup(children, row.parentId, row)
      return false
    })
    return { parents, children }
  }, [items, byId, allowReorder])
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
        {...{ call, openDrawer, planName, toast, privacyPeek, focus }} />
    })}
  </div>
}

function QuickComposer({ call, input, range, draft, onDraft, selection: reminder, onReminder, onClose }: {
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

  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [input])

  async function add() {
    const text = draft.trim()
    if (!text || adding) return
    setAdding(true)
    try {
      const planTarget = reminder?.date ?? dayKey(Date.now())
      await call('saveTodo', { text, planScope: 'day', planTarget, reminder: reminder ? { ...reminder, timeZone: localZone } : null })
      onDraft('')
      onReminder(undefined)
      input.current?.focus()
    } catch { /* The RPC wrapper shows the error. */ }
    finally { setAdding(false) }
  }

  const placeholder = range === 'today' ? '输入今日待办，Enter 立即添加…' : '输入待办，Enter 立即添加…'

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
        <DatePicker compact className="!border-0 !bg-transparent !shadow-none" name="quickReminderDate" aria-label={'提醒日期 ' + reminder.date} value={reminder.date} today={dayKey(Date.now())}
          disabled={adding} onChange={date => onReminder({ ...reminder, date })} />
        <span aria-hidden="true" className="h-3.5 w-px bg-[var(--tb-border)]" />
        <TimePicker compact className="!border-0 !bg-transparent !shadow-none" name="quickReminderTime" aria-label={'提醒时间 ' + reminder.time} value={reminder.time}
          disabled={adding} onChange={time => onReminder({ ...reminder, time })} />
        <IconButton label="清除提醒" title="清除提醒" className="!size-6 !rounded-[6px]" disabled={adding} onClick={() => { onReminder(undefined); input.current?.focus() }}>
          <Icon name="close" className="size-3" />
        </IconButton>
      </div> : <Button tone="quiet" data-quick-set-reminder disabled={adding} title="设为 30 分钟后，可修改日期和时间"
        className="!min-h-[28px] !px-2 !py-0.5 !text-[12px]" onClick={() => { onReminder(defaultTodoReminder()); input.current?.focus() }}>
        <Icon name="bell" className="size-3.5" />设提醒
      </Button>}
      <Button type="submit" tone="primary" disabled={adding || !draft.trim()} className="!min-h-[28px] !px-3 !py-0.5 !text-[12.5px]">添加</Button>
      <IconButton label="收起添加栏" title="收起 (Esc)" className="!size-7" disabled={adding} onClick={onClose}>
        <Icon name="close" className="size-3.5" />
      </IconButton>
    </div>
  </form>
}

export function Tasks({ state, call, open, toast, openDrawer, input, range, onRange, draft, onDraft, selection, onReminder, openPlans, focusRequest }: ViewProps & {
  openDrawer: OpenDrawer; input: RefObject<HTMLInputElement | null>; range: TaskRange; onRange: (next: TaskRange) => void
  draft: string; onDraft: (next: string) => void; selection: QuickReminder; onReminder: (next: QuickReminder) => void
  openPlans: () => void; focusRequest: number
}) {
  // Place a locally checked row in its original group for one stroke.
  // The RPC, counts and displayed state are immediate. Keep only the ID
  // and former group, never an old task, title, snapshot or exit element.
  const [placement, setPlacement] = useState(new Map<string, { done: boolean; range: TaskRange }>())
  const releases = useRef(new Map<string, number>())
  useEffect(() => () => {
    for (const timer of releases.current.values()) clearTimeout(timer)
    releases.current.clear()
  }, [])
  const rowCall: Call = (method, payload) => {
    if (method !== 'toggleTodo' || !motionEnabled()) return call(method, payload)
    const { id, done } = payload as { id: string; done: boolean }
    const ticket = { done: placement.get(id)?.done ?? !done, range }
    clearTimeout(releases.current.get(id))
    setPlacement(prev => new Map(prev).set(id, ticket))
    const release = () => setPlacement(prev => {
      if (prev.get(id) !== ticket) return prev
      const next = new Map(prev)
      next.delete(id)
      return next
    })
    const request = call(method, payload)
    releases.current.set(id, window.setTimeout(() => { releases.current.delete(id); release() }, 254))
    void request.catch(release)
    return request
  }
  const [moving, setMoving] = useState(false)
  const [composerOpen, setComposerOpen] = useState<boolean>()
  const [starting, setStarting] = useState(false)
  const session = state.settings.startFiveSessions?.findLast(row => row.status === 'running' || row.status === 'completed')
  const round = running(state.docs.focus, Date.now())
  const timerActive = !!session || !!round || state.settings.focusTracker.runningStartedAt !== null
  const focus: TaskFocus = {
    activeId: round && state.settings.taskFocus?.id === round.id ? state.settings.taskFocus.todoId :
      session?.status === 'running' ? session.todoId : undefined,
    start: timerActive || starting ? undefined : id => {
      setStarting(true)
      void call('startTodoFive', { id }).catch(() => {}).finally(() => setStarting(false))
    },
  }
  const [privacyPeek, setPrivacyPeek] = useState(() => readFlag(TASKS_PRIVACY_KEY))
  const [weekOffset, setWeekOffset] = useState(0)
  const [weekAddDay, setWeekAddDay] = useState<string | null>(null)
  const [weekAddText, setWeekAddText] = useState('')
  const [weekAdding, setWeekAdding] = useState(false)
  const [rhythmKind, setRhythmKind] = useState<RhythmKind>('habit')

  const togglePrivacy = () => {
    setPrivacyPeek(prev => {
      const next = !prev
      try { localStorage.setItem(TASKS_PRIVACY_KEY, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }

  useEffect(() => {
    if (!focusRequest) return
    setComposerOpen(true)
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [focusRequest, input])

  const showComposer = (composerOpen ?? Boolean(draft.trim())) && range !== 'habits'

  const { today } = state
  const data = state.docs.todos
  const { byId, grouped, completed, overdue, weekTasksByDay, viewedWeekTaskCount, sections, todayDoneCount, todayTotalCount } =
    useMemo(() => taskLists(data.todos, today, weekOffset, range, placement), [data.todos, today, weekOffset, range, placement])
  const activeHabitCount = data.habits.filter(h => live(h) && !h.archived).length
  const planNames = useMemo(() => new Map(data.plans.filter(live).map(plan => [plan.id, plan.title])), [data.plans])
  const planName = (row: Todo) => planNames.get(row.planId ?? '')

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
  const weekSpanText = `${formatMonthDay(weekTasksByDay[0]!.day)} – ${formatMonthDay(weekTasksByDay[6]!.day)}`

  const openComposer = () => {
    if (range === 'habits') onRange('today')
    setComposerOpen(true)
    requestAnimationFrame(() => input.current?.focus())
  }

  const rangeHeader = <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
      <SegmentTrack value={range} role="group" aria-label="待办日期范围"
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
              {key === 'week' ? viewedWeekTaskCount : key === 'habits' ? activeHabitCount : grouped[key].length}
            </span>
          </button>
        })}
      </SegmentTrack>

      {range === 'today' && <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-[var(--tb-muted)]">
        <span className="font-medium text-[var(--tb-text)]/85">{formatMonthDay(today)}</span>
        <span className="text-[var(--tb-subtle)]">{formatWeekday(today)}</span>
        {todayDoneCount > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tb-success-surface)] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--tb-success)]">
          <Icon name="check" className="size-3" />
          {todayDoneCount}/{todayTotalCount}
        </span>}
      </div>}
    </div>

    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Button tone="quiet" data-open-plans onClick={openPlans} className="!min-h-[30px] !px-2 !py-1 !text-[12.5px]">
        <Icon name="plans" className="size-3.5" />规划
      </Button>
      <IconButton label={privacyPeek ? '关闭防窥简显' : '开启防窥简显（只看前几个字）'}
        title={privacyPeek ? '已开启防窥简显（只显示前几个字），点击恢复全文' : '防窥简显：只显示待办前几个字'}
        data-tasks-privacy-toggle aria-pressed={privacyPeek}
        className={'!size-[30px] !border ' + (privacyPeek
          ? '!border-[var(--tb-warm-border)] !bg-[var(--tb-warm-surface)] !text-[var(--tb-warm)]'
          : '!border-[var(--tb-border)] !bg-[var(--tb-surface)] hover:!border-[var(--tb-border-strong)]')}
        onClick={togglePrivacy}>
        <Icon name="eye" className="size-3.5" />
      </IconButton>
      <Button tone="primary" data-quick-add-trigger aria-expanded={showComposer} title="添加待办 (N / Ctrl+N)"
        className="!min-h-[30px] !rounded-[8px] !px-2.5 !py-1 !text-[12.5px]"
        onClick={openComposer}>
        <Icon name="plus" className="size-3.5" />{!showComposer && draft.trim() ? '继续添加' : '添加'}
      </Button>
      <IconButton label="完整新建待办" title="完整新建待办（重复、提醒、关联规划）"
        className="!size-[30px] !border-[var(--tb-border)] !bg-[var(--tb-surface)] hover:!border-[var(--tb-border-strong)]"
        onClick={() => open({ type: 'todo' })}>
        <Icon name="more" className="size-3.5" />
      </IconButton>
    </div>
  </div>

  const composerNode = showComposer && <QuickComposer {...{ call, input, range, draft, onDraft, selection, onReminder }}
    onClose={() => {
      input.current?.closest('[data-tasks-view]')?.querySelector<HTMLButtonElement>('[data-quick-add-trigger]')?.focus()
      setComposerOpen(false)
      if (!draft.trim()) onReminder(undefined)
    }} />

  return <div data-tasks-view={range} className={'min-w-0 ' + (range === 'today' ? 'mx-auto max-w-[940px]' : '')}>
      <section data-week-schedule={range === 'week' ? '' : undefined}
        className={range === 'today' ? 'grid min-w-0 gap-3' : 'grid min-w-0 gap-3.5'}>
        {rangeHeader}
        {composerNode}
        {timerActive && <FocusWidget compact {...{ state, call, toast, privacyPeek }} />}
        {range === 'habits' ? <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([['habit', '每日习惯'], ['week', '每周计划'], ['month', '每月计划']] as const).map(([key, label]) =>
              <Button key={key} tone={rhythmKind === key ? 'warm' : 'neutral'} aria-pressed={rhythmKind === key}
                className="!min-h-7 !px-3 !py-1 !text-[12px]" onClick={() => setRhythmKind(key)}>
                {label}
              </Button>)}
          </div>
          <RhythmTableView kind={rhythmKind} state={state} call={call} open={open} toast={toast} />
        </div> : range === 'today' ? <>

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
          <TaskGroupList groupKey="todo:today" items={grouped.today} call={rowCall} {...{ byId, openDrawer, planName, toast, privacyPeek, focus }} />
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
              {todayDoneCount > 0 && <span className="text-[12.5px] text-[var(--tb-muted)]">
                已完成 {todayDoneCount} 项
              </span>}
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {grouped.future.length > 0 && <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => onRange('future')}>
              所有 {grouped.future.length} 项
            </Button>}
            <Button tone="quiet" className={quiet + ' !text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)]'} onClick={openComposer}>
              <Icon name="plus" className="size-3.5" />记一件
            </Button>
          </div>
        </div>}

        {completed.length > 0 && <details className="group/done min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded-[calc(var(--tb-radius)-1px)] group-open/done:rounded-b-none hover:bg-[var(--tb-surface-subtle)]/50 active:bg-[var(--tb-surface-2)] focus-visible:-outline-offset-2 px-4 py-2.5 text-[12.5px] font-medium text-[var(--tb-muted)] select-none transition-colors hover:text-[var(--tb-text)]">
            <Icon name="chevron" className="size-3.5 text-[var(--tb-subtle)] transition-transform duration-150 group-open/done:rotate-90" />
            <span>今日已完成</span>
            <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-[var(--tb-muted)]">{completed.length}</span>
          </summary>
          <div className="border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/55">
            <TaskGroupList groupKey="todo:done" items={completed} allowReorder={false} call={rowCall} {...{ byId, openDrawer, planName, toast, privacyPeek }} />
          </div>
        </details>}
        </> : range === 'week' ? <>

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
        {weekTasksByDay.map(({ day, tasks }, index) => {
          const weekdayLabel = WEEKDAY_NAMES_MON[index]!
          const isTodayDay = day === today
          const isPast = day < today
          const addingHere = weekAddDay === day
          return <div key={day} data-week-day={day}
            className={'min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)] ' +
              (isTodayDay ? 'border-[var(--tb-warm-border)]' : 'border-[var(--tb-border)]')}>
            <div className={dateHeader + ' flex items-center justify-between gap-2 px-4 py-2 ' +
              (isTodayDay ? 'bg-[var(--tb-warm-surface)]/55' : 'bg-[var(--tb-surface-subtle)]/40') +
              (tasks.length > 0 || addingHere ? ' border-b' : ' rounded-b-[calc(var(--tb-radius)-1px)]')}>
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
                <button type="button" aria-expanded={addingHere} onClick={() => { setWeekAddDay(addingHere ? null : day); setWeekAddText('') }}
                  title={addingHere ? '取消快速添加' : '在' + weekdayLabel + '快速添加待办'}
                  className="inline-flex h-6 cursor-pointer items-center gap-0.5 rounded-[6px] border-0 bg-transparent px-1.5 font-[inherit] text-[11.5px] text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
                  <Icon name="plus" open={addingHere} className="size-3" />{addingHere ? '取消' : '添加'}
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
              : <TaskGroupList groupKey={'todo:week:' + day} items={tasks} allowReorder={false} occurrenceDay={day} call={rowCall} {...{ byId, openDrawer, planName, toast, privacyPeek, focus }} />}
          </div>
        })}
      </div>
        </> : <>
      {!sections.size ? <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-4 shadow-[var(--tb-shadow-sm)]">
        <div className="grid gap-0.5">
          <span className="text-[14px] font-semibold text-[var(--tb-text)]">这段时间还没有待办</span>
        </div>
        <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={openComposer}><Icon name="plus" className="size-3.5" />添加待办</Button>
      </div> : <div data-task-sections className="grid min-w-0 gap-3.5">
        {[...sections].map(([label, tasks]) => <div key={label} className={listCard}>
          <div className={dateHeader + ' flex w-full items-center justify-between gap-2 border-b bg-[var(--tb-surface-subtle)]/40 px-4 py-2.5 text-left font-[inherit]'}>
            <h3 className="m-0 font-[family-name:var(--tb-display)] text-[13px] font-semibold tracking-[-0.005em] text-[var(--tb-text)]">{label}</h3>
            <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{tasks.length}</span>
          </div>
          <TaskGroupList groupKey={'todo:sec:' + range + ':' + label} items={tasks} call={rowCall} {...{ byId, openDrawer, planName, toast, privacyPeek, focus }} />
        </div>)}
      </div>}
        </>}
      </section>
  </div>
}

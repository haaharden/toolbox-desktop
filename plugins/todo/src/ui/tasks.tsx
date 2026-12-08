import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { ToastInput } from '@toolbox/sdk'
import { Button, Checkbox, EmptyState, IconButton, Input, Textarea } from '@toolbox/ui'
import { parseQuickCapture } from '../capture'
import { addDays, dayKey, isCarryoverTodo, isRadarTodo, isToday, reminderDisplay } from '../dates'
import { live, moods, moodLabels, planDone } from '../model'
import type { Habit, Journal, Plan, Snapshot, Todo } from '../model'
import { Icon } from './icons'
import {
  appendGroup,
  contentText,
  daysBetween,
  dividers,
  effectivePlanStage,
  effectivePlanWeight,
  energyShort,
  localTime,
  muted,
  planWeightRank,
  priorityRank,
  priorityShort,
  quietControl,
  recurrenceLabels,
  reveal,
  timeSlotLabels,
} from './shared'
import type { Call, Open, OpenDrawer, ViewProps } from './shared'

type Toast = (input: ToastInput) => void
type ToggleTodo = (item: Pick<Todo, 'id' | 'text' | 'done'>, done: boolean) => void
const focusRanks = [1, 2, 3] as const
const compactButton = '!min-h-7 !px-2 !py-0.5 !text-[12px]'
const quietPill = 'inline-flex min-w-0 items-center rounded-[5px] border border-solid border-[var(--tb-border)] px-1.5 py-0.5 text-[11px] leading-tight text-[var(--tb-muted)]'
const ghostField = '!rounded-none !border-0 !bg-transparent !p-0 !shadow-none !ring-0 hover:!shadow-[0_1px_var(--tb-border)] focus:!shadow-[0_1px_var(--tb-border-strong)] focus-visible:!outline-2 focus-visible:!outline-offset-2 focus-visible:!outline-[var(--tb-warm)]'

function PriorityMark({ priority }: { priority: Todo['priority'] }) {
  if (priority === 'p2') return null
  return <span data-priority-tag={priority} className={'inline-flex items-center gap-1 rounded-[4px] text-[11px] leading-none tabular-nums ' +
    (priority === 'p1' ? 'border border-solid border-[var(--tb-text)] px-1 py-0.5 font-semibold text-[var(--tb-text)]' : priority === 'p0' ? 'font-semibold text-[var(--tb-text)]' : 'text-[var(--tb-subtle)]')}>
    {priority === 'p0' && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--tb-p0)]" />}
    {priorityShort[priority]}
  </span>
}

type TaskEntry = {
  item: Todo
  reminderAt: number | null
  reminderLabel: string
  due: boolean
  carryover: boolean
  today: boolean
  radar: boolean
}
type TaskGroup = { roots: TaskEntry[]; subtasksByParentId: Map<string, TaskEntry[]> }
type EnergyFilter = 'all' | 'deep' | 'steady' | 'quick' | 'p01'

const insetDividers = '[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-0 [&>*+*]:before:right-3 [&>*+*]:before:left-10 [&>*+*]:before:h-px [&>*+*]:before:bg-[var(--tb-border)]'

function taskGroup(entries: TaskEntry[]): TaskGroup {
  const ids = new Set(entries.map(({ item }) => item.id))
  const roots: TaskEntry[] = []
  const subtasksByParentId = new Map<string, TaskEntry[]>()
  for (const entry of entries) {
    const { item } = entry
    if (item.parentId && item.parentId !== item.id && ids.has(item.parentId)) appendGroup(subtasksByParentId, item.parentId, entry)
    else roots.push(entry)
  }
  return { roots, subtasksByParentId }
}

function compareEntries(a: TaskEntry, b: TaskEntry) {
  return priorityRank[a.item.priority] - priorityRank[b.item.priority]
    || Number(b.item.pinned) - Number(a.item.pinned)
    || (a.reminderAt ?? Infinity) - (b.reminderAt ?? Infinity)
    || b.item.createdAt - a.item.createdAt
}

function indexTasks(data: Snapshot['docs']['todos'], today: string, now: number) {
  const categories = data.categories.filter(live)
  const categoriesById = new Map(categories.map(category => [category.id, category]))
  const plans = data.plans.filter(live)
  const plansById = new Map(plans.map(plan => [plan.id, plan]))
  const entries = data.todos.filter(live).map(item => {
    const reminderAt = item.reminder ? reminderDisplay(item.reminder) : null
    const reminderDay = reminderAt !== null ? dayKey(reminderAt) : null
    const radar = isRadarTodo(item, today)
    const carryover = isCarryoverTodo(item, today)
    const due = !item.done && Boolean(item.reminder && (item.reminder.lastFiredAt !== null || (reminderAt !== null && reminderAt <= now)))
    const shownToday = !radar && isToday(item, today, undefined, now)
    const reminderLabel = reminderAt !== null
      ? (reminderDay === today ? '' : reminderDay + ' ') + localTime.format(reminderAt)
      : item.reminder ? `${item.reminder.date} ${item.reminder.time}` : ''
    return { item, reminderAt, reminderLabel, due, carryover, today: shownToday, radar }
  }).sort(compareEntries)

  const pendingActive: TaskEntry[] = []
  const todayStream: TaskEntry[] = []
  const carryover: TaskEntry[] = []
  const done: TaskEntry[] = []
  const doneToday: TaskEntry[] = []
  const focusSlots = new Map<1 | 2 | 3, TaskEntry>()
  const subtaskProgress = new Map<string, { done: number; total: number }>()
  let legacy = false
  let radarCount = 0

  for (const entry of entries) {
    const { item } = entry
    legacy ||= item.planScope === 'week' || item.planScope === 'month'
    if (item.parentId) {
      const progress = subtaskProgress.get(item.parentId) ?? { done: 0, total: 0 }
      progress.total++
      if (item.done) progress.done++
      subtaskProgress.set(item.parentId, progress)
    }
    if (item.done) {
      done.push(entry)
      if (item.doneAt !== null && dayKey(item.doneAt) === today) doneToday.push(entry)
      continue
    }
    if (entry.radar) {
      radarCount++
      continue
    }
    pendingActive.push(entry)
    if (item.focusOrder !== null && !focusSlots.has(item.focusOrder)) {
      focusSlots.set(item.focusOrder, entry)
    }
    if (entry.carryover) carryover.push(entry)
    else if (entry.today) todayStream.push(entry)
  }

  // Ordinary day assignments are plans to work, not hard deadlines.
  const cutoff = addDays(today, 3)
  const imminentDeadlines = entries.flatMap(entry => {
    const { item, reminderAt } = entry
    if (item.done || (item.reminder && item.reminder.repeat.kind !== 'none')) return []
    const target = reminderAt !== null ? dayKey(reminderAt) : item.reminder?.date ??
      ((item.strongAlert || entry.radar) && item.planScope === 'day' ? item.planTarget : null)
    return target && target <= cutoff ? [{ entry, target }] : []
  }).sort((a, b) => a.target.localeCompare(b.target) || priorityRank[a.entry.item.priority] - priorityRank[b.entry.item.priority])

  return {
    categories,
    categoriesById,
    plans,
    plansById,
    entries,
    subtaskProgress,
    legacy,
    carryover,
    carryoverGroup: taskGroup(carryover),
    todayStream,
    pendingActive,
    focusSlots,
    radarCount,
    imminentDeadlines,
    done: taskGroup(done),
    doneToday: taskGroup(doneToday),
    doneCount: done.length,
    doneTodayCount: doneToday.length,
  }
}

type TaskIndex = ReturnType<typeof indexTasks>

function nextFreeFocusSlot(focusSlots: Map<1 | 2 | 3, TaskEntry>): 1 | 2 | 3 | null {
  for (const slot of focusRanks) {
    if (!focusSlots.has(slot)) return slot
  }
  return null
}

function formatClock(ms: number) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

function NorthStarStrip({ state, index, call, openDrawer }: {
  state: Snapshot; index: TaskIndex; call: Call; openDrawer: OpenDrawer
}) {
  const focus = state.docs.todos.stageFocus
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [textDraft, setTextDraft] = useState(focus.text)
  const [guardrailsDraft, setGuardrailsDraft] = useState(focus.guardrails.join('\n'))
  const [saving, setSaving] = useState(false)

  function startEdit() {
    setTextDraft(focus.text)
    setGuardrailsDraft(focus.guardrails.join('\n'))
    setEditing(true)
  }

  async function save() {
    if (saving) return
    setSaving(true)
    try {
      const guardrails = guardrailsDraft.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
      await call('saveFocus', { text: textDraft, guardrails })
      setEditing(false)
    } catch { /* RPC wrapper shows toast */ }
    finally { setSaving(false) }
  }

  const deadlines = index.imminentDeadlines
  const guardrails = focus.guardrails.slice(0, 3)
  return <section data-north-star className="min-w-0 border-0 border-b border-solid border-[var(--tb-border)] pb-2.5">
    {editing ? <div className="grid min-w-0 grid-cols-1 gap-2" data-north-star-editor>
      <label className="grid min-w-0 gap-1 text-[12px] text-[var(--tb-muted)]" htmlFor="ns-text">当前北极星方向
        <Textarea id="ns-text" rows={2} autoGrow value={textDraft} onChange={e => setTextDraft(e.target.value)}
          placeholder="写下这一阶段的主线…" autoFocus />
      </label>
      <label className="grid min-w-0 gap-1 text-[12px] text-[var(--tb-muted)]" htmlFor="ns-guardrails">护栏原则（每行一条）
        <Textarea id="ns-guardrails" rows={2} autoGrow value={guardrailsDraft} onChange={e => setGuardrailsDraft(e.target.value)}
          placeholder="例如：23:30 前合上电脑&#10;每坐 45 分钟起身活动" />
      </label>
      <div className="flex items-center justify-end gap-1">
        <Button tone="quiet" className={compactButton} onClick={() => setEditing(false)}>取消</Button>
        <Button tone="primary" className={compactButton} disabled={saving} onClick={() => { void save() }}>保存方向</Button>
      </div>
    </div> : <div className="grid min-w-0 grid-cols-1 gap-1">
      <div className="flex w-full min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-1">
          <span className="text-[11px] font-semibold text-[var(--tb-muted)]">北极星</span>
          <button type="button" aria-label="编辑北极星与护栏" onClick={startEdit} className={quietControl}>
            <Icon name="edit" className="size-3" />编辑
          </button>
        </div>
        {deadlines.length > 0 && <div data-imminent-deadlines className="ml-auto flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
          {deadlines.slice(0, 2).map(({ entry, target }) => {
            const diff = daysBetween(target, state.today)
            const dayLabel = diff < 0 ? '已逾期' : diff === 0 ? '今日到期' : diff === 1 ? '明天' : `${diff}天后`
            return <button key={entry.item.id} type="button" title={dayLabel + ' · ' + entry.item.text} onClick={() => openDrawer({ kind: 'todo', id: entry.item.id })}
              className={quietPill + ' max-w-[min(100%,10rem)] cursor-pointer gap-1 bg-transparent font-[inherit] hover:bg-[var(--tb-nav-hover)] ' + (diff <= 0 ? ' !text-[var(--tb-danger)]' : '')}>
              <span className="shrink-0 font-semibold tabular-nums">{dayLabel}</span>
              <span className="truncate">{entry.item.text.split('\n')[0]}</span>
            </button>
          })}
          {deadlines.length > 2 && <span className="text-[11px] text-[var(--tb-muted)] tabular-nums" title={deadlines.slice(2).map(({ entry }) => entry.item.text).join('\n')}>+{deadlines.length - 2}</span>}
        </div>}
      </div>
      <button type="button" onClick={startEdit} data-north-star-text title={focus.text || undefined}
        className="line-clamp-2 w-full min-w-0 cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left font-[family-name:var(--tb-display)] text-[17px] leading-snug font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere] hover:underline">
        {focus.text || '设定这个阶段最重要的方向'}
      </button>
      {guardrails.length > 0 && <div data-north-star-guardrails>
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {guardrails.map((line, idx) => <span key={idx} title={line} className={quietPill + ' max-w-[min(100%,14rem)] gap-1'}>
            <Icon name="shield" className="size-3" /><span className="truncate">{line.split(/[（：]/, 1)[0]?.trim() || line}</span>
          </span>)}
          <button type="button" className={quietControl} aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>
            <Icon name="chevron" className={'size-3 ' + (expanded ? 'rotate-90' : '')} />{expanded ? '收起护栏' : '展开护栏'}
            {!expanded && focus.guardrails.length > guardrails.length && <span>+{focus.guardrails.length - guardrails.length}</span>}
          </button>
        </div>
        {expanded && <ul className="my-1 grid min-w-0 grid-cols-1 gap-1 pl-4 text-[12px] text-[var(--tb-muted)] [overflow-wrap:anywhere]">
          {focus.guardrails.map((line, idx) => <li key={idx}>{line}</li>)}
        </ul>}
      </div>}
    </div>}
  </section>
}

function startTaskFocus(call: Call, id: string, toast?: Toast) {
  return call('focusControl', { action: 'start', todoId: id, durationMin: 25 }).then(() => toast?.('已开始 25 分钟专注'))
}

function DueAlertsBanner({ state, call, openDrawer, toast, toggleTodo }: {
  state: Snapshot; call: Call; openDrawer: OpenDrawer; toast?: Toast; toggleTodo: ToggleTodo
}) {
  const { todos, habits } = state.dueAlerts
  const [snoozing, setSnoozing] = useState<string>()
  if (todos.length === 0 && habits.length === 0) return null
  const snooze = (id: string, mode: '15m' | '1h' | 'tomorrow') => {
    setSnoozing(undefined)
    void call('snoozeTodo', { id, mode }).catch(() => {})
  }
  return <section data-due-alerts role="region" aria-label="到点提醒"
    className={'grid min-w-0 grid-cols-1 gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2 ' + dividers}>
    {todos.map(alert => <div key={alert.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <div className="flex min-w-0 flex-[1_1_12rem] items-center gap-1.5">
        <Icon name="alert" className="size-3.5 text-[var(--tb-danger)]" />
        <PriorityMark priority={alert.priority} />
        <button type="button" title={alert.text} onClick={() => openDrawer({ kind: 'todo', id: alert.id })}
          className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] font-semibold text-[var(--tb-text)] hover:underline">{alert.text}</button>
        <span className="shrink-0 text-[11px] text-[var(--tb-danger)] tabular-nums">{localTime.format(alert.firedAt)}</span>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        <Button tone="primary" className={compactButton} onClick={() => {
          void startTaskFocus(call, alert.id, toast).then(() => call('dismissAlert', { kind: 'todo', id: alert.id })).catch(() => {})
        }}>专注</Button>
        <div className="relative flex" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget) && snoozing === alert.id) setSnoozing(undefined)
        }} onKeyDown={event => {
          if (event.key !== 'Escape' || snoozing !== alert.id) return
          event.preventDefault()
          event.currentTarget.querySelector<HTMLButtonElement>('[aria-expanded]')?.focus()
          setSnoozing(undefined)
        }}>
          <Button tone="quiet" className={compactButton} onClick={() => snooze(alert.id, '15m')}>稍后 15分</Button>
          <IconButton label="更多稍后选项" aria-expanded={snoozing === alert.id} onClick={() => setSnoozing(current => current === alert.id ? undefined : alert.id)}>
            <Icon name="chevron" className="size-3 rotate-90" />
          </IconButton>
          {snoozing === alert.id && <div role="group" aria-label="稍后提醒" className="absolute top-full right-0 z-10 flex rounded-[7px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-1 shadow-[var(--tb-shadow-sm)]">
            <button type="button" className={quietControl} onClick={() => snooze(alert.id, '1h')}>1小时</button>
            <button type="button" className={quietControl} onClick={() => snooze(alert.id, 'tomorrow')}>明天</button>
          </div>}
        </div>
        <Button tone="quiet" className={compactButton} onClick={() => toggleTodo({ ...alert, done: false }, true)}>完成</Button>
        <Button tone="quiet" className={compactButton} onClick={() => { void call('dismissAlert', { kind: 'todo', id: alert.id }).catch(() => {}) }}>关闭</Button>
      </div>
    </div>)}
    {habits.map(alert => <div key={alert.id} className="flex min-w-0 flex-wrap items-center gap-1.5">
      <Icon name="clock" className="size-3.5 text-[var(--tb-danger)]" />
      <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--tb-text)]">习惯提醒 · {alert.name}</span>
      <span className="shrink-0 text-[11px] text-[var(--tb-danger)] tabular-nums">{localTime.format(alert.firedAt)}</span>
      <Button tone="neutral" className={compactButton} onClick={() => {
        void call('checkHabit', { id: alert.id, day: state.today }).then(() => call('dismissAlert', { kind: 'habit', id: alert.id })).catch(() => {})
      }}>打卡</Button>
      <Button tone="quiet" className={compactButton} onClick={() => { void call('dismissAlert', { kind: 'habit', id: alert.id }).catch(() => {}) }}>关闭</Button>
    </div>)}
  </section>
}

type ResetAction = 'today' | 'backlog' | 'drop'

function MorningResetStrip({ carryover, call, toast, onPartial }: {
  carryover: TaskEntry[]; call: Call; toast?: Toast; onPartial: (partial: boolean) => void
}) {
  const [submitting, setSubmitting] = useState(false)
  const roots = useMemo(() => taskGroup(carryover).roots, [carryover])

  async function submit(actions: { id: string; action: ResetAction }[]) {
    if (submitting) return
    const partial = actions.length > 0 && actions.length < roots.length
    // The RPC stamps the reset date even when a single row is sent.
    if (partial) onPartial(true)
    setSubmitting(true)
    try {
      await call('completeMorningReset', { actions })
      if (!partial) {
        onPartial(false)
        toast?.(actions.length ? '晨间整理完成' : '已跳过今日晨间整理')
      }
    } catch { /* RPC wrapper shows toast */ }
    finally { setSubmitting(false) }
  }

  return <section data-morning-reset className="grid min-w-0 grid-cols-1 gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">晨间轻重启 <span className="font-normal text-[var(--tb-muted)] tabular-nums">{roots.length} 项待整理</span></h3>
      <div className="flex flex-wrap gap-1">
        <button type="button" className={quietControl} disabled={submitting} onClick={() => { void submit([]) }}>先跳过</button>
        <Button tone="neutral" className={compactButton} disabled={submitting} onClick={() => { void submit(roots.map(({ item }) => ({ id: item.id, action: 'today' }))) }}>全部移到今日</Button>
      </div>
    </div>
    <div className={dividers}>
      {roots.map(({ item }) => <div key={item.id} data-morning-reset-row={item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 py-1">
        <span className="min-w-0 flex-[1_1_9rem] whitespace-pre-wrap text-[13px] text-[var(--tb-text)] [overflow-wrap:anywhere]">{item.text}</span>
        <div className="flex shrink-0 items-center gap-1" role="group" aria-label={'整理 ' + item.text}>
          {([['today', '今天'], ['backlog', '待定'], ['drop', '放弃']] as const).map(([action, label]) =>
            <button type="button" key={action} className={quietControl} disabled={submitting} onClick={() => { void submit([{ id: item.id, action }]) }}>{label}</button>)}
        </div>
      </div>)}
    </div>
  </section>
}

function ActiveFocusBanner({ state, task, call, singleFocus, onToggleSingleFocus, openDrawer, toast, toggleTodo }: {
  state: Snapshot; task: Todo | undefined; call: Call; singleFocus: boolean; onToggleSingleFocus: () => void; openDrawer: OpenDrawer; toast?: Toast; toggleTodo: ToggleTodo
}) {
  const session = state.settings.focusSession
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!session || !task || session.pausedRemainingMs !== null) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [session, task?.id])
  if (!session || !task) return null

  const remainingMs = session.pausedRemainingMs ?? Math.max(0, session.startedAt + session.durationMin * 60_000 - now)
  const finished = remainingMs <= 0
  const paused = session.pausedRemainingMs !== null
  const running = !finished && !paused
  const subtasks = state.docs.todos.todos.filter(t => live(t) && t.parentId === task.id).sort((a, b) => a.createdAt - b.createdAt)

  return <section data-focus-bar className={'grid min-w-0 grid-cols-1 gap-2 rounded-[11px] border border-solid bg-[var(--tb-surface)] ' +
    (running ? 'border-[var(--tb-warm)]/45 ' : 'border-[var(--tb-border)] ') + (singleFocus ? 'p-4' : 'p-3')}>
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
      <div className="grid min-w-0 flex-[1_1_16rem] grid-cols-1 gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className={'inline-flex items-center gap-1.5 text-[12px] font-semibold ' + (running ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-muted)]')}>
            <span aria-hidden="true" className={'size-1.5 rounded-full ' + (running ? 'bg-[var(--tb-warm)]' : 'bg-[var(--tb-subtle)]')} />
            {finished ? '专注计时结束' : paused ? '专注已暂停' : '正在专注'}
          </span>
          <button type="button" aria-pressed={singleFocus} onClick={onToggleSingleFocus} className={quietControl}>
            <Icon name="shield" className="size-3" />{singleFocus ? '退出沉浸' : '沉浸单焦'}
          </button>
        </div>
        <button type="button" onClick={() => openDrawer({ kind: 'todo', id: task.id })}
          className="min-w-0 cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left text-[16px] font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere] hover:underline">{task.text}</button>
        <NextStepField key={task.id} item={task} label="当前专注最小第一步" call={call} />
      </div>
      <div className="grid min-w-0 grid-cols-1 justify-items-end gap-2">
        <div data-focus-countdown className={'text-[28px] leading-none font-semibold tracking-tight tabular-nums ' + (running ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-text)]')}>
          {formatClock(remainingMs)}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-1">
          {!finished && <Button tone="neutral" className={compactButton} onClick={() => { void call('focusControl', { action: paused ? 'resume' : 'pause' }).catch(() => {}) }}>
            <Icon name={paused ? 'play' : 'pause'} className="size-3" />{paused ? '继续' : '暂停'}
          </Button>}
          <Button tone="primary" className={compactButton} onClick={() => {
            void call('focusControl', { action: 'complete' }).then(() => toast?.('专注已完成，积分已入账'), () => {})
          }}>完成并结算</Button>
          <Button tone="quiet" className={compactButton} onClick={() => { void call('focusControl', { action: 'stop' }).catch(() => {}) }}>停止</Button>
        </div>
      </div>
    </div>
    {singleFocus && subtasks.length > 0 && <div className={'min-w-0 overflow-hidden rounded-[7px] border border-solid border-[var(--tb-border)] ' + dividers}>
      {subtasks.map(sub => <div key={sub.id} className="min-w-0 px-2.5 py-1.5">
        <Checkbox shape="circle" checked={sub.done} aria-label={'完成 ' + sub.text} onChange={e => toggleTodo(sub, e.target.checked)}>
          <span className={'whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere] ' + (sub.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{sub.text}</span>
        </Checkbox>
      </div>)}
    </div>}
  </section>
}

function NextStepField({ item, label, call }: { item: Todo; label: string; call: Call }) {
  const [draft, setDraft] = useState(item.nextStep)
  const previous = useRef(item.nextStep)
  const pending = useRef<string | null>(null)
  useEffect(() => {
    const old = previous.current
    previous.current = item.nextStep
    if (pending.current === item.nextStep) pending.current = null
    setDraft(value => value === old && pending.current === null ? item.nextStep : value)
  }, [item.nextStep])

  function commit() {
    if (pending.current === draft || (pending.current === null && draft === item.nextStep)) return
    pending.current = draft
    void call('quickPatchTodo', { id: item.id, patch: { nextStep: draft } }).catch(() => {
      if (pending.current === draft) pending.current = null
    })
  }
  return <div className="flex min-w-0 items-start gap-1.5">
    <span aria-hidden="true" className="pt-0.5 text-[12px] text-[var(--tb-muted)]">↳</span>
    <Textarea rows={2} autoGrow aria-label={label} value={draft} placeholder="最小第一步…" onChange={e => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur() } }}
      style={{ minHeight: 40 }} className={ghostField + ' !text-[12px] !leading-[1.5] [overflow-wrap:anywhere] supports-[field-sizing:content]:!h-auto supports-[field-sizing:content]:[field-sizing:content]'} />
  </div>
}

function FocusSlotCard({ slot, entry, candidates, index, call, openDrawer, toast, completing, toggleTodo, moveFocus }: {
  slot: 1 | 2 | 3
  entry?: TaskEntry
  candidates: TaskEntry[]
  index: TaskIndex
  call: Call
  openDrawer: OpenDrawer
  toast?: Toast
  completing: ReadonlySet<string>
  toggleTodo: ToggleTodo
  moveFocus: (item: Todo, slot: 1 | 2 | 3) => void
}) {
  const [picking, setPicking] = useState(false)
  const rankStyle = 'inline-flex h-5 shrink-0 items-center rounded-[4px] px-1 text-[11px] font-semibold tabular-nums '
  if (!entry) {
    return <div data-focus-slot={slot} className="flex min-w-0 flex-col items-start gap-1.5 rounded-[9px] border border-dashed border-[var(--tb-border-strong)] p-2.5">
      <span className={rankStyle + 'text-[var(--tb-subtle)]'}>#{slot}</span>
      {picking ? <div className="grid w-full min-w-0 grid-cols-1 gap-0.5" role="group" aria-label={'选择今日重点 #' + slot}>
        {candidates.length === 0 ? <p className="m-0 text-[12px] text-[var(--tb-muted)]">暂无可选待办</p> :
          <div className="grid min-w-0 max-h-32 grid-cols-1 overflow-y-auto">
            {candidates.map(({ item }) => <button key={item.id} type="button" title={item.text} className={quietControl + ' min-w-0 !justify-between'} onClick={() => { setPicking(false); moveFocus(item, slot) }}>
              <span className="truncate text-left">{item.text.split('\n')[0]}</span><PriorityMark priority={item.priority} />
            </button>)}
          </div>}
        <button type="button" className={quietControl + ' justify-self-start'} onClick={() => setPicking(false)}>收起</button>
      </div> : <button type="button" onClick={() => setPicking(true)} className={quietControl}>
        <Icon name="plus" className="size-3.5" />挑选今日必做
      </button>}
    </div>
  }

  const { item, reminderLabel, due } = entry
  const plan = item.planId ? index.plansById.get(item.planId) : undefined
  const finishing = completing.has(item.id)
  return <article data-focus-slot={slot} data-focus-task={item.id}
    className={'flex min-w-0 flex-col gap-1.5 rounded-[9px] border border-solid bg-[var(--tb-surface)] p-2.5 motion-safe:transition-opacity motion-safe:duration-300 ' +
      (slot === 1 ? 'border-[var(--tb-border-strong)] ' : 'border-[var(--tb-border)] ') + (finishing ? 'opacity-35' : '')}>
    <div className="flex min-w-0 items-center gap-1.5">
      {slot === 1 ? <span className={rankStyle + 'bg-[var(--tb-accent)] text-[var(--tb-accent-fg)]'}>#1</span> :
        <button type="button" className={rankStyle + 'cursor-pointer border-0 bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]'}
          title="升为 #1" aria-label={`将 #${slot} 升为 #1`} onClick={() => moveFocus(item, 1)}>#{slot}</button>}
      <PriorityMark priority={item.priority} />
      {reminderLabel && <span title={reminderLabel} className={'min-w-0 truncate text-[11px] tabular-nums ' + (due ? 'text-[var(--tb-danger)]' : 'text-[var(--tb-muted)]')}>{reminderLabel}</span>}
      <IconButton label={'移出 Top 3 ' + item.text} title="移出 Top 3" className="ml-auto !size-5" onClick={() => { void call('setFocusSlot', { id: item.id, slot: null }).catch(() => {}) }}><Icon name="close" className="size-3" /></IconButton>
    </div>
    <button type="button" onClick={() => openDrawer({ kind: 'todo', id: item.id })}
      className={'min-w-0 cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left font-[inherit] text-[14px] leading-snug font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere] hover:underline ' + (finishing ? 'line-through' : '')}>{item.text}</button>
    {plan && <span className="min-w-0 truncate text-[11px] text-[var(--tb-muted)]" title={plan.title}>{plan.title}</span>}
    <div className="mt-auto grid min-w-0 grid-cols-1 gap-1.5">
      <NextStepField key={item.id} item={item} label={`#${slot} 最小第一步`} call={call} />
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-0.5">
        <Button tone="quiet" className={compactButton} onClick={() => { void startTaskFocus(call, item.id, toast).catch(() => {}) }}>
          <Icon name="play" className="size-3" />专注 25m
        </Button>
        <Button tone="quiet" className={compactButton} disabled={finishing} onClick={() => toggleTodo(item, true)}><Icon name="check" className="size-3" />完成</Button>
      </div>
    </div>
  </article>
}

type QuickCaptureProps = {
  capturePending: boolean
  setCapturePending: (pending: boolean) => void
  quickCaptureDraft: string
  setQuickCaptureDraft: Dispatch<SetStateAction<string>>
}

function parseTodayCapture(raw: string, today: string, plans: Plan[]) {
  let matchedPlan: Plan | undefined
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase()
  const body = raw.replace(/(^|\s)@(?:"([^"]+)"|([^\s"]+))(?=\s|$)/gu, (token, space: string, quoted?: string, bare?: string) => {
    const query = normalize(quoted ?? bare ?? '')
    if (!quoted && ['deep', 'steady', 'quick'].includes(query)) return token
    const match = plans.find(plan => normalize(plan.title.trim()) === query || normalize(plan.id) === query)
    if (!match) return token
    matchedPlan = match
    return space
  })
  return { ...parseQuickCapture(body, today), plan: matchedPlan }
}

const QuickCaptureBar = memo(function QuickCaptureBar({ input, today, plans, call, open, toast,
  quickCaptureDraft: quick, setQuickCaptureDraft: setQuick, capturePending: adding, setCapturePending: setAdding,
}: QuickCaptureProps & {
  input: RefObject<HTMLInputElement | null>; today: string; plans: Plan[]; call: Call; open: Open; toast?: Toast
}) {
  const parsed = useMemo(() => parseTodayCapture(quick, today, plans), [quick, today, plans])
  const hasTokens = parsed.priority || parsed.energy || parsed.date || parsed.time || parsed.plan

  async function submit(inbox: boolean) {
    const raw = quick.trim()
    if (!raw || adding) return
    setAdding(true)
    try {
      if (inbox) {
        await call('saveMemo', { content: raw })
        toast?.('已存入收件箱')
      } else {
        const date = parsed.date ?? today
        await call('saveTodo', {
          text: parsed.text || raw,
          planScope: 'day',
          planTarget: date,
          ...(parsed.priority ? { priority: parsed.priority } : {}),
          ...(parsed.energy ? { energy: parsed.energy } : {}),
          ...(parsed.plan ? { planId: parsed.plan.id } : {}),
          ...(parsed.time ? { reminder: { date, time: parsed.time } } : {}),
        })
      }
      setQuick(current => current === quick ? '' : current)
    } catch { /* RPC wrapper displays error toast */ }
    finally { setAdding(false) }
  }

  return <div data-capture-bar className="grid min-w-0 grid-cols-1 gap-1">
    <form className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-[8px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-2 py-1 focus-within:ring-1 focus-within:ring-[var(--tb-warm)]"
      onSubmit={event => { event.preventDefault(); void submit(false) }}>
      <Icon name="plus" className="size-3.5 text-[var(--tb-muted)]" />
      <Input ref={input} aria-label="快速添加待办" aria-describedby="today-capture-hint" value={quick} onChange={event => setQuick(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          event.preventDefault()
          if (!event.repeat) void submit(event.shiftKey)
        }}
        placeholder="快速捕获… 可用 !p0、明天、18:00、@规划"
        className="min-w-0 flex-[1_1_10rem] !border-0 !bg-transparent !px-0.5 !py-1 !text-[13px] !shadow-none !ring-0 focus:!outline-none" />
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
        <span id="today-capture-hint" className="text-[11px] text-[var(--tb-muted)]">Enter 建待办 · Shift+Enter 进收件箱</span>
        <IconButton type="submit" label="快速添加" disabled={!quick.trim() || adding}><Icon name="send" className="size-3.5" /></IconButton>
        <IconButton label="详细新建待办" onClick={() => open({ type: 'todo' })}><Icon name="edit" className="size-3.5" /></IconButton>
      </div>
    </form>
    {hasTokens && <div className="flex min-w-0 flex-wrap items-center gap-1 px-1" data-capture-preview aria-label="快速捕获解析">
      {parsed.priority && <span className={quietPill}>{'!' + parsed.priority}</span>}
      {parsed.energy && <span className={quietPill}>{energyShort[parsed.energy]}</span>}
      {parsed.date && <span className={quietPill}>{parsed.date === today ? '今天' : parsed.date === addDays(today, 1) ? '明天' : parsed.date}</span>}
      {parsed.time && <span className={quietPill}>{parsed.time}</span>}
      {parsed.plan && <span className={quietPill + ' [overflow-wrap:anywhere]'}>@{parsed.plan.title}</span>}
    </div>}
  </div>
})

type RowContext = {
  index: TaskIndex
  folded: Set<string>
  call: Call
  openDrawer: OpenDrawer
  hoveredRow: RefObject<HTMLElement | null>
  toast?: Toast
  completing: ReadonlySet<string>
  toggleTodo: ToggleTodo
  moveFocus: (item: Todo, slot: 1 | 2 | 3) => void
  swapTask: string | null
  setSwapTask: (id: string | null) => void
}
const noChildren: TaskEntry[] = []

function TodoRow({ entry, context, children = noChildren, child = false, parentPlanId }: {
  entry: TaskEntry; context: RowContext; children?: TaskEntry[]; child?: boolean; parentPlanId?: string | null
}) {
  const { item, reminderLabel, due, carryover, today } = entry
  const { index, folded, call, openDrawer, hoveredRow, toast, completing, toggleTodo, moveFocus, swapTask, setSwapTask } = context
  const row = useRef<HTMLDivElement>(null)
  const swapControl = useRef<HTMLDivElement>(null)
  const [titleDraft, setTitleDraft] = useState<string | null>(null)
  const [savingTitle, setSavingTitle] = useState(false)
  const category = item.categoryId ? index.categoriesById.get(item.categoryId) : undefined
  const plan = item.planId && (!child || item.planId !== parentPlanId) ? index.plansById.get(item.planId) : undefined
  const progress = index.subtaskProgress.get(item.id)
  const closed = folded.has(item.id)
  const finishing = completing.has(item.id)
  const showPostpone = !item.done && (carryover || !today)
  const freeSlot = nextFreeFocusSlot(index.focusSlots)
  const swapOpen = swapTask === item.id
  const inspect = () => openDrawer({ kind: 'todo', id: item.id })
  const hasMeta = item.priority !== 'p2' || item.focusOrder !== null || item.energy || item.timeSlot || item.reminder || plan || category || progress

  useEffect(() => {
    if (!swapOpen) return
    swapControl.current?.querySelector<HTMLButtonElement>('[data-swap-slot]:not(:disabled)')?.focus({ preventScroll: true })
    function closeOutside(event: PointerEvent) {
      if (event.target instanceof Node && !swapControl.current?.contains(event.target) && !row.current?.querySelector('[data-row-focus]')?.contains(event.target)) setSwapTask(null)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [swapOpen, setSwapTask])

  function promote() {
    if (item.focusOrder === null && freeSlot !== null) moveFocus(item, freeSlot)
    else if (item.focusOrder !== null && item.focusOrder !== 1) moveFocus(item, 1)
    else setSwapTask(swapOpen ? null : item.id)
  }

  function saveTitle() {
    if (titleDraft === null || savingTitle) return
    const text = titleDraft.trim()
    if (!text) return
    if (text === item.text) { row.current?.focus(); setTitleDraft(null); return }
    setSavingTitle(true)
    void call('quickPatchTodo', { id: item.id, patch: { text } }).then(() => {
      row.current?.focus({ preventScroll: true })
      setTitleDraft(null)
    }, () => {}).finally(() => setSavingTitle(false))
  }

  return <article data-todo-card data-todo-id={item.id} className="min-w-0">
    <div ref={row} data-task-row data-row-id={item.id} tabIndex={0} aria-label={'查看 ' + item.text} aria-keyshortcuts="Space Enter F T 1 2 3 4"
      onClick={inspect}
      onMouseEnter={() => { hoveredRow.current = row.current }}
      onMouseLeave={() => { if (hoveredRow.current === row.current) hoveredRow.current = null }}
      className={'group/row relative grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-2 gap-y-0.5 transition-[background-color,opacity] duration-300 motion-reduce:transition-none hover:bg-[var(--tb-nav-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tb-warm)] ' +
        (child ? 'rounded-[7px] px-2 py-1.5 ' : 'px-3 py-2 ') + (finishing ? 'opacity-35' : '')}>
      <span className="mt-[2px] shrink-0" onClick={event => event.stopPropagation()}>
        <Checkbox shape="circle" aria-label={'完成 ' + item.text} checked={item.done || finishing} disabled={finishing}
          onChange={event => toggleTodo(item, event.target.checked)} />
      </span>
      <div className={contentText + ' grid grid-cols-1 gap-1'}>
        {titleDraft === null ? <p data-task-title title="双击编辑 · Enter 查看详情"
          onClick={event => { event.stopPropagation(); row.current?.focus({ preventScroll: true }) }}
          onDoubleClick={event => { event.stopPropagation(); setTitleDraft(item.text) }}
          className={'m-0 min-w-0 whitespace-pre-wrap text-[14px] leading-[1.45] [overflow-wrap:anywhere] ' +
            (item.done || finishing ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>
          {item.pinned && <span aria-hidden="true" title="置顶" className="mr-1.5 inline-block size-1.5 -translate-y-[1px] rounded-full bg-[var(--tb-muted)]" />}
          {item.text}
        </p> : <Textarea aria-label="编辑待办标题" rows={1} autoGrow autoFocus readOnly={savingTitle} value={titleDraft} onChange={e => setTitleDraft(e.target.value)}
          onClick={e => e.stopPropagation()} onFocus={e => e.currentTarget.select()}
          onBlur={() => { if (!savingTitle) setTitleDraft(null) }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            if (e.key === 'Escape' && !savingTitle) { e.preventDefault(); row.current?.focus(); setTitleDraft(null) }
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveTitle() }
          }}
          style={{ minHeight: 22 }} className={ghostField + ' !text-[14px] !leading-[1.45]'} />}
        {!item.done && item.nextStep && <p className="m-0 text-[12px] leading-snug text-[var(--tb-muted)] [overflow-wrap:anywhere]">↳ {item.nextStep}</p>}
        {hasMeta && <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[11px] leading-4 text-[var(--tb-muted)]">
          {item.focusOrder !== null && <span className={'rounded-[4px] px-1 text-[11px] font-semibold tabular-nums ' + (item.focusOrder === 1 ? 'bg-[var(--tb-accent)] text-[var(--tb-accent-fg)]' : 'text-[var(--tb-muted)]')}>#{item.focusOrder}</span>}
          <PriorityMark priority={item.priority} />
          {item.energy && <span>{energyShort[item.energy]}</span>}
          {item.timeSlot && <span className="text-[var(--tb-subtle)]">{timeSlotLabels[item.timeSlot]}</span>}
          {item.reminder && <span className={'inline-flex min-w-0 items-center gap-1 tabular-nums ' + (due ? 'text-[var(--tb-danger)]' : '')}>
            <Icon name="clock" className="size-3" /><span>{reminderLabel}</span>
            {item.strongAlert && <span className="text-[var(--tb-muted)]">强提醒</span>}
          </span>}
          {item.reminder && item.reminder.repeat.kind !== 'none' && <span className="inline-flex items-center gap-1">
            <Icon name="repeat" className="size-3" />{recurrenceLabels[item.reminder.repeat.kind]}
          </span>}
          {plan && <span className="min-w-0 [overflow-wrap:anywhere]">{plan.title}</span>}
          {category && <span className={quietPill + ' max-w-full [overflow-wrap:anywhere]'}>{category.name}</span>}
          {progress && (children.length > 0 ? <button type="button" aria-expanded={!closed} className={quietControl + ' !py-0.5 tabular-nums'}
            onClick={event => { event.stopPropagation(); void call('fold', { id: item.id, closed: !closed }).catch(() => {}) }}>
            <Icon name="chevron" className={'size-3 ' + (closed ? '' : 'rotate-90')} />子项 {progress.done}/{progress.total}
          </button> : <span className="tabular-nums">子项 {progress.done}/{progress.total}</span>)}
        </div>}
      </div>
      <div className="-my-0.5 flex shrink-0 items-center gap-0.5" onClick={event => event.stopPropagation()}>
        {!item.done && <>
          <IconButton data-row-focus label="调整 Top 3" title="加入或调整 Top 3 (T)" aria-expanded={swapOpen} onClick={promote} className="!size-6">
              <Icon name="target" className="size-3.5" />
          </IconButton>
          <IconButton label={'专注 ' + item.text} title="开始 25 分钟专注 (F)" className={'!size-6 ' + reveal}
            onClick={() => { void startTaskFocus(call, item.id, toast).catch(() => {}) }}><Icon name="play" className="size-3.5" /></IconButton>
          {showPostpone && <IconButton label="顺延到今日" className={'!size-6 ' + reveal}
            onClick={() => { void call('postpone', { ids: [item.id] }).catch(() => {}) }}><Icon name="down" className="size-3.5" /></IconButton>}
        </>}
        <IconButton label="查看详情" title="查看详情 (Enter)" onClick={inspect} className={'!size-6 ' + reveal}><Icon name="chevron" className="size-3.5" /></IconButton>
      </div>
      {swapOpen && !item.done && <div ref={swapControl} data-focus-swap role="group" aria-label="选择 Top 3 槽位" onClick={e => e.stopPropagation()}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); setSwapTask(null); row.current?.focus() } }}
        className="col-span-2 col-start-2 flex min-w-0 max-w-full flex-wrap items-center justify-self-end gap-0.5 rounded-[7px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-0.5">
        {focusRanks.map(slot => {
          const other = index.focusSlots.get(slot)?.item
          const title = other ? '替换 ' + other.text : '加入空位'
          return <button type="button" key={slot} data-swap-slot={slot} title={title} aria-label={'#' + slot + ' ' + title}
            disabled={item.focusOrder === slot} className={quietControl + ' tabular-nums'} onClick={() => {
              setSwapTask(null); moveFocus(item, slot); row.current?.focus({ preventScroll: true })
            }}>#{slot}</button>
        })}
      </div>}
    </div>
    {!closed && children.length > 0 && <div className="mr-2 mb-1.5 ml-6 grid min-w-0 grid-cols-1 gap-0.5 border-0 border-l border-solid border-[var(--tb-border-strong)] pl-2">
      {children.map(subtask => <TodoRow key={subtask.item.id} entry={subtask} context={context} child parentPlanId={item.planId} />)}
    </div>}
  </article>
}

function habitStatus(item: Habit, today: string) {
  const checks = new Set(item.completedDates)
  const checked = checks.has(today)
  let streak = 0
  if (item.frequencyKind === 'daily') {
    for (let day = checked ? today : addDays(today, -1); checks.has(day); day = addDays(day, -1)) streak++
  }
  return { item, checked, streak }
}

const railCard = 'grid grid-cols-1 min-w-0 overflow-hidden rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5'

function QuickReflectionCard({ state, doneTodayCount, call, toast }: {
  state: Snapshot; doneTodayCount: number; call: Call; toast?: Toast
}) {
  const todayEntry = useMemo(
    () => state.docs.journals.entries.find(e => live(e) && e.dateKey === state.today),
    [state.docs.journals.entries, state.today],
  )
  const [openOverride, setOpenOverride] = useState<boolean | null>(null)
  const [evening, setEvening] = useState(() => new Date().getHours() >= 18)
  useEffect(() => {
    const timer = setInterval(() => setEvening(new Date().getHours() >= 18), 15_000)
    return () => clearInterval(timer)
  }, [])
  const expanded = openOverride ?? Boolean(evening || todayEntry)
  const [mood, setMood] = useState<Journal['mood']>(todayEntry?.mood ?? null)
  const [energyLevel, setEnergyLevel] = useState<number | null>(todayEntry?.energyLevel ?? null)
  const [tomorrowOneThing, setTomorrowOneThing] = useState(todayEntry?.tomorrowOneThing ?? '')

  const draftRef = useRef({ mood, energyLevel, tomorrowOneThing })
  const entryRef = useRef(todayEntry)
  const dirtyRef = useRef({ mood: false, energyLevel: false, tomorrowOneThing: false })
  const chainRef = useRef(Promise.resolve())
  const queuedSignature = useRef('')

  useEffect(() => {
    if (todayEntry) entryRef.current = todayEntry
    if (!dirtyRef.current.mood) setMood(draftRef.current.mood = todayEntry?.mood ?? null)
    if (!dirtyRef.current.energyLevel) setEnergyLevel(draftRef.current.energyLevel = todayEntry?.energyLevel ?? null)
    if (!dirtyRef.current.tomorrowOneThing) setTomorrowOneThing(draftRef.current.tomorrowOneThing = todayEntry?.tomorrowOneThing ?? '')
  }, [todayEntry?.id, todayEntry?.mood, todayEntry?.energyLevel, todayEntry?.tomorrowOneThing])

  function enqueueSave(showToast: boolean) {
    const snapshotDraft = { ...draftRef.current }
    const dirty = { ...dirtyRef.current }
    const signature = JSON.stringify([snapshotDraft, dirty])
    if (signature === queuedSignature.current || (!showToast && !Object.values(dirty).some(Boolean))) return
    queuedSignature.current = signature
    chainRef.current = chainRef.current.then(async () => {
      try {
        const currentEntry = entryRef.current
        const saved = await call('saveJournal', {
          upsertByDate: true,
          ...(currentEntry ? { id: currentEntry.id } : { title: `${state.today} 日复盘`, content: `今日完成 ${doneTodayCount} 项待办。` }),
          dateKey: state.today,
          ...(dirty.mood ? { mood: snapshotDraft.mood } : {}),
          ...(dirty.energyLevel ? { energyLevel: snapshotDraft.energyLevel } : {}),
          ...(dirty.tomorrowOneThing ? { tomorrowOneThing: snapshotDraft.tomorrowOneThing } : {}),
        }) as Journal | undefined
        if (saved && saved.id) entryRef.current = saved
        if (draftRef.current.mood === snapshotDraft.mood) dirtyRef.current.mood = false
        if (draftRef.current.energyLevel === snapshotDraft.energyLevel) dirtyRef.current.energyLevel = false
        if (draftRef.current.tomorrowOneThing === snapshotDraft.tomorrowOneThing) dirtyRef.current.tomorrowOneThing = false
        if (showToast) toast?.('今日复盘已保存')
      } catch { /* RPC wrapper shows toast */ }
      finally { if (queuedSignature.current === signature) queuedSignature.current = '' }
    })
  }

  return <section data-quick-reflection className={railCard + (expanded ? ' gap-2 pb-2' : '')}>
    <button type="button" data-reflection-toggle aria-expanded={expanded} onClick={() => setOpenOverride(!expanded)}
      className="flex min-h-8 min-w-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] text-[12px] font-semibold text-[var(--tb-text)]">
      <Icon name="journal" className="size-3.5 text-[var(--tb-muted)]" />
      <span className="min-w-0 truncate">{expanded ? '30 秒轻复盘' : '晚间 30 秒复盘 · 点击展开'}</span>
      {expanded && <span className="ml-auto shrink-0 text-[11px] font-normal text-[var(--tb-muted)] tabular-nums">今日完成 {doneTodayCount} 项</span>}
      <Icon name="chevron" className={'ml-auto size-3 text-[var(--tb-muted)] ' + (expanded ? 'rotate-90' : '')} />
    </button>
    {expanded && <>
    <div className="flex flex-wrap gap-1" role="group" aria-label="今日心情">
      {moods.map(m => {
        const active = mood === m
        return <button key={m} type="button" aria-pressed={active} data-reflection-mood={m}
          onClick={() => {
            const next = active ? null : m
            dirtyRef.current.mood = true
            draftRef.current.mood = next
            setMood(next)
            enqueueSave(false)
          }}
          className={'cursor-pointer rounded-[6px] border border-solid px-2 py-0.5 font-[inherit] text-[12px] transition-colors ' +
            (active ? 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-2)] font-semibold text-[var(--tb-text)]' : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
          {moodLabels[m]}
        </button>
      })}
    </div>
    <div className="flex items-center justify-between gap-2">
      <span className="text-[12px] text-[var(--tb-muted)]">精力状态</span>
      <div className="flex items-center gap-1" role="group" aria-label="精力状态 1 到 5">
        {[1, 2, 3, 4, 5].map(level => {
          const filled = energyLevel !== null && level <= energyLevel
          return <button key={level} type="button" aria-label={`精力 ${level} 分`} aria-pressed={energyLevel === level}
            data-reflection-energy={level}
            onClick={() => {
              dirtyRef.current.energyLevel = true
              const next = energyLevel === level ? null : level
              draftRef.current.energyLevel = next
              setEnergyLevel(next)
              enqueueSave(false)
            }}
            className={'grid size-6 min-w-0 grid-cols-1 cursor-pointer place-items-center rounded-full border border-solid font-[family-name:var(--tb-mono)] text-[11px] tabular-nums transition-colors ' +
              (filled
                ? 'border-[var(--tb-accent)] bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)]'
                : 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:border-[var(--tb-control-border)]')}>
            {level}
          </button>
        })}
      </div>
    </div>
    <div className="grid grid-cols-1 min-w-0 gap-1.5">
      <Input aria-label="明天最重要的一件事" value={tomorrowOneThing} placeholder="明天最重要的一件事…"
        onChange={e => {
          const val = e.target.value
          dirtyRef.current.tomorrowOneThing = true
          draftRef.current.tomorrowOneThing = val
          setTomorrowOneThing(val)
        }}
        onBlur={() => { if (dirtyRef.current.tomorrowOneThing) enqueueSave(false) }}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); enqueueSave(true) } }}
        className="!py-1.5 !text-[13px]" />
      <div className="flex justify-end">
        <Button tone="neutral" data-save-reflection className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => enqueueSave(true)}>
          保存复盘
        </Button>
      </div>
    </div>
    </>}
  </section>
}

type MemoJumpProps = { memoJump: { id: string } | null; finishMemoJump: () => void }

function PulseRail({ state, index, call, open, openDrawer, onJumpDomain, toast, memoJump, finishMemoJump, onQuickMemo, onCopyAgentPrompt }: MemoJumpProps & {
  state: Snapshot
  index: TaskIndex
  call: Call
  open: Open
  openDrawer: OpenDrawer
  onJumpDomain: (domain: 'plans' | 'radar' | 'points') => void
  toast?: Toast
  onQuickMemo: () => void
  onCopyAgentPrompt: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [allMemos, setAllMemos] = useState(false)
  const [revealedMemoId, setRevealedMemoId] = useState<string>()
  const targetMemo = useRef<HTMLDivElement>(null)
  const memos = useMemo(
    () => state.docs.todos.memos.filter(m => live(m) && !m.archived).sort((a, b) => b.createdAt - a.createdAt),
    [state.docs.todos.memos],
  )
  const shownMemos = memos.slice(0, allMemos ? undefined : 8)
  const revealedMemo = memos.find(item => item.id === revealedMemoId)
  if (revealedMemo && !shownMemos.includes(revealedMemo)) shownMemos.push(revealedMemo)

  useEffect(() => {
    if (!memoJump) return
    if (!expanded || revealedMemoId !== memoJump.id) {
      setExpanded(true)
      setRevealedMemoId(memoJump.id)
      return
    }
    targetMemo.current?.focus({ preventScroll: true })
    targetMemo.current?.scrollIntoView({ block: 'nearest' })
    finishMemoJump()
  }, [memoJump, expanded, revealedMemoId, finishMemoJump])

  const nowPlans = useMemo(() => {
    const activePlans = index.plans.filter(p => !p.parentId && !planDone(p) && p.status !== 'archived' && effectivePlanStage(p) === 'now')
      .sort((a, b) => planWeightRank[effectivePlanWeight(a)] - planWeightRank[effectivePlanWeight(b)] || Number(b.pinned) - Number(a.pinned) || a.title.localeCompare(b.title, 'zh-CN'))
    const subplansByParent = new Map<string, Plan[]>()
    for (const p of index.plans) if (p.parentId) appendGroup(subplansByParent, p.parentId, p)
    const tasksByPlan = new Map<string, { done: number; total: number }>()
    for (const t of state.docs.todos.todos) {
      if (!live(t) || t.parentId || !t.planId) continue
      const row = tasksByPlan.get(t.planId) ?? { done: 0, total: 0 }
      row.total++
      if (t.done) row.done++
      tasksByPlan.set(t.planId, row)
    }
    return activePlans.map(plan => {
      const tasks = tasksByPlan.get(plan.id)
      const subs = subplansByParent.get(plan.id) ?? []
      const total = (tasks?.total ?? 0) + subs.length + plan.milestones.length
      const complete = (tasks?.done ?? 0) + subs.filter(planDone).length + plan.milestones.filter(m => m.done).length
      const progress = total ? Math.floor(complete * 100 / total) : Math.min(100, Math.max(0, plan.manualProgress ?? 0))
      return { plan, progress }
    })
  }, [index.plans, state.docs.todos.todos])

  const activeHabits = useMemo(
    () => state.docs.todos.habits.filter(h => live(h) && !h.archived).map(h => habitStatus(h, state.today)),
    [state.docs.todos.habits, state.today],
  )
  const pointsBalance = useMemo(
    () => Math.max(0, state.docs.rewards.ledger.reduce((sum, row) => sum + (row.revokedAt === null ? row.pointsDelta : 0), 0)),
    [state.docs.rewards.ledger],
  )

  return <aside data-pulse-rail className="min-w-0">
    <button type="button" data-pulse-toggle aria-expanded={expanded} onClick={() => setExpanded(v => !v)}
      className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-1.5 font-[inherit] text-left text-[13px] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-sm)] @min-[1040px]/workspace:hidden">
      <Icon name="chevron" className={expanded ? 'rotate-90' : ''} />
      <span>收件箱 · 主攻规划 · 复盘</span>
      <span className="ml-auto text-[12px] font-normal text-[var(--tb-muted)] tabular-nums">收件箱 {memos.length}</span>
    </button>

    <div className={(expanded ? 'mt-3 grid' : 'hidden') + ' grid-cols-1 min-w-0 gap-2.5 @min-[1040px]/workspace:mt-0 @min-[1040px]/workspace:grid'}>
      {/* 1. Inbox Memos */}
      <section data-inbox-rail className={railCard + (memos.length ? ' gap-1 pb-2' : '')}>
        <div className="flex min-h-8 min-w-0 items-center justify-between gap-0.5">
          <div className="flex min-w-0 items-center gap-1">
            <Icon name="inbox" className="size-3 text-[var(--tb-muted)]" />
            <h3 className="m-0 truncate text-[12px] font-semibold text-[var(--tb-text)]">待整理收件箱</h3>
            <span className="shrink-0 text-[11px] text-[var(--tb-muted)] tabular-nums">{memos.length}</span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button type="button" onClick={onQuickMemo} className={quietControl + ' !px-1'} title="聚焦速记输入，Shift+Enter 存入收件箱">+ 速记</button>
            <button type="button" onClick={onCopyAgentPrompt} className={quietControl + ' !px-1'}>复制 Agent 指令</button>
          </div>
        </div>
        {memos.length > 0 && <div className={'min-w-0 ' + dividers}>
            {shownMemos.map(memoItem => <div key={memoItem.id} data-memo-row={memoItem.id} data-memo-id={memoItem.id}
              ref={memoItem.id === revealedMemoId ? targetMemo : undefined} tabIndex={-1}
              className="grid grid-cols-1 min-w-0 gap-1.5 py-2 first:pt-1 last:pb-0">
              <p className="m-0 whitespace-pre-wrap text-[13px] leading-snug text-[var(--tb-text)] [overflow-wrap:anywhere]">{memoItem.content}</p>
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" onClick={() => { void call('triageMemo', { id: memoItem.id, target: 'todo' }).then(() => toast?.('已转为待办'), () => {}) }}
                  className="cursor-pointer rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-text)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]">→ 待办</button>
                <button type="button" onClick={() => { void call('triageMemo', { id: memoItem.id, target: 'radar' }).then(() => toast?.('已转入远期雷达'), () => {}) }}
                  className="cursor-pointer rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">→ 雷达</button>
                <button type="button" onClick={() => { void call('triageMemo', { id: memoItem.id, target: 'plan' }).then(() => toast?.('已转为规划'), () => {}) }}
                  className="cursor-pointer rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">→ 规划</button>
                <button type="button" onClick={() => { void call('triageMemo', { id: memoItem.id, target: 'thought' }).then(() => toast?.('已转为主题思考'), () => {}) }}
                  className="cursor-pointer rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">→ 思考</button>
                <button type="button" onClick={() => { void call('archiveMemo', { id: memoItem.id, archived: true }) }}
                  className="ml-auto cursor-pointer rounded-[5px] border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]">归档</button>
              </div>
            </div>)}
            {memos.length > 8 && <div className="pt-1">
              <button type="button" className={quietControl} aria-expanded={allMemos} onClick={() => setAllMemos(v => !v)}>
                {allMemos ? '收起' : '显示全部速记'}
              </button>
            </div>}
          </div>}
      </section>

      {/* 2. Active Now Plans */}
      <section data-now-plans-rail className={railCard + ' gap-1 py-2'}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">当前主攻规划</h3>
          <button type="button" onClick={() => onJumpDomain('plans')}
            className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">规划地图</button>
        </div>
        {nowPlans.length === 0 ? <p className={muted + ' !text-[12px]'}>暂无主攻规划</p>
          : <div className={'min-w-0 ' + dividers}>
            {nowPlans.map(({ plan, progress }) => <div key={plan.id} className="grid grid-cols-1 min-w-0 gap-1.5 py-2 first:pt-1 last:pb-0">
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => openDrawer({ kind: 'plan', id: plan.id })}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] font-medium text-[var(--tb-text)] hover:text-[var(--tb-text)]">
                  <span className="truncate">{plan.title}</span>
                </button>
                <button type="button" onClick={() => { void call('sendPlan', { id: plan.id }).then(() => toast?.('已发到今日'), () => {}) }}
                  className="shrink-0 cursor-pointer rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]">
                  + 今日
                </button>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-[var(--tb-subtle)] tabular-nums">
                <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
                  <div className="h-full rounded-full bg-[var(--tb-accent)]" style={{ width: `${progress}%` }} />
                </div>
                <span>{progress}%</span>
              </div>
            </div>)}
          </div>}
      </section>

      {/* 3. 30-Second Quick Reflection */}
      <QuickReflectionCard key={state.today} state={state} doneTodayCount={index.doneTodayCount} call={call} toast={toast} />

      {/* 4. Lightweight Habits & Points Strip */}
      <section data-habits-points-rail className={railCard + ' gap-1 py-2'}>
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => onJumpDomain('points')}
            className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-[inherit] text-[12px] font-semibold text-[var(--tb-text)] hover:text-[var(--tb-text)]">
            <Icon name="points" className="size-3.5 text-[var(--tb-text)]" />
            <span>积分余额</span>
            <span className="font-[family-name:var(--tb-mono)] text-[13px] font-semibold text-[var(--tb-text)] tabular-nums">{pointsBalance}</span>
          </button>
          <button type="button" onClick={() => open({ type: 'habit' })}
            className="inline-flex cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
            <Icon name="plus" className="size-3" />新建习惯
          </button>
        </div>
        {activeHabits.length > 0 && <div className={'min-w-0 ' + dividers}>
          {activeHabits.map(({ item, checked, streak }) => <div key={item.id} className="group/row flex min-w-0 items-center gap-1.5 py-1.5">
            <Checkbox shape="circle" className="min-w-0 flex-1 !text-[13px]" aria-label={'打卡 ' + item.name} checked={checked}
              onChange={() => { void call('checkHabit', { id: item.id, day: state.today }) }}>
              <span className={'min-w-0 [overflow-wrap:anywhere] ' + (checked ? 'text-[var(--tb-muted)] line-through' : 'text-[var(--tb-text)]')}>{item.name}</span>
            </Checkbox>
            {streak > 0 && <span className="shrink-0 rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[var(--tb-text)] tabular-nums">{streak}天</span>}
            <IconButton className={reveal} label={'编辑习惯 ' + item.name} onClick={() => open({ type: 'habit', id: item.id })}><Icon name="edit" className="size-3.5" /></IconButton>
          </div>)}
        </div>}
      </section>
    </div>
  </aside>
}

const todayLabel = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })

const MORNING_IN_PROGRESS = 'toolbox.todo.morningResetInProgress'

export function Tasks({ input, state, call, open, openDrawer, onJumpDomain, toast, memoJump, finishMemoJump, onCopyAgentPrompt,
  quickCaptureDraft, setQuickCaptureDraft, captureFocus, onCaptureFocused, capturePending, setCapturePending,
}: Omit<ViewProps, 'toast'> & QuickCaptureProps & MemoJumpProps & {
  input: RefObject<HTMLInputElement | null>
  captureFocus: number
  onCaptureFocused: () => void
  openDrawer: OpenDrawer
  onJumpDomain: (domain: 'plans' | 'radar' | 'points') => void
  onCopyAgentPrompt: () => void
  toast?: Toast
}) {
  const [scope, setScope] = useState<'today' | 'all'>('today')
  const [filter, setFilter] = useState<EnergyFilter>('all')
  const [doneOpen, setDoneOpen] = useState(false)
  const [focusShield, setFocusShield] = useState(false)
  const [swapTask, setSwapTask] = useState<string | null>(null)
  const [completing, setCompleting] = useState<ReadonlySet<string>>(new Set())
  const completingRef = useRef(new Set<string>())
  const hoveredRow = useRef<HTMLElement>(null)
  const center = useRef<HTMLDivElement>(null)
  const movingFocus = useRef(false)
  const [resetInProgress, setResetInProgress] = useState(() => {
    try { return sessionStorage.getItem(MORNING_IN_PROGRESS) ?? '' }
    catch { return '' }
  })
  const data = state.docs.todos
  const index = useMemo(() => indexTasks(data, state.today, Date.now()), [data, state.today])
  const entriesById = useMemo(() => new Map(index.entries.map(({ item }) => [item.id, item])), [index.entries])
  const folded = useMemo(() => new Set(state.settings.collapsedTasks), [state.settings.collapsedTasks])
  const session = state.settings.focusSession
  const focusedTodo = session ? entriesById.get(session.todoId) : undefined
  const shieldActive = focusShield && Boolean(focusedTodo)
  useEffect(() => {
    if (!focusedTodo || memoJump) setFocusShield(false)
  }, [focusedTodo, memoJump])

  function focusCapture() {
    input.current?.focus({ preventScroll: true })
    input.current?.scrollIntoView({ block: 'nearest' })
  }

  useEffect(() => {
    if (!captureFocus) return
    if (shieldActive) { setFocusShield(false); return }
    const frame = requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true })
      input.current?.scrollIntoView({ block: 'nearest' })
      onCaptureFocused()
    })
    return () => cancelAnimationFrame(frame)
  }, [captureFocus, shieldActive, input, onCaptureFocused])

  const toggleTodo = useCallback<ToggleTodo>((item, done) => {
    if (completingRef.current.has(item.id)) return
    if (!done) { void call('toggleTodo', { id: item.id, done }).catch(() => {}); return }
    completingRef.current.add(item.id)
    setCompleting(new Set(completingRef.current))
    const complete = () => {
      void call('toggleTodo', { id: item.id, done }).then(() => {
        const title = Array.from(item.text.split('\n')[0] || item.text)
        const shortTitle = title.slice(0, 24).join('') + (title.length > 24 ? '…' : '')
        toast?.({ text: '已完成「' + shortTitle + '」', action: { label: '撤销', onAction: () => { void call('undoTodo', { todoId: item.id }).catch(() => {}) } } })
      }, () => {}).finally(() => {
        completingRef.current.delete(item.id)
        setCompleting(new Set(completingRef.current))
      })
    }
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) complete()
    else window.setTimeout(complete, 300)
  }, [call, toast])

  function moveFocus(item: Todo, slot: 1 | 2 | 3) {
    if (movingFocus.current || item.focusOrder === slot) return
    const displaced = index.focusSlots.get(slot)?.item
    movingFocus.current = true
    void call('setFocusSlot', { id: item.id, slot }).then(() => {
      if (displaced && item.focusOrder !== null) return call('setFocusSlot', { id: displaced.id, slot: item.focusOrder })
    }).catch(() => {}).finally(() => { movingFocus.current = false })
  }

  useEffect(() => {
    const priorities: Record<string, Todo['priority']> = { '1': 'p0', '2': 'p1', '3': 'p2', '4': 'p3' }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
      const root = center.current
      if (!root || !root.isConnected || root.offsetParent === null || root.closest('[hidden], [inert]')) return
      if (document.querySelector('dialog[open], [data-ui-drawer], [data-command-palette]')) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, button, [role="tab"]'))) return
      const row = (target instanceof HTMLElement ? target.closest<HTMLElement>('[data-task-row]') : null) ?? hoveredRow.current
      if (!row || !root.contains(row) || row.offsetParent === null) return
      const item = entriesById.get(row.dataset.rowId ?? '')
      if (!item) return
      const key = event.key.toLowerCase()
      if (key === ' ') toggleTodo(item, !item.done)
      else if (key === 'enter') openDrawer({ kind: 'todo', id: item.id })
      else if (!item.done && key === 'f') void startTaskFocus(call, item.id, toast).catch(() => {})
      else if (!item.done && key === 't') row.querySelector<HTMLButtonElement>('[data-row-focus]')?.click()
      else if (!item.done && priorities[key]) void call('quickPatchTodo', { id: item.id, patch: { priority: priorities[key] } }).catch(() => {})
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [entriesById, call, openDrawer, toast, toggleTodo])

  const showMorningReset = (resetInProgress === state.today || state.settings.morningResetDate !== state.today) && index.carryover.length > 0
  useEffect(() => {
    if (resetInProgress && resetInProgress === state.today && index.carryover.length) return
    if (!resetInProgress) return
    setResetInProgress('')
    try { sessionStorage.removeItem(MORNING_IN_PROGRESS) } catch { /* ignore storage restrictions */ }
  }, [resetInProgress, state.today, index.carryover.length])

  function onPartial(partial: boolean) {
    setResetInProgress(partial ? state.today : '')
    try {
      if (partial) sessionStorage.setItem(MORNING_IN_PROGRESS, state.today)
      else sessionStorage.removeItem(MORNING_IN_PROGRESS)
    } catch { /* ignore storage restrictions */ }
  }

  const baseEntries = useMemo(() => {
    if (scope === 'all') return index.pendingActive
    // When morning reset is already done or skipped, carryover still shows in Today stream so nothing vanishes.
    return showMorningReset ? index.todayStream : [...index.carryover, ...index.todayStream]
  }, [scope, index.pendingActive, index.todayStream, index.carryover, showMorningReset])

  const filteredEntries = useMemo(() => {
    if (filter === 'all') return baseEntries
    if (filter === 'p01') return baseEntries.filter(e => e.item.priority === 'p0' || e.item.priority === 'p1')
    return baseEntries.filter(e => e.item.energy === filter)
  }, [baseEntries, filter])

  const streamGroup = useMemo(() => taskGroup(filteredEntries), [filteredEntries])
  const doneGroup = scope === 'all' ? index.done : index.doneToday
  const doneCount = scope === 'all' ? index.doneCount : index.doneTodayCount

  const focusCandidates = useMemo(
    () => index.pendingActive.filter(e => !e.item.parentId && e.item.focusOrder === null),
    [index.pendingActive],
  )

  const rowContext: RowContext = {
    index, folded, call, openDrawer, hoveredRow, toast, completing, toggleTodo, moveFocus, swapTask, setSwapTask,
  }

  const filterBtn = (id: EnergyFilter, label: string) => {
    const active = filter === id
    return <button key={id} type="button" aria-pressed={active} data-energy-filter={id}
      onClick={() => setFilter(id)}
      className={'cursor-pointer rounded-full border border-solid px-2.5 py-1 font-[inherit] text-[12px] font-medium transition-colors ' +
        (active
          ? 'border-[var(--tb-accent)] bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)]'
          : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)] hover:border-[var(--tb-control-border)] hover:text-[var(--tb-text)]')}>
      {label}
    </button>
  }

  return <div ref={center} className="grid min-w-0 grid-cols-1 gap-3" data-today-command-center>
    {/* Page Header */}
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <h2 className="m-0 font-[family-name:var(--tb-display)] text-[20px] leading-tight font-semibold text-[var(--tb-text)]">今日驾驶舱</h2>
        <time dateTime={state.today} className="text-[12px] text-[var(--tb-muted)] tabular-nums">
          {todayLabel.format(new Date(state.today + 'T12:00:00'))}
        </time>
      </div>
      {index.radarCount > 0 && <button type="button" onClick={() => onJumpDomain('radar')}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-0.5 font-[inherit] text-[12px] text-[var(--tb-muted)] hover:border-[var(--tb-control-border)] hover:text-[var(--tb-text)]">
        <Icon name="radar" className="size-3.5" />
        <span>{index.radarCount} 项远期已隔离</span>
      </button>}
    </div>

    {/* A. Permanent North Star & Guardrails Strip */}
    <NorthStarStrip state={state} index={index} call={call} openDrawer={openDrawer} />

    {/* B. In-App Actionable Focus Alert Banner */}
    <DueAlertsBanner {...{ state, call, openDrawer, toast, toggleTodo }} />

    {/* D. Active Focus Bar / Single-Focus Shield */}
    <ActiveFocusBanner state={state} task={focusedTodo} call={call} singleFocus={shieldActive}
      onToggleSingleFocus={() => setFocusShield(v => !v)} {...{ openDrawer, toast, toggleTodo }} />

    {/* Main Content (hidden when single-focus shield is active) */}
    {!shieldActive && <div className="grid min-w-0 grid-cols-1 items-start gap-3 @min-[1040px]/workspace:grid-cols-[minmax(0,1fr)_268px]">
      <div data-task-stream className="@container/stream grid grid-cols-1 min-w-0 gap-3">
        <QuickCaptureBar input={input} today={state.today} plans={index.plans} {...{ call, open, toast, quickCaptureDraft, setQuickCaptureDraft, capturePending, setCapturePending }} />
        {showMorningReset && <MorningResetStrip carryover={index.carryover} {...{ call, toast, onPartial }} />}

        {index.legacy && <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] px-3 py-2 text-[12px] text-[var(--tb-muted)]">
          <Icon name="alert" /><span className="min-w-0 flex-1 font-semibold">发现旧版周或月待办</span>
          <div className="flex flex-wrap gap-1"><Button tone="quiet" onClick={() => { void call('migrate', { destination: 'plan' }).catch(() => {}) }}>转为规划</Button>
            <Button tone="quiet" onClick={() => { void call('migrate', { destination: 'backlog' }).catch(() => {}) }}>移入收件箱</Button></div>
        </div>}

        <section data-top3-zone className="grid min-w-0 grid-cols-1 gap-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
            <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">今日必做 Top 3</h3>
            <span className="text-[11px] text-[var(--tb-muted)]">每件事先写一个 2 分钟能起步的动作</span>
          </div>
          <div className="grid grid-cols-1 @min-[540px]/stream:grid-cols-3 gap-2.5 min-w-0">
            {focusRanks.map(slot => <FocusSlotCard key={slot} slot={slot} entry={index.focusSlots.get(slot)} candidates={focusCandidates}
              {...{ index, call, openDrawer, toast, completing, toggleTodo, moveFocus }} />)}
          </div>
        </section>

        {/* F2. Scope & Energy Wave Filter Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[2px]" role="tablist" aria-label="执行视图范围">
            <button type="button" role="tab" aria-selected={scope === 'today'} onClick={() => setScope('today')}
              className={'cursor-pointer rounded-[6px] border-0 px-2.5 py-1 font-[inherit] text-[12px] transition-colors ' +
                (scope === 'today' ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
              今日执行
            </button>
            <button type="button" role="tab" aria-selected={scope === 'all'} onClick={() => setScope('all')}
              className={'cursor-pointer rounded-[6px] border-0 px-2.5 py-1 font-[inherit] text-[12px] transition-colors ' +
                (scope === 'all' ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
              全部活跃 ({index.pendingActive.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="精力与优先级筛选">
            {filterBtn('all', '全部')}
            {filterBtn('deep', '深度')}
            {filterBtn('steady', '常规')}
            {filterBtn('quick', '顺手')}
            {filterBtn('p01', '仅 P0/P1')}
          </div>
        </div>

        {/* F3. P0-P3 Execution Stream */}
        <section className="min-w-0 overflow-hidden rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)]">
          <div className="flex items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border)] px-3.5 py-2">
            <div className="flex items-center gap-2">
              <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">
                {scope === 'today' ? '今日行动流' : '全部活跃待办'}
              </h3>
              <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{streamGroup.roots.length}</span>
            </div>
            <span className="hidden text-[11px] text-[var(--tb-muted)] @min-[540px]/stream:inline">空格 完成 · Enter 详情 · F 专注 · T Top 3 · 1–4 优先级</span>
          </div>
          {streamGroup.roots.length > 0 ? <div className={insetDividers}>
            {streamGroup.roots.map(entry => <TodoRow key={entry.item.id} entry={entry} context={rowContext}
              children={streamGroup.subtasksByParentId.get(entry.item.id)} />)}
          </div> : <div className="p-4">
            <EmptyState title={filter !== 'all' ? '当前精力档位下没有待办' : scope === 'today' ? '今日行动流已清空' : '没有活跃待办'}
              description={filter !== 'all' ? '切换到「全部」查看其他待办，或按当前精力新增一项。' : '在上方快速输入，或从右侧收件箱一键分拣一条开始推进。'} />
          </div>}
        </section>

        {/* Completed Shelf */}
        {state.settings.showDone && doneCount > 0 && <section className="min-w-0 overflow-hidden rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)]">
          <div className={'flex items-center justify-between gap-2 px-3.5 py-2 ' + (doneOpen ? 'border-0 border-b border-solid border-[var(--tb-border)]' : '')}>
            <button type="button" aria-expanded={doneOpen} onClick={() => setDoneOpen(v => !v)}
              className="flex min-h-6 w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-[inherit] text-left text-[13px] font-semibold text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
              <Icon name="chevron" className={'size-3.5 transition-transform ' + (doneOpen ? 'rotate-90' : '')} />
              <span>已完成</span>
              <span className="ml-1 text-[12px] font-normal text-[var(--tb-subtle)] tabular-nums">{doneCount}</span>
            </button>
          </div>
          {doneOpen && <div className={insetDividers}>
            {doneGroup.roots.map(entry => <TodoRow key={entry.item.id} entry={entry} context={rowContext}
              children={doneGroup.subtasksByParentId.get(entry.item.id)} />)}
          </div>}
        </section>}
      </div>

      {/* H. Right Pulse Rail */}
      <PulseRail {...{ state, index, call, open, openDrawer, onJumpDomain, toast, memoJump, finishMemoJump, onCopyAgentPrompt }} onQuickMemo={focusCapture} />
    </div>}
  </div>
}

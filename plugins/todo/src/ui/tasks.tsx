import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Dispatch, FormEvent, RefObject, SetStateAction } from 'react'
import { Badge, Button, Checkbox, EmptyState, IconButton, Input, Textarea } from '@toolbox/ui'
import { parseQuickCapture } from '../capture'
import { addDays, dayKey, isCarryover, isToday, reminderDisplay } from '../dates'
import { live, moods, moodLabels, planDone } from '../model'
import type { Habit, Journal, Plan, Snapshot, Todo } from '../model'
import { Icon } from './icons'
import {
  appendGroup,
  contentText,
  copyToClipboard,
  daysBetween,
  dividers,
  effectivePlanStage,
  energyShort,
  isRadarTodo,
  localTime,
  muted,
  planDotColor,
  priorityRank,
  priorityShort,
  recurrenceLabels,
  reveal,
  taskTargetDate,
  timeSlotLabels,
} from './shared'
import type { Call, Open, OpenDrawer, ViewProps } from './shared'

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
    const carryover = !radar && isCarryover(item, today)
    const due = !item.done && Boolean(item.reminder && (item.reminder.lastFiredAt !== null || (reminderAt !== null && reminderAt <= now)))
    const shownToday = !radar && !item.done && ((item.planScope === 'day' && item.planTarget === today) || isToday(item, today, undefined, now))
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
    if (!item.parentId && (item.focusOrder === 1 || item.focusOrder === 2 || item.focusOrder === 3) && !focusSlots.has(item.focusOrder)) {
      focusSlots.set(item.focusOrder, entry)
    }
    if (entry.carryover) carryover.push(entry)
    else if (entry.today) todayStream.push(entry)
  }

  // Imminent hard deadlines within next 7 days (upcoming bills/deadlines, strong alerts, or radar items approaching within 7d).
  const cutoff7 = addDays(today, 7)
  const imminentDeadlines = entries
    .filter(({ item }) => !item.done && !item.parentId)
    .map(entry => ({ entry, target: taskTargetDate(entry.item) }))
    .filter((row): row is { entry: TaskEntry; target: string } => Boolean(row.target && row.target >= today && row.target <= cutoff7))
    .filter(({ entry, target }) =>
      entry.item.strongAlert
      || entry.item.bucket === 'radar'
      || (target > today && (entry.item.priority === 'p0' || entry.item.priority === 'p1')),
    )
    .sort((a, b) => a.target.localeCompare(b.target) || priorityRank[a.entry.item.priority] - priorityRank[b.entry.item.priority])
    .slice(0, 3)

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
  for (const slot of [1, 2, 3] as const) {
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

function priorityRailColor(priority: Todo['priority']) {
  if (priority === 'p0') return 'bg-[var(--tb-p0)]'
  if (priority === 'p1') return 'bg-[var(--tb-p1)]'
  if (priority === 'p2') return 'bg-[var(--tb-p2)]'
  return 'bg-[var(--tb-p3)]'
}

function NorthStarStrip({ state, index, call, openDrawer }: {
  state: Snapshot; index: TaskIndex; call: Call; openDrawer: OpenDrawer
}) {
  const focus = state.docs.todos.stageFocus
  const [editing, setEditing] = useState(false)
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

  return <section data-north-star className="relative min-w-0 overflow-hidden rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] py-3 pr-3.5 pl-4.5 shadow-[var(--tb-shadow-sm)] before:absolute before:inset-y-2.5 before:left-2 before:w-[3px] before:rounded-full before:bg-[var(--tb-warm)]">
    {editing ? <div className="grid gap-2.5" data-north-star-editor>
      <div className="grid gap-1">
        <label htmlFor="ns-text" className="text-[12px] font-semibold text-[var(--tb-warm)]">当前北极星方向</label>
        <Textarea id="ns-text" rows={2} autoGrow value={textDraft} onChange={e => setTextDraft(e.target.value)}
          placeholder="写下这一阶段最核心的唯一主线…" data-autofocus />
      </div>
      <div className="grid gap-1">
        <label htmlFor="ns-guardrails" className="text-[12px] font-semibold text-[var(--tb-muted)]">护栏原则（每行一条）</label>
        <Textarea id="ns-guardrails" rows={2} autoGrow value={guardrailsDraft} onChange={e => setGuardrailsDraft(e.target.value)}
          placeholder="例如：23:30 前合上电脑&#10;每坐 45 分钟起身活动" />
      </div>
      <div className="flex items-center justify-end gap-1.5">
        <Button tone="quiet" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => setEditing(false)}>取消</Button>
        <Button tone="primary" className="!min-h-7 !px-3 !text-[12px]" disabled={saving} onClick={() => { void save() }}>保存方向</Button>
      </div>
    </div> : <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-[1_1_16rem]">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[12px] font-semibold text-[var(--tb-warm)]">北极星</span>
          <button type="button" aria-label="编辑北极星与护栏" onClick={startEdit}
            className="inline-flex cursor-pointer items-center gap-1 rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
            <Icon name="edit" className="size-3" />编辑
          </button>
        </div>
        <button type="button" onClick={startEdit} data-north-star-text
          className="mt-1 block w-full cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left font-[family-name:var(--tb-display)] text-[16px] leading-snug font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere] hover:text-[var(--tb-warm)] min-[840px]:text-[17px]">
          {focus.text || '点击设定本阶段北极星目标，让每天的行动有锚点'}
        </button>
        {focus.guardrails.length > 0 && <div className="mt-2 flex flex-wrap gap-1.5" data-north-star-guardrails>
          {focus.guardrails.map((line, idx) => <span key={idx}
            className="inline-flex max-w-full items-center gap-1.5 rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2 py-0.5 text-[12px] text-[var(--tb-muted)] [overflow-wrap:anywhere]">
            <Icon name="shield" className="size-3 text-[var(--tb-warm)]/80" />
            <span>{line}</span>
          </span>)}
        </div>}
      </div>
      {index.imminentDeadlines.length > 0 && <div data-imminent-deadlines className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
        {index.imminentDeadlines.map(({ entry, target }) => {
          const diff = daysBetween(target, state.today)
          const dayLabel = diff <= 0 ? '今日到期' : diff === 1 ? '明天' : `${diff}天后`
          return <button key={entry.item.id} type="button" onClick={() => openDrawer({ kind: 'todo', id: entry.item.id })}
            className="inline-flex min-w-0 max-w-[min(100%,220px)] cursor-pointer items-center gap-1.5 rounded-full border border-solid border-[var(--tb-danger)]/28 bg-[var(--tb-danger-surface)] px-2.5 py-1 font-[inherit] text-[12px] font-medium text-[var(--tb-danger)] transition-colors hover:border-[var(--tb-danger)]/55">
            <span className="shrink-0 font-semibold tabular-nums">{dayLabel}</span>
            <span className="truncate">{entry.item.text.split('\n')[0]}</span>
          </button>
        })}
      </div>}
    </div>}
  </section>
}

function DueAlertsBanner({ state, call, openDrawer, toast }: {
  state: Snapshot; call: Call; openDrawer: OpenDrawer; toast?: (text: string) => void
}) {
  const { todos, habits } = state.dueAlerts
  if (todos.length === 0 && habits.length === 0) return null
  return <section data-due-alerts role="region" aria-label="到点提醒"
    className="grid gap-2 rounded-[12px] border border-solid border-[var(--tb-danger)]/35 bg-[var(--tb-danger-surface)] p-3 shadow-[var(--tb-shadow-sm)]">
    {todos.map(alert => <div key={alert.id} className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Icon name="alert" className="size-4 text-[var(--tb-danger)]" />
        <Badge tone={alert.priority === 'p0' ? 'danger' : 'warm'}>{priorityShort[alert.priority]}</Badge>
        <button type="button" onClick={() => openDrawer({ kind: 'todo', id: alert.id })}
          className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[14px] font-semibold text-[var(--tb-text)] hover:underline">
          {alert.text}
        </button>
        <span className="shrink-0 font-[family-name:var(--tb-mono)] text-[12px] text-[var(--tb-muted)] tabular-nums">{localTime.format(alert.firedAt)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button tone="primary" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => {
          void call('focusControl', { action: 'start', todoId: alert.id, durationMin: 25 })
          void call('dismissAlert', { kind: 'todo', id: alert.id })
          toast?.('已进入 25 分钟专注')
        }}><Icon name="play" className="size-3" />立即专注</Button>
        <Button tone="neutral" className="!min-h-7 !px-2 !text-[12px]" onClick={() => { void call('snoozeTodo', { id: alert.id, mode: '15m' }) }}>稍后 15m</Button>
        <Button tone="neutral" className="!min-h-7 !px-2 !text-[12px]" onClick={() => { void call('snoozeTodo', { id: alert.id, mode: '1h' }) }}>1小时</Button>
        <Button tone="neutral" className="!min-h-7 !px-2 !text-[12px]" onClick={() => { void call('snoozeTodo', { id: alert.id, mode: 'tomorrow' }) }}>明天</Button>
        <Button tone="neutral" className="!min-h-7 !px-2 !text-[12px]" onClick={() => { void call('toggleTodo', { id: alert.id, done: true }) }}>完成</Button>
        <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px]" onClick={() => { void call('dismissAlert', { kind: 'todo', id: alert.id }) }}>知道了</Button>
      </div>
    </div>)}
    {habits.map(alert => <div key={alert.id} className="flex min-w-0 flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <Icon name="clock" className="size-4 text-[var(--tb-warm)]" />
        <span className="min-w-0 truncate text-[14px] font-semibold text-[var(--tb-text)]">习惯提醒：{alert.name}</span>
        <span className="shrink-0 font-[family-name:var(--tb-mono)] text-[12px] text-[var(--tb-muted)] tabular-nums">{localTime.format(alert.firedAt)}</span>
      </div>
      <div className="flex items-center gap-1">
        <Button tone="primary" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => {
          void call('checkHabit', { id: alert.id, day: state.today })
          void call('dismissAlert', { kind: 'habit', id: alert.id })
        }}>打卡</Button>
        <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px]" onClick={() => { void call('dismissAlert', { kind: 'habit', id: alert.id }) }}>知道了</Button>
      </div>
    </div>)}
  </section>
}

function MorningResetStrip({ carryover, call, toast }: {
  carryover: TaskEntry[]; call: Call; toast?: (text: string) => void
}) {
  const [choices, setChoices] = useState<Record<string, 'today' | 'backlog' | 'drop'>>({})
  const [submitting, setSubmitting] = useState(false)

  const roots = useMemo(() => {
    const ids = new Set(carryover.map(e => e.item.id))
    return carryover.filter(e => !e.item.parentId || !ids.has(e.item.parentId))
  }, [carryover])

  const decisionOf = (id: string) => choices[id] ?? 'today'

  async function submit(actions: { id: string; action: 'today' | 'backlog' | 'drop' }[]) {
    if (submitting) return
    setSubmitting(true)
    try {
      await call('completeMorningReset', { actions })
      toast?.(actions.length ? '晨间轻重启完成，轻装开始今天' : '已跳过今日晨间整理')
    } catch { /* RPC wrapper shows toast */ }
    finally { setSubmitting(false) }
  }

  const toggleBtn = (active: boolean, tone: 'today' | 'backlog' | 'drop') =>
    'inline-flex min-h-[26px] cursor-pointer items-center rounded-[6px] border border-solid px-2 font-[inherit] text-[12px] font-medium transition-colors ' +
    (active
      ? tone === 'drop'
        ? 'border-[var(--tb-danger)]/45 bg-[var(--tb-danger-surface)] font-semibold text-[var(--tb-danger)]'
        : tone === 'today'
          ? 'border-[var(--tb-accent)] bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)]'
          : 'border-[var(--tb-warm)]/45 bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
      : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')

  return <section data-morning-reset className="grid gap-2.5 rounded-[12px] border border-solid border-[var(--tb-focus-border)] bg-[var(--tb-focus-surface)] p-3.5 shadow-[var(--tb-shadow-sm)]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <h3 className="m-0 text-[14px] font-semibold text-[var(--tb-text)]">晨间 60 秒轻重启</h3>
        <p className="m-0 mt-0.5 text-[12px] text-[var(--tb-muted)]">昨日留下的 {roots.length} 项未完成，无负担决定今天要不要带走它们</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px]" disabled={submitting}
          onClick={() => setChoices(Object.fromEntries(roots.map(e => [e.item.id, 'today'])))}>全部移到今日</Button>
        <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px]" disabled={submitting}
          onClick={() => { void submit([]) }}>先跳过</Button>
        <Button tone="primary" className="!min-h-7 !px-3 !text-[12px]" disabled={submitting}
          onClick={() => { void submit(roots.map(e => ({ id: e.item.id, action: decisionOf(e.item.id) }))) }}>轻装开始今天</Button>
      </div>
    </div>
    <div className={'overflow-hidden rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] ' + dividers}>
      {roots.map(entry => {
        const picked = decisionOf(entry.item.id)
        return <div key={entry.item.id} data-morning-reset-row={entry.item.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2">
          <span className={'min-w-0 flex-1 whitespace-pre-wrap text-[13px] [overflow-wrap:anywhere] ' + (picked === 'drop' ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>
            {entry.item.text}
          </span>
          <div className="flex shrink-0 items-center gap-1" role="group" aria-label={'决定 ' + entry.item.text}>
            <button type="button" aria-pressed={picked === 'today'} className={toggleBtn(picked === 'today', 'today')}
              onClick={() => setChoices(prev => ({ ...prev, [entry.item.id]: 'today' }))}>今天干</button>
            <button type="button" aria-pressed={picked === 'backlog'} className={toggleBtn(picked === 'backlog', 'backlog')}
              onClick={() => setChoices(prev => ({ ...prev, [entry.item.id]: 'backlog' }))}>退回待定</button>
            <button type="button" aria-pressed={picked === 'drop'} className={toggleBtn(picked === 'drop', 'drop')}
              onClick={() => setChoices(prev => ({ ...prev, [entry.item.id]: 'drop' }))}>果断放弃</button>
          </div>
        </div>
      })}
    </div>
  </section>
}

function ActiveFocusBanner({ state, task, call, singleFocus, onToggleSingleFocus, openDrawer, toast }: {
  state: Snapshot; task: Todo | undefined; call: Call; singleFocus: boolean; onToggleSingleFocus: () => void; openDrawer: OpenDrawer; toast?: (text: string) => void
}) {
  const session = state.settings.focusSession
  const [now, setNow] = useState(Date.now)
  const [stepDraft, setStepDraft] = useState(task?.nextStep ?? '')

  useEffect(() => {
    setStepDraft(task?.nextStep ?? '')
  }, [task?.id, task?.nextStep])

  useEffect(() => {
    if (!session || !task || session.pausedRemainingMs !== null) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [session, task?.id])

  if (!session || !task) return null

  const totalMs = session.durationMin * 60_000
  const remainingMs = session.pausedRemainingMs !== null
    ? session.pausedRemainingMs
    : Math.max(0, session.startedAt + totalMs - now)
  const finished = remainingMs <= 0
  const paused = session.pausedRemainingMs !== null
  const subtasks = state.docs.todos.todos.filter(t => live(t) && t.parentId === task.id).sort((a, b) => a.createdAt - b.createdAt)

  function commitStep() {
    if (!task || stepDraft === task.nextStep) return
    void call('quickPatchTodo', { id: task.id, patch: { nextStep: stepDraft } })
  }

  return <section data-focus-bar
    className={'grid gap-3 rounded-[12px] border border-solid border-[var(--tb-focus-border)] bg-[var(--tb-focus-surface)] shadow-[var(--tb-shadow-sm)] ' + (singleFocus ? 'p-5' : 'p-3.5')}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--tb-warm)]">
            <span className={'size-2 rounded-full ' + (paused ? 'bg-[var(--tb-warning)]' : 'bg-[var(--tb-warm)]')} />
            {finished ? '专注计时结束' : paused ? '专注已暂停' : '正在单焦推进'}
          </span>
          <div className="flex items-center gap-1">
            {([15, 25, 45] as const).map(min => <button key={min} type="button"
              onClick={() => { void call('focusControl', { action: 'start', todoId: task.id, durationMin: min }) }}
              className={'cursor-pointer rounded-[5px] border border-solid px-1.5 py-0.5 font-[family-name:var(--tb-mono)] text-[11px] tabular-nums transition-colors ' +
                (session.durationMin === min
                  ? 'border-[var(--tb-warm)]/45 bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                  : 'border-transparent bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)]')}>
              {min}m
            </button>)}
          </div>
        </div>
        <button type="button" onClick={() => openDrawer({ kind: 'todo', id: task.id })}
          className={'mt-1.5 block cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left font-[family-name:var(--tb-display)] font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere] hover:text-[var(--tb-warm)] ' + (singleFocus ? 'text-[20px]' : 'text-[16px]')}>
          {task.text}
        </button>
        <div className="mt-2 flex items-center gap-2">
          <span className="shrink-0 text-[12px] font-medium text-[var(--tb-warm)]">第一步</span>
          <Input aria-label="当前专注最小第一步" value={stepDraft} placeholder="写下眼下 2 分钟能动手的动作…"
            onChange={e => setStepDraft(e.target.value)} onBlur={commitStep}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commitStep() } }}
            className="!min-h-7 !bg-[var(--tb-surface)] !px-2.5 !py-1 !text-[13px]" />
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-2">
        <div data-focus-countdown className="font-[family-name:var(--tb-mono)] text-[28px] leading-none font-semibold tracking-tight text-[var(--tb-text)] tabular-nums">
          {formatClock(remainingMs)}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Button tone="neutral" className="!min-h-7 !px-2 !text-[12px]" aria-pressed={singleFocus} onClick={onToggleSingleFocus}>
            <Icon name="shield" className="size-3.5" />{singleFocus ? '退出沉浸' : '沉浸单焦'}
          </Button>
          {!finished && <Button tone="neutral" className="!min-h-7 !px-2 !text-[12px]"
            onClick={() => { void call('focusControl', { action: paused ? 'resume' : 'pause' }) }}>
            <Icon name={paused ? 'play' : 'pause'} className="size-3.5" />{paused ? '继续' : '暂停'}
          </Button>}
          <Button tone="primary" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => {
            void call('focusControl', { action: 'complete' }).then(() => toast?.('专注已完成，积分已入账'), () => {})
          }}>完成专注 (+积分)</Button>
          <Button tone="neutral" className="!min-h-7 !px-2 !text-[12px]" onClick={() => {
            void call('toggleTodo', { id: task.id, done: true })
            void call('focusControl', { action: 'complete' })
            toast?.('已完成此待办并结算专注')
          }}>完成此待办</Button>
          <IconButton label="结束专注" onClick={() => { void call('focusControl', { action: 'stop' }) }}><Icon name="stop" className="size-3.5" /></IconButton>
        </div>
      </div>
    </div>

    {finished && <div className="flex flex-wrap items-center justify-between gap-2 rounded-[9px] border border-solid border-[var(--tb-success)]/30 bg-[var(--tb-success-surface)] px-3 py-2 text-[13px] text-[var(--tb-success)]">
      <span className="font-medium">时间到 · 起身活动 5 分钟，喝口水拉伸一下肩颈</span>
      <Button tone="primary" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => {
        void call('focusControl', { action: 'complete' }).then(() => toast?.('已结算专注积分'), () => {})
      }}>结算专注积分</Button>
    </div>}

    {singleFocus && subtasks.length > 0 && <div className={'mt-1 overflow-hidden rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] ' + dividers}>
      {subtasks.map(sub => <div key={sub.id} className="flex items-center gap-2.5 px-3 py-2">
        <Checkbox shape="circle" checked={sub.done} aria-label={'完成 ' + sub.text}
          onChange={e => { void call('toggleTodo', { id: sub.id, done: e.target.checked }) }}>
          <span className={'whitespace-pre-wrap text-[14px] ' + (sub.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{sub.text}</span>
        </Checkbox>
      </div>)}
    </div>}
  </section>
}

function FocusSlotCard({ slot, entry, candidates, index, call, openDrawer, toast }: {
  slot: 1 | 2 | 3
  entry?: TaskEntry
  candidates: TaskEntry[]
  index: TaskIndex
  call: Call
  openDrawer: OpenDrawer
  toast?: (text: string) => void
}) {
  const [picking, setPicking] = useState(false)
  const [step, setStep] = useState(entry?.item.nextStep ?? '')
  const stepTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    setStep(entry?.item.nextStep ?? '')
  }, [entry?.item.id, entry?.item.nextStep])

  useEffect(() => () => { if (stepTimer.current) clearTimeout(stepTimer.current) }, [])

  if (!entry) {
    return <div data-focus-slot={slot} className="relative flex min-h-[116px] min-w-0 flex-col justify-between rounded-[11px] border border-dashed border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)]/55 p-3">
      <div className="flex items-center justify-between">
        <span className="font-[family-name:var(--tb-mono)] text-[12px] font-semibold text-[var(--tb-subtle)] tabular-nums">#{slot}</span>
        <span className="text-[11px] text-[var(--tb-subtle)]">今日重点空位</span>
      </div>
      {picking ? <div className="mt-2 grid max-h-[140px] gap-1 overflow-y-auto">
        {candidates.length === 0 ? <p className="m-0 text-[12px] text-[var(--tb-muted)]">暂无可挑选待办</p>
          : candidates.slice(0, 6).map(c => <button key={c.item.id} type="button"
            onClick={() => {
              setPicking(false)
              void call('setFocusSlot', { id: c.item.id, slot })
            }}
            className="flex cursor-pointer items-center justify-between gap-2 rounded-[6px] border-0 bg-[var(--tb-surface)] px-2 py-1.5 text-left font-[inherit] text-[12px] text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)]">
            <span className="truncate">{c.item.text.split('\n')[0]}</span>
            <span className="shrink-0 text-[11px] text-[var(--tb-muted)]">{priorityShort[c.item.priority]}</span>
          </button>)}
        <button type="button" onClick={() => setPicking(false)}
          className="cursor-pointer border-0 bg-transparent py-0.5 text-left text-[11px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]">收起</button>
      </div> : <button type="button" onClick={() => setPicking(true)}
        className="mt-2 flex cursor-pointer items-center gap-1.5 self-start rounded-[7px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-2.5 py-1 font-[inherit] text-[12px] font-medium text-[var(--tb-muted)] transition-colors hover:border-[var(--tb-warm)]/45 hover:text-[var(--tb-text)]">
        <Icon name="plus" className="size-3.5" />挑选今日必做
      </button>}
    </div>
  }

  const { item, reminderLabel, due } = entry
  const plan = item.planId ? index.plansById.get(item.planId) : undefined

  function commitStep(val: string) {
    if (stepTimer.current) { clearTimeout(stepTimer.current); stepTimer.current = undefined }
    if (val !== item.nextStep) {
      void call('quickPatchTodo', { id: item.id, patch: { nextStep: val } })
    }
  }

  return <article data-focus-slot={slot} data-focus-task={item.id}
    className="relative flex min-w-0 flex-col justify-between gap-2.5 overflow-hidden rounded-[11px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] p-3 pl-4 shadow-[var(--tb-shadow-sm)]">
    <span aria-hidden="true" className={'absolute inset-y-0 left-0 w-[3px] ' + priorityRailColor(item.priority)} />
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-[5px] bg-[var(--tb-warm-surface)] font-[family-name:var(--tb-mono)] text-[11px] font-semibold text-[var(--tb-warm)] tabular-nums">#{slot}</span>
          {(item.priority === 'p0' || item.priority === 'p1') && <Badge tone={item.priority === 'p0' ? 'danger' : 'warning'}>{priorityShort[item.priority]}</Badge>}
          {reminderLabel && <span className={'truncate text-[11px] tabular-nums ' + (due ? 'font-semibold text-[var(--tb-danger)]' : 'text-[var(--tb-muted)]')}>{reminderLabel}</span>}
        </div>
        <button type="button" title="移出 Top 3" aria-label={'移出 Top 3 ' + item.text}
          onClick={() => { void call('setFocusSlot', { id: item.id, slot: null }) }}
          className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1 py-0.5 text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
          移出
        </button>
      </div>

      <button type="button" onClick={() => openDrawer({ kind: 'todo', id: item.id })}
        className="cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left font-[inherit] text-[14px] leading-[1.45] font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere] hover:text-[var(--tb-warm)]">
        {item.text}
      </button>

      {plan && <div className="flex items-center gap-1.5 text-[11px] text-[var(--tb-muted)]">
        <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: planDotColor(plan.color) }} />
        <span className="truncate">{plan.title}</span>
      </div>}
    </div>

    <div className="grid gap-2">
      <input type="text" aria-label={`#${slot} 最小第一步`} value={step}
        placeholder="写一句 2 分钟能起步的小动作…"
        onChange={e => {
          const val = e.target.value
          setStep(val)
          if (stepTimer.current) clearTimeout(stepTimer.current)
          stepTimer.current = setTimeout(() => commitStep(val), 400)
        }}
        onBlur={() => commitStep(step)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commitStep(step) } }}
        className="box-border w-full rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2 py-1 font-[inherit] text-[12px] text-[var(--tb-text)] placeholder:text-[var(--tb-subtle)] focus:border-[var(--tb-warm)] focus:bg-[var(--tb-surface)] focus:outline-none" />
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <Button tone="neutral" className="!min-h-7 !gap-1 !px-2 !text-[12px]" onClick={() => {
          void call('focusControl', { action: 'start', todoId: item.id, durationMin: 25 })
          toast?.('已开始 25 分钟专注')
        }}><Icon name="play" className="size-3" />专注 25m</Button>
        <Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[12px] hover:!text-[var(--tb-success)]"
          onClick={() => { void call('toggleTodo', { id: item.id, done: true }) }}>
          <Icon name="check" className="size-3.5" />完成
        </Button>
      </div>
    </div>
  </article>
}

type QuickCaptureProps = {
  capturePending: boolean
  setCapturePending: (pending: boolean) => void
  quickCaptureDraft: string
  setQuickCaptureDraft: Dispatch<SetStateAction<string>>
  quickCaptureMode: 'inbox' | 'todo'
  setQuickCaptureMode: (mode: 'inbox' | 'todo') => void
}

const QuickCaptureBar = memo(function QuickCaptureBar({ input, today, call, open, toast,
  quickCaptureDraft: quick, setQuickCaptureDraft: setQuick,
  quickCaptureMode: mode, setQuickCaptureMode: setMode, capturePending: adding, setCapturePending: setAdding,
}: QuickCaptureProps & {
  input: RefObject<HTMLInputElement | null>; today: string; call: Call; open: Open; toast?: (text: string) => void
}) {
  const parsed = useMemo(() => quick.trim() ? parseQuickCapture(quick, today) : null, [quick, today])
  const hasSmartTokens = Boolean(parsed && (parsed.priority || parsed.energy || parsed.date || parsed.time))
  const effectiveTodo = mode === 'todo' || hasSmartTokens

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const raw = quick.trim()
    if (!raw || adding) return
    setAdding(true)
    try {
      if (!effectiveTodo) {
        await call('saveMemo', { content: raw })
        toast?.('已存入收件箱')
      } else {
        const cap = parseQuickCapture(raw, today)
        const text = cap.text || raw
        const date = cap.date ?? today
        await call('saveTodo', {
          text,
          planScope: 'day',
          planTarget: date,
          ...(cap.priority ? { priority: cap.priority } : {}),
          ...(cap.energy ? { energy: cap.energy } : {}),
          ...(cap.time ? { reminder: { date, time: cap.time } } : {}),
        })
      }
      setQuick(current => current === quick ? '' : current)
      input.current?.focus()
    } catch { /* RPC wrapper displays error toast */ }
    finally { setAdding(false) }
  }

  return <div data-capture-bar className="grid gap-1.5">
    <form className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-[10px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-2.5 py-1.5 shadow-[var(--tb-shadow-sm)] transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none hover:border-[var(--tb-control-border)] focus-within:border-[var(--tb-warm)] focus-within:ring-3 focus-within:ring-[var(--tb-warm-surface)]"
      onSubmit={event => { void submit(event) }}>
      <div className="inline-flex shrink-0 rounded-[7px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[2px]" role="group" aria-label="捕获模式">
        <button type="button" aria-pressed={mode === 'inbox'} data-capture-mode="inbox"
          onClick={() => setMode('inbox')}
          className={'cursor-pointer rounded-[5px] border-0 px-2 py-0.5 font-[inherit] text-[11px] font-medium transition-colors ' +
            (mode === 'inbox' ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
          进收件箱
        </button>
        <button type="button" aria-pressed={mode === 'todo'} data-capture-mode="todo"
          onClick={() => setMode('todo')}
          className={'cursor-pointer rounded-[5px] border-0 px-2 py-0.5 font-[inherit] text-[11px] font-medium transition-colors ' +
            (mode === 'todo' ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
          直接建待办
        </button>
      </div>
      <Input ref={input} aria-label="快速添加待办" value={quick} onChange={event => setQuick(event.target.value)}
        placeholder={mode === 'inbox' ? '随手丢进收件箱… 或输入 !p0 @quick 明天 18:00 自动解析' : '快速建待办… 支持 !p0 @deep/@quick 明天 18:00'}
        className="min-w-[120px] flex-1 !border-0 !bg-transparent !px-1.5 !py-1 !shadow-none !ring-0 focus:!outline-none" />
      <Button type="submit" tone="quiet" aria-label="快速添加" disabled={!quick.trim() || adding} className="!min-h-7 !gap-1 !px-1.5 disabled:!opacity-55">
        <kbd className="hidden rounded-[5px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-bg)] px-1.5 py-0.5 font-[family-name:var(--tb-mono)] text-[11px] leading-none font-normal text-[var(--tb-muted)] min-[460px]:inline">Enter</kbd>
        <Icon name="send" className="min-[460px]:hidden" />
      </Button>
      <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-[var(--tb-border-strong)] min-[460px]:block" />
      <Button type="button" tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[12px] text-[var(--tb-muted)]" onClick={() => open({ type: 'todo' })}><Icon name="plus" />详细</Button>
    </form>
    {hasSmartTokens && parsed && <div className="flex flex-wrap items-center gap-1.5 px-1 text-[11px] text-[var(--tb-muted)]" data-capture-preview>
      <span>智能解析：</span>
      {parsed.priority && <Badge tone={parsed.priority === 'p0' ? 'danger' : parsed.priority === 'p1' ? 'warning' : 'muted'}>{priorityShort[parsed.priority]}</Badge>}
      {parsed.energy && <Badge>{energyShort[parsed.energy]}</Badge>}
      {parsed.date && <Badge tone="warm">{parsed.date}</Badge>}
      {parsed.time && <Badge tone="warm">{parsed.time}</Badge>}
      {mode === 'inbox' && <span className="text-[var(--tb-warm)]">（将直接建待办）</span>}
    </div>}
  </div>
})

type RowContext = {
  index: TaskIndex
  folded: Set<string>
  call: Call
  openDrawer: OpenDrawer
  onHoverTask: (id: string | null) => void
  toast?: (text: string) => void
}
const noChildren: TaskEntry[] = []

function TodoRow({ entry, context, children = noChildren, child = false, parentPlanId }: {
  entry: TaskEntry; context: RowContext; children?: TaskEntry[]; child?: boolean; parentPlanId?: string | null
}) {
  const { item, reminderLabel, due, carryover, today } = entry
  const { index, folded, call, openDrawer, onHoverTask, toast } = context
  const category = item.categoryId ? index.categoriesById.get(item.categoryId) : undefined
  const plan = item.planId && (!child || item.planId !== parentPlanId) ? index.plansById.get(item.planId) : undefined
  const progress = index.subtaskProgress.get(item.id)
  const closed = folded.has(item.id)
  const checkboxTone = item.done ? 'default' : due || item.priority === 'p0' ? 'danger' : carryover || item.priority === 'p1' ? 'warning' : item.pinned ? 'warm' : 'default'
  const showPostpone = !item.done && (carryover || !today)
  const freeSlot = !item.done && !child && item.focusOrder === null ? nextFreeFocusSlot(index.focusSlots) : null
  const inspect = () => openDrawer({ kind: 'todo', id: item.id })

  const hasMeta = Boolean(item.priority !== 'p2' || item.focusOrder !== null || item.energy || item.timeSlot || item.reminder || plan || category || progress)

  return <article data-todo-card data-todo-id={item.id} className="min-w-0">
    <div data-task-row role="button" tabIndex={0} aria-label={'查看 ' + item.text}
      onClick={inspect}
      onMouseEnter={() => onHoverTask(item.id)}
      onMouseLeave={() => onHoverTask(null)}
      onFocus={() => onHoverTask(item.id)}
      onBlur={() => onHoverTask(null)}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          inspect()
        }
      }}
      className={'group/row relative flex min-w-0 cursor-pointer items-start gap-2.5 transition-colors duration-150 motion-reduce:transition-none hover:bg-[var(--tb-nav-hover)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tb-warm)] ' +
        (child ? 'rounded-[7px] px-2 py-1.5' : 'py-2.5 pr-3 pl-4')}>
      {!child && !item.done && <span aria-hidden="true" className={'absolute inset-y-1.5 left-1 w-[3px] rounded-full ' + priorityRailColor(item.priority)} />}
      <span className="mt-[2px] shrink-0" onClick={event => event.stopPropagation()}>
        <Checkbox shape="circle" tone={checkboxTone} aria-label={'完成 ' + item.text} checked={item.done}
          onChange={event => { void call('toggleTodo', { id: item.id, done: event.target.checked }) }} />
      </span>
      <div className={contentText + ' grid gap-1'}>
        <p data-task-title className={'m-0 whitespace-pre-wrap text-[14px] leading-[1.45] [overflow-wrap:anywhere] ' +
          (item.done ? 'font-normal text-[var(--tb-subtle)] line-through' : item.priority === 'p0' ? 'font-medium text-[var(--tb-text)]' : 'font-normal text-[var(--tb-text)]')}>
          {item.pinned && <span aria-hidden="true" title="置顶" className="mr-1.5 inline-block size-1.5 -translate-y-[1px] rounded-full bg-[var(--tb-warm)]" />}
          {item.text}
        </p>
        {!item.done && item.nextStep && <p className="m-0 text-[12px] leading-snug text-[var(--tb-muted)] [overflow-wrap:anywhere]">
          <span className="text-[var(--tb-warm)]">第一步：</span>{item.nextStep}
        </p>}
        {hasMeta && <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-4 text-[var(--tb-muted)]">
          {item.focusOrder !== null && <span className="rounded-[5px] bg-[var(--tb-warm-surface)] px-1.5 py-0.5 font-[family-name:var(--tb-mono)] text-[11px] leading-none font-semibold text-[var(--tb-warm)] tabular-nums">#{item.focusOrder}</span>}
          {item.priority !== 'p2' && <span data-priority-tag={item.priority}
            className={'rounded-[5px] px-1.5 py-0.5 font-[family-name:var(--tb-mono)] text-[11px] leading-none font-semibold ' +
              (item.priority === 'p0' ? 'bg-[var(--tb-p0-surface)] text-[var(--tb-p0)]'
                : item.priority === 'p1' ? 'bg-[var(--tb-p1-surface)] text-[var(--tb-p1)]'
                  : 'bg-[var(--tb-surface-2)] text-[var(--tb-subtle)]')}>
            {priorityShort[item.priority]}
          </span>}
          {item.energy && <span className="rounded-[5px] bg-[var(--tb-surface-2)]/75 px-1.5 py-0.5 text-[11px] leading-none text-[var(--tb-muted)]">{energyShort[item.energy]}</span>}
          {item.timeSlot && <span className="text-[11px] text-[var(--tb-subtle)]">{timeSlotLabels[item.timeSlot]}</span>}
          {item.reminder && <span className={'inline-flex items-center gap-1 tabular-nums ' + (due ? 'font-semibold text-[var(--tb-danger)]' : 'text-[var(--tb-muted)]')}>
            <Icon name="clock" className="size-3.5" />
            <span>{reminderLabel}</span>
            {item.strongAlert && <span className="rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[var(--tb-warm)]">强提醒</span>}
          </span>}
          {item.reminder && item.reminder.repeat.kind !== 'none' && <span className="inline-flex items-center gap-1 text-[var(--tb-muted)]">
            <Icon name="repeat" className="size-3.5" />{recurrenceLabels[item.reminder.repeat.kind]}
          </span>}
          {plan && <span className="inline-flex min-w-0 items-center gap-1 text-[var(--tb-muted)]">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: planDotColor(plan.color) }} />
            <span className="[overflow-wrap:anywhere]">{plan.title}</span>
          </span>}
          {category && <span className="inline-flex min-w-0 items-center rounded-[5px] bg-[var(--tb-surface-2)]/70 px-1.5 py-0.5 text-[11px] leading-none text-[var(--tb-muted)]">
            <span className="max-w-full [overflow-wrap:anywhere]">{category.name}</span>
          </span>}
          {progress && (children.length > 0 ? <button type="button" aria-expanded={!closed}
            className="inline-flex min-h-[20px] cursor-pointer items-center gap-1 rounded-[5px] border-0 bg-[var(--tb-surface-2)]/85 px-1.5 font-[inherit] text-[11px] text-[var(--tb-muted)] tabular-nums hover:text-[var(--tb-text)]"
            onClick={event => { event.stopPropagation(); void call('fold', { id: item.id, closed: !closed }) }}>
            <Icon name="chevron" className={'size-3 transition-transform ' + (closed ? '' : 'rotate-90')} />子项 {progress.done}/{progress.total}
          </button> : <span className="inline-flex min-h-[20px] items-center rounded-[5px] bg-[var(--tb-surface-subtle)] px-1.5 text-[11px] text-[var(--tb-subtle)] tabular-nums">子项 {progress.done}/{progress.total}</span>)}
        </div>}
      </div>
      {!item.done && <div className={'-my-0.5 flex shrink-0 items-center gap-0.5 ' + reveal} onClick={event => event.stopPropagation()}>
        {freeSlot !== null && <IconButton label={`加入 Top 3 (#${freeSlot})`} title={`加入今日重点 #${freeSlot}`}
          onClick={() => { void call('setFocusSlot', { id: item.id, slot: freeSlot }) }}>
          <Icon name="target" className="size-3.5" />
        </IconButton>}
        <IconButton label={'专注 ' + item.text} title="开始 25 分钟专注"
          onClick={() => {
            void call('focusControl', { action: 'start', todoId: item.id, durationMin: 25 })
            toast?.('已开始 25 分钟专注')
          }}>
          <Icon name="play" className="size-3.5" />
        </IconButton>
        {showPostpone && <IconButton label="顺延到今日" className={carryover ? '!text-[var(--tb-warning)]' : undefined}
          onClick={() => { void call('postpone', { ids: [item.id] }) }}><Icon name="down" /></IconButton>}
      </div>}
    </div>
    {!closed && children.length > 0 && <div className="mb-1.5 ml-8 mr-2 grid gap-0.5 border-0 border-l-2 border-solid border-[var(--tb-border-strong)] pl-2">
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

function QuickReflectionCard({ state, doneTodayCount, call, toast }: {
  state: Snapshot; doneTodayCount: number; call: Call; toast?: (text: string) => void
}) {
  const todayEntry = useMemo(
    () => state.docs.journals.entries.find(e => live(e) && e.dateKey === state.today),
    [state.docs.journals.entries, state.today],
  )
  const [mood, setMood] = useState<Journal['mood']>(todayEntry?.mood ?? null)
  const [energyLevel, setEnergyLevel] = useState<number | null>(todayEntry?.energyLevel ?? null)
  const [tomorrowOneThing, setTomorrowOneThing] = useState(todayEntry?.tomorrowOneThing ?? '')

  const draftRef = useRef({ mood, energyLevel, tomorrowOneThing })
  draftRef.current = { mood, energyLevel, tomorrowOneThing }
  const entryRef = useRef(todayEntry)
  entryRef.current = todayEntry
  const dirtyRef = useRef({ mood: false, energyLevel: false, tomorrowOneThing: false })
  const chainRef = useRef(Promise.resolve())

  useEffect(() => {
    if (!dirtyRef.current.mood) setMood(todayEntry?.mood ?? null)
    if (!dirtyRef.current.energyLevel) setEnergyLevel(todayEntry?.energyLevel ?? null)
    if (!dirtyRef.current.tomorrowOneThing) setTomorrowOneThing(todayEntry?.tomorrowOneThing ?? '')
  }, [todayEntry?.id, todayEntry?.mood, todayEntry?.energyLevel, todayEntry?.tomorrowOneThing])

  function enqueueSave(showToast: boolean) {
    const snapshotDraft = { ...draftRef.current }
    const dirty = { ...dirtyRef.current }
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
    })
  }

  return <section data-quick-reflection className="grid gap-2.5 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">30 秒极简复盘</h3>
      <span className="text-[11px] text-[var(--tb-muted)] tabular-nums">今日完成 {doneTodayCount} 项</span>
    </div>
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
            (active ? 'border-[var(--tb-warm)]/45 bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]' : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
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
              draftRef.current.energyLevel = level
              setEnergyLevel(level)
              enqueueSave(false)
            }}
            className={'grid size-6 cursor-pointer place-items-center rounded-full border border-solid font-[family-name:var(--tb-mono)] text-[11px] tabular-nums transition-colors ' +
              (filled
                ? 'border-[var(--tb-warm)] bg-[var(--tb-warm)] font-semibold text-[var(--tb-accent-fg)]'
                : 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:border-[var(--tb-warm)]/55')}>
            {level}
          </button>
        })}
      </div>
    </div>
    <div className="grid gap-1.5">
      <Input aria-label="明天最重要的一件事" value={tomorrowOneThing} placeholder="明天最重要的一件事…"
        onChange={e => {
          const val = e.target.value
          dirtyRef.current.tomorrowOneThing = true
          draftRef.current.tomorrowOneThing = val
          setTomorrowOneThing(val)
        }}
        onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); enqueueSave(true) } }}
        className="!py-1.5 !text-[13px]" />
      <div className="flex justify-end">
        <Button tone="neutral" data-save-reflection className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => enqueueSave(true)}>
          保存复盘
        </Button>
      </div>
    </div>
  </section>
}

type MemoJumpProps = { memoJump: { id: string } | null; finishMemoJump: () => void }

function PulseRail({ state, index, call, open, openDrawer, onJumpDomain, toast, memoJump, finishMemoJump }: MemoJumpProps & {
  state: Snapshot
  index: TaskIndex
  call: Call
  open: Open
  openDrawer: OpenDrawer
  onJumpDomain: (domain: 'plans' | 'radar' | 'points') => void
  toast?: (text: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [revealedMemoId, setRevealedMemoId] = useState<string>()
  const targetMemo = useRef<HTMLDivElement>(null)
  const memos = useMemo(
    () => state.docs.todos.memos.filter(m => live(m) && !m.archived).sort((a, b) => b.createdAt - a.createdAt),
    [state.docs.todos.memos],
  )
  const shownMemos = memos.slice(0, 8)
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
    const activePlans = index.plans.filter(p => !planDone(p) && p.status !== 'archived' && effectivePlanStage(p) === 'now')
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
    return activePlans.slice(0, 4).map(plan => {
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

  async function copyInboxAgentPrompt() {
    try {
      const prompt = String(await call('getAgentPrompt', { kind: 'triage_inbox' }) ?? '')
      if (prompt) {
        await copyToClipboard(prompt)
        toast?.('已复制收件箱 Agent 整理指令')
      }
    } catch { /* RPC wrapper shows toast */ }
  }

  return <aside data-pulse-rail className="min-w-0 min-[1120px]:w-[296px]">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}
      className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-1.5 font-[inherit] text-left text-[13px] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-sm)] min-[1120px]:hidden">
      <Icon name="chevron" className={expanded ? 'rotate-90' : ''} />
      <span>收件箱 · 主攻规划 · 复盘</span>
      <span className="ml-auto text-[12px] font-normal text-[var(--tb-muted)] tabular-nums">收件箱 {memos.length}</span>
    </button>

    <div className={(expanded ? 'mt-3 grid' : 'hidden') + ' min-w-0 gap-3 min-[1120px]:mt-0 min-[1120px]:grid'}>
      {/* 1. Inbox Memos */}
      <section data-inbox-rail className="grid gap-2 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <Icon name="inbox" className="size-3.5 text-[var(--tb-muted)]" />
            <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">待整理收件箱</h3>
            <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{memos.length}</span>
          </div>
          <button type="button" onClick={() => { void copyInboxAgentPrompt() }}
            className="inline-flex cursor-pointer items-center gap-1 rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] font-medium text-[var(--tb-warm)] transition-colors hover:bg-[var(--tb-warm-surface)]">
            <Icon name="spark" className="size-3" />复制给 Agent 整理
          </button>
        </div>
        {memos.length === 0 ? <p className={muted + ' !text-[12px]'}>收件箱清空了。脑中闪过的杂念可随时丢进来，稍后一键分拣。</p>
          : <div className={dividers}>
            {shownMemos.map(memoItem => <div key={memoItem.id} data-memo-row={memoItem.id} data-memo-id={memoItem.id}
              ref={memoItem.id === revealedMemoId ? targetMemo : undefined} tabIndex={-1}
              className="grid gap-1.5 py-2 first:pt-1 last:pb-0">
              <p className="m-0 whitespace-pre-wrap text-[13px] leading-snug text-[var(--tb-text)] [overflow-wrap:anywhere]">{memoItem.content}</p>
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" onClick={() => { void call('triageMemo', { id: memoItem.id, target: 'todo' }).then(() => toast?.('已转为待办'), () => {}) }}
                  className="cursor-pointer rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-text)] hover:border-[var(--tb-warm)]/45 hover:text-[var(--tb-warm)]">→ 待办</button>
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
          </div>}
      </section>

      {/* 2. Active Now Plans */}
      <section data-now-plans-rail className="grid gap-2 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">当前主攻规划</h3>
          <button type="button" onClick={() => onJumpDomain('plans')}
            className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">规划地图</button>
        </div>
        {nowPlans.length === 0 ? <p className={muted + ' !text-[12px]'}>暂无主攻规划</p>
          : <div className={dividers}>
            {nowPlans.map(({ plan, progress }) => <div key={plan.id} className="grid gap-1.5 py-2 first:pt-1 last:pb-0">
              <div className="flex items-center justify-between gap-2">
                <button type="button" onClick={() => openDrawer({ kind: 'plan', id: plan.id })}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] font-medium text-[var(--tb-text)] hover:text-[var(--tb-warm)]">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: planDotColor(plan.color) }} />
                  <span className="truncate">{plan.title}</span>
                </button>
                <button type="button" onClick={() => { void call('sendPlan', { id: plan.id }).then(() => toast?.('已发到今日'), () => {}) }}
                  className="shrink-0 cursor-pointer rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:border-[var(--tb-warm)]/45 hover:text-[var(--tb-warm)]">
                  + 发到今日
                </button>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-[var(--tb-subtle)] tabular-nums">
                <div className="h-[3px] flex-1 overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
                  <div className="h-full rounded-full bg-[var(--tb-warm)]" style={{ width: `${progress}%` }} />
                </div>
                <span>{progress}%</span>
              </div>
            </div>)}
          </div>}
      </section>

      {/* 3. 30-Second Quick Reflection */}
      <QuickReflectionCard state={state} doneTodayCount={index.doneTodayCount} call={call} toast={toast} />

      {/* 4. Lightweight Habits & Points Strip */}
      <section data-habits-points-rail className="grid gap-2 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3">
        <div className="flex items-center justify-between gap-2">
          <button type="button" onClick={() => onJumpDomain('points')}
            className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-[inherit] text-[12px] font-semibold text-[var(--tb-text)] hover:text-[var(--tb-warm)]">
            <Icon name="points" className="size-3.5 text-[var(--tb-warm)]" />
            <span>积分余额</span>
            <span className="font-[family-name:var(--tb-mono)] text-[13px] font-semibold text-[var(--tb-warm)] tabular-nums">{pointsBalance}</span>
          </button>
          <button type="button" onClick={() => open({ type: 'habit' })}
            className="inline-flex cursor-pointer items-center gap-0.5 border-0 bg-transparent p-0 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
            <Icon name="plus" className="size-3" />新建习惯
          </button>
        </div>
        {activeHabits.length > 0 && <div className={dividers}>
          {activeHabits.map(({ item, checked, streak }) => <div key={item.id} className="group/row flex min-w-0 items-center gap-1.5 py-1.5">
            <Checkbox shape="circle" className="min-w-0 flex-1 !text-[13px]" aria-label={'打卡 ' + item.name} checked={checked}
              onChange={() => { void call('checkHabit', { id: item.id, day: state.today }) }}>
              <span className={'min-w-0 [overflow-wrap:anywhere] ' + (checked ? 'text-[var(--tb-muted)] line-through' : 'text-[var(--tb-text)]')}>{item.name}</span>
            </Checkbox>
            {streak > 0 && <span className="shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-0.5 text-[11px] leading-none font-medium text-[var(--tb-warm)] tabular-nums">{streak}天</span>}
            <IconButton className={reveal} label={'编辑习惯 ' + item.name} onClick={() => open({ type: 'habit', id: item.id })}><Icon name="edit" className="size-3.5" /></IconButton>
          </div>)}
        </div>}
      </section>
    </div>
  </aside>
}

const todayLabel = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })

export function Tasks({ input, state, call, open, openDrawer, onJumpDomain, toast, memoJump, finishMemoJump,
  quickCaptureDraft, setQuickCaptureDraft, quickCaptureMode, setQuickCaptureMode, capturePending, setCapturePending,
}: ViewProps & QuickCaptureProps & MemoJumpProps & {
  input: RefObject<HTMLInputElement | null>
  openDrawer: OpenDrawer
  onJumpDomain: (domain: 'plans' | 'radar' | 'points') => void
}) {
  const [scope, setScope] = useState<'today' | 'all'>('today')
  const [filter, setFilter] = useState<EnergyFilter>('all')
  const [doneOpen, setDoneOpen] = useState(false)
  const [focusShield, setFocusShield] = useState(false)
  const hoveredTaskRef = useRef<string | null>(null)

  const data = state.docs.todos
  const index = useMemo(() => indexTasks(data, state.today, Date.now()), [data, state.today])
  const folded = useMemo(() => new Set(state.settings.collapsedTasks), [state.settings.collapsedTasks])

  const session = state.settings.focusSession
  const focusedTodo = session ? data.todos.find(todo => todo.id === session.todoId && live(todo)) : undefined
  const shieldActive = focusShield && Boolean(focusedTodo)
  useEffect(() => {
    if (!focusedTodo || memoJump) setFocusShield(false)
  }, [focusedTodo, memoJump])

  // Keyboard 1/2/3/4 quick priority assignment on hovered or focused task row.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      if (document.querySelector('dialog[open], [data-ui-drawer], [data-command-palette]')) return
      const taskId = hoveredTaskRef.current
      if (!taskId) return
      const map: Record<string, Todo['priority']> = { '1': 'p0', '2': 'p1', '3': 'p2', '4': 'p3' }
      const priority = map[event.key]
      if (!priority) return
      event.preventDefault()
      void call('quickPatchTodo', { id: taskId, patch: { priority } })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [call])

  const showMorningReset = state.settings.morningResetDate !== state.today && index.carryover.length > 0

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
    index,
    folded,
    call,
    openDrawer,
    onHoverTask: id => { hoveredTaskRef.current = id },
    toast,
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

  return <div className="grid min-w-0 gap-3.5" data-today-command-center>
    {/* Page Header */}
    <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <h2 className="m-0 font-[family-name:var(--tb-display)] text-[20px] leading-tight font-semibold text-[var(--tb-text)]">今日驾驶舱</h2>
        <time dateTime={state.today} className="text-[12px] text-[var(--tb-muted)] tabular-nums">
          {todayLabel.format(new Date(state.today + 'T12:00:00'))}
        </time>
      </div>
      {index.radarCount > 0 && <button type="button" onClick={() => onJumpDomain('radar')}
        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-0.5 font-[inherit] text-[12px] text-[var(--tb-muted)] hover:border-[var(--tb-warm)]/45 hover:text-[var(--tb-text)]">
        <Icon name="radar" className="size-3.5 text-[var(--tb-warm)]" />
        <span>{index.radarCount} 项远期已隔离</span>
      </button>}
    </div>

    {/* A. Permanent North Star & Guardrails Strip */}
    <NorthStarStrip state={state} index={index} call={call} openDrawer={openDrawer} />

    {/* B. In-App Actionable Focus Alert Banner */}
    <DueAlertsBanner state={state} call={call} openDrawer={openDrawer} toast={toast} />

    {/* D. Active Focus Bar / Single-Focus Shield */}
    <ActiveFocusBanner state={state} task={focusedTodo} call={call} singleFocus={shieldActive}
      onToggleSingleFocus={() => setFocusShield(v => !v)} openDrawer={openDrawer} toast={toast} />

    {/* Main Content (hidden when single-focus shield is active) */}
    {!shieldActive && <div className="grid min-w-0 items-start gap-4 min-[1120px]:grid-cols-[minmax(0,1fr)_296px]">
      <div data-task-stream className="grid min-w-0 gap-3.5">
        {/* C. Zero-Shame 60-Second Morning Reset */}
        {showMorningReset && <MorningResetStrip carryover={index.carryover} call={call} toast={toast} />}

        {/* Legacy warning if any */}
        {index.legacy && <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-[10px] border border-solid border-[var(--tb-warning)]/25 bg-[var(--tb-warning-surface)] px-3.5 py-2 text-[13px]">
          <Icon name="alert" className="text-[var(--tb-warning)]" /><span className="min-w-0 flex-1 font-semibold text-[var(--tb-warning)]">发现旧版周或月待办</span>
          <div className="flex flex-wrap gap-1"><Button tone="quiet" onClick={() => { void call('migrate', { destination: 'plan' }) }}>转为规划</Button>
            <Button tone="quiet" onClick={() => { void call('migrate', { destination: 'backlog' }) }}>移入收件箱</Button></div>
        </div>}

        {/* E. Today's Top-3 Focus Slots */}
        <section data-top3-zone className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">今日必做 Top 3</h3>
            <span className="text-[11px] text-[var(--tb-subtle)]">先定三件事，每件只写一句 2 分钟起步动作</span>
          </div>
          <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-2.5">
            {([1, 2, 3] as const).map(slot => <FocusSlotCard key={slot} slot={slot}
              entry={index.focusSlots.get(slot)} candidates={focusCandidates} index={index} call={call} openDrawer={openDrawer} toast={toast} />)}
          </div>
        </section>

        {/* F1. 0.5-Second Zero-Friction Capture Bar */}
        <QuickCaptureBar input={input} today={state.today} call={call} open={open} toast={toast}
          {...{ quickCaptureDraft, setQuickCaptureDraft, quickCaptureMode, setQuickCaptureMode, capturePending, setCapturePending }} />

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
            {filterBtn('deep', '🧠 高脑力深度')}
            {filterBtn('steady', '🛠 常规推进')}
            {filterBtn('quick', '⚡ 5分钟顺手')}
            {filterBtn('p01', '🔴 仅看 P0/P1')}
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
            <span className="hidden text-[11px] text-[var(--tb-subtle)] min-[640px]:inline">悬停或聚焦行按 1–4 速设 P0–P3</span>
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
      <PulseRail {...{ state, index, call, open, openDrawer, onJumpDomain, toast, memoJump, finishMemoJump }} />
    </div>}
  </div>
}

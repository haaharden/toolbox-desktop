import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, Checkbox, ConfirmDialog, DatePicker, Drawer, IconButton, Input, Select, Textarea, TimePicker } from '@toolbox/ui'
import { addDays, dayKey, dayMs, isToday, localZone, wallToEpoch } from '../dates'
import { live, planDone } from '../model'
import type { Plan, Snapshot, Todo } from '../model'
import { toggleSubtaskToday } from './editors'
import { Icon } from './icons'
import type { PlanDrafts, PlanMilestones, TodoDrafts } from './pendingField'
import {
  FieldGroup,
  contentText,
  dividers,
  effectivePlanStage,
  effectivePlanWeight,
  energyLabels,
  errorText,
  horizonLabels,
  localTime,
  planColorPalette,
  planStageLabels,
  planWeightLabels,
  priorityShort,
  recurrenceLabels,
  statusLabels,
  timeSlotLabels,
  weekdayLabels,
} from './shared'
import type { Call, Open, OpenDrawer } from './shared'

const pill = 'inline-flex min-h-[28px] cursor-pointer items-center justify-center gap-1 rounded-[7px] border border-solid px-2.5 font-[inherit] text-[12px] font-medium transition-[background-color,border-color,color,transform] duration-150 motion-reduce:transition-none active:scale-[0.97]'
const pillIdle = 'border-[var(--tb-border-strong)] bg-[var(--tb-surface)] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]'
const pillActive = 'border-[var(--tb-accent)] bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)]'
const pillWarm = 'border-[var(--tb-warm)]/45 bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
const pillDanger = 'border-[var(--tb-danger)]/50 bg-[var(--tb-danger-surface)] font-semibold text-[var(--tb-danger)]'

function RetryDraft({ onRetry }: { onRetry: () => void }) {
  return <Button tone="quiet" className="!min-h-7 !px-2 !text-[11px] !text-[var(--tb-danger)]" onClick={onRetry}>重试保存</Button>
}

function SubtasksPanel({ parentId, state, call, onNavigate }: {
  parentId: string; state: Snapshot; call: Call; onNavigate: (id: string) => void
}) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<string>()
  const inputRef = useRef<HTMLInputElement>(null)
  const subtasks = state.docs.todos.todos
    .filter(item => live(item) && item.parentId === parentId)
    .sort((a, b) => a.createdAt - b.createdAt)
  const doneCount = subtasks.filter(item => item.done).length

  async function addSubtask() {
    const text = draft.trim()
    if (!text || busy) return
    setBusy(true)
    try {
      await call('saveTodo', { text, parentId })
      setDraft('')
      inputRef.current?.focus()
    } catch { /* RPC wrapper shows toast */ }
    finally { setBusy(false) }
  }

  async function removeSubtask(id: string) {
    if (deleting) return
    setDeleting(id)
    try { await call('deleteTodo', { id }) }
    catch { /* RPC wrapper shows toast */ }
    finally { setDeleting(undefined) }
  }

  return <section data-subtasks-card className="grid min-w-0 gap-2 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-[12px] font-semibold text-[var(--tb-muted)]">子任务</h3>
      <span className="text-[12px] font-medium text-[var(--tb-subtle)] tabular-nums">{doneCount}/{subtasks.length}</span>
    </div>
    {subtasks.length > 0 && <div className={'overflow-hidden rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] ' + dividers}>
      {subtasks.map(sub => {
        const onToday = isToday(sub, state.today)
        return <div key={sub.id} data-subtask-editor-row className="flex min-w-0 items-start gap-2 px-2.5 py-2 transition-colors hover:bg-[var(--tb-nav-hover)]">
          <span className="mt-[2px] shrink-0">
            <Checkbox shape="circle" aria-label={'完成 ' + sub.text} checked={sub.done}
              onChange={event => { void call('toggleTodo', { id: sub.id, done: event.target.checked }) }} />
          </span>
          <button type="button" onClick={() => onNavigate(sub.id)}
            className={contentText + ' cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] leading-snug ' +
              (sub.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)] hover:text-[var(--tb-warm)]')}>
            {sub.text}
          </button>
          {!sub.done && <button type="button"
            className={'mt-[-1px] inline-flex min-h-[22px] shrink-0 cursor-pointer items-center rounded-[5px] border border-solid px-1.5 font-[inherit] text-[11px] leading-none transition-colors ' +
              (onToday
                ? 'border-[var(--tb-warm)]/30 bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                : 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}
            onClick={() => { void toggleSubtaskToday(sub, state.today, call) }}>
            {onToday ? '今日' : '→今日'}
          </button>}
          <IconButton className="-mt-1" label={'删除子任务 ' + sub.text} disabled={deleting === sub.id} onClick={() => { void removeSubtask(sub.id) }}>
            <Icon name="close" />
          </IconButton>
        </div>
      })}
    </div>}
    <div className="flex min-w-0 items-center gap-1.5">
      <Input ref={inputRef} aria-label="添加子任务" value={draft} onChange={event => setDraft(event.target.value)}
        placeholder="输入子任务，回车添加…" className="!py-1.5 !text-[13px]"
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            event.preventDefault()
            event.stopPropagation()
            void addSubtask()
          }
        }} />
      <Button type="button" tone="neutral" className="!min-h-[32px] !px-2.5 !text-[12px]" disabled={!draft.trim() || busy} onClick={() => { void addSubtask() }}>添加</Button>
    </div>
  </section>
}

export function TodoDrawer({ todoId, state, call, onClose, onSelectTodo, toast, drafts }: {
  todoId: string
  drafts: TodoDrafts
  state: Snapshot
  call: Call
  onClose: () => void
  onSelectTodo: (id: string) => void
  toast?: (text: string) => void
}) {
  const item = state.docs.todos.todos.find(row => row.id === todoId && live(row))
  const owningParent = item?.parentId ? state.docs.todos.todos.find(row => live(row) && row.id === item.parentId) : undefined

  const latestText = item ? drafts.get(item, 'text') : ''
  const latestNextStep = item ? drafts.get(item, 'nextStep') : ''
  const [textDraft, setTextDraft] = useState(latestText)
  const [nextStepDraft, setNextStepDraft] = useState(latestNextStep)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [showCustomDate, setShowCustomDate] = useState(() => {
    const t = item?.planTarget ?? ''
    const today = state.today
    const tomorrow = addDays(today, 1)
    return item?.planScope === 'day' && Boolean(t) && t !== today && t !== tomorrow
  })

  const dirtyRef = useRef<Parameters<TodoDrafts['save']>[1]>({})
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const itemIdRef = useRef(todoId)
  itemIdRef.current = todoId
  const callRef = useRef(call)
  callRef.current = call

  // Sync external updates only for fields that are NOT currently being edited locally.
  useEffect(() => {
    if (dirtyRef.current.text === undefined) setTextDraft(latestText)
    if (dirtyRef.current.nextStep === undefined) setNextStepDraft(latestNextStep)
  }, [latestText, latestNextStep])

  const runSave = useCallback(async (save: () => Promise<unknown>) => {
    setSaveState('saving')
    setSaveError('')
    try {
      await save()
      setSaveState('saved')
    } catch (reason) {
      setSaveState('error')
      setSaveError(errorText(reason))
    }
  }, [])

  const runPatch = useCallback((patch: Record<string, unknown>) =>
    runSave(() => callRef.current('quickPatchTodo', { id: itemIdRef.current, patch })), [runSave])

  const flushTextDrafts = useCallback((retryFailed = false) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
    const id = itemIdRef.current
    const patch = { ...(retryFailed ? draftsRef.current.failed(id) : {}), ...dirtyRef.current }
    dirtyRef.current = {}
    if (patch.text !== undefined && !patch.text.trim()) delete patch.text
    if (Object.keys(patch).length > 0) {
      void runSave(() => draftsRef.current.save(id, patch))
    }
  }, [runSave])

  useEffect(() => () => { flushTextDrafts() }, [flushTextDrafts])

  function scheduleTextFlush() {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined
      flushTextDrafts()
    }, 350)
  }

  function handleClose() {
    flushTextDrafts()
    onClose()
  }

  function handleNavigate(nextId: string) {
    flushTextDrafts()
    onSelectTodo(nextId)
  }

  if (!item) return null

  const today = state.today
  const tomorrow = addDays(today, 1)
  const reminder = item.reminder
  const reminderAt = reminder ? wallToEpoch(reminder.date, reminder.time, reminder.timeZone) : null
  const remDate = reminderAt !== null ? dayKey(reminderAt) : reminder?.date ?? (item.planScope === 'day' && item.planTarget ? item.planTarget : today)
  const remTime = reminderAt !== null ? localTime.format(reminderAt) : reminder?.time ?? '19:00'
  const recurrence = reminder?.repeat.kind ?? 'none'
  const interval = reminder?.repeat.interval ?? 1
  const weekdayShift = reminder ? (Date.parse(remDate) - Date.parse(reminder.date)) / dayMs : 0
  const remWeekdays = reminder?.repeat.weekdays.map(day => (day + weekdayShift + 7) % 7) ?? []

  const reminderEpoch = reminder && remDate && remTime ? wallToEpoch(remDate, remTime, localZone) : null
  const reminderInPast = reminderEpoch !== null && reminderEpoch <= Date.now()

  const plans = state.docs.todos.plans.filter(live)
  const categories = state.docs.todos.categories.filter(live)
  const planOptions = [{ value: '', label: '无关联规划' }, ...plans.map(p => ({ value: p.id, label: (p.parentId ? '　' : '') + p.title }))]
  const categoryOptions = [{ value: '', label: '收件箱（无分类）' }, ...categories.map(c => ({ value: c.id, label: c.name }))]

  function saveReminder(next: { date: string; time: string; repeat: { kind: string; interval: number; weekdays: number[] } } | null, extra?: Record<string, unknown>) {
    void runPatch({ reminder: next, ...extra })
  }

  function updateSchedule(scope: 'backlog' | 'day', target: string | null, custom: boolean) {
    setShowCustomDate(custom)
    if (scope === 'backlog') {
      void runPatch({ planScope: 'backlog', planTarget: null, reminder: null })
    } else {
      const date = target || today
      const patch: Record<string, unknown> = { planScope: 'day', planTarget: date }
      if (reminder) {
        patch.reminder = { date, time: remTime, repeat: { kind: recurrence, interval, weekdays: remWeekdays } }
      }
      void runPatch(patch)
    }
  }

  function toggleReminder(enabled: boolean) {
    if (!enabled) {
      saveReminder(null)
      return
    }
    const targetDate = item?.planScope === 'day' && item.planTarget ? item.planTarget : today
    const extra = item?.planScope !== 'day' ? { planScope: 'day', planTarget: targetDate } : undefined
    saveReminder({ date: targetDate, time: remTime || '19:00', repeat: { kind: 'none', interval: 1, weekdays: [] } }, extra)
  }

  function pickReminderPreset(date: string, time: string) {
    const extra = item?.planScope !== 'day' ? { planScope: 'day', planTarget: date } : undefined
    saveReminder({ date, time, repeat: { kind: recurrence, interval, weekdays: remWeekdays } }, extra)
  }

  function pickRelativeMinutes(minutes: number) {
    const target = Date.now() + minutes * 60_000
    pickReminderPreset(dayKey(target), localTime.format(target))
  }

  function retryDraft() { flushTextDrafts(true) }
  const hasFailedDraft = Object.keys(drafts.failed(todoId)).length > 0
  const isFocusedNow = state.settings.focusSession?.todoId === item.id
  const statusBadge = saveState === 'saving'
    ? <span className="text-[11px] text-[var(--tb-muted)]">保存中…</span>
    : saveState === 'saved'
      ? <span data-drawer-saved className="text-[11px] text-[var(--tb-success)]">已自动保存</span>
      : saveState === 'error'
        ? <span className="text-[11px] text-[var(--tb-danger)]">保存失败</span>
        : <span className="text-[11px] text-[var(--tb-subtle)]">自动保存</span>

  return <>
    <Drawer open title={owningParent ? '子任务详情' : '待办详情'} onClose={handleClose}
      status={hasFailedDraft ? <RetryDraft onRetry={retryDraft} /> : statusBadge}
      leading={owningParent && <Button tone="quiet" className="-ml-1 !min-h-7 !gap-1 !px-1.5 !text-[12px]"
        onClick={() => handleNavigate(owningParent.id)}><Icon name="back" />返回父任务</Button>}
      footer={<div className="flex flex-wrap items-center gap-1.5">
        {!item.done && <Button tone={isFocusedNow ? 'neutral' : 'primary'} className="!min-h-[30px] !px-2.5 !text-[12px]"
          onClick={() => {
            void call('focusControl', { action: 'start', todoId: item.id, durationMin: 25 })
            toast?.('已开始 25 分钟专注')
          }}>
          <Icon name="play" className="size-3.5" />{isFocusedNow ? '重新计时 25m' : '开始专注'}
        </Button>}
        <Button tone="neutral" className="!min-h-[30px] !px-2.5 !text-[12px]"
          onClick={() => { void call('toggleTodo', { id: item.id, done: !item.done }) }}>
          <Icon name="check" className="size-3.5" />{item.done ? '标记未完成' : '完成待办'}
        </Button>
        {!item.done && !isToday(item, today) && <Button tone="quiet" className="!min-h-[30px] !px-2 !text-[12px]"
          onClick={() => { void call('postpone', { ids: [item.id] }) }}>移到今日</Button>}
        <Button tone="danger" className="ml-auto !min-h-[30px] !px-2.5 !text-[12px]" onClick={() => setConfirmDelete(true)}>删除</Button>
      </div>}>
      <div className="grid gap-4" data-todo-drawer={item.id}>
        {saveError && <p role="alert" className="m-0 rounded-[8px] border border-solid border-[var(--tb-danger)]/25 bg-[var(--tb-danger-surface)] px-3 py-2 text-[12px] text-[var(--tb-danger)]">{saveError}</p>}

        {/* Title */}
        <div className="grid gap-1.5">
          <label htmlFor="drawer-todo-title" className="text-[12px] font-semibold text-[var(--tb-muted)]">待办内容</label>
          <Textarea id="drawer-todo-title" name="text" aria-label="待办内容" rows={2} autoGrow value={textDraft}
            onChange={event => {
              const next = event.target.value
              setTextDraft(next)
              dirtyRef.current.text = next
              scheduleTextFlush()
            }}
            onBlur={() => flushTextDrafts()}
            className="!text-[15px] !font-medium !leading-[1.5]" />
        </div>

        {/* Minimum First Step */}
        <div className="grid gap-1.5 rounded-[10px] border border-solid border-[var(--tb-focus-border)] bg-[var(--tb-focus-surface)] p-3">
          <label htmlFor="drawer-todo-next-step" className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--tb-warm)]">
            <Icon name="target" className="size-3.5" />最小第一步（2 分钟起步动作）
          </label>
          <Input id="drawer-todo-next-step" name="nextStep" aria-label="最小第一步" value={nextStepDraft}
            placeholder="例如：打开文档写下第一行大纲…"
            onChange={event => {
              const next = event.target.value
              setNextStepDraft(next)
              dirtyRef.current.nextStep = next
              scheduleTextFlush()
            }}
            onBlur={() => flushTextDrafts()}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                flushTextDrafts()
              }
            }}
            className="!bg-[var(--tb-surface)] !text-[13px]" />
        </div>

        {/* Priority & Top-3 Focus Slot */}
        <div className="grid gap-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/65 p-3">
          <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">优先级</span>
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="优先级">
              {(['p0', 'p1', 'p2', 'p3'] as const).map(p => {
                const active = item.priority === p
                const activeClass = p === 'p0' ? pillDanger : p === 'p1' ? pillWarm : pillActive
                return <button key={p} type="button" aria-pressed={active} data-priority-btn={p}
                  onClick={() => { void runPatch({ priority: p }) }}
                  className={pill + ' ' + (active ? activeClass : pillIdle)}>
                  {priorityShort[p]}
                </button>
              })}
            </div>
          </div>

          <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">精力档位</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="精力档位">
              {(['deep', 'steady', 'quick'] as const).map(e => {
                const active = item.energy === e
                return <button key={e} type="button" aria-pressed={active} data-energy-btn={e}
                  onClick={() => { void runPatch({ energy: active ? null : e }) }}
                  className={pill + ' ' + (active ? pillActive : pillIdle)}>
                  {energyLabels[e]}
                </button>
              })}
            </div>
          </div>

          <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">自然时段</span>
            <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="自然时段">
              {(['morning', 'afternoon', 'evening', 'any'] as const).map(slot => {
                const active = item.timeSlot === slot
                return <button key={slot} type="button" aria-pressed={active}
                  onClick={() => { void runPatch({ timeSlot: active ? null : slot }) }}
                  className={pill + ' ' + (active ? pillActive : pillIdle)}>
                  {timeSlotLabels[slot]}
                </button>
              })}
            </div>
          </div>

          {!item.done && !item.parentId && <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">今日必做 Top 3 槽位</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Top 3 槽位">
              {([1, 2, 3] as const).map(slot => {
                const active = item.focusOrder === slot
                return <button key={slot} type="button" aria-pressed={active} data-focus-slot-btn={slot}
                  onClick={() => { void call('setFocusSlot', { id: item.id, slot: active ? null : slot }) }}
                  className={pill + ' tabular-nums ' + (active ? pillWarm : pillIdle)}>
                  #{slot}
                </button>
              })}
              {item.focusOrder !== null && <button type="button" onClick={() => { void call('setFocusSlot', { id: item.id, slot: null }) }}
                className={pill + ' ' + pillIdle}>移出 Top 3</button>}
            </div>
          </div>}

          <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">执行归属</span>
            <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="执行归属">
              <button type="button" aria-pressed={item.bucket !== 'radar'}
                onClick={() => { void runPatch({ bucket: 'active' }) }}
                className={pill + ' ' + (item.bucket !== 'radar' ? pillActive : pillIdle)}>
                活跃执行
              </button>
              <button type="button" aria-pressed={item.bucket === 'radar'}
                onClick={() => { void runPatch({ bucket: 'radar', focusOrder: null }) }}
                className={pill + ' ' + (item.bucket === 'radar' ? pillWarm : pillIdle)}>
                远期雷达
              </button>
            </div>
          </div>
        </div>

        {/* Schedule & Reminder */}
        <div className="grid gap-2.5">
          <span className="text-[12px] font-semibold text-[var(--tb-muted)]">排期与提醒</span>
          <div role="group" aria-label="排期" className="flex flex-wrap gap-1.5">
            <button type="button" aria-pressed={!showCustomDate && (item.planScope === 'backlog' || !item.planScope)}
              className={pill + ' ' + (!showCustomDate && (item.planScope === 'backlog' || !item.planScope) ? pillActive : pillIdle)}
              onClick={() => updateSchedule('backlog', null, false)}>不限日期</button>
            <button type="button" aria-pressed={!showCustomDate && item.planScope === 'day' && item.planTarget === today}
              className={pill + ' ' + (!showCustomDate && item.planScope === 'day' && item.planTarget === today ? pillActive : pillIdle)}
              onClick={() => updateSchedule('day', today, false)}>今天</button>
            <button type="button" aria-pressed={!showCustomDate && item.planScope === 'day' && item.planTarget === tomorrow}
              className={pill + ' ' + (!showCustomDate && item.planScope === 'day' && item.planTarget === tomorrow ? pillActive : pillIdle)}
              onClick={() => updateSchedule('day', tomorrow, false)}>明天</button>
            <button type="button" aria-pressed={showCustomDate}
              className={pill + ' ' + (showCustomDate ? pillActive : pillIdle)}
              onClick={() => updateSchedule('day', item.planScope === 'day' && item.planTarget && item.planTarget !== today && item.planTarget !== tomorrow
                ? item.planTarget : addDays(today, 2), true)}>指定日期</button>
          </div>
          {showCustomDate && <FieldGroup label="执行日期">{labelId =>
            <DatePicker name="planTarget" today={today} value={item.planTarget ?? ''}
              onChange={next => { if (next) updateSchedule('day', next, true) }} aria-labelledby={labelId} />
          }</FieldGroup>}

          <div className="flex flex-wrap items-center gap-5 pt-0.5">
            <Checkbox checked={Boolean(reminder)} onChange={event => toggleReminder(event.target.checked)}>设置提醒</Checkbox>
            <Checkbox checked={item.pinned} onChange={event => { void runPatch({ pinned: event.target.checked }) }}>置顶</Checkbox>
          </div>

          {reminder && <div className="grid gap-2.5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="快捷提醒时间">
              <button type="button" className={pill + ' !min-h-[24px] !px-2 ' + pillIdle} onClick={() => pickRelativeMinutes(10)}>+10分</button>
              <button type="button" className={pill + ' !min-h-[24px] !px-2 ' + pillIdle} onClick={() => pickRelativeMinutes(60)}>+1小时</button>
              <button type="button" className={pill + ' !min-h-[24px] !px-2 ' + (remDate === today && remTime === '20:00' ? pillActive : pillIdle)}
                onClick={() => pickReminderPreset(today, '20:00')}>今晚20:00</button>
              <button type="button" className={pill + ' !min-h-[24px] !px-2 ' + (remDate === tomorrow && remTime === '09:00' ? pillActive : pillIdle)}
                onClick={() => pickReminderPreset(tomorrow, '09:00')}>明早09:00</button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <FieldGroup label="提醒日期">{labelId =>
                <DatePicker name="reminderDate" today={today} value={remDate}
                  onChange={next => { if (next) saveReminder({ date: next, time: remTime, repeat: { kind: recurrence, interval, weekdays: remWeekdays } }) }}
                  aria-labelledby={labelId} />
              }</FieldGroup>
              <FieldGroup label="提醒时间">{labelId =>
                <TimePicker name="time" value={remTime}
                  onChange={next => { if (next) saveReminder({ date: remDate, time: next, repeat: { kind: recurrence, interval, weekdays: remWeekdays } }) }}
                  aria-labelledby={labelId} />
              }</FieldGroup>
            </div>
            {reminderInPast && <p className="m-0 flex items-center gap-1.5 text-[12px] text-[var(--tb-warning)]">
              <Icon name="alert" className="size-3.5" />
              <span>所选时间已过{recurrence !== 'none' ? '，将顺延至下一次重复' : ''}</span>
            </p>}
            <FieldGroup label="重复">{labelId =>
              <Select name="repeat" value={recurrence} aria-labelledby={labelId}
                options={(Object.entries(recurrenceLabels) as [Todo['reminder'] extends null ? never : string, string][]).map(([value, label]) => ({ value, label }))}
                onValueChange={nextKind => saveReminder({ date: remDate, time: remTime, repeat: { kind: nextKind, interval, weekdays: remWeekdays } })} />
            }</FieldGroup>
            {recurrence !== 'none' && <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-[var(--tb-muted)]">间隔</span>
              <Input type="number" min={1} value={interval} className="!w-20 !py-1 !text-[13px]"
                onChange={event => {
                  const val = Math.max(1, Number(event.target.value) || 1)
                  saveReminder({ date: remDate, time: remTime, repeat: { kind: recurrence, interval: val, weekdays: remWeekdays } })
                }} />
            </div>}
            {recurrence === 'weekly' && <div className="flex flex-wrap gap-2">
              {weekdayLabels.map((label, idx) => <Checkbox key={label} checked={remWeekdays.includes(idx)}
                onChange={event => {
                  const nextDays = event.target.checked
                    ? [...new Set([...remWeekdays, idx])].sort()
                    : remWeekdays.filter(d => d !== idx)
                  saveReminder({ date: remDate, time: remTime, repeat: { kind: recurrence, interval, weekdays: nextDays } })
                }}>{label}</Checkbox>)}
            </div>}
            <Checkbox checked={item.strongAlert} onChange={event => { void runPatch({ strongAlert: event.target.checked }) }}>强提醒（播放通知声音）</Checkbox>
          </div>}
        </div>

        {/* Plan & Category */}
        <div className="grid grid-cols-2 gap-2.5">
          <FieldGroup label="所属规划">{labelId =>
            <Select name="planId" value={item.planId ?? ''} options={planOptions} aria-labelledby={labelId}
              onValueChange={next => { void runPatch({ planId: next || null }) }} />
          }</FieldGroup>
          <FieldGroup label="分类">{labelId =>
            <Select name="categoryId" value={item.categoryId ?? ''} options={categoryOptions} aria-labelledby={labelId}
              onValueChange={next => { void runPatch({ categoryId: next || null }) }} />
          }</FieldGroup>
        </div>

        {/* Subtasks */}
        {!item.parentId && <SubtasksPanel parentId={item.id} state={state} call={call} onNavigate={handleNavigate} />}
      </div>
    </Drawer>

    {confirmDelete && <ConfirmDialog open size="sm" title="确认删除待办" description="删除此待办？如果有子任务，也会一并删除。"
      confirmLabel="确认删除" cancelLabel="取消" onClose={() => setConfirmDelete(false)}
      onConfirm={() => {
        setConfirmDelete(false)
        dirtyRef.current = {}
        if (timerRef.current) clearTimeout(timerRef.current)
        void call('deleteTodo', { id: item.id }).then(() => onClose(), () => {})
      }} />}
  </>
}

export function PlanDrawer({ planId, state, call, onClose, open, openDrawer, toast, drafts, planMilestones }: {
  planId: string
  drafts: PlanDrafts
  planMilestones: PlanMilestones
  state: Snapshot
  call: Call
  onClose: () => void
  open: Open
  openDrawer: OpenDrawer
  toast?: (text: string) => void
}) {
  const item = state.docs.todos.plans.find(row => row.id === planId && live(row))
  const latestTitle = item ? drafts.get(item, 'title') : ''
  const latestNote = item ? drafts.get(item, 'note') : ''
  const [titleDraft, setTitleDraft] = useState(latestTitle)
  const [noteDraft, setNoteDraft] = useState(latestNote)
  const horizon = item ? drafts.get(item, 'horizonType') : 'open'
  const latestPeriod = (item && drafts.get(item, 'periodKey')) ?? ''
  const [periodDraft, setPeriodDraft] = useState(latestPeriod)
  const [milestoneDraft, setMilestoneDraft] = useState('')
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [saveError, setSaveError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)

  const dirtyRef = useRef<Parameters<PlanDrafts['save']>[1]>({})
  const draftsRef = useRef(drafts)
  draftsRef.current = drafts
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const planIdRef = useRef(planId)
  planIdRef.current = planId
  const callRef = useRef(call)
  callRef.current = call

  useEffect(() => {
    if (dirtyRef.current.title === undefined) setTitleDraft(latestTitle)
    if (dirtyRef.current.note === undefined) setNoteDraft(latestNote)
  }, [latestTitle, latestNote])

  useEffect(() => { setPeriodDraft(latestPeriod) }, [latestPeriod, horizon])

  const patchPlan = useCallback(async (patch: Record<string, unknown> | (() => Promise<unknown>)) => {
    setSaveState('saving')
    setSaveError('')
    try {
      if (typeof patch === 'function') await patch()
      else await callRef.current('savePlan', { id: planIdRef.current, ...patch })
      setSaveState('saved')
    } catch (reason) {
      setSaveState('error')
      setSaveError(errorText(reason))
    }
  }, [])

  const flush = useCallback((retryFailed = false) => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = undefined
    }
    const id = planIdRef.current
    const patch = { ...(retryFailed ? draftsRef.current.failed(id) : {}), ...dirtyRef.current }
    dirtyRef.current = {}
    if (patch.title !== undefined && !patch.title.trim()) delete patch.title
    if (Object.keys(patch).length > 0) void patchPlan(() => draftsRef.current.save(id, patch))
  }, [patchPlan])

  useEffect(() => () => { flush() }, [flush])

  function scheduleFlush() {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => {
      timerRef.current = undefined
      flush()
    }, 350)
  }

  if (!item) return null

  const done = planDone(item)
  const stage = effectivePlanStage(item)
  const weight = effectivePlanWeight(item)
  const linkedTodos = state.docs.todos.todos.filter(t => live(t) && t.planId === item.id && !t.parentId)

  const milestones = planMilestones.get(item)
  const hasFailedDraft = Object.keys(drafts.failed(planId)).length > 0
  function retryDraft() { flush(true) }

  function editMilestones(update: Parameters<PlanMilestones['edit']>[1]) {
    if (item) void patchPlan(() => planMilestones.edit(item, update))
  }

  function toggleMilestone(mid: string) {
    editMilestones(current => current.map(m => m.id === mid ? { ...m, done: !m.done } : m))
  }

  function addMilestone() {
    const title = milestoneDraft.trim()
    if (!title || !item) return
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'ms-' + Date.now()
    setMilestoneDraft('')
    editMilestones(current => [...current, { id, title, done: false }])
  }

  function deleteMilestone(mid: string) {
    editMilestones(current => current.filter(m => m.id !== mid))
  }

  function savePeriod(horizonType: Plan['horizonType'], periodKey: Plan['periodKey']) {
    void patchPlan(() => drafts.save(planId, { horizonType, periodKey }))
  }

  function commitPeriod(nextPeriod: string) {
    const trimmed = nextPeriod.trim()
    if (!trimmed) {
      savePeriod(horizon, null)
      return
    }
    const patterns: Record<string, RegExp> = { month: /^\d{4}-(0[1-9]|1[0-2])$/, quarter: /^\d{4}-Q[1-4]$/, year: /^\d{4}$/, custom: /^\d{4}-\d{2}-\d{2}$/ }
    if (horizon !== 'open' && patterns[horizon]?.test(trimmed)) {
      savePeriod(horizon, trimmed)
    }
  }

  const statusBadge = saveState === 'saving'
    ? <span className="text-[11px] text-[var(--tb-muted)]">保存中…</span>
    : saveState === 'saved'
      ? <span data-drawer-saved className="text-[11px] text-[var(--tb-success)]">已自动保存</span>
      : saveState === 'error'
        ? <span className="text-[11px] text-[var(--tb-danger)]">保存失败</span>
        : <span className="text-[11px] text-[var(--tb-subtle)]">自动保存</span>

  return <>
    <Drawer open title={item.parentId ? '子规划详情' : '规划详情'} onClose={() => { flush(); onClose() }}
      status={hasFailedDraft ? <RetryDraft onRetry={retryDraft} /> : statusBadge}
      footer={<div className="flex flex-wrap items-center gap-1.5">
        <Button tone="primary" className="!min-h-[30px] !px-2.5 !text-[12px]" onClick={() => {
          void call('sendPlan', { id: item.id }).then(() => toast?.('已发到今日待办'), () => {})
        }}>
          <Icon name="send" className="size-3.5" />发到今日
        </Button>
        {!item.parentId && <Button tone="neutral" className="!min-h-[30px] !px-2.5 !text-[12px]"
          onClick={() => open({ type: 'plan', parent: item.id, stage })}>
          <Icon name="plus" className="size-3.5" />子规划
        </Button>}
        <Button tone="danger" className="ml-auto !min-h-[30px] !px-2.5 !text-[12px]" onClick={() => setConfirmDelete(true)}>删除</Button>
      </div>}>
      <div className="grid gap-4" data-plan-drawer={item.id}>
        {saveError && <p role="alert" className="m-0 rounded-[8px] border border-solid border-[var(--tb-danger)]/25 bg-[var(--tb-danger-surface)] px-3 py-2 text-[12px] text-[var(--tb-danger)]">{saveError}</p>}

        <div className="grid gap-1.5">
          <label htmlFor="drawer-plan-title" className="text-[12px] font-semibold text-[var(--tb-muted)]">规划标题</label>
          <Input id="drawer-plan-title" value={titleDraft}
            onChange={event => {
              const next = event.target.value
              setTitleDraft(next)
              dirtyRef.current.title = next
              scheduleFlush()
            }}
            onBlur={() => flush()} className="!text-[15px] !font-semibold" />
        </div>

        <div className="grid gap-1.5">
          <label htmlFor="drawer-plan-note" className="text-[12px] font-semibold text-[var(--tb-muted)]">目标说明与上下文</label>
          <Textarea id="drawer-plan-note" rows={3} autoGrow value={noteDraft} placeholder="写下验收标准、关键假设或参考线索…"
            onChange={event => {
              const next = event.target.value
              setNoteDraft(next)
              dirtyRef.current.note = next
              scheduleFlush()
            }}
            onBlur={() => flush()} />
        </div>

        <div className="grid gap-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/65 p-3">
          <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">时间视角</span>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="时间视角">
              {(['now', 'next', 'later'] as const).map(s => <button key={s} type="button" aria-pressed={stage === s}
                onClick={() => { void patchPlan({ stage: s }) }}
                className={pill + ' ' + (stage === s ? (s === 'now' ? pillWarm : pillActive) : pillIdle)}>
                {planStageLabels[s]}
              </button>)}
            </div>
          </div>

          {!item.parentId && <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">赛道权重</span>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="赛道权重">
              {(['primary', 'secondary', 'maintenance'] as const).map(w => <button key={w} type="button" aria-pressed={weight === w}
                onClick={() => { void patchPlan({ weight: w }) }}
                className={pill + ' ' + (weight === w ? pillActive : pillIdle)}>
                {planWeightLabels[w]}
              </button>)}
            </div>
          </div>}

          <div className="grid gap-1.5">
            <span className="text-[12px] font-semibold text-[var(--tb-muted)]">色标</span>
            <div className="flex flex-wrap gap-2">
              {Object.entries(planColorPalette).map(([key, info]) => {
                const active = item.color === key
                return <button key={key} type="button" title={info.label} aria-label={info.label} aria-pressed={active}
                  onClick={() => { void patchPlan({ color: key }) }}
                  className={'inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-solid px-2.5 py-1 text-[12px] transition-colors ' +
                    (active ? 'border-[var(--tb-text)] bg-[var(--tb-surface)] font-semibold text-[var(--tb-text)]' : 'border-[var(--tb-border)] bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)]')}>
                  <span className="size-2.5 rounded-full" style={{ backgroundColor: info.dot }} />
                  {info.label}
                </button>
              })}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <FieldGroup label="状态">{labelId =>
            <Select value={done ? 'completed' : item.status} aria-labelledby={labelId}
              options={(Object.entries(statusLabels) as [string, string][]).map(([value, label]) => ({ value, label }))}
              onValueChange={next => { void patchPlan({ status: next }) }} />
          }</FieldGroup>
          <FieldGroup label="周期">{labelId =>
            <Select value={horizon} aria-labelledby={labelId}
              options={(Object.entries(horizonLabels) as [string, string][]).map(([value, label]) => ({ value, label }))}
              onValueChange={next => {
                const nextHorizon = next as Plan['horizonType']
                setPeriodDraft('')
                savePeriod(nextHorizon, null)
              }} />
          }</FieldGroup>
        </div>

        {horizon === 'custom' && <FieldGroup label="目标日期">{labelId =>
          <DatePicker today={state.today} value={periodDraft} clearable aria-labelledby={labelId}
            onChange={next => { setPeriodDraft(next); commitPeriod(next) }} />
        }</FieldGroup>}
        {(horizon === 'month' || horizon === 'quarter' || horizon === 'year') && <div className="grid gap-1.5">
          <label className="text-[12px] font-semibold text-[var(--tb-muted)]">目标周期</label>
          <Input value={periodDraft} placeholder={horizon === 'month' ? '例如 2027-05' : horizon === 'quarter' ? '例如 2027-Q2' : '例如 2027'}
            onChange={event => setPeriodDraft(event.target.value)}
            onBlur={() => commitPeriod(periodDraft)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); commitPeriod(periodDraft) } }} />
        </div>}

        <div className="flex items-center justify-between gap-3">
          <Checkbox checked={item.pinned} onChange={event => { void patchPlan({ pinned: event.target.checked }) }}>置顶此规划</Checkbox>
          <Checkbox checked={done} onChange={event => { void call('togglePlan', { id: item.id, done: event.target.checked }) }}>标记已完成</Checkbox>
        </div>

        {/* Milestones */}
        <section className="grid gap-2 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3">
          <div className="flex items-center justify-between">
            <h3 className="m-0 text-[12px] font-semibold text-[var(--tb-muted)]">里程碑</h3>
            <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">
              {milestones.filter(m => m.done).length}/{milestones.length}
            </span>
          </div>
          {milestones.length > 0 && <div className={'overflow-hidden rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] ' + dividers}>
            {milestones.map(ms => <div key={ms.id} className="flex items-center gap-2 px-2.5 py-2">
              <Checkbox shape="circle" checked={ms.done} aria-label={'里程碑 ' + ms.title} onChange={() => toggleMilestone(ms.id)}>
                <span className={'text-[13px] ' + (ms.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{ms.title}</span>
              </Checkbox>
              <IconButton className="ml-auto" label={'删除里程碑 ' + ms.title} onClick={() => deleteMilestone(ms.id)}>
                <Icon name="close" />
              </IconButton>
            </div>)}
          </div>}
          <div className="flex items-center gap-1.5">
            <Input aria-label="添加里程碑" value={milestoneDraft} onChange={event => setMilestoneDraft(event.target.value)}
              placeholder="新增一个可验收的里程碑…" className="!py-1.5 !text-[13px]"
              onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); addMilestone() } }} />
            <Button tone="neutral" className="!min-h-[32px] !px-2.5 !text-[12px]" disabled={!milestoneDraft.trim()} onClick={addMilestone}>添加</Button>
          </div>
        </section>

        {/* Linked Tasks */}
        {linkedTodos.length > 0 && <section className="grid gap-1.5">
          <div className="flex items-center justify-between">
            <h3 className="m-0 text-[12px] font-semibold text-[var(--tb-muted)]">关联待办</h3>
            <Badge>{linkedTodos.filter(t => t.done).length}/{linkedTodos.length}</Badge>
          </div>
          <div className={'overflow-hidden rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] ' + dividers}>
            {linkedTodos.map(t => <button key={t.id} type="button" onClick={() => { flush(); openDrawer({ kind: 'todo', id: t.id }) }}
              className="flex w-full cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-3 py-2 text-left font-[inherit] text-[13px] hover:bg-[var(--tb-nav-hover)]">
              <span className={'min-w-0 truncate ' + (t.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{t.text}</span>
              <span className="shrink-0 text-[11px] text-[var(--tb-subtle)]">{priorityShort[t.priority]}</span>
            </button>)}
          </div>
        </section>}
      </div>
    </Drawer>

    {confirmDelete && <ConfirmDialog open size="sm" title="确认删除规划" description="删除此规划？如果有子规划，也会一并删除。"
      confirmLabel="确认删除" cancelLabel="取消" onClose={() => setConfirmDelete(false)}
      onConfirm={() => {
        setConfirmDelete(false)
        dirtyRef.current = {}
        if (timerRef.current) clearTimeout(timerRef.current)
        void call('deletePlan', { id: item.id }).then(() => onClose(), () => {})
      }} />}
  </>
}

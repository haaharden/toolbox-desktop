import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, Checkbox, ConfirmDialog, DatePicker, Drawer, IconButton, Input, Select, Textarea, TimePicker } from '@toolbox/ui'
import { addDays, dayKey, dayMs, isDateKey, isRadarTodo, isToday, localZone, wallToEpoch } from '../dates'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'
import { toggleSubtaskToday } from './editors'
import { Icon } from './icons'
import type { PlanDrafts, PlanMilestones, TodoDrafts } from './pendingField'
import { FieldGroup, dividers, effectivePlanStage, effectivePlanWeight, errorText, horizonLabels, localTime,
  planColorPalette, planStageLabels, planWeightLabels, priorityShort, recurrenceLabels, timeSlotLabels, weekdayLabels } from './shared'
import type { Call, Open, OpenDrawer } from './shared'

const section = 'grid min-w-0 grid-cols-1 gap-2.5 border-0 border-t border-solid border-[var(--tb-border)] pt-3'
const field = 'grid min-w-0 grid-cols-1 gap-1.5'
const label = 'text-[12px] font-semibold text-[var(--tb-muted)]'
const errorStyle = 'm-0 text-[12px] text-[var(--tb-danger)] [overflow-wrap:anywhere]'
const quiet = '!min-h-7 !gap-1 !px-2 !text-[12px]'
const ghost = '!border-transparent !bg-transparent !shadow-none hover:!bg-[var(--tb-surface-subtle)]'
const energyLabels = { deep: '深度思考', steady: '常规推进', quick: '顺手完成' }

function Chip({ children, active, onClick, ...attrs }: { children: React.ReactNode; active: boolean; onClick: () => void } & React.AriaAttributes) {
  return <Button {...attrs} tone="quiet" aria-pressed={active} onClick={onClick}
    className={quiet + ' !px-2.5 ' + (active ? '!bg-[var(--tb-nav-active)] !font-semibold !text-[var(--tb-text)]' : '')}>{children}</Button>
}

function useSaveTracker(call: Call) {
  const callRef = useRef(call)
  callRef.current = call
  const [dirty, setDirty] = useState<string[]>([])
  const [pending, setPending] = useState(0)
  const [saved, setSaved] = useState(0)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const revisions = useRef(new Map<string, symbol>())
  const setEditing = useCallback((key: string, editing: boolean) => {
    if (editing) setSaved(0)
    setDirty(keys => editing ? keys.includes(key) ? keys : [...keys, key] : keys.includes(key) ? keys.filter(old => old !== key) : keys)
  }, [])
  const run = useCallback(async (save: () => Promise<unknown>, key = 'action') => {
    const revision = Symbol()
    revisions.current.set(key, revision)
    setPending(n => n + 1)
    setSaved(0)
    setErrors(previous => Object.hasOwn(previous, key) ? Object.fromEntries(Object.entries(previous).filter(([source]) => source !== key)) : previous)
    try {
      await save()
      setSaved(Date.now())
      return true
    } catch (reason) {
      if (revisions.current.get(key) === revision) setErrors(previous => ({ ...previous, [key]: errorText(reason) }))
      return false
    } finally {
      if (revisions.current.get(key) === revision) revisions.current.delete(key)
      setPending(n => n - 1)
    }
  }, [])
  const action = useCallback((method: string, payload: unknown, key = method) => run(() => callRef.current(method, payload), key), [run])
  const error = Object.values(errors).at(-1)
  useEffect(() => {
    if (!saved || pending || dirty.length || error) return
    const timer = setTimeout(() => setSaved(0), 1800)
    return () => clearTimeout(timer)
  }, [saved, pending, dirty.length, error])
  const status = dirty.length ? '编辑中…' : pending ? '保存中…' : error ? '保存失败' : saved ? '已保存' : ''
  return { run, action, error, status, setEditing }
}

type Tracker = ReturnType<typeof useSaveTracker>
function SaveStatus({ status, retry }: { status: string; retry?: () => void }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-1">
    <span role="status" className={'min-w-[4em] text-right text-[11px] transition-opacity motion-reduce:transition-none ' + (status ? 'opacity-100' : 'opacity-0')
      + (status === '保存失败' ? ' text-[var(--tb-danger)]' : ' text-[var(--tb-muted)]')} data-drawer-saved={status === '已保存' ? '' : undefined}>{status}</span>
    {retry && <Button tone="quiet" className={quiet + ' !text-[var(--tb-danger)]'} onClick={retry}>重试保存</Button>}
  </div>
}

function useTextDraft<T extends Record<string, string>>(latest: T, save: (patch: Partial<T>) => Promise<unknown>, tracker: Tracker, required: keyof T,
  failed: () => Partial<T>) {
  const [value, setValue] = useState(latest)
  const dirty = useRef<Partial<T>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const current = useRef({ latest, save, required, failed })
  current.current = { latest, save, required, failed }
  const { run, setEditing } = tracker

  useEffect(() => {
    setValue(prev => {
      const next = { ...latest, ...dirty.current }
      return (Object.keys(next) as (keyof T)[]).every(key => Object.is(next[key], prev[key])) ? prev : next
    })
  }, [latest])

  const flush = useCallback((retry = false) => {
    clearTimeout(timer.current)
    timer.current = undefined
    const { latest, save, required, failed } = current.current
    const patch = { ...(retry ? failed() : {}), ...dirty.current }
    const eligible = (Object.keys(patch) as (keyof T)[]).filter(key => key !== required || patch[key]?.trim())
    for (const key of eligible) {
      if (!retry && Object.is(patch[key], latest[key])) delete patch[key]
      delete dirty.current[key]
    }
    if (!eligible.includes(required)) delete patch[required]
    setEditing('text', Object.keys(dirty.current).length > 0)
    return Object.keys(patch).length > 0 ? run(() => save(patch), 'text') : Promise.resolve(true)
  }, [run, setEditing])

  useEffect(() => () => { if (timer.current || Object.keys(dirty.current).length) void flush() }, [flush])

  function change(key: keyof T, next: string) {
    setValue(prev => ({ ...prev, [key]: next }))
    dirty.current = { ...dirty.current, [key]: next }
    setEditing('text', true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush() }, 350)
  }
  return { value, change, flush, invalid: !value[required]?.trim() }
}

type CommitProps = {
  value: string; label: string; tracker: Tracker; fieldKey: string; save: (next: string) => Promise<boolean>;
  validate: (next: string) => string; multiline?: boolean; numeric?: boolean; placeholder?: string; className?: string;
  autoFocus?: boolean; onFinish?: () => void;
}
function CommitField({ value, label: name, tracker, fieldKey, save, validate, multiline, numeric, placeholder, className, autoFocus, onFinish }: CommitProps) {
  const [draft, setDraft] = useState(value)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const active = useRef(false)
  const { setEditing } = tracker
  useEffect(() => { if (!active.current) setDraft(value) }, [value])
  useEffect(() => () => { if (active.current) setEditing(fieldKey, false) }, [fieldKey, setEditing])

  async function commit(next: string) {
    const trimmed = next.trim()
    const message = validate(trimmed)
    if (message) { setError(message); return }
    if (trimmed === value || busy) {
      if (trimmed === value) { active.current = false; setEditing(fieldKey, false); onFinish?.() }
      return
    }
    setBusy(true)
    setEditing(fieldKey, false)
    try {
      if (await save(trimmed)) {
        active.current = false
        setDraft(trimmed)
        onFinish?.()
      } else setEditing(fieldKey, true)
    } finally { setBusy(false) }
  }

  const props = {
    value: draft, readOnly: busy, 'aria-label': name, 'aria-invalid': Boolean(error), placeholder, autoFocus,
    className: 'min-w-0 !py-1 !text-[13px] ' + (className ?? ''),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      active.current = true
      setEditing(fieldKey, true)
      setDraft(event.target.value)
      setError('')
    },
    onBlur: (event: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (active.current) void commit(event.currentTarget.value)
      else onFinish?.()
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Enter' && (!multiline || !event.shiftKey)) {
        event.preventDefault()
        event.currentTarget.blur()
      } else if (event.key === 'Escape' && (active.current || onFinish)) {
        event.stopPropagation()
        active.current = false
        setEditing(fieldKey, false)
        setError('')
        setDraft(value)
        onFinish?.()
      }
    },
  }
  return <div className={field + ' flex-1'}>
    {multiline ? <Textarea rows={1} autoGrow {...props} /> : <Input type={numeric ? 'number' : 'text'} min={numeric ? 1 : undefined} step={numeric ? 1 : undefined} {...props} />}
    {error && <p role="alert" className={errorStyle}>{error}</p>}
  </div>
}

function SubtasksPanel({ parentId, state, call, onNavigate, tracker }: {
  parentId: string; state: Snapshot; call: Call; onNavigate: (id: string) => void; tracker: Tracker
}) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<string>()
  const [editing, setEditing] = useState<string>()
  const inputRef = useRef<HTMLInputElement>(null)
  const subtasks = state.docs.todos.todos.filter(item => live(item) && item.parentId === parentId).sort((a, b) => a.createdAt - b.createdAt)

  async function addSubtask() {
    const text = draft.trim()
    if (!text || busy) return
    setBusy(true)
    if (await tracker.action('saveTodo', { text, parentId }, 'add-subtask')) {
      setDraft('')
      inputRef.current?.focus()
    }
    setBusy(false)
  }

  return <section data-subtasks-card className={section}>
    <div className="flex items-center justify-between gap-2">
      <h3 className={'m-0 ' + label}>子任务</h3>
      <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{subtasks.filter(sub => sub.done).length}/{subtasks.length}</span>
    </div>
    {subtasks.length > 0 && <div className={dividers}>
      {subtasks.map(sub => {
        const onToday = isToday(sub, state.today)
        return <div key={sub.id} data-subtask-editor-row className="flex min-w-0 items-start gap-1 py-1">
          <Checkbox shape="circle" className="mt-1.5 shrink-0" aria-label={'完成 ' + sub.text} checked={sub.done}
            onChange={event => { void tracker.action('toggleTodo', { id: sub.id, done: event.target.checked }, sub.id + ':done') }} />
          {editing === sub.id ? <CommitField label="编辑子任务内容" fieldKey={sub.id + ':text'} tracker={tracker} value={sub.text} multiline autoFocus
            className={ghost} validate={next => next ? '' : '子任务内容不能为空'}
            onFinish={() => setEditing(current => current === sub.id ? undefined : current)}
            save={text => tracker.action('quickPatchTodo', { id: sub.id, patch: { text } }, sub.id + ':text')} />
            : <button type="button" onClick={() => onNavigate(sub.id)}
              className={'min-w-0 flex-1 cursor-pointer whitespace-pre-wrap border-0 bg-transparent px-1 py-1.5 text-left font-[inherit] text-[13px] [overflow-wrap:anywhere] '
                + (sub.done ? 'text-[var(--tb-muted)] line-through' : 'text-[var(--tb-text)] hover:underline')}>
              {sub.text}
            </button>}
          {!sub.done && <Chip active={onToday} onClick={() => {
            void tracker.run(() => toggleSubtaskToday(sub, state.today, call), sub.id + ':schedule')
          }}>{onToday ? '今日' : '→ 今日'}</Chip>}
          {editing !== sub.id && <IconButton label={'就地编辑子任务 ' + sub.text} className="!size-6 mt-0.5" onClick={() => setEditing(sub.id)}><Icon name="edit" /></IconButton>}
          <IconButton label={'删除子任务 ' + sub.text} className="!size-6 mt-0.5" disabled={deleting === sub.id} onClick={() => {
            setDeleting(sub.id)
            void tracker.action('deleteTodo', { id: sub.id }, sub.id + ':delete').then(() => setDeleting(undefined))
          }}><Icon name="close" /></IconButton>
        </div>
      })}
    </div>}
    <div className="flex min-w-0 items-center gap-1.5">
      <Input ref={inputRef} aria-label="添加子任务" value={draft} onChange={event => setDraft(event.target.value)}
        placeholder="输入子任务，回车添加…" className="min-w-0 !py-1.5 !text-[13px]"
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); event.stopPropagation(); void addSubtask() }
        }} />
      <Button tone="neutral" className={quiet} disabled={!draft.trim() || busy} onClick={() => { void addSubtask() }}>添加</Button>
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
  const tracker = useSaveTracker(call)
  const draft = useTextDraft({ text: item ? drafts.get(item, 'text') : '', nextStep: item ? drafts.get(item, 'nextStep') : '' },
    patch => drafts.save(todoId, patch), tracker, 'text', () => drafts.failed(todoId))
  const [confirm, setConfirm] = useState<'delete' | 'repeat' | null>(null)
  const togglePending = useRef(false)
  const [toggling, setToggling] = useState(false)
  const today = state.today
  const tomorrow = addDays(today, 1)
  const [showCustomDate, setShowCustomDate] = useState(() => item?.planScope === 'day' && Boolean(item.planTarget) && item.planTarget !== today && item.planTarget !== tomorrow)
  const hasSecondary = Boolean(item?.energy || item?.timeSlot || item?.focusOrder || item?.bucket || item?.categoryId || item?.pinned)
  const [more, setMore] = useState(hasSecondary)
  useEffect(() => { if (hasSecondary) setMore(true) }, [hasSecondary])
  if (!item) return null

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
  const planOptions = [{ value: '', label: '无关联规划' }, ...state.docs.todos.plans.filter(live).map(p => ({ value: p.id, label: (p.parentId ? '　' : '') + p.title }))]
  const categoryOptions = [{ value: '', label: '收件箱（无分类）' }, ...state.docs.todos.categories.filter(live).map(c => ({ value: c.id, label: c.name }))]
  const isFocusedNow = state.settings.focusSession?.todoId === item.id
  const hasFailedDraft = Object.keys(drafts.failed(todoId)).length > 0
  const onRadar = isRadarTodo(item, today)

  function patch(fields: Record<string, unknown>, key?: string) {
    return tracker.action('quickPatchTodo', { id: todoId, patch: fields }, key ?? Object.keys(fields).join(':'))
  }
  function saveReminder(next: { date: string; time: string; repeat: { kind: string; interval: number; weekdays: number[] } } | null, extra?: Record<string, unknown>) {
    return patch({ reminder: next, ...extra }, 'reminder')
  }
  function scheduledReminder(date = remDate, time = remTime, repeat = { kind: recurrence, interval, weekdays: remWeekdays }) {
    return { date, time, repeat }
  }
  function updateSchedule(scope: 'backlog' | 'day', target: string | null, custom: boolean) {
    setShowCustomDate(custom)
    if (scope === 'backlog') void patch({ planScope: 'backlog', planTarget: null, reminder: null }, 'schedule')
    else {
      const date = target || today
      void patch({ planScope: 'day', planTarget: date, ...(date === today && onRadar ? { bucket: 'active' } : {}),
        ...(reminder ? { reminder: scheduledReminder(date) } : {}) }, 'schedule')
    }
  }
  function toggleReminder(enabled: boolean) {
    if (!enabled) { void saveReminder(null); return }
    const targetDate = item?.planScope === 'day' && item.planTarget ? item.planTarget : today
    const extra = item?.planScope !== 'day' ? { planScope: 'day', planTarget: targetDate } : undefined
    void saveReminder(scheduledReminder(targetDate, remTime || '19:00', { kind: 'none', interval: 1, weekdays: [] }), extra)
  }
  function pickReminderPreset(date: string, time: string) {
    const extra = item?.planScope !== 'day' ? { planScope: 'day', planTarget: date } : undefined
    void saveReminder(scheduledReminder(date, time), extra)
  }
  function pickRelativeMinutes(minutes: number) {
    const target = Date.now() + minutes * 60_000
    pickReminderPreset(dayKey(target), localTime.format(target))
  }
  async function toggleDone(done: boolean) {
    if (togglePending.current) return
    togglePending.current = true
    setToggling(true)
    try { await tracker.action('toggleTodo', { id: todoId, done }) }
    finally { togglePending.current = false; setToggling(false) }
  }
  function go(next: () => void) { void draft.flush(); next() }
  const customTarget = item.planScope === 'day' && item.planTarget !== today && item.planTarget !== tomorrow ? item.planTarget : null

  return <>
    <Drawer open title={owningParent ? '子任务详情' : '待办详情'} onClose={() => go(onClose)}
      status={<SaveStatus status={tracker.status} retry={hasFailedDraft ? () => { void draft.flush(true) } : undefined} />}
      leading={owningParent && <Button tone="quiet" className={'-ml-1 ' + quiet}
        onClick={() => go(() => onSelectTodo(owningParent.id))}><Icon name="back" />返回父任务</Button>}
      footer={<div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {!item.done && <Button tone={isFocusedNow ? 'neutral' : 'primary'} className={quiet} onClick={() => {
          void tracker.action('focusControl', { action: 'start', todoId: item.id, durationMin: 25 }).then(ok => { if (ok) toast?.('已开始 25 分钟专注') })
        }}><Icon name="play" className="size-3.5" />{isFocusedNow ? '重新计时 25m' : '开始专注'}</Button>}
        <Button tone="neutral" className={quiet} disabled={toggling} onClick={event => { if (event.detail < 2) void toggleDone(!item.done) }}>
          <Icon name="check" className="size-3.5" />{item.done ? '标记未完成' : '完成待办'}
        </Button>
        {!item.done && recurrence !== 'none' && <Button tone="quiet" className={quiet} disabled={toggling} onClick={() => setConfirm('repeat')}>永久结束重复</Button>}
        <Button tone="danger" className={'ml-auto ' + quiet} onClick={() => setConfirm('delete')}>删除</Button>
      </div>}>
      <div className="grid min-w-0 grid-cols-1 gap-3.5" data-todo-drawer={item.id}>
        {tracker.error && <p role="alert" className={errorStyle}>{tracker.error}</p>}
        <div className={field}>
          <label htmlFor="drawer-todo-title" className={label}>待办内容</label>
          <Textarea id="drawer-todo-title" name="text" aria-invalid={draft.invalid} aria-describedby={draft.invalid ? 'drawer-todo-title-error' : undefined}
            rows={1} autoGrow value={draft.value.text} onChange={e => draft.change('text', e.target.value)} onBlur={() => { void draft.flush() }}
            className={ghost + ' !px-1 !text-[16px] !font-semibold !leading-snug'} />
          {draft.invalid && <p id="drawer-todo-title-error" role="alert" className={errorStyle}>待办内容不能为空</p>}
        </div>
        <div className={section}>
          <label htmlFor="drawer-todo-next-step" className={label}>最小第一步</label>
          <Input id="drawer-todo-next-step" name="nextStep" value={draft.value.nextStep} placeholder="先做一个两分钟能开始的动作…"
            onChange={e => draft.change('nextStep', e.target.value)} onBlur={() => { void draft.flush() }}
            onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }}
            className={ghost + ' !px-1 !text-[13px]'} />
        </div>
        <section className={section}>
          <div className={field}>
            <span className={label}>优先级</span>
            <div className="flex min-w-0 flex-wrap gap-1" role="group" aria-label="优先级">
              {(['p0', 'p1', 'p2', 'p3'] as const).map(priority => <Chip key={priority} data-priority-btn={priority} active={item.priority === priority} onClick={() => { void patch({ priority }) }}>
                {priority === 'p0' && <span className="size-1.5 rounded-full bg-[var(--tb-danger)]" />}{priorityShort[priority]}
              </Chip>)}
            </div>
          </div>
          <div className={field}>
            <span className={label}>排期与提醒</span>
            <div role="group" aria-label="排期" className="flex min-w-0 flex-wrap gap-1">
              <Chip active={!showCustomDate && (!item.planScope || item.planScope === 'backlog')} onClick={() => updateSchedule('backlog', null, false)}>不限日期</Chip>
              <Chip active={!showCustomDate && item.planScope === 'day' && item.planTarget === today} onClick={() => updateSchedule('day', today, false)}>今天</Chip>
              <Chip active={!showCustomDate && item.planScope === 'day' && item.planTarget === tomorrow} onClick={() => updateSchedule('day', tomorrow, false)}>明天</Chip>
              <Chip active={showCustomDate} onClick={() => updateSchedule('day', customTarget ?? addDays(today, 2), true)}>指定日期</Chip>
            </div>
          </div>
          {showCustomDate && <FieldGroup label="执行日期">{labelId => <DatePicker name="planTarget" today={today} value={item.planTarget ?? ''}
            onChange={next => { if (next) updateSchedule('day', next, true) }} aria-labelledby={labelId} />}</FieldGroup>}
          <Checkbox checked={Boolean(reminder)} onChange={e => toggleReminder(e.target.checked)}>设置提醒</Checkbox>
          {reminder && <div className="grid min-w-0 grid-cols-1 gap-2.5">
            <div className="flex min-w-0 flex-wrap gap-1" role="group" aria-label="快捷提醒时间">
              <Chip active={false} onClick={() => pickRelativeMinutes(10)}>+10 分</Chip>
              <Chip active={false} onClick={() => pickRelativeMinutes(60)}>+1 小时</Chip>
              <Chip active={remDate === today && remTime === '20:00'} onClick={() => pickReminderPreset(today, '20:00')}>今晚 20:00</Chip>
              <Chip active={remDate === tomorrow && remTime === '09:00'} onClick={() => pickReminderPreset(tomorrow, '09:00')}>明早 09:00</Chip>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-2 min-[420px]:grid-cols-2">
              <FieldGroup label="提醒日期">{labelId => <DatePicker name="reminderDate" today={today} value={remDate}
                onChange={next => { if (next) void saveReminder(scheduledReminder(next)) }} aria-labelledby={labelId} />}</FieldGroup>
              <FieldGroup label="提醒时间">{labelId => <TimePicker name="time" value={remTime}
                onChange={next => { if (next) void saveReminder(scheduledReminder(remDate, next)) }} aria-labelledby={labelId} />}</FieldGroup>
            </div>
            {reminderInPast && <p className="m-0 text-[12px] text-[var(--tb-warning)]">所选时间已过{recurrence !== 'none' ? '，将顺延至下一次重复' : ''}</p>}
            <FieldGroup label="重复">{labelId => <Select name="repeat" value={recurrence} aria-labelledby={labelId}
              options={Object.entries(recurrenceLabels).map(([value, label]) => ({ value, label }))}
              onValueChange={next => { void saveReminder(scheduledReminder(remDate, remTime, { kind: next as typeof recurrence, interval, weekdays: remWeekdays })) }} />}</FieldGroup>
            {recurrence !== 'none' && <div className="flex min-w-0 items-start gap-2">
              <span className={'mt-1 ' + label}>间隔</span>
              <CommitField value={String(interval)} numeric label="重复间隔" fieldKey="interval" tracker={tracker} className="!w-20"
                validate={next => /^\d+$/.test(next) && Number.isSafeInteger(Number(next)) && Number(next) > 0 ? '' : '请输入大于 0 的整数'}
                save={next => saveReminder(scheduledReminder(remDate, remTime, { kind: recurrence, interval: Number(next), weekdays: remWeekdays }))} />
            </div>}
            {recurrence === 'weekly' && <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label="重复星期">
              {weekdayLabels.map((day, idx) => <Checkbox key={day} checked={remWeekdays.includes(idx)} onChange={e => {
                const weekdays = e.target.checked ? [...new Set([...remWeekdays, idx])].sort() : remWeekdays.filter(n => n !== idx)
                void saveReminder(scheduledReminder(remDate, remTime, { kind: recurrence, interval, weekdays }))
              }}>{day}</Checkbox>)}
            </div>}
            <Checkbox checked={item.strongAlert} onChange={e => { void patch({ strongAlert: e.target.checked }) }}>强提醒（播放通知声音）</Checkbox>
          </div>}
        </section>
        {!item.parentId && <SubtasksPanel parentId={item.id} state={state} call={call} tracker={tracker} onNavigate={id => go(() => onSelectTodo(id))} />}
        <div className={section}>
          <FieldGroup label="所属规划">{labelId => <Select name="planId" value={item.planId ?? ''} options={planOptions} aria-labelledby={labelId}
            onValueChange={next => { void patch({ planId: next || null }) }} />}</FieldGroup>
        </div>
        <details open={more} onToggle={e => setMore(e.currentTarget.open)} className={section}>
          <summary tabIndex={0} className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-[7px] px-2 py-1 text-[12px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] [&::-webkit-details-marker]:hidden">
            <Icon name="chevron" className={'size-3.5 ' + (more ? 'rotate-90' : '')} />更多属性
          </summary>
          <div className="grid min-w-0 grid-cols-1 gap-3 pt-2">
            <FieldGroup label="精力档位">{labelId => <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-1">
              {(['deep', 'steady', 'quick'] as const).map(energy => <Chip key={energy} data-energy-btn={energy} active={item.energy === energy}
                onClick={() => { void patch({ energy: item.energy === energy ? null : energy }) }}>{energyLabels[energy]}</Chip>)}
            </div>}</FieldGroup>
            <FieldGroup label="自然时段">{labelId => <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-1">
              {(['morning', 'afternoon', 'evening', 'any'] as const).map(timeSlot => <Chip key={timeSlot} active={item.timeSlot === timeSlot}
                onClick={() => { void patch({ timeSlot: item.timeSlot === timeSlot ? null : timeSlot }) }}>{timeSlotLabels[timeSlot]}</Chip>)}
            </div>}</FieldGroup>
            {!item.done && !item.parentId && <FieldGroup label="今日必做 Top 3 槽位">{labelId => <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-1">
              {([1, 2, 3] as const).map(slot => <Chip key={slot} data-focus-slot-btn={slot} active={item.focusOrder === slot}
                onClick={() => { void tracker.action('setFocusSlot', { id: item.id, slot: item.focusOrder === slot ? null : slot }) }}>#{slot}</Chip>)}
            </div>}</FieldGroup>}
            <FieldGroup label="执行归属">{labelId => <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-1">
              <Chip active={!onRadar} onClick={() => { void patch({ bucket: 'active' }, 'bucket') }}>执行台</Chip>
              <Chip active={onRadar} onClick={() => { void patch({ bucket: 'radar', focusOrder: null }, 'bucket') }}>远期雷达</Chip>
            </div>}</FieldGroup>
            <FieldGroup label="分类">{labelId => <Select name="categoryId" value={item.categoryId ?? ''} options={categoryOptions} aria-labelledby={labelId}
              onValueChange={next => { void patch({ categoryId: next || null }) }} />}</FieldGroup>
            <Checkbox checked={item.pinned} onChange={e => { void patch({ pinned: e.target.checked }) }}>置顶</Checkbox>
          </div>
        </details>
      </div>
    </Drawer>
    {confirm !== null && <ConfirmDialog open size="sm" title={confirm === 'repeat' ? '永久结束重复？' : '确认删除待办'}
      description={confirm === 'repeat' ? '本次待办将标记为已完成，之后不再重复提醒。' : '删除此待办？如果有子任务，也会一并删除。'}
      confirmLabel={confirm === 'repeat' ? '结束重复' : '确认删除'} cancelLabel="取消" onClose={() => setConfirm(null)}
      onConfirm={() => {
        const operation = confirm
        setConfirm(null)
        if (operation === 'repeat') {
          void tracker.action('toggleTodo', { id: item.id, done: true, permanent: true }).then(ok => { if (ok) toast?.('已永久结束重复') })
        } else void tracker.action('deleteTodo', { id: item.id }).then(ok => { if (ok) onClose() })
      }} />}
  </>
}

function validatePeriod(horizon: Plan['horizonType'], next: string) {
  if (!next) return ''
  if (horizon === 'custom') return isDateKey(next) ? '' : '请选择有效日期（YYYY-MM-DD）'
  if (horizon === 'month' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(next)) return '请输入有效月份，例如 2027-05'
  if (horizon === 'quarter' && !/^\d{4}-Q[1-4]$/.test(next)) return '请输入有效季度，例如 2027-Q2'
  if (horizon === 'year' && !/^\d{4}$/.test(next)) return '请输入四位年份，例如 2027'
  return ''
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
  const tracker = useSaveTracker(call)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [milestoneDraft, setMilestoneDraft] = useState('')
  const [periodError, setPeriodError] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const draft = useTextDraft({ title: item ? drafts.get(item, 'title') : '', note: item ? drafts.get(item, 'note') : '' },
    patch => drafts.save(planId, patch), tracker, 'title', () => {
      const { title, note } = drafts.failed(planId)
      return { ...(title !== undefined ? { title } : {}), ...(note !== undefined ? { note } : {}) }
    })
  if (!item) return null

  const plan = item
  const done = planDone(plan)
  const stage = effectivePlanStage(plan)
  const weight = effectivePlanWeight(plan)
  const horizon = drafts.get(plan, 'horizonType')
  const period = drafts.get(plan, 'periodKey') ?? ''
  const linkedTodos = state.docs.todos.todos.filter(t => live(t) && t.planId === plan.id && !t.parentId)
  const milestones = planMilestones.get(plan)
  const hasFailedDraft = Object.keys(drafts.failed(planId)).length > 0
  const patch = (fields: Record<string, unknown>) => tracker.action('savePlan', { id: planId, ...fields }, Object.keys(fields).join(':'))
  const editMilestones = (update: Parameters<PlanMilestones['edit']>[1]) => tracker.run(() => planMilestones.edit(plan, update), 'milestones')
  const savePeriod = (horizonType: Plan['horizonType'], periodKey: Plan['periodKey']) => tracker.run(() => drafts.save(planId, { horizonType, periodKey }), 'period')

  async function retry() {
    const { title, note, milestones, horizonType, periodKey } = drafts.failed(planId)
    if (title !== undefined || note !== undefined) void draft.flush(true)
    if (milestones !== undefined) void tracker.run(() => drafts.save(planId, { milestones }), 'milestones')
    if (horizonType !== undefined || periodKey !== undefined) await savePeriod(horizonType ?? horizon, periodKey === undefined ? period || null : periodKey)
  }
  function addMilestone() {
    const title = milestoneDraft.trim()
    if (!title) return
    const id = globalThis.crypto?.randomUUID?.() ?? 'ms-' + Date.now()
    setMilestoneDraft('')
    void editMilestones(current => [...current, { id, title, done: false }])
  }
  function go(next: () => void) { void draft.flush(); next() }

  return <>
    <Drawer open title={plan.parentId ? '子规划详情' : '规划详情'} onClose={() => go(onClose)}
      status={<SaveStatus status={tracker.status} retry={hasFailedDraft ? () => { void retry() } : undefined} />}
      footer={<div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {!done && <Button tone="primary" className={quiet} onClick={() => {
          void tracker.action('sendPlan', { id: plan.id }).then(ok => { if (ok) toast?.('已发到今日待办') })
        }}><Icon name="send" className="size-3.5" />发到今日</Button>}
        {!plan.parentId && <Button tone="neutral" className={quiet} onClick={() => go(() => open({ type: 'plan', parent: plan.id, stage }))}>
          <Icon name="plus" className="size-3.5" />子规划
        </Button>}
        <Button tone="danger" className={'ml-auto ' + quiet} onClick={() => setConfirmDelete(true)}>删除</Button>
      </div>}>
      <div className="grid min-w-0 grid-cols-1 gap-3.5" data-plan-drawer={plan.id}>
        {tracker.error && <p role="alert" className={errorStyle}>{tracker.error}</p>}
        <div className={field}>
          <label htmlFor="drawer-plan-title" className={label}>规划标题</label>
          <Input id="drawer-plan-title" value={draft.value.title} aria-invalid={draft.invalid}
            aria-describedby={draft.invalid ? 'drawer-plan-title-error' : undefined} onChange={e => draft.change('title', e.target.value)}
            onBlur={() => { void draft.flush() }} className={ghost + ' !px-1 !text-[16px] !font-semibold'} />
          {draft.invalid && <p id="drawer-plan-title-error" role="alert" className={errorStyle}>规划标题不能为空</p>}
        </div>
        <div className={section}>
          <label htmlFor="drawer-plan-note" className={label}>目标说明与上下文</label>
          <Textarea id="drawer-plan-note" rows={2} autoGrow value={draft.value.note} placeholder="写下验收标准、关键假设或参考线索…"
            onChange={e => draft.change('note', e.target.value)} onBlur={() => { void draft.flush() }} className={ghost + ' !px-1'} />
        </div>
        <section className={section}>
          {!done && <FieldGroup label="时间视角">{labelId => <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-1">
            {(['now', 'next', 'later'] as const).map(s => <Chip key={s} active={stage === s} onClick={() => {
              if (s !== stage) void patch({ stage: s }).then(ok => { if (ok) toast?.(`已移至${planStageLabels[s]}`) })
            }}>{planStageLabels[s]}</Chip>)}
          </div>}</FieldGroup>}
          {!plan.parentId && <FieldGroup label="赛道权重">{labelId => <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-1">
            {(['primary', 'secondary', 'maintenance'] as const).map(w => <Chip key={w} active={weight === w} onClick={() => { void patch({ weight: w }) }}>{planWeightLabels[w]}</Chip>)}
          </div>}</FieldGroup>}
          <FieldGroup label="色标">{labelId => <div role="group" aria-labelledby={labelId} className="flex min-w-0 flex-wrap gap-1">
            {Object.entries(planColorPalette).map(([key, info]) => <Chip key={key} active={plan.color === key} onClick={() => { void patch({ color: key }) }}>
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: info.dot }} />{info.label}
            </Chip>)}
          </div>}</FieldGroup>
          <FieldGroup label="周期">{labelId => <Select value={horizon} aria-labelledby={labelId}
            options={Object.entries(horizonLabels).map(([value, label]) => ({ value, label }))}
            onValueChange={next => { setPeriodError(''); void savePeriod(next as Plan['horizonType'], null) }} />}</FieldGroup>
          {horizon === 'custom' && <FieldGroup label="目标日期">{labelId => <DatePicker today={state.today} value={period} clearable aria-labelledby={labelId}
            onChange={next => {
              const error = validatePeriod(horizon, next)
              setPeriodError(error)
              if (!error) void savePeriod(horizon, next || null)
            }} />}</FieldGroup>}
          {(horizon === 'month' || horizon === 'quarter' || horizon === 'year') && <div className={field}>
            <span className={label}>目标周期</span>
            <CommitField key={horizon} value={period} label="目标周期" fieldKey="period" tracker={tracker}
              placeholder={horizon === 'month' ? '例如 2027-05' : horizon === 'quarter' ? '例如 2027-Q2' : '例如 2027'}
              validate={next => validatePeriod(horizon, next)} save={next => savePeriod(horizon, next || null)} />
          </div>}
          {periodError && <p role="alert" className={errorStyle}>{periodError}</p>}
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <Checkbox checked={plan.pinned} onChange={e => { void patch({ pinned: e.target.checked }) }}>置顶此规划</Checkbox>
            <Checkbox checked={done} onChange={e => { void tracker.action('togglePlan', { id: plan.id, done: e.target.checked }) }}>标记已完成</Checkbox>
            <Button tone="quiet" className={quiet} onClick={() => { void patch({ status: plan.status === 'archived' ? 'active' : 'archived' }) }}>
              {plan.status === 'archived' ? '取消归档' : '归档规划'}
            </Button>
          </div>
        </section>
        <section className={section}>
          <div className="flex min-w-0 items-center justify-between gap-2">
            <h3 className={'m-0 ' + label}>里程碑</h3>
            <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{milestones.filter(m => m.done).length}/{milestones.length}</span>
          </div>
          {milestones.length > 0 && <div className={'grid min-w-0 grid-cols-1 ' + dividers}>
            {milestones.map(ms => <div key={ms.id} className="flex min-w-0 items-start gap-1 py-1">
              <Checkbox shape="circle" className="mt-0.5 min-w-0 flex-1" checked={ms.done} aria-label={'里程碑 ' + ms.title}
                onChange={() => { void editMilestones(current => current.map(m => m.id === ms.id ? { ...m, done: !m.done } : m)) }}>
                <span className={'text-[13px] [overflow-wrap:anywhere] ' + (ms.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{ms.title}</span>
              </Checkbox>
              {!ms.done && <Button tone="quiet" disabled={sending !== null} className={quiet} onClick={() => {
                setSending(ms.id)
                void tracker.action('saveTodo', { text: ms.title, planId: plan.id, planScope: 'day', planTarget: state.today }, 'send-milestone').then(ok => {
                  setSending(null)
                  if (ok) toast?.('已将里程碑添加到今日')
                })
              }}>→ 今日</Button>}
              <IconButton className="shrink-0" label={'删除里程碑 ' + ms.title}
                onClick={() => { void editMilestones(current => current.filter(m => m.id !== ms.id)) }}><Icon name="close" /></IconButton>
            </div>)}
          </div>}
          <div className="flex min-w-0 items-center gap-1.5">
            <Input aria-label="添加里程碑" value={milestoneDraft} onChange={e => setMilestoneDraft(e.target.value)}
              placeholder="新增一个可验收的里程碑…" className="min-w-0 !py-1.5 !text-[13px]"
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addMilestone() } }} />
            <Button tone="neutral" className={quiet} disabled={!milestoneDraft.trim()} onClick={addMilestone}>添加</Button>
          </div>
        </section>
        {linkedTodos.length > 0 && <section className={section}>
          <div className="flex min-w-0 items-center justify-between gap-2">
            <h3 className={'m-0 ' + label}>关联待办</h3>
            <Badge>{linkedTodos.filter(t => t.done).length}/{linkedTodos.length}</Badge>
          </div>
          <div className={dividers}>
            {linkedTodos.map(t => <button key={t.id} type="button" onClick={() => go(() => openDrawer({ kind: 'todo', id: t.id }))}
              className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-2 border-0 bg-transparent px-1 py-2 text-left font-[inherit] text-[13px] hover:bg-[var(--tb-nav-hover)]">
              <span className={'min-w-0 truncate ' + (t.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{t.text}</span>
              <span className="shrink-0 text-[11px] text-[var(--tb-subtle)]">{priorityShort[t.priority]}</span>
            </button>)}
          </div>
        </section>}
      </div>
    </Drawer>
    {confirmDelete && <ConfirmDialog open size="sm" title="确认删除规划" description="删除此规划？如果有子规划，也会一并删除。"
      confirmLabel="确认删除" cancelLabel="取消" onClose={() => setConfirmDelete(false)}
      onConfirm={() => { setConfirmDelete(false); void tracker.action('deletePlan', { id: plan.id }).then(ok => { if (ok) onClose() }) }} />}
  </>
}

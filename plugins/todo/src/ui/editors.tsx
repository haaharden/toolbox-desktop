import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Badge, Button, Checkbox, DatePicker, IconButton, Input, Select, TimePicker } from '@toolbox/ui'
import type { DialogSize } from '@toolbox/ui'
import { addDays, dayKey, dayMs, isToday, localZone, wallToEpoch } from '../dates'
import { live } from '../model'
import type { Habit, Plan, RewardRule, Snapshot, Todo } from '../model'
import { Icon } from './icons'
import { EditorDialog, Field, FieldGroup, Options, TextField, contentText, dividers, energyLabels, errorText, formCheck, formNumber, formOptional, formText, horizonLabels, localDateTime,
  localTime, moodLabels, muted, planColorPalette, planStageLabels, planWeightLabels, priorityLabels, recurrenceLabels, statusLabels, triggerLabels, weekdayLabels } from './shared'
import type { Call, Editor, EditorActions, Open } from './shared'

function RecordSelector({ name, label, value, records, emptyLabel = '不限', missingLabel = '原记录已删除' }: {
  name: string; label: string; value?: string | null; records: { id: string; label: string }[]; emptyLabel?: string; missingLabel?: string
}) {
  const options = [
    { value: '', label: emptyLabel },
    ...(value && !records.some(item => item.id === value) ? [{ value, label: missingLabel }] : []),
    ...records.map(item => ({ value: item.id, label: item.label })),
  ]
  return <FieldGroup label={label}>{labelId =>
    <Select name={name} defaultValue={value ?? ''} options={options} aria-labelledby={labelId} />
  }</FieldGroup>
}

function PlanLink({ state, id }: { state: Snapshot; id?: string | null }) {
  const plans = state.docs.todos.plans.filter(live).map(item => ({ id: item.id, label: (item.parentId ? '　' : '') + item.title }))
  return <RecordSelector name="planId" label="所属规划" value={id} records={plans} emptyLabel="无" missingLabel="规划已删除" />
}

const habitLabels = { daily: '每天', weekdays: '指定星期', weeklyCount: '每周次数' }
const chip = 'inline-flex min-h-[30px] cursor-pointer items-center justify-center rounded-[8px] border border-solid px-3 font-[inherit] text-[13px] transition-[background-color,border-color,color,transform] duration-150 motion-reduce:transition-none active:scale-[0.97]'
const chipIdle = 'border-[var(--tb-border-strong)] bg-[var(--tb-surface)] font-normal text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]'
const chipActive = 'border-[var(--tb-accent)] bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)]'
const presetChipBase = 'inline-flex min-h-[26px] cursor-pointer items-center rounded-[7px] border border-solid px-2.5 font-[inherit] text-[12px] font-medium tabular-nums transition-[background-color,border-color,color,transform] duration-150 motion-reduce:transition-none active:scale-[0.97]'
const presetChipIdle = presetChipBase + ' border-[var(--tb-border-strong)] bg-[var(--tb-surface)] text-[var(--tb-muted)] hover:border-[var(--tb-warm)]/60 hover:bg-[var(--tb-warm-surface)] hover:text-[var(--tb-warm)]'
const presetChipActive = presetChipBase + ' border-[var(--tb-accent)] bg-[var(--tb-accent)] font-semibold text-[var(--tb-accent-fg)] shadow-[var(--tb-shadow-xs)]'

function Days({ value }: { value: number[] }) {
  return <fieldset className="m-0 flex min-w-0 flex-wrap gap-2.5 rounded-[var(--tb-radius-sm)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-3 py-2.5">
    <legend className="px-1 text-[12px] font-medium text-[var(--tb-muted)]">星期</legend>
    {weekdayLabels.map((label, index) => <Checkbox key={label} name="weekday" value={index} defaultChecked={value.includes(index)}>{label}</Checkbox>)}
  </fieldset>
}

const weekdays = (form: FormData) => form.getAll('weekday').map(Number)
function todoForm(form: FormData) {
  const priority = formOptional(form, 'priority')
  const energy = formOptional(form, 'energy')
  const bucket = formOptional(form, 'bucket')
  const nextStep = form.has('nextStep') ? formText(form, 'nextStep') : undefined
  return { text: formText(form, 'text'), planId: formOptional(form, 'planId'), categoryId: formOptional(form, 'categoryId'),
    pinned: formCheck(form, 'pinned'), planScope: formOptional(form, 'planScope'), planTarget: formOptional(form, 'planTarget'),
    strongAlert: formCheck(form, 'strongAlert'),
    ...(priority ? { priority } : {}),
    ...(form.has('energy') ? { energy } : {}),
    ...(nextStep !== undefined ? { nextStep } : {}),
    ...(bucket ? { bucket } : {}),
    reminder: formCheck(form, 'hasReminder') ? { date: formText(form, 'reminderDate'), time: formText(form, 'time'),
      repeat: { kind: formText(form, 'repeat'), interval: formNumber(form, 'interval') ?? 1, weekdays: weekdays(form) } } : null }
}

export function saveTodoForm(id: string | undefined, form: FormData, initial: FormData, call: Call) {
  const draft = todoForm(form)
  if (id === undefined) return call('saveTodo', { ...draft, parentId: null })
  const opened = todoForm(initial)
  const patch = Object.fromEntries((Object.keys(draft) as (keyof typeof draft)[])
    .filter(key => JSON.stringify(draft[key]) !== JSON.stringify(opened[key]))
    .map(key => [key, draft[key]]))
  if ('planScope' in patch || 'planTarget' in patch) {
    patch.planScope = draft.planScope
    patch.planTarget = draft.planTarget
  }
  return call('saveTodo', { id, ...patch })
}

export function toggleSubtaskToday(sub: Todo, today: string, call: Call, zone?: string) {
  return isToday(sub, today, zone)
    ? call('saveTodo', { id: sub.id, planScope: 'backlog', planTarget: null })
    : call('postpone', { ids: [sub.id] })
}

function SubtasksCard({ parentId, state, call, onEditSubtask }: {
  parentId: string; state: Snapshot; call: Call; onEditSubtask: (id: string) => void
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
    } catch { /* Handled by RPC toast wrapper. */ }
    finally { setBusy(false) }
  }

  async function removeSubtask(id: string) {
    if (deleting) return
    setDeleting(id)
    try { await call('deleteTodo', { id }) }
    catch { /* Handled by RPC toast wrapper. */ }
    finally { setDeleting(undefined) }
  }

  return <section data-subtasks-card className="grid min-w-0 gap-2 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3">
    <div className="flex items-center justify-between gap-2">
      <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">子任务</h3>
      <span className="text-[12px] font-medium text-[var(--tb-muted)] tabular-nums">{doneCount}/{subtasks.length}</span>
    </div>
    {subtasks.length > 0 && <div className={'overflow-hidden rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] ' + dividers}>
      {subtasks.map(sub => {
        const onToday = isToday(sub, state.today)
        return <div key={sub.id} data-subtask-editor-row className="flex min-w-0 items-start gap-2 px-3 py-2 transition-colors duration-150 hover:bg-[var(--tb-nav-hover)]">
          <span className="mt-[2px] shrink-0">
            <Checkbox shape="circle" aria-label={'完成 ' + sub.text} checked={sub.done}
              onChange={event => { void call('toggleTodo', { id: sub.id, done: event.target.checked }) }} />
          </span>
          <button type="button" onClick={() => onEditSubtask(sub.id)}
            className={contentText + ' cursor-pointer whitespace-pre-wrap border-0 bg-transparent p-0 text-left font-[inherit] text-[14px] leading-snug ' +
              (sub.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)] hover:text-[var(--tb-warm)]')}>
            {sub.text}
          </button>
          {!sub.done && <button type="button"
            className={'mt-[-1px] inline-flex min-h-[24px] shrink-0 cursor-pointer items-center rounded-[6px] border border-solid px-2 font-[inherit] text-[12px] leading-none transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96] ' +
              (onToday
                ? 'border-[var(--tb-warm)]/30 bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                : 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] font-normal text-[var(--tb-muted)] hover:border-[var(--tb-warm)]/40 hover:text-[var(--tb-text)]')}
            onClick={() => { void toggleSubtaskToday(sub, state.today, call) }}>
            {onToday ? '今日' : '→今日'}
          </button>}
          <IconButton className="-mt-1" label={'删除子任务 ' + sub.text} disabled={deleting === sub.id} onClick={() => { void removeSubtask(sub.id) }}>
            <Icon name="close" />
          </IconButton>
        </div>
      })}
    </div>}
    <div className="flex min-w-0 items-center gap-2">
      <Input ref={inputRef} aria-label="添加子任务" value={draft} onChange={event => setDraft(event.target.value)}
        placeholder="输入子任务，回车添加…"
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
            event.preventDefault()
            event.stopPropagation()
            void addSubtask()
          }
        }} />
      <Button type="button" tone="neutral" disabled={!draft.trim() || busy} onClick={() => { void addSubtask() }}>添加</Button>
    </div>
  </section>
}

function TodoFields({ item: current, defaultBucket, state, call, onEditSubtask }: {
  item?: Todo; defaultBucket?: 'active' | 'radar'; state: Snapshot; call: Call; onEditSubtask: (id: string) => void
}) {
  const [{ item, today, tomorrow, reminderAt }] = useState(() => {
    const reminder = current?.reminder
    return { item: current, today: state.today, tomorrow: addDays(state.today, 1),
      reminderAt: reminder ? wallToEpoch(reminder.date, reminder.time, reminder.timeZone) : null }
  })
  const initialScope = item?.planScope ?? (item ? '' : 'day')
  const initialTarget = item?.planTarget ?? (initialScope === 'day' ? (!item && defaultBucket === 'radar' ? addDays(today, 15) : today) : '')
  const [scope, setScope] = useState(initialScope)
  const [planTarget, setPlanTarget] = useState(initialTarget)
  const [customDate, setCustomDate] = useState(initialScope === 'day' && Boolean(initialTarget) && initialTarget !== today && initialTarget !== tomorrow)
  const [hasReminder, setHasReminder] = useState(Boolean(item?.reminder))
  const [recurrence, setRecurrence] = useState(item?.reminder?.repeat.kind ?? 'none')
  const initial = item?.reminder
  const scheduledDate = initialScope === 'day' && initialTarget ? initialTarget : today
  const initialReminderDate = reminderAt === null ? initial?.date ?? scheduledDate : dayKey(reminderAt)
  const initialReminderTime = reminderAt === null ? initial?.time ?? '19:00' : localTime.format(reminderAt)
  const [remDate, setRemDate] = useState(initialReminderDate)
  const [remTime, setRemTime] = useState(initialReminderTime)
  const weekdayShift = initial ? (Date.parse(initialReminderDate) - Date.parse(initial.date)) / dayMs : 0
  const reminderWeekdays = initial?.repeat.weekdays.map(day => (day + weekdayShift + 7) % 7) ?? []
  const categories = state.docs.todos.categories.filter(live).map(value => ({ id: value.id, label: value.name }))
  const categoryId = item?.categoryId ?? ''
  const isLegacyScope = scope === 'week' || scope === 'month'

  const reminderEpoch = hasReminder && remDate && remTime ? wallToEpoch(remDate, remTime, localZone) : null
  const reminderInPast = reminderEpoch !== null && reminderEpoch <= Date.now()

  function scheduleFor(date: string, custom: boolean) {
    setCustomDate(custom)
    setScope('day')
    setPlanTarget(date)
    if (date) setRemDate(date)
  }

  function toggleReminder(enabled: boolean) {
    if (enabled) {
      if (scope === 'day' && planTarget) {
        setRemDate(planTarget)
      } else if (scope === 'backlog' || scope === '') {
        const nextDate = remDate || today
        setScope('day')
        setPlanTarget(nextDate)
        setRemDate(nextDate)
        setCustomDate(nextDate !== today && nextDate !== tomorrow)
      }
    }
    setHasReminder(enabled)
  }

  function pickPreset(date: string, time: string) {
    setRemDate(date)
    setRemTime(time)
  }

  function pickRelative(minutes: number) {
    const target = Date.now() + minutes * 60_000
    pickPreset(dayKey(target), localTime.format(target))
  }

  const tonightActive = remDate === today && remTime === '20:00'
  const tomorrowMorningActive = remDate === tomorrow && remTime === '09:00'

  return <>
    <TextField name="text" label="待办内容" value={item?.text} required area rows={2} autoGrow autoFocus />
    <TextField name="nextStep" label="最小第一步" value={item?.nextStep} placeholder="例如：打开文件写下前两行…" />
    <div className="grid min-w-0 grid-cols-3 gap-2">
      <Options name="priority" label="优先级" value={item?.priority ?? 'p2'} choices={priorityLabels} />
      <Options name="energy" label="精力档位" value={item?.energy ?? ''} choices={{ '': '未设置', ...energyLabels }} />
      <Options name="bucket" label="执行归属" value={item?.bucket ?? defaultBucket ?? 'active'} choices={{ active: '活跃执行', radar: '远期雷达' }} />
    </div>
    {item && !item.parentId && <SubtasksCard parentId={item.id} {...{ state, call, onEditSubtask }} />}
    <div className="grid min-w-0 gap-1.5">
      <span className="text-[13px] leading-tight font-semibold text-[var(--tb-text)]">排期</span>
      <input type="hidden" name="planScope" value={scope} />
      {!customDate && !isLegacyScope && <input type="hidden" name="planTarget" value={scope === 'day' ? planTarget : ''} />}
      <div role="group" aria-label="排期" className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={!customDate && (scope === 'backlog' || scope === '')}
          className={chip + ' ' + (!customDate && (scope === 'backlog' || scope === '') ? chipActive : chipIdle)}
          onClick={() => { setCustomDate(false); setScope('backlog'); setPlanTarget(''); setHasReminder(false) }}>不限日期</button>
        <button type="button" aria-pressed={!customDate && scope === 'day' && planTarget === today}
          className={chip + ' ' + (!customDate && scope === 'day' && planTarget === today ? chipActive : chipIdle)}
          onClick={() => scheduleFor(today, false)}>今天</button>
        <button type="button" aria-pressed={!customDate && scope === 'day' && planTarget === tomorrow}
          className={chip + ' ' + (!customDate && scope === 'day' && planTarget === tomorrow ? chipActive : chipIdle)}
          onClick={() => scheduleFor(tomorrow, false)}>明天</button>
        <button type="button" aria-pressed={customDate}
          className={chip + ' ' + (customDate ? chipActive : chipIdle)}
          onClick={() => scheduleFor(scope === 'day' && planTarget && planTarget !== today && planTarget !== tomorrow
            ? planTarget : addDays(today, 2), true)}>指定日期</button>
      </div>
      {customDate && scope === 'day' && <div className="mt-1.5">
        <FieldGroup label="执行日期">{labelId =>
          <DatePicker name="planTarget" today={today} value={planTarget} onChange={next => scheduleFor(next, true)} required aria-labelledby={labelId} />
        }</FieldGroup>
      </div>}
      {isLegacyScope && <div className="mt-1.5">
        <TextField name="planTarget" label="旧版排期" value={planTarget} />
      </div>}
    </div>
    <div className="grid min-w-0 grid-cols-2 gap-2.5">
      <PlanLink state={state} id={item?.planId} />
      <RecordSelector name="categoryId" label="分类" value={categoryId} records={categories} emptyLabel="无" missingLabel="分类已删除" />
    </div>
    <div className="flex flex-wrap gap-5"><Checkbox name="pinned" defaultChecked={item?.pinned}>置顶</Checkbox>
      <Checkbox checked={hasReminder} onChange={event => toggleReminder(event.target.checked)}>设置提醒</Checkbox></div>
    {hasReminder && <div className="grid min-w-0 gap-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <input type="hidden" name="hasReminder" value="yes" />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="快捷提醒时间">
        <button type="button" className={presetChipIdle} onClick={() => pickRelative(10)}>+10分</button>
        <button type="button" className={presetChipIdle} onClick={() => pickRelative(60)}>+1小时</button>
        <button type="button" aria-pressed={tonightActive} className={tonightActive ? presetChipActive : presetChipIdle}
          onClick={() => pickPreset(today, '20:00')}>今晚20:00</button>
        <button type="button" aria-pressed={tomorrowMorningActive} className={tomorrowMorningActive ? presetChipActive : presetChipIdle}
          onClick={() => pickPreset(tomorrow, '09:00')}>明早09:00</button>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-2.5">
        <FieldGroup label="提醒日期">{labelId =>
          <DatePicker name="reminderDate" today={today} value={remDate} onChange={setRemDate} required aria-labelledby={labelId} />
        }</FieldGroup>
        <FieldGroup label="提醒时间">{labelId =>
          <TimePicker name="time" value={remTime} onChange={setRemTime} required aria-labelledby={labelId} />
        }</FieldGroup>
      </div>
      {reminderInPast && <p className="m-0 flex items-center gap-1.5 text-[12px] text-[var(--tb-warning)]">
        <Icon name="alert" className="size-3.5" />
        <span>所选时间已过{recurrence !== 'none' ? '，保存后将顺延至下一次重复' : ''}</span>
      </p>}
      <Options name="repeat" label="重复" value={recurrence} choices={recurrenceLabels} onChange={setRecurrence} />
      {recurrence !== 'none' && <TextField name="interval" type="number" min={1} label="重复间隔" value={initial?.repeat.interval ?? 1} required />}
      {recurrence === 'weekly' && <Days value={reminderWeekdays} />}
      <Checkbox name="strongAlert" defaultChecked={item?.strongAlert}>强提醒（播放通知声音）</Checkbox>
    </div>}
  </>
}

function HabitFields({ item, state }: { item?: Habit; state: Snapshot }) {
  const [kind, setKind] = useState(item?.frequencyKind ?? 'daily')
  return <>
    <TextField name="name" label="习惯名称" value={item?.name} required autoFocus />
    <Options label="频率" name="frequencyKind" value={kind} onChange={setKind} choices={habitLabels} />
    {kind === 'weekdays' && <Days value={item?.weekdays ?? [1, 2, 3, 4, 5]} />}
    {kind === 'weeklyCount' && <TextField name="weeklyTarget" label="每周目标次数" value={item?.weeklyTarget ?? 3} type="number" min={1} required />}
    <PlanLink state={state} id={item?.planId} />
    <FieldGroup label="提醒时间">{labelId =>
      <TimePicker name="reminderTime" defaultValue={item?.reminderTime ?? ''} clearable placeholder="未设置" aria-labelledby={labelId} />
    }</FieldGroup>
    <div className="flex flex-wrap gap-4"><Checkbox name="strongAlert" defaultChecked={item?.strongAlert === true}>强提醒</Checkbox>
      <Checkbox name="archived" defaultChecked={item?.archived}>归档</Checkbox></div>
  </>
}

const periodPlaceholders: Record<'month' | 'quarter' | 'year', string> = {
  month: '例如 2027-05',
  quarter: '例如 2027-Q2',
  year: '例如 2027',
}

function PlanFields({ item, defaultStage, isSubplan, today }: { item?: Plan; defaultStage?: 'now' | 'next' | 'later'; isSubplan: boolean; today: string }) {
  const [horizon, setHorizon] = useState<Plan['horizonType']>(item?.horizonType ?? 'open')
  const [periodKey, setPeriodKey] = useState(item?.periodKey ?? '')
  function changeHorizon(next: Plan['horizonType']) {
    setHorizon(next)
    if (next === 'open') setPeriodKey('')
    else if (next === 'custom' && !/^\d{4}-\d{2}-\d{2}$/.test(periodKey)) setPeriodKey('')
  }
  return <>
    <TextField name="title" label="规划标题" value={item?.title} required autoFocus />
    <TextField name="note" label="备注" value={item?.note} area rows={3} autoGrow />
    <div className="grid min-w-0 grid-cols-2 gap-2.5">
      <Options name="stage" label="时间视角" value={item?.stage ?? defaultStage ?? 'now'} choices={planStageLabels} />
      {!isSubplan ? <Options name="weight" label="赛道权重" value={item?.weight ?? 'primary'} choices={planWeightLabels} />
        : <Options name="color" label="色标" value={item?.color ?? 'pine'} choices={Object.fromEntries(Object.entries(planColorPalette).map(([k, v]) => [k, v.label])) as Record<string, string>} />}
    </div>
    <div className="grid min-w-0 grid-cols-2 gap-2.5">
      <Options name="status" label="状态" value={item?.done ? 'completed' : item?.status ?? 'active'} choices={statusLabels} />
      <Options name="horizonType" label="周期" value={horizon} onChange={changeHorizon} choices={horizonLabels} />
    </div>
    {!isSubplan && <Options name="color" label="色标" value={item?.color ?? 'pine'} choices={Object.fromEntries(Object.entries(planColorPalette).map(([k, v]) => [k, v.label])) as Record<string, string>} />}
    {horizon === 'custom' && <FieldGroup label="目标日期">{labelId =>
      <DatePicker name="periodKey" today={today} value={periodKey} onChange={setPeriodKey} clearable placeholder="选择目标日期" aria-labelledby={labelId} />
    }</FieldGroup>}
    {(horizon === 'month' || horizon === 'quarter' || horizon === 'year') && <Field label="目标周期">
      <Input name="periodKey" value={periodKey} onChange={event => setPeriodKey(event.target.value)} placeholder={periodPlaceholders[horizon]} />
    </Field>}
    <Checkbox name="pinned" defaultChecked={item?.pinned}>置顶</Checkbox>
  </>
}

function RuleFields({ item, state }: { item?: RewardRule; state: Snapshot }) {
  const [triggerKind, setTriggerKind] = useState<RewardRule['triggerKind']>(item?.triggerKind ?? 'manual_action')
  const [usageMetric, setUsageMetric] = useState<RewardRule['usageMetric']>(item?.usageMetric ?? 'unlocks_under')
  const [maxUnlocks, setMaxUnlocks] = useState(String(item?.maxUnlocks ?? 25))
  const [maxScreenMinutes, setMaxScreenMinutes] = useState(String(item?.maxScreenMinutes ?? 120))
  const categories = state.docs.todos.categories.filter(live).map(value => ({ id: value.id, label: value.name }))
  const habits = state.docs.todos.habits.filter(live).map(value => ({ id: value.id, label: value.name }))
  return <>
    <TextField name="name" label="规则名称" value={item?.name} required autoFocus />
    <Options name="triggerKind" label="触发方式" choices={triggerLabels} value={triggerKind} onChange={setTriggerKind} />
    <div className="grid min-w-0 grid-cols-2 gap-2.5">
      <TextField name="points" label="加分" type="number" min={1} value={item?.points ?? 5} required />
      <TextField name="dailyLimit" label="每日次数上限" type="number" min={1} value={item?.dailyLimit} />
    </div>
    {triggerKind === 'todo_complete' && <div className="grid min-w-0 gap-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <span className="text-[12px] font-semibold text-[var(--tb-muted)]">匹配条件</span>
      <Options name="todoScope" label="待办范围" value={item?.todoScope ?? 'any'} choices={{ any: '全部', top_level: '仅主任务', subtask: '仅子任务', pinned: '仅置顶' }} />
      <TextField name="keyword" label="关键词" value={item?.keyword} placeholder="多个关键词用逗号分隔" />
      <div className="grid min-w-0 grid-cols-2 gap-2.5">
        <PlanLink state={state} id={item?.planId} />
        <RecordSelector label="限定分类" name="categoryId" value={item?.categoryId} records={categories} />
      </div>
    </div>}
    {triggerKind === 'plan_complete' && <div className="grid min-w-0 gap-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <span className="text-[12px] font-semibold text-[var(--tb-muted)]">匹配条件</span>
      <Options name="planScope" label="规划范围" value={item?.planScope ?? 'any'} choices={{ any: '全部', top_level: '仅主规划', subplan: '仅子规划' }} />
      <TextField name="keyword" label="关键词" value={item?.keyword} placeholder="多个关键词用逗号分隔" />
    </div>}
    {triggerKind === 'habit_checkin' && <div className="grid min-w-0 gap-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <span className="text-[12px] font-semibold text-[var(--tb-muted)]">匹配条件</span>
      <div className="grid min-w-0 grid-cols-2 gap-2.5">
        <RecordSelector label="限定习惯" name="habitId" value={item?.habitId} records={habits} />
        <PlanLink state={state} id={item?.planId} />
      </div>
    </div>}
    {triggerKind === 'phone_usage' && <div className="grid min-w-0 gap-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <span className="text-[12px] font-semibold text-[var(--tb-muted)]">手机使用阈值</span>
      <input type="hidden" name="tierGroupPresent" value="1" />
      <Options name="usageMetric" label="手机使用指标" value={usageMetric} onChange={setUsageMetric}
        choices={{ unlocks_under: '解锁次数', screen_minutes_under: '屏幕时间', both_under: '解锁次数与屏幕时间' }} />
      <div className={'grid min-w-0 grid-cols-1 gap-2.5 ' + (usageMetric === 'both_under' ? 'sm:grid-cols-2' : '')}>
        {usageMetric !== 'screen_minutes_under' && <Field label="最多解锁次数">
          <Input name="maxUnlocks" type="number" min={0} required value={maxUnlocks} onChange={e => setMaxUnlocks(e.target.value)} />
        </Field>}
        {usageMetric !== 'unlocks_under' && <Field label="最多使用分钟">
          <Input name="maxScreenMinutes" type="number" min={0} required value={maxScreenMinutes} onChange={e => setMaxScreenMinutes(e.target.value)} />
        </Field>}
      </div>
      <Checkbox name="tierGroup" defaultChecked={item?.tierGroup ?? true}>同指标只取最高分</Checkbox>
    </div>}
    <Checkbox name="enabled" defaultChecked={item?.enabled ?? true}>启用规则</Checkbox>
  </>
}

function SettingsFields({ state, call }: { state: Snapshot; call: Call }) {
  const [testing, setTesting] = useState(false)
  const [verified, setVerified] = useState(false)
  const [syncingVault, setSyncingVault] = useState(false)
  const [syncingCloud, setSyncingCloud] = useState(false)
  const s = state.settings
  const v = state.vault
  const [vaultEnabled, setVaultEnabled] = useState(s.vaultEnabled)
  const [vaultPath, setVaultPath] = useState(s.vaultPath)
  const [githubEnabled, setGithubEnabled] = useState(s.githubSyncEnabled)
  const [repo, setRepo] = useState(s.githubSyncRepo)
  const [pat, setPat] = useState('')
  const [clearPat, setClearPat] = useState(false)
  const gitReady = githubEnabled && Boolean(repo.trim()) && !clearPat && (Boolean(pat.trim()) || state.hasPat)
  const vaultChanged = vaultEnabled !== s.vaultEnabled || vaultPath.trim() !== s.vaultPath
  const githubChanged = githubEnabled !== s.githubSyncEnabled || repo.trim() !== s.githubSyncRepo || Boolean(pat.trim())
  const running = testing || syncingVault || syncingCloud || state.sync.running

  async function vaultAction(method: 'syncVault' | 'openVault') {
    setSyncingVault(true)
    try {
      if (vaultChanged) await call('configure', { vaultEnabled, vaultPath })
      await call(method)
    } catch { /* RPC wrapper shows the error */ }
    finally { setSyncingVault(false) }
  }

  async function cloudSync() {
    setSyncingCloud(true)
    try {
      if (githubChanged) await call('configure', { githubSyncEnabled: githubEnabled, githubSyncRepo: repo, pat: pat.trim() || undefined })
      setPat('')
      await call('sync')
    } catch { /* RPC wrapper shows the error */ }
    finally { setSyncingCloud(false) }
  }

  return <>
    <section className="grid gap-2.5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-[var(--tb-text)]">本地 Markdown Vault</span>
        <Badge tone={!vaultEnabled ? 'muted' : vaultChanged ? 'muted' : v.warning ? 'warning' : 'success'}>
          {vaultChanged ? '待应用' : !vaultEnabled ? '未启用' : v.warning ? '有解析警告' : '双向同步中'}
        </Badge>
      </div>
      <Checkbox name="vaultEnabled" checked={vaultEnabled} aria-disabled={syncingVault || undefined} onChange={e => { if (!syncingVault) setVaultEnabled(e.target.checked) }}>启用本地 Markdown 明文双向镜像</Checkbox>
      <Field label="Vault 目录路径（留空使用默认目录）">
        <Input name="vaultPath" value={vaultPath} placeholder={v.path} readOnly={syncingVault} onChange={e => setVaultPath(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!vaultEnabled || running} onClick={() => { void vaultAction('syncVault') }}>
          {syncingVault ? '处理中…' : vaultChanged ? '保存并同步 Vault' : '立即同步 Vault'}
        </Button>
        <Button disabled={!vaultEnabled || running} onClick={() => { void vaultAction('openVault') }}>{vaultChanged ? '保存并打开目录' : '打开明文目录'}</Button>
      </div>
      {v.lastSyncedAt !== null && <p className={muted + ' !text-[12px] tabular-nums'}>上次 Vault 同步 {localDateTime.format(v.lastSyncedAt)}</p>}
      {v.warning && <p role="status" className="m-0 text-[12px] text-[var(--tb-warning)] [overflow-wrap:anywhere]">{v.warning}</p>}
    </section>

    <section className="grid gap-2.5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3">
      <span className="text-[13px] font-semibold text-[var(--tb-text)]">GitHub 云端同步</span>
      <Checkbox name="githubSyncEnabled" checked={githubEnabled} aria-disabled={testing || syncingCloud || undefined} onChange={e => {
        if (!testing && !syncingCloud) { setGithubEnabled(e.target.checked); setVerified(false) }
      }}>启用 GitHub 同步</Checkbox>
      <Field label="私有仓库">
        <Input name="githubSyncRepo" value={repo} placeholder="owner/repo" readOnly={testing || syncingCloud} onChange={e => { setRepo(e.target.value); setVerified(false) }} />
      </Field>
      <Field label="GitHub 访问令牌">
        <Input name="pat" type="password" value={pat} placeholder={state.hasPat ? '已配置' : '输入访问令牌'} readOnly={testing || syncingCloud}
          onChange={e => { setPat(e.target.value); setVerified(false) }} />
      </Field>
      {state.hasPat && <Checkbox name="clearPat" checked={clearPat} aria-disabled={testing || syncingCloud || undefined} onChange={e => {
        if (!testing && !syncingCloud) { setClearPat(e.target.checked); setVerified(false) }
      }}>清除令牌并断开</Checkbox>}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!gitReady || running} onClick={() => {
          setVerified(false)
          setTesting(true)
          void call('testConnection', { repo: repo.trim(), pat: pat.trim() || undefined })
            .then(() => setVerified(true), () => {}).finally(() => setTesting(false))
        }}>{testing ? '测试中…' : '测试连接'}</Button>
        <Button disabled={!gitReady || running} onClick={() => { void cloudSync() }}>
          {syncingCloud || state.sync.running ? '同步中…' : githubChanged ? '保存并同步' : '立即同步'}
        </Button>
        {verified && <Badge tone="success">连接成功</Badge>}
      </div>
      {s.lastSyncAt !== null && <p className={muted + ' !text-[12px] tabular-nums'}>上次成功同步 {localDateTime.format(s.lastSyncAt)}</p>}
      {Object.values(state.sync.warnings).length > 0 && <div role="status" className="grid gap-1 text-[12px] text-[var(--tb-warning)]">
        {Object.entries(state.sync.warnings).map(([key, value]) => <p key={key} className="m-0 [overflow-wrap:anywhere]">{errorText(value)}</p>)}
      </div>}
    </section>

    <Checkbox name="showDone" defaultChecked={s.showDone}>显示已完成待办</Checkbox>
  </>
}

export function Edit({ editor, state, call, close, open }: { editor: Editor; state: Snapshot; call: Call; close: () => void; open?: Open }) {
  const actionsRef = useRef<EditorActions | null>(null)
  const { type, id, parent, template, bucket, stage } = editor
  const data = state.docs
  let title: string, leading: ReactNode, children: ReactNode, save: (form: FormData, initial: FormData) => Promise<unknown>
  let remove: (() => Promise<unknown>) | undefined
  let size: DialogSize | undefined
  switch (type) {
    case 'todo': {
      const item = data.todos.todos.find(value => value.id === id)
      const owningParent = item?.parentId ? data.todos.todos.find(value => live(value) && value.id === item.parentId) : undefined
      title = item ? (owningParent ? '编辑子任务' : '编辑待办') : '新建待办'
      const navigateTodo = (targetId: string) => {
        if (!open) return
        actionsRef.current?.saveAndThen(() => open({ type: 'todo', id: targetId }))
      }
      if (owningParent && open) {
        leading = <Button tone="quiet" className="-ml-1.5 !min-h-7 !gap-1 !px-2 !text-[13px] !font-medium"
          onClick={() => navigateTodo(owningParent.id)}><Icon name="back" />返回父任务</Button>
      }
      save = (form, initial) => saveTodoForm(id, form, initial, call)
      children = <><TodoFields {...{ item, state, call }} defaultBucket={bucket} onEditSubtask={navigateTodo} />{item && !item.done && <div className="flex flex-wrap gap-1">
        <Button tone="quiet" onClick={() => { void call('postpone', { ids: [item.id] }).then(close, () => {}) }}>顺延今日</Button>
        {item.reminder && item.reminder.repeat.kind !== 'none' && <Button tone="quiet"
          onClick={() => { void call('toggleTodo', { id: item.id, permanent: true }).then(close, () => {}) }}>永久结束重复</Button>}
      </div>}</>
      if (id) remove = () => call('deleteTodo', { id })
      break
    }
    case 'habit': {
      const item = data.todos.habits.find(value => value.id === id)
      title = item ? '编辑习惯' : '新建习惯'
      children = <HabitFields {...{ item, state }} />
      save = form => call('saveHabit', { id, name: formText(form, 'name'), frequencyKind: formText(form, 'frequencyKind'),
        weekdays: weekdays(form), weeklyTarget: formNumber(form, 'weeklyTarget') ?? item?.weeklyTarget ?? 3, reminderTime: formOptional(form, 'reminderTime'),
        planId: formOptional(form, 'planId'), strongAlert: formCheck(form, 'strongAlert'), archived: formCheck(form, 'archived') })
      break
    }
    case 'plan': {
      const item = data.todos.plans.find(value => value.id === id)
      const isSubplan = Boolean(item?.parentId ?? parent)
      title = item ? '编辑规划' : parent ? '新建子规划' : '新建规划'
      children = <PlanFields item={item} defaultStage={stage} isSubplan={isSubplan} today={state.today} />
      save = form => call('savePlan', { id, parentId: item?.parentId ?? parent ?? null, title: formText(form, 'title'), note: formText(form, 'note'),
        status: formText(form, 'status'), horizonType: formText(form, 'horizonType'), periodKey: formText(form, 'horizonType') === 'open' ? null : formOptional(form, 'periodKey'),
        stage: formOptional(form, 'stage') ?? 'now',
        ...(isSubplan ? {} : { weight: formOptional(form, 'weight') ?? 'primary' }),
        color: formOptional(form, 'color') ?? item?.color ?? 'pine',
        pinned: formCheck(form, 'pinned') })
      if (id) remove = () => call('deletePlan', { id })
      break
    }
    case 'thought': {
      const item = data.thoughts.thoughts.find(value => value.id === id)
      title = item ? '编辑思考主题' : '新建思考主题'
      size = 'lg'
      children = <><TextField name="title" label="主题标题" value={item?.title} required autoFocus />
        <TextField name="content" label="正文" value={item?.content} area rows={8} autoGrow maxHeight={420} />
        <Checkbox name="pinned" defaultChecked={item?.pinned}>星标</Checkbox></>
      save = form => call('saveThought', { id, title: formText(form, 'title'), content: formText(form, 'content'), pinned: formCheck(form, 'pinned') })
      if (id) remove = () => call('deleteThought', { id })
      break
    }
    case 'journal': {
      const item = data.journals.entries.find(value => value.id === id)
      const suggested = template === 'review' ? { title: '复盘', body: '计划与实际进展\n\n遇到的困难\n\n下一步怎么做\n' }
        : template === 'weekly' ? { title: '周报', body: '本周完成\n\n本周收获与问题\n\n下周重点\n' } : null
      title = item ? '编辑日记' : '新建日记'
      size = 'lg'
      children = <><TextField name="title" label="标题" value={item?.title ?? suggested?.title} autoFocus />
        <div className="grid min-w-0 grid-cols-3 gap-2">
          <FieldGroup label="日期">{labelId =>
            <DatePicker name="dateKey" today={state.today} defaultValue={item?.dateKey ?? state.today} required aria-labelledby={labelId} />
          }</FieldGroup>
          <Options name="mood" label="心情" value={item?.mood ?? ''} choices={{ '': '无', ...moodLabels }} />
          <Options name="energyLevel" label="精力 (1–5)" value={item?.energyLevel != null ? String(item.energyLevel) : ''} choices={{ '': '未设', '1': '1 很低', '2': '2 偏低', '3': '3 平稳', '4': '4 充沛', '5': '5 极佳' }} />
        </div>
        <TextField name="tomorrowOneThing" label="明天最重要的一件事" value={item?.tomorrowOneThing} placeholder="只写一件最值得推进的事…" />
        <TextField name="content" label="正文" value={item?.content ?? suggested?.body} area rows={7} autoGrow maxHeight={400} /></>
      save = form => call('saveJournal', { id, title: formText(form, 'title'), dateKey: formText(form, 'dateKey'), mood: formOptional(form, 'mood'),
        energyLevel: formNumber(form, 'energyLevel'), tomorrowOneThing: formText(form, 'tomorrowOneThing'), content: formText(form, 'content') })
      if (id) remove = () => call('deleteJournal', { id })
      break
    }
    case 'rule': {
      const item = data.rewards.rules.find(value => value.id === id)
      title = item ? '编辑积分规则' : '新建积分规则'
      children = <RuleFields {...{ item, state }} />
      save = form => call('saveRule', { id, name: formText(form, 'name'), triggerKind: formText(form, 'triggerKind'),
        points: formNumber(form, 'points'), dailyLimit: formNumber(form, 'dailyLimit'), enabled: formCheck(form, 'enabled'),
        todoScope: formOptional(form, 'todoScope') ?? item?.todoScope ?? 'any',
        planScope: formOptional(form, 'planScope') ?? item?.planScope ?? 'any',
        keyword: form.has('keyword') ? formText(form, 'keyword') : (item?.keyword ?? ''),
        categoryId: form.has('categoryId') ? formOptional(form, 'categoryId') : (item?.categoryId ?? null),
        habitId: form.has('habitId') ? formOptional(form, 'habitId') : (item?.habitId ?? null),
        planId: form.has('planId') ? formOptional(form, 'planId') : (item?.planId ?? null),
        usageMetric: formOptional(form, 'usageMetric') ?? item?.usageMetric ?? 'unlocks_under',
        maxUnlocks: formNumber(form, 'maxUnlocks') ?? item?.maxUnlocks ?? 25,
        maxScreenMinutes: formNumber(form, 'maxScreenMinutes') ?? item?.maxScreenMinutes ?? 120,
        tierGroup: form.has('tierGroupPresent') ? formCheck(form, 'tierGroup') : (item?.tierGroup ?? true) })
      if (id) remove = () => call('deleteRule', { id })
      break
    }
    case 'reward': {
      const item = data.rewards.rewards.find(value => value.id === id)
      title = item ? '编辑奖励' : '新建奖励'
      children = <><TextField name="name" label="奖励名称" value={item?.name} required autoFocus />
        <TextField name="cost" label="兑换积分" type="number" min={1} value={item?.cost ?? 30} required />
        <TextField name="note" label="备注" value={item?.note} area rows={3} autoGrow /><Checkbox name="enabled" defaultChecked={item?.enabled ?? true}>启用奖励</Checkbox></>
      save = form => call('saveReward', { id, name: formText(form, 'name'), cost: formNumber(form, 'cost'), note: formText(form, 'note'), enabled: formCheck(form, 'enabled') })
      if (id) remove = () => call('deleteReward', { id })
      break
    }
    case 'category': {
      const item = data.todos.categories.find(value => value.id === id)
      title = item ? '编辑分类' : '新建分类'
      children = <TextField name="name" label="分类名称" value={item?.name} required autoFocus />
      save = form => call('saveCategory', { id, name: formText(form, 'name') })
      break
    }
    case 'settings':
      title = '待办设置'
      children = <SettingsFields {...{ state, call }} />
      save = form => {
        const disconnect = formCheck(form, 'clearPat')
        return call('configure', { githubSyncEnabled: !disconnect && formCheck(form, 'githubSyncEnabled'),
          githubSyncRepo: formText(form, 'githubSyncRepo'), showDone: formCheck(form, 'showDone'),
          vaultEnabled: formCheck(form, 'vaultEnabled'), vaultPath: formText(form, 'vaultPath'),
          pat: disconnect ? null : formText(form, 'pat') || undefined })
      }
      break
  }
  return <EditorDialog {...{ title, leading, size, children, save, remove, close, actionsRef }} />
}

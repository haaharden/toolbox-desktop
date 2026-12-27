import { useState } from 'react'
import { Button, Checkbox, DatePicker, Select, TimePicker } from '@toolbox/ui'
import { dayKey, reminderDisplay } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { EditorDialog, FieldGroup, formCheck, formNumber, formOptional, formText,
  Options, recurrenceLabels, TextField, weekdayLabels } from './shared'
import type { Call, Editor } from './shared'

export function TodoFields({ state, task, date, autoFocus = false }: { state: Snapshot; task?: Todo; date?: string; autoFocus?: boolean }) {
  const reminder = task?.reminder
  const [time, setTime] = useState(reminder?.time ?? '')
  const [repeatKind, setRepeatKind] = useState<string>(reminder?.repeat.kind ?? 'none')
  const [repeatWeekdays, setRepeatWeekdays] = useState<number[]>(
    reminder?.repeat.weekdays?.length ? reminder.repeat.weekdays : [1, 2, 3, 4, 5],
  )
  const reminderTime = reminder && reminderDisplay(reminder)
  const target = task ? (task.planScope === 'day' ? task.planTarget : reminderTime != null ? dayKey(reminderTime) : null)
    : date ?? state.today
  const plans = state.docs.todos.plans.filter(live)
  const options = [{ value: '', label: '不关联规划' }, ...plans.map(row => ({ value: row.id, label: row.title }))]
  if (task?.planId && !plans.some(row => row.id === task.planId)) options.push({ value: task.planId, label: '原规划已删除' })
  const categories = state.docs.todos.categories.filter(live)
  const categoryOptions = [{ value: '', label: '收集箱' }, ...categories.map(row => ({ value: row.id, label: row.name }))]
  if (task?.categoryId && !categories.some(row => row.id === task.categoryId)) categoryOptions.push({ value: task.categoryId, label: '原分类已删除' })
  return <>
    <TextField label="标题" name="text" value={task?.text} area rows={2} autoGrow required autoFocus={autoFocus} />
    <div className="grid min-w-0 gap-3 min-[410px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <FieldGroup label="排期">{id => <DatePicker aria-labelledby={id} name="planTarget" defaultValue={target ?? ''} today={state.today} clearable placeholder="选择排期" />}</FieldGroup>
      <FieldGroup label="提醒时间">{id => <TimePicker aria-labelledby={id} name="reminderTime" value={time} onChange={setTime} clearable placeholder="未设置" />}</FieldGroup>
    </div>
    {time && <Checkbox name="strongAlert" defaultChecked={task?.strongAlert ?? false}
      title="手机按闹钟提醒，电脑保持通知。" aria-description="手机按闹钟提醒，电脑保持通知。">
      <span title="手机按闹钟提醒，电脑保持通知。">手机闹钟级强提醒</span>
    </Checkbox>}
    {time && <FieldGroup label="重复提醒">{id => <Select aria-labelledby={id} name="repeat" value={repeatKind}
      options={Object.entries(recurrenceLabels).map(([value, label]) => ({ value, label }))}
      onChange={e => setRepeatKind(e.currentTarget.value)} />}</FieldGroup>}
    {time && repeatKind !== 'none' && <TextField label="重复间隔（默认 1）" name="repeatInterval" type="number" min={1} value={reminder?.repeat.interval ?? 1} />}
    {time && repeatKind === 'weekly' && <div className="grid gap-1.5">
      <span className="text-[12.5px] font-medium text-[var(--tb-muted)]">每周重复日</span>
      <input type="hidden" name="repeatWeekdaysCsv" value={repeatWeekdays.join(',')} />
      <div className="flex flex-wrap gap-1.5">
        {[1, 2, 3, 4, 5, 6, 0].map(day => {
          const on = repeatWeekdays.includes(day)
          return <button key={day} type="button" aria-pressed={on}
            onClick={() => setRepeatWeekdays(prev => prev.includes(day) ? (prev.length > 1 ? prev.filter(x => x !== day) : prev) : [...prev, day])}
            className={'cursor-pointer rounded-full border border-solid px-2.5 py-1 font-[inherit] text-[12px] ' +
              (on ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
            周{weekdayLabels[day]}
          </button>
        })}
      </div>
    </div>}
    {categories.length > 0 || task?.categoryId ? <FieldGroup label="分类">{id => <Select aria-labelledby={id} name="categoryId" options={categoryOptions} defaultValue={task?.categoryId ?? ''} />}</FieldGroup> : null}
    <FieldGroup label="关联规划">{id => <Select aria-labelledby={id} name="planId" options={options} defaultValue={task?.planId ?? ''} />}</FieldGroup>
    <div className="flex flex-wrap items-center gap-4">
      <input type="hidden" name="pinnedPresent" value="1" />
      <Checkbox name="pinned" defaultChecked={task?.pinned ?? false}>置顶</Checkbox>
    </div>
  </>
}

export function taskForm(form: FormData, today: string, initial?: Todo) {
  const target = formOptional(form, 'planTarget'), time = formOptional(form, 'reminderTime')
  const repeat = formText(form, 'repeat') || 'none'
  const rawInterval = formNumber(form, 'repeatInterval')
  const interval = repeat === 'none' ? 1 : Math.max(1, rawInterval ?? initial?.reminder?.repeat.interval ?? 1)
  const weekdays = repeat === 'weekly'
    ? (form.has('repeatWeekdaysCsv')
      ? formText(form, 'repeatWeekdaysCsv').split(',').map(v => Number.parseInt(v.trim(), 10)).filter(v => Number.isInteger(v) && v >= 0 && v <= 6)
      : (initial?.reminder?.repeat.weekdays ?? []))
    : []
  const update: Record<string, unknown> = {}
  const text = formText(form, 'text').trim()
  const planId = formOptional(form, 'planId')
  const categoryId = form.has('categoryId') ? formOptional(form, 'categoryId') : initial?.categoryId ?? null
  const pinned = form.has('pinnedPresent') ? formCheck(form, 'pinned') : (initial?.pinned ?? false)
  if (!initial || initial.text !== text) update.text = text
  if (!initial || initial.planId !== planId) update.planId = planId
  if (!initial || initial.categoryId !== categoryId) update.categoryId = categoryId
  if (!initial || initial.pinned !== pinned) update.pinned = pinned
  const reminder = initial?.reminder
  const reminderAt = reminder && reminderDisplay(reminder)
  const initialTarget = initial?.planScope === 'day' ? initial.planTarget : reminderAt != null ? dayKey(reminderAt) : null
  if (!initial || initialTarget !== target) Object.assign(update, { planScope: target ? 'day' : 'backlog', planTarget: target })
  const prevWeekdays = reminder?.repeat.weekdays ?? []
  const repeatChanged = repeat !== (reminder?.repeat.kind ?? 'none')
    || (repeat !== 'none' && interval !== (reminder?.repeat.interval ?? 1))
    || (repeat === 'weekly' && weekdays.join(',') !== prevWeekdays.join(','))
  if (time && (!reminder || target !== initialTarget || time !== reminder.time || repeatChanged)) {
    const date = target === initialTarget && reminder ? reminder.date : target ?? today
    update.reminder = {
      date,
      time,
      timeZone: reminder?.timeZone,
      repeat: { ...reminder?.repeat, kind: repeat, interval, weekdays },
    }
  } else if (!time && reminder) update.reminder = null
  const strongAlert = !!time && formCheck(form, 'strongAlert')
  if (strongAlert !== (initial?.strongAlert ?? false)) update.strongAlert = strongAlert
  if (repeat !== 'none' && !time) throw new Error('重复提醒需要时间')
  return update
}

const HABIT_DIALOG_QUICK_TIMES = ['07:30', '08:30', '09:00', '12:30', '18:00', '20:00', '21:30'] as const
const HABIT_FREQ_OPTIONS: { value: Habit['frequencyKind']; label: string }[] = [
  { value: 'daily', label: '每日习惯' },
  { value: 'weekdays', label: '每周规划（指定星期）' },
  { value: 'weeklyCount', label: '每周次数' },
  { value: 'monthly', label: '每月规划（指定日期）' },
]
const MONTH_DAY_CHOICES = [1, 5, 10, 15, 20, 25, -1] as const

function HabitFields({ item, defaultFreq }: { item?: Habit; defaultFreq?: Habit['frequencyKind'] }) {
  const [freq, setFreq] = useState<Habit['frequencyKind']>(item?.frequencyKind ?? defaultFreq ?? 'daily')
  const [weekdays, setWeekdays] = useState<number[]>(item?.weekdays.length ? item.weekdays : [1, 2, 3, 4, 5])
  const [monthDays, setMonthDays] = useState<number[]>(item?.monthDays.length ? item.monthDays : [1])
  const [reminderTime, setReminderTime] = useState(item?.reminderTime ?? '')
  return <>
    <TextField label="名称" name="name" value={item?.name} required autoFocus />
    <FieldGroup label="周期类型">{labelId => <Select aria-labelledby={labelId} name="frequencyKind"
      options={HABIT_FREQ_OPTIONS} value={freq} onChange={e => setFreq(e.target.value as Habit['frequencyKind'])} />}</FieldGroup>

    {freq === 'weekdays' && <div className="grid gap-1.5">
      <span className="text-[12.5px] font-medium text-[var(--tb-muted)]">每周重复日</span>
      <input type="hidden" name="weekdaysCsv" value={weekdays.join(',')} />
      <div className="flex flex-wrap gap-1.5">
        {[1, 2, 3, 4, 5, 6, 0].map(day => {
          const on = weekdays.includes(day)
          return <button key={day} type="button" aria-pressed={on}
            onClick={() => setWeekdays(prev => prev.includes(day) ? (prev.length > 1 ? prev.filter(x => x !== day) : prev) : [...prev, day])}
            className={'cursor-pointer rounded-full border border-solid px-2.5 py-1 font-[inherit] text-[12px] ' +
              (on ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
            周{weekdayLabels[day]}
          </button>
        })}
      </div>
    </div>}

    {freq === 'weeklyCount' && <TextField label="每周目标次数 (1-7)" name="weeklyTarget" type="number" min={1} value={item?.weeklyTarget ?? 3} />}

    {freq === 'monthly' && <div className="grid gap-1.5">
      <span className="text-[12.5px] font-medium text-[var(--tb-muted)]">每月重复日</span>
      <input type="hidden" name="monthDaysCsv" value={monthDays.join(',')} />
      <div className="flex flex-wrap gap-1.5">
        {MONTH_DAY_CHOICES.map(day => {
          const on = monthDays.includes(day)
          return <button key={day} type="button" aria-pressed={on}
            onClick={() => setMonthDays(prev => prev.includes(day) ? (prev.length > 1 ? prev.filter(x => x !== day) : prev) : [...prev, day])}
            className={'cursor-pointer rounded-full border border-solid px-2.5 py-1 font-[inherit] text-[12px] ' +
              (on ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]')}>
            {day === -1 ? '每月末' : `${day}日`}
          </button>
        })}
      </div>
    </div>}

    <FieldGroup label="提醒时间">{labelId => <div className="flex min-w-0 items-center gap-2">
      <TimePicker aria-labelledby={labelId} name="reminderTime" value={reminderTime} onChange={setReminderTime}
        clearable quickTimes={HABIT_DIALOG_QUICK_TIMES} suggestedTime="20:00" placeholder="未设置" className="min-w-0 flex-1" />
      {!reminderTime && <Button tone="neutral" className="!min-h-[38px] !shrink-0 !px-2.5 !text-[12px]"
        onClick={() => setReminderTime('20:00')}>默认 20:00</Button>}
    </div>}</FieldGroup>
    {reminderTime && <Checkbox name="strongAlert" defaultChecked={item?.strongAlert ?? false}>手机闹钟级强提醒</Checkbox>}
    {item && <Checkbox name="archived" defaultChecked={item.archived}>归档</Checkbox>}
  </>
}


export function Edit({ editor, state, call, close }: { editor: Editor; state: Snapshot; call: Call; close: () => void; toast: (text: string) => void }) {
  const { type, id, parent, date } = editor
  const row = <T extends { id: string; deletedAt: number | null }>(items: T[]) => items.find(item => live(item) && item.id === id)
  const dialog = (title: string, fields: React.ReactNode, save: (form: FormData) => Promise<unknown>, remove?: () => Promise<unknown>) =>
    <EditorDialog {...{ title, close, save, remove }}>{fields}</EditorDialog>
  const send = (method: string, patch: Record<string, unknown>) => call(method, { ...(id ? { id } : {}), ...patch })
  if (type === 'todo') {
    const item = row(state.docs.todos.todos)
    return dialog(item ? '编辑待办' : '新建待办', <TodoFields {...{ state, date }} task={item} autoFocus />,
      async form => send('saveTodo', { ...taskForm(form, state.today, item), ...(parent ? { parentId: parent } : {}) }))
  }
  if (type === 'plan') {
    const item = row(state.docs.todos.plans)
    const stage = date === 'later' || date === 'next' ? 'later' : 'now'
    return dialog(item ? '编辑规划' : '新建规划', <>
      <TextField label="标题" name="title" value={item?.title} required autoFocus />
      <TextField label="目标" name="note" value={item?.note} rows={3} area autoGrow placeholder="想达成什么？" />
      {!item && <Options label="状态" name="stage" value={stage} choices={{ now: '在做', later: '以后' }} />}
    </>, form => send('savePlan', {
      title: formText(form, 'title'), note: formText(form, 'note'),
      ...(!item && { stage: formText(form, 'stage'), weight: 'secondary', planGroup: state.settings.tasksFolded ? 'company' : 'personal' }),
    }))
  }
  if (type === 'habit') {
    const item = row(state.docs.todos.habits)
    const defaultFreq = (editor.date === 'weekdays' || editor.date === 'monthly' || editor.date === 'weeklyCount' ? editor.date : 'daily') as Habit['frequencyKind']
    return dialog(item ? '编辑周期计划' : '新建周期计划', <HabitFields item={item} defaultFreq={defaultFreq} />,
      form => {
        const frequencyKind = (formText(form, 'frequencyKind') || 'daily') as Habit['frequencyKind']
        const parseNums = (key: string) => formText(form, key).split(',').map(v => Number.parseInt(v.trim(), 10)).filter(Number.isSafeInteger)
        const reminderTime = formOptional(form, 'reminderTime')
        return send('saveHabit', {
          name: formText(form, 'name'),
          frequencyKind,
          weekdays: frequencyKind === 'weekdays' ? parseNums('weekdaysCsv') : [],
          monthDays: frequencyKind === 'monthly' ? parseNums('monthDaysCsv') : [],
          weeklyTarget: formNumber(form, 'weeklyTarget') ?? 3,
          reminderTime,
          strongAlert: Boolean(reminderTime) && formCheck(form, 'strongAlert'),
          archived: formCheck(form, 'archived'),
        })
      })
  }
  if (type === 'topic') {
    const item = row(state.docs.journals.reflectionTopics)
    return dialog(item ? '编辑反思主题' : '新建反思主题', <>
      <TextField label="主题名称" name="name" value={item?.name} required autoFocus />
      <TextField label="子主题（每行一个，自动拆分为独立输入框）" name="prompt" value={item?.prompt} area rows={4} autoGrow placeholder={'例如：\n饮食\n运动\n久坐'} />
      {item && <Checkbox name="archived" defaultChecked={item.archived}>归档主题</Checkbox>}
    </>, form => send('saveReflectionTopic', { name: formText(form, 'name'), prompt: formText(form, 'prompt'),
      points: item?.points ?? 0, archived: formCheck(form, 'archived') }), item ? () => send('deleteReflectionTopic', {}) : undefined)
  }
  if (type === 'thought') {
    const item = row(state.docs.thoughts.thoughts)
    return dialog(item ? '编辑思考' : '新建思考', <>
      <TextField label="标题" name="title" value={item?.title} required autoFocus />
      {!item && <TextField label="第一条想法（可选）" name="firstIdea" area rows={3} autoGrow />}
      <Checkbox name="pinned" defaultChecked={item?.pinned}>置顶</Checkbox>
    </>, form => send('saveThought', { title: formText(form, 'title'), pinned: formCheck(form, 'pinned'),
      ...(item ? {} : { firstIdea: formText(form, 'firstIdea') }) }), item ? () => send('deleteThought', {}) : undefined)
  }
  return null
}

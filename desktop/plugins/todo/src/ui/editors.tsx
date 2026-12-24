import { useState } from 'react'
import { Button, Checkbox, DatePicker, Input, Select, TimePicker } from '@toolbox/ui'
import { dayKey, defaultTodoReminder, reminderDisplay } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { PlanParentPicker } from './PlanParentPicker'
import { futureRootGroup } from './planColumns'
import { personalPlans, type PlanGroup } from '../contracts/visibility'
import { EditorDialog, Field, FieldGroup, formCheck, formNumber, formOptional, formText, errorText,
  Options, pointFeedback, recurrenceLabels, signedNumber, TextField, weekdayLabels } from './shared'
import type { Call, Editor } from './shared'

export function TodoFields({ state, task, date, autoFocus = false }: { state: Snapshot; task?: Todo; date?: string; autoFocus?: boolean }) {
  const [newReminder] = useState(() => task ? null : defaultTodoReminder())
  const reminder = task?.reminder
  const [time, setTime] = useState(reminder?.time ?? newReminder?.time ?? '')
  const [repeatKind, setRepeatKind] = useState<string>(reminder?.repeat.kind ?? 'none')
  const [repeatWeekdays, setRepeatWeekdays] = useState<number[]>(
    reminder?.repeat.weekdays?.length ? reminder.repeat.weekdays : [1, 2, 3, 4, 5],
  )
  const reminderTime = reminder && reminderDisplay(reminder)
  const target = task ? (task.planScope === 'day' ? task.planTarget : reminderTime != null ? dayKey(reminderTime) : null)
    : date && date !== state.today ? date : newReminder?.date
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
    <FieldGroup label="重复提醒">{id => <Select aria-labelledby={id} name="repeat" value={repeatKind}
      options={Object.entries(recurrenceLabels).map(([value, label]) => ({ value, label }))}
      onChange={e => setRepeatKind(e.currentTarget.value)} />}</FieldGroup>
    {repeatKind !== 'none' && <TextField label="重复间隔（默认 1）" name="repeatInterval" type="number" min={1} value={reminder?.repeat.interval ?? 1} />}
    {repeatKind === 'weekly' && <div className="grid gap-1.5">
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
      <div className="min-w-[140px] flex-1"><TextField label="完成加分 (默认 0)" name="rewardPoints" type="number" value={task?.rewardPoints ?? 0} /></div>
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
  const rewardPoints = formNumber(form, 'rewardPoints') ?? 0
  if (!initial || initial.text !== text) update.text = text
  if (!initial || initial.planId !== planId) update.planId = planId
  if (!initial || initial.categoryId !== categoryId) update.categoryId = categoryId
  if (!initial || initial.pinned !== pinned) update.pinned = pinned
  if (!initial || initial.rewardPoints !== rewardPoints) update.rewardPoints = rewardPoints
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

    <FieldGroup label="提醒时间">{labelId => <div className="flex min-w-0 items-center gap-2" title="提醒不加分，完成后计分。">
      <TimePicker aria-labelledby={labelId} name="reminderTime" value={reminderTime} onChange={setReminderTime}
        clearable quickTimes={HABIT_DIALOG_QUICK_TIMES} suggestedTime="20:00" placeholder="未设置" className="min-w-0 flex-1" />
      {!reminderTime && <Button tone="neutral" className="!min-h-[38px] !shrink-0 !px-2.5 !text-[12px]"
        onClick={() => setReminderTime('20:00')}>默认 20:00</Button>}
    </div>}</FieldGroup>
    {reminderTime && <Checkbox name="strongAlert" defaultChecked={item?.strongAlert ?? false}>手机闹钟级强提醒</Checkbox>}
    <TextField label="完成加分 (默认 0)" name="rewardPoints" value={item?.rewardPoints ?? 0} type="number" title="提醒不加分，完成后计分。" />
    {item && <Checkbox name="archived" defaultChecked={item.archived}>归档</Checkbox>}
  </>
}

function AdjustPointsDialog({ call, close, toast }: { call: Call; close: () => void; toast: (text: string) => void }) {
  const [amount, setAmount] = useState('+5')
  return <EditorDialog title="自定义加分" size="sm" submitLabel="记分" close={close} save={async form => {
    const points = Number(amount)
    if (!Number.isSafeInteger(points) || points === 0) throw new Error('请输入非零整数分值')
    const title = formText(form, 'title').trim() || (points < 0 ? '自定义扣分' : '自定义加分')
    await call('adjustPoints', { points, title })
    toast(pointFeedback(title, points))
  }}>
    <div className="grid gap-2">
      <Field label="分值"><Input autoFocus data-autofocus name="points" value={amount} onChange={e => setAmount(e.target.value)}
        onFocus={e => e.target.select()} required pattern="(\+|-)?[0-9]+" title="输入正整数或负整数" className="tabular-nums" /></Field>
      <div role="group" aria-label="快捷分值" className="flex flex-wrap gap-1.5">
        {[5, 10, -5].map(value => <Button key={value} aria-pressed={Number(amount) === value} onClick={() => setAmount(signedNumber(value))}
          className="!min-h-7 !rounded-full !px-2.5 !py-0 text-[12px] tabular-nums aria-pressed:!border-[var(--tb-warm-border)] aria-pressed:!bg-[var(--tb-warm-surface)] aria-pressed:!text-[var(--tb-warm)]">{signedNumber(value)}</Button>)}
      </div>
    </div>
    <TextField label="事由（可选）" name="title" placeholder="这次为什么记分？" />
  </EditorDialog>
}

function PlanPlacementFields({ state, itemId, parent, stage, theme }: {
  state: Snapshot; itemId?: string; parent: string; stage: string; theme: boolean
}) {
  const plans = state.docs.todos.plans
  const personal = personalPlans(plans)
  const [group, setGroup] = useState<PlanGroup>(state.settings.lifeOnly || personal.has(itemId ?? parent) ? 'personal' : 'company')
  const [parentId, setParentId] = useState(parent)
  const [period, setPeriod] = useState(stage === 'next' ? 'later' : stage)
  const allParents = period === 'later' && !itemId
  const chooseParent = (id: string) => {
    setParentId(id)
    if (allParents && id) setGroup(personal.has(id) ? 'personal' : 'company')
  }
  return <>
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      {!theme && <div className="min-w-0 flex-1"><FieldGroup label="所属时期">{labelId => <Select aria-labelledby={labelId} name="stage" value={period}
        options={[{ value: 'now', label: '当前' }, { value: 'later', label: '未来' }, { value: '', label: '未挂树（草稿池）' }]}
        onChange={e => setPeriod(e.target.value)} />}</FieldGroup></div>}
      {period !== 'later' && !state.settings.tasksFolded && !state.settings.lifeOnly ? <div className="min-w-0 flex-1"><FieldGroup label="规划分组">{labelId => <Select aria-labelledby={labelId} name="planGroup" value={group}
        options={[{ value: 'company', label: '公司' }, { value: 'personal', label: '个人' }]}
        onChange={e => { setGroup(e.target.value as PlanGroup); setParentId('') }} />}</FieldGroup></div>
        : <input type="hidden" name="planGroup" value={allParents && !parentId ? futureRootGroup(state.settings) : group} />}
    </div>
    {(!theme || parent) && <PlanParentPicker key={group} plans={plans} theme={theme} group={allParents ? 'all' : group}
      stage={period === 'later' ? 'later' : 'now'} excludeId={itemId} value={parentId} onChange={chooseParent} />}
  </>
}

export function Edit({ editor, state, call, close, toast }: { editor: Editor; state: Snapshot; call: Call; close: () => void; toast: (text: string) => void }) {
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
    const isSubThemeCreate = !item && Boolean(parent) && date === 'subtheme'
    const isRootThemeCreate = !item && !parent && date === 'theme'
    const defaultStage = item ? (item.stage ?? '') : (date === 'now' || date === 'next' || date === 'later' ? date : 'now')
    const defaultParent = item?.parentId ?? parent ?? ''
    const titleLabel = item ? '编辑规划' : isRootThemeCreate ? '新建主题' : isSubThemeCreate ? '新建子主题' : '添加规划'
    return dialog(titleLabel, <>
      <TextField label="标题" name="title" value={item?.title} required autoFocus />
      <PlanPlacementFields state={state} itemId={item?.id} parent={defaultParent} stage={defaultStage} theme={isRootThemeCreate || isSubThemeCreate} />
      {(isRootThemeCreate || isSubThemeCreate) && <FieldGroup label="标记颜色">{labelId => <Select aria-labelledby={labelId} name="color" defaultValue="pine"
        options={[
          { value: 'terracotta', label: '陶土红' },
          { value: 'amber', label: '琥珀黄' },
          { value: 'indigo', label: '靛蓝' },
          { value: 'pine', label: '松青' },
          { value: 'slate', label: '石板灰' },
          { value: 'rose', label: '玫瑰' },
        ]} />}</FieldGroup>}
      <TextField label="备注" name="note" value={item?.note} rows={3} area autoGrow />
      {!isRootThemeCreate && !isSubThemeCreate && <TextField label="完成加分 (默认 0)" name="rewardPoints" value={item?.rewardPoints ?? 0} type="number" />}
    </>, form => {
      const stageRaw = formText(form, 'stage')
      const colorRaw = formText(form, 'color')
      const chosenParent = formOptional(form, 'parentId') ?? null
      return send('savePlan', {
        title: formText(form, 'title'),
        note: formText(form, 'note'),
        parentId: isRootThemeCreate ? null : chosenParent,
        planGroup: formText(form, 'planGroup'),
        ...(isSubThemeCreate || isRootThemeCreate ? { themeStage: 'now', stage: null } : {}),
        ...(!isRootThemeCreate && !isSubThemeCreate ? { stage: stageRaw === 'later' && item?.stage === 'next' ? 'next' : stageRaw || null, weight: item?.weight ?? 'secondary' } : {}),
        ...((isRootThemeCreate || isSubThemeCreate) && colorRaw ? { color: colorRaw } : {}),
        rewardPoints: isRootThemeCreate || isSubThemeCreate ? 0 : (formNumber(form, 'rewardPoints') ?? 0),
      })
    })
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
          rewardPoints: formNumber(form, 'rewardPoints') ?? 0,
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
    return dialog(item ? '编辑思考主题' : '新建思考主题', <>
      <TextField label="标题" name="title" value={item?.title} required autoFocus />
      {!item && <TextField label="第一条想法（可选）" name="firstIdea" area rows={3} autoGrow />}
      <Checkbox name="pinned" defaultChecked={item?.pinned}>置顶</Checkbox>
    </>, form => send('saveThought', { title: formText(form, 'title'), pinned: formCheck(form, 'pinned'),
      ...(item ? {} : { firstIdea: formText(form, 'firstIdea') }) }), item ? () => send('deleteThought', {}) : undefined)
  }
  if (type === 'adjustPoints') return <AdjustPointsDialog {...{ call, close, toast }} />
  if (type === 'rule') {
    const item = row(state.docs.rewards.rules)
    const isPhoneUsage = item?.triggerKind === 'phone_usage'
    const ruleIcons = [
      { value: 'bolt', label: '启动' },
      { value: 'study', label: '学习' },
      { value: 'fitness', label: '运动' },
      { value: 'phone', label: '手机' },
      { value: 'timer', label: '时长' },
      { value: 'alert', label: '提醒' },
      { value: 'star', label: '特别' },
    ]
    if (item?.iconKey && !ruleIcons.some(option => option.value === item.iconKey)) {
      ruleIcons.push({ value: item.iconKey, label: item.iconKey })
    }
    return dialog(item ? (isPhoneUsage ? '编辑手机使用规则' : '编辑手动记分项') : '新增扣分/加分项', <>
      <TextField label="名称" name="name" value={item?.name} required autoFocus />
      <TextField label="积分（负数扣分，正数加分）" name="points" value={item?.points} type="number" placeholder="-5" required />
      <FieldGroup label="图标">{id => <Select aria-labelledby={id} name="iconKey" options={ruleIcons} defaultValue={item?.iconKey ?? 'bolt'} />}</FieldGroup>
      {isPhoneUsage && <>
        <FieldGroup label="统计指标">{id => <Select aria-labelledby={id} name="usageMetric" defaultValue={item?.usageMetric ?? 'unlocks_under'} options={[
          { value: 'unlocks_under', label: '全天解锁次数上限' },
          { value: 'screen_minutes_under', label: '全天屏幕时长上限（分钟）' },
        ]} />}</FieldGroup>
        <TextField label="解锁次数上限（解锁规则）" name="maxUnlocks" value={item?.maxUnlocks ?? ''} type="number" min={1} />
        <TextField label="屏幕分钟上限（时长规则）" name="maxScreenMinutes" value={item?.maxScreenMinutes ?? ''} type="number" min={1} />
      </>}
      <Checkbox name="enabled" defaultChecked={item?.enabled ?? true}>启用规则</Checkbox>
    </>, form => {
      const iconKey = formText(form, 'iconKey') || 'bolt'
      const enabled = formCheck(form, 'enabled')
      if (isPhoneUsage) {
        const usageMetric = formText(form, 'usageMetric') || 'unlocks_under'
        return send('saveRule', {
          name: formText(form, 'name'),
          points: formNumber(form, 'points'),
          triggerKind: 'phone_usage',
          iconKey,
          enabled,
          usageMetric,
          maxUnlocks: usageMetric === 'unlocks_under' ? (formNumber(form, 'maxUnlocks') ?? item?.maxUnlocks ?? 40) : null,
          maxScreenMinutes: usageMetric === 'screen_minutes_under' ? (formNumber(form, 'maxScreenMinutes') ?? item?.maxScreenMinutes ?? 210) : null,
        })
      }
      return send('saveRule', {
        name: formText(form, 'name'),
        points: formNumber(form, 'points'),
        triggerKind: 'manual_action',
        iconKey,
        enabled,
      })
    },
    item ? () => send('deleteRule', {}) : undefined)
  }
  if (type === 'reward') {
    const item = row(state.docs.rewards.rewards)
    const iconOptions = [
      { value: 'gift', label: '礼物' },
      { value: 'video', label: '视频' },
      { value: 'coffee', label: '饮品' },
      { value: 'food', label: '美食' },
      { value: 'game', label: '游戏' },
      { value: 'star', label: '特别' },
      { value: 'movie', label: '电影' },
      { value: 'sparkles', label: '兴趣' },
      { value: 'book', label: '学习' },
    ]
    if (item?.iconKey && !iconOptions.some(option => option.value === item.iconKey)) {
      iconOptions.push({ value: item.iconKey, label: item.iconKey })
    }
    return dialog(item ? '编辑奖励' : '新建奖励', <>
      <TextField label="奖励名称" name="name" value={item?.name} required autoFocus />
      <TextField label="所需积分" name="cost" value={item?.cost} type="number" min={1} required />
      <TextField label="备注" name="note" value={item?.note} area rows={2} autoGrow />
      <TextField label="奖励内容（可选）" name="content" value={item?.content} area rows={2} autoGrow />
      <FieldGroup label="图标">{id => <Select aria-labelledby={id} name="iconKey" options={iconOptions} defaultValue={item?.iconKey ?? 'gift'} />}</FieldGroup>
      <Checkbox name="globalUnlock" defaultChecked={item?.globalUnlock}>兑换后全局解除防沉迷</Checkbox>
      <TextField label="解除时长（分钟）" name="durationMinutes" value={item?.durationMinutes ?? 0} type="number" min={0} />
    </>, form => send('saveReward', { name: formText(form, 'name'), cost: formNumber(form, 'cost'), note: formText(form, 'note'),
      content: formText(form, 'content'), iconKey: formText(form, 'iconKey') || 'gift',
      globalUnlock: formCheck(form, 'globalUnlock'), durationMinutes: formNumber(form, 'durationMinutes') ?? 0 }),
    item ? () => send('deleteReward', {}) : undefined)
  }
  return dialog('专注积分', <>
    <TextField label="每分钟积分" name="pointsPerMinute" value={state.settings.focusTracker.pointsPerMinute} type="number" min={0} required autoFocus title="按整分钟于次日结算（本地午夜切日）。" />
  </>, form => call('standaloneFocus', { action: 'setRate', pointsPerMinute: formNumber(form, 'pointsPerMinute') }))
}

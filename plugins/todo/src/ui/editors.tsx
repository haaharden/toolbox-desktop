import { useState } from 'react'
import { Badge, Button, Checkbox, DatePicker, Input, Select, TimePicker } from '@toolbox/ui'
import { dayKey, defaultTodoReminder, reminderDisplay } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { EditorDialog, Field, FieldGroup, formCheck, formNumber, formOptional, formText, errorText,
  localDateTime, muted, Options, pointFeedback, recurrenceLabels, signedNumber, TextField, weekdayLabels } from './shared'
import type { Call, Editor } from './shared'

export function TodoFields({ state, task, date, autoFocus = false }: { state: Snapshot; task?: Todo; date?: string; autoFocus?: boolean }) {
  const [newReminder] = useState(() => task ? null : defaultTodoReminder())
  const reminder = task?.reminder
  const [time, setTime] = useState(reminder?.time ?? newReminder?.time ?? '')
  const reminderTime = reminder && reminderDisplay(reminder)
  const target = task ? (task.planScope === 'day' ? task.planTarget : reminderTime != null ? dayKey(reminderTime) : null)
    : date && date !== state.today ? date : newReminder?.date
  const plans = state.docs.todos.plans.filter(live)
  const options = [{ value: '', label: '不关联规划' }, ...plans.map(row => ({ value: row.id, label: row.title }))]
  if (task?.planId && !plans.some(row => row.id === task.planId)) options.push({ value: task.planId, label: '原规划已删除' })
  return <>
    <TextField label="标题" name="text" value={task?.text} area rows={2} autoGrow required autoFocus={autoFocus} />
    <div className="grid min-w-0 gap-3 min-[410px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <FieldGroup label="排期">{id => <DatePicker aria-labelledby={id} name="planTarget" defaultValue={target ?? ''} today={state.today} clearable placeholder="选择排期" />}</FieldGroup>
      <FieldGroup label="提醒时间">{id => <TimePicker aria-labelledby={id} name="reminderTime" value={time} onChange={setTime} clearable placeholder="未设置" />}</FieldGroup>
    </div>
    {time && <div className="grid gap-1">
      <Checkbox name="strongAlert" defaultChecked={task?.strongAlert ?? false}>手机闹钟级强提醒</Checkbox>
      <p className={muted + ' !text-[12px]'}>同步到手机后按闹钟方式提醒，电脑仍显示桌面通知。</p>
    </div>}
    <Options label="重复提醒" name="repeat" value={reminder?.repeat.kind ?? 'none'} choices={recurrenceLabels} />
    <FieldGroup label="关联规划">{id => <Select aria-labelledby={id} name="planId" options={options} defaultValue={task?.planId ?? ''} />}</FieldGroup>
    <TextField label="完成加分 (默认 0)" name="rewardPoints" type="number" value={task?.rewardPoints ?? 0} />
  </>
}

export function taskForm(form: FormData, today: string, initial?: Todo) {
  const target = formOptional(form, 'planTarget'), time = formOptional(form, 'reminderTime')
  const repeat = formText(form, 'repeat') || 'none'
  const update: Record<string, unknown> = {}
  const text = formText(form, 'text').trim()
  const planId = formOptional(form, 'planId')
  const rewardPoints = formNumber(form, 'rewardPoints') ?? 0
  if (!initial || initial.text !== text) update.text = text
  if (!initial || initial.planId !== planId) update.planId = planId
  if (!initial || initial.rewardPoints !== rewardPoints) update.rewardPoints = rewardPoints
  const reminder = initial?.reminder
  const reminderAt = reminder && reminderDisplay(reminder)
  const initialTarget = initial?.planScope === 'day' ? initial.planTarget : reminderAt != null ? dayKey(reminderAt) : null
  if (!initial || initialTarget !== target) Object.assign(update, { planScope: target ? 'day' : 'backlog', planTarget: target })
  if (time && (!reminder || target !== initialTarget || time !== reminder.time || repeat !== reminder.repeat.kind)) {
    const date = target === initialTarget && reminder ? reminder.date : target ?? today
    // A saved reminder keeps its zone and advanced recurrence settings.
    update.reminder = { date, time, timeZone: reminder?.timeZone, repeat: { ...reminder?.repeat, kind: repeat } }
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
  const [weekdays, setWeekdays] = useState<number[]>(item?.weekdays.length ? item.weekdays : [0])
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
      <span className="text-[12.5px] font-medium text-[var(--tb-muted)]">每月重复日（可多选，支持每月末）</span>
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

    <FieldGroup label="提醒时间">{labelId => <div className="grid min-w-0 gap-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <TimePicker aria-labelledby={labelId} name="reminderTime" value={reminderTime} onChange={setReminderTime}
          clearable quickTimes={HABIT_DIALOG_QUICK_TIMES} suggestedTime="20:00" placeholder="未设置（不提醒）" className="min-w-0 flex-1" />
        {!reminderTime && <Button tone="neutral" className="!min-h-[38px] !shrink-0 !px-2.5 !text-[12px]"
          onClick={() => setReminderTime('20:00')}>默认 20:00</Button>}
      </div>
      <p className={muted + ' !text-[12px]'}>
        {reminderTime ? `到达设定的重复日期 ${reminderTime} 将自动提醒；提醒不加分，点击完成后才加分。` : '可选：设置到点自动提醒，已完成时自动静默。'}
      </p>
    </div>}</FieldGroup>
    {reminderTime && <Checkbox name="strongAlert" defaultChecked={item?.strongAlert ?? false}>手机闹钟级强提醒</Checkbox>}
    <TextField label="完成加分 (默认 0)" name="rewardPoints" value={item?.rewardPoints ?? 0} type="number" />
    {item && <Checkbox name="archived" defaultChecked={item.archived}>归档</Checkbox>}
  </>
}

function SettingsFields({ state, call, close }: { state: Snapshot; call: Call; close: () => void }) {
  const [syncingVault, setSyncingVault] = useState(false)
  const s = state.settings
  const v = state.vault
  const [vaultEnabled, setVaultEnabled] = useState(s.vaultEnabled)
  const [vaultPath, setVaultPath] = useState(s.vaultPath)
  const vaultChanged = vaultEnabled !== s.vaultEnabled || vaultPath.trim() !== s.vaultPath

  async function vaultAction(method: 'syncVault' | 'openVault') {
    setSyncingVault(true)
    try {
      if (vaultChanged) await call('configure', { vaultEnabled, vaultPath })
      await call(method)
    } catch { /* RPC wrapper shows the error */ }
    finally { setSyncingVault(false) }
  }


  return <>
    <section className="grid min-w-0 gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[14px] font-semibold text-[var(--tb-text)]">本地 Markdown 文件</span>
        <Badge tone={!vaultEnabled ? 'muted' : vaultChanged ? 'muted' : v.warning ? 'warning' : 'success'}>
          {vaultChanged ? '待应用' : !vaultEnabled ? '未启用' : v.warning ? '有解析警告' : '双向同步中'}
        </Badge>
      </div>
      <Checkbox name="vaultEnabled" checked={vaultEnabled} aria-disabled={syncingVault || undefined} onChange={e => { if (!syncingVault) setVaultEnabled(e.target.checked) }}>与本机明文目录双向同步</Checkbox>
      <Field label="目录路径（留空使用默认目录）">
        <Input name="vaultPath" value={vaultPath} placeholder={v.path} readOnly={syncingVault} onChange={e => setVaultPath(e.target.value)} />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={!vaultEnabled || syncingVault} onClick={() => { void vaultAction('syncVault') }}>
          {syncingVault ? '处理中…' : vaultChanged ? '保存并同步' : '立即同步'}
        </Button>
        <Button disabled={!vaultEnabled || syncingVault} onClick={() => { void vaultAction('openVault') }}>{vaultChanged ? '保存并打开目录' : '打开明文目录'}</Button>
      </div>
      {v.lastSyncedAt !== null && <p className={muted + ' !text-[12px] tabular-nums'}>上次同步 {localDateTime.format(v.lastSyncedAt)}</p>}
      {v.warning && <p role="status" className="m-0 text-[12px] text-[var(--tb-warning)] [overflow-wrap:anywhere]">{v.warning}</p>}
    </section>

    <section className="flex flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-[var(--tb-border)] pt-3">
      <div>
        <strong className="text-[13px]">Google Drive</strong>
        <p className={muted + ' !text-[12px]'}>{vaultChanged ? '保存或取消当前更改后再前往。' : '管理跨设备同步与备份恢复'}</p>
      </div>
      <Button disabled={vaultChanged || syncingVault} onClick={() => { close(); void call('openCloud') }}>云同步设置</Button>
    </section>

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
    const isRootCreate = !item && !parent
    const titleLabel = item ? '编辑规划' : isSubThemeCreate ? '新建子主题' : parent ? '添加规划' : '新建主题'
    return dialog(titleLabel, <>
      <TextField label="标题" name="title" value={item?.title} required autoFocus />
      {!isRootCreate && !isSubThemeCreate && <div className="grid grid-cols-2 gap-3">
        <label className="grid gap-1 text-[12.5px] font-medium text-[var(--tb-muted)]">所属时期
          <select name="stage" defaultValue={item?.stage ?? 'now'}
            className="rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-1.5 font-[inherit] text-[13px] text-[var(--tb-text)]">
            <option value="">未挂树（草稿池）</option>
            <option value="now">此刻</option>
            <option value="next">下一阶段</option>
            <option value="later">远期</option>
          </select>
        </label>
        <label className="grid gap-1 text-[12.5px] font-medium text-[var(--tb-muted)]">重点权重
          <select name="weight" defaultValue={item?.weight ?? 'secondary'}
            className="rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-1.5 font-[inherit] text-[13px] text-[var(--tb-text)]">
            <option value="primary">主焦点</option>
            <option value="secondary">推进</option>
            <option value="maintenance">维护</option>
          </select>
        </label>
      </div>}
      {isRootCreate && <label className="grid gap-1 text-[12.5px] font-medium text-[var(--tb-muted)]">主题颜色
        <select name="color" defaultValue="pine"
          className="rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-1.5 font-[inherit] text-[13px] text-[var(--tb-text)]">
          <option value="terracotta">陶土红</option>
          <option value="amber">琥珀黄</option>
          <option value="indigo">靛蓝</option>
          <option value="pine">松青</option>
          <option value="slate">石板灰</option>
          <option value="rose">玫瑰</option>
        </select>
      </label>}
      <TextField label="备注" name="note" value={item?.note} rows={3} area autoGrow />
      <TextField label="完成加分 (默认 0)" name="rewardPoints" value={item?.rewardPoints ?? 0} type="number" />
    </>, form => {
      const stageRaw = formText(form, 'stage')
      const weightRaw = formText(form, 'weight')
      const colorRaw = formText(form, 'color')
      return send('savePlan', {
        title: formText(form, 'title'),
        note: formText(form, 'note'),
        ...(parent ? { parentId: parent } : {}),
        ...(isSubThemeCreate ? { pinned: true, stage: null } : {}),
        ...(!isRootCreate && !isSubThemeCreate ? { stage: stageRaw || null, weight: weightRaw || 'secondary' } : {}),
        ...(isRootCreate && colorRaw ? { color: colorRaw } : {}),
        rewardPoints: formNumber(form, 'rewardPoints') ?? 0,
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
      <TextField label="完成加分 (默认 0)" name="points" value={item?.points ?? 0} type="number" />
      {item && <Checkbox name="archived" defaultChecked={item.archived}>归档主题</Checkbox>}
    </>, form => send('saveReflectionTopic', { name: formText(form, 'name'), prompt: formText(form, 'prompt'),
      points: formNumber(form, 'points') ?? 0, archived: formCheck(form, 'archived') }), item ? () => send('deleteReflectionTopic', {}) : undefined)
  }
  if (type === 'thought') {
    const item = row(state.docs.thoughts.thoughts)
    return dialog(item ? '编辑思考主题' : '新建思考主题', <>
      <TextField label="标题" name="title" value={item?.title} required autoFocus />
      {!item && <TextField label="正文" name="content" area rows={5} autoGrow />}
      <Checkbox name="pinned" defaultChecked={item?.pinned}>置顶</Checkbox>
    </>, form => send('saveThought', { title: formText(form, 'title'), pinned: formCheck(form, 'pinned'),
      ...(item ? {} : { content: formText(form, 'content') }) }), item ? () => send('deleteThought', {}) : undefined)
  }
  if (type === 'adjustPoints') return <AdjustPointsDialog {...{ call, close, toast }} />
  if (type === 'rule') {
    const item = row(state.docs.rewards.rules)
    return dialog(item ? '编辑手动记分项' : '新增扣分/加分项', <>
      <TextField label="名称" name="name" value={item?.name} required autoFocus />
      <TextField label="积分（负数扣分，正数加分）" name="points" value={item?.points} type="number" placeholder="-5" required />
    </>, form => send('saveRule', { name: formText(form, 'name'), points: formNumber(form, 'points'), triggerKind: 'manual_action' }),
    item ? () => send('deleteRule', {}) : undefined)
  }
  if (type === 'reward') {
    const item = row(state.docs.rewards.rewards)
    return dialog(item ? '编辑奖励' : '新建奖励', <>
      <TextField label="奖励名称" name="name" value={item?.name} required autoFocus />
      <TextField label="所需积分" name="cost" value={item?.cost} type="number" min={1} required />
      <TextField label="备注" name="note" value={item?.note} area rows={2} autoGrow />
    </>, form => send('saveReward', { name: formText(form, 'name'), cost: formNumber(form, 'cost'), note: formText(form, 'note') }),
    item ? () => send('deleteReward', {}) : undefined)
  }
  if (type === 'focusRate') return dialog('专注积分', <>
    <p className={muted}>每日专注从本地午夜起计算，次日按整分钟自动兑换积分。每月累计时长在新月份清零。</p>
    <TextField label="每分钟积分" name="pointsPerMinute" value={state.settings.focusTracker.pointsPerMinute} type="number" min={0} required autoFocus />
  </>, form => call('standaloneFocus', { action: 'setRate', pointsPerMinute: formNumber(form, 'pointsPerMinute') }))
  return dialog('待办设置', <SettingsFields {...{ state, call, close }} />, form => call('configure', {
    vaultEnabled: formCheck(form, 'vaultEnabled'), vaultPath: formText(form, 'vaultPath'),
  }))
}

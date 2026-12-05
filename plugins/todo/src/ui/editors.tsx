import { useState } from 'react'
import type { ReactNode } from 'react'
import { Badge, Button, Checkbox, Select } from '@toolbox/ui'
import { dayKey, dayMs, wallToEpoch } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { EditorDialog, Field, Options, TextField, errorText, formCheck, formNumber, formOptional, formText, horizonLabels, localDateTime, localTime, moodLabels,
  muted, recurrenceLabels, statusLabels, triggerLabels, weekdayLabels } from './shared'
import type { Call, Editor } from './shared'

function PlanLink({ state, id }: { state: Snapshot; id?: string | null }) {
  const plans = state.docs.todos.plans.filter(live)
  return <Field label="所属规划"><Select name="planId" defaultValue={id ?? ''}>
    <option value="">无</option>{id && !plans.some(item => item.id === id) && <option value={id}>规划已删除</option>}
    {plans.map(item => <option key={item.id} value={item.id}>{item.parentId ? '　' : ''}{item.title}</option>)}
  </Select></Field>
}

function RecordSelector({ name, label, value, records }: { name: string; label: string; value?: string | null; records: { id: string; name: string }[] }) {
  return <Field label={label}><Select name={name} defaultValue={value ?? ''}>
    <option value="">不限</option>
    {value && !records.some(item => item.id === value) && <option value={value}>原记录已删除</option>}
    {records.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
  </Select></Field>
}

const scopeLabels = { day: '安排日期', backlog: '收件箱', week: '旧周待办', month: '旧月待办', '': '未指定' }
const habitLabels = { daily: '每天', weekdays: '指定星期', weeklyCount: '每周次数' }
function Days({ value }: { value: number[] }) {
  return <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 rounded-lg border border-solid border-[var(--tb-border)] px-2 py-2">
    <legend className="text-xs text-[var(--tb-muted)]">星期</legend>
    {weekdayLabels.map((label, index) => <Checkbox key={label} name="weekday" value={index} defaultChecked={value.includes(index)}>{label}</Checkbox>)}
  </fieldset>
}

const weekdays = (form: FormData) => form.getAll('weekday').map(Number)
function todoForm(form: FormData) {
  return { text: formText(form, 'text'), planId: formOptional(form, 'planId'), categoryId: formOptional(form, 'categoryId'),
    pinned: formCheck(form, 'pinned'), planScope: formOptional(form, 'planScope'), planTarget: formOptional(form, 'planTarget'),
    strongAlert: formCheck(form, 'strongAlert'),
    reminder: formCheck(form, 'hasReminder') ? { date: formText(form, 'reminderDate'), time: formText(form, 'time'),
      repeat: { kind: formText(form, 'repeat'), interval: formNumber(form, 'interval') ?? 1, weekdays: weekdays(form) } } : null }
}

function TodoFields({ item: current, parent: currentParent, state }: { item?: Todo; parent?: Todo; state: Snapshot }) {
  const [{ item, parent, today, reminderAt }] = useState(() => {
    const reminder = current?.reminder
    return { item: current, parent: currentParent, today: state.today,
      reminderAt: reminder ? wallToEpoch(reminder.date, reminder.time, reminder.timeZone) : null }
  })
  const [hasReminder, setHasReminder] = useState(Boolean(item?.reminder))
  const [recurrence, setRecurrence] = useState(item?.reminder?.repeat.kind ?? 'none')
  const [scope, setScope] = useState(item?.planScope ?? parent?.planScope ?? (item || parent ? '' : 'day'))
  const initial = item?.reminder
  const reminderDate = reminderAt === null ? initial?.date ?? today : dayKey(reminderAt)
  const weekdayShift = initial ? (Date.parse(reminderDate) - Date.parse(initial.date)) / dayMs : 0
  const reminderWeekdays = initial?.repeat.weekdays.map(day => (day + weekdayShift + 7) % 7) ?? []
  const categories = state.docs.todos.categories.filter(live)
  const categoryId = item?.categoryId ?? parent?.categoryId ?? ''
  return <>
    <TextField name="text" label="待办内容" value={item?.text} required area autoFocus />
    <Options name="planScope" label="排期" value={scope} choices={scopeLabels} onChange={setScope} />
    {scope === 'day' && <TextField name="planTarget" label="执行日期" value={item?.planTarget ?? parent?.planTarget ?? today} type="date" required />}
    {(scope === 'week' || scope === 'month') && <TextField name="planTarget" label="旧版排期" value={item?.planTarget ?? parent?.planTarget} />}
    <div className="grid min-w-0 grid-cols-2 gap-2">
      <PlanLink state={state} id={item?.planId ?? parent?.planId} />
      <Field label="分类"><Select name="categoryId" defaultValue={categoryId}>
        <option value="">无</option>{categoryId && !categories.some(value => value.id === categoryId) && <option value={categoryId}>分类已删除</option>}
        {categories.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}
      </Select></Field>
    </div>
    <div className="flex flex-wrap gap-4"><Checkbox name="pinned" defaultChecked={item?.pinned}>置顶</Checkbox>
      <Checkbox checked={hasReminder} onChange={event => setHasReminder(event.target.checked)}>设置提醒</Checkbox></div>
    {hasReminder && <>
      <input type="hidden" name="hasReminder" value="yes" />
      <div className="grid min-w-0 grid-cols-2 gap-2">
        <TextField name="reminderDate" label="提醒日期" value={reminderDate} type="date" required />
        <TextField name="time" label="提醒时间" value={reminderAt === null ? initial?.time ?? '19:00' : localTime.format(reminderAt)} type="time" required />
      </div>
      <Options name="repeat" label="重复" value={recurrence} choices={recurrenceLabels} onChange={setRecurrence} />
      {recurrence !== 'none' && <TextField name="interval" type="number" min={1} label="重复间隔" value={initial?.repeat.interval ?? 1} required />}
      {recurrence === 'weekly' && <Days value={reminderWeekdays} />}
      <Checkbox name="strongAlert" defaultChecked={item?.strongAlert}>强提醒（播放通知声音）</Checkbox>
    </>}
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
    <TextField name="reminderTime" label="提醒时间" type="time" value={item?.reminderTime} />
    <div className="flex flex-wrap gap-4"><Checkbox name="strongAlert" defaultChecked={item?.strongAlert === true}>强提醒</Checkbox>
      <Checkbox name="archived" defaultChecked={item?.archived}>归档</Checkbox></div>
  </>
}

function SettingsFields({ state, call }: { state: Snapshot; call: Call }) {
  const [testing, setTesting] = useState(false)
  const [verified, setVerified] = useState(false)
  const s = state.settings
  return <>
    <Checkbox name="githubSyncEnabled" defaultChecked={s.githubSyncEnabled}>启用 GitHub 同步</Checkbox>
    <TextField name="githubSyncRepo" label="私有仓库" value={s.githubSyncRepo} placeholder="owner/repo" />
    <TextField name="pat" label="GitHub 访问令牌" placeholder={state.hasPat ? '已配置' : '输入访问令牌'} type="password" />
    {state.hasPat && <Checkbox name="clearPat">清除令牌并断开</Checkbox>}
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={testing} onClick={event => {
        if (!event.currentTarget.form) return
        const data = new FormData(event.currentTarget.form)
        setVerified(false)
        setTesting(true)
        void call('testConnection', { repo: formText(data, 'githubSyncRepo'), pat: formText(data, 'pat') })
          .then(() => setVerified(true), () => {}).finally(() => setTesting(false))
      }}>{testing ? '测试中…' : '测试连接'}</Button>
      <Button disabled={!s.githubSyncEnabled || state.sync.running} onClick={() => { void call('sync') }}>立即同步</Button>
      {verified && <Badge tone="accent">连接成功</Badge>}
    </div>
    {s.lastSyncAt !== null && <p className={muted + ' tabular-nums'}>上次成功同步 {localDateTime.format(s.lastSyncAt)}</p>}
    {Object.values(state.sync.warnings).length > 0 && <div role="status" className="grid gap-1 text-sm text-[var(--tb-warning)]">
      {Object.entries(state.sync.warnings).map(([key, value]) => <p key={key} className="m-0 [overflow-wrap:anywhere]">{errorText(value)}</p>)}
    </div>}
    <Checkbox name="showDone" defaultChecked={s.showDone}>显示已完成待办</Checkbox>
  </>
}

export function Edit({ editor, state, call, close, lock }: { editor: Editor; state: Snapshot; call: Call; close: () => void; lock: (value: boolean) => void }) {
  const { type, id, parent, template } = editor
  const data = state.docs
  let title: string, children: ReactNode, save: (form: FormData, initial: FormData) => Promise<unknown>
  let remove: (() => Promise<unknown>) | undefined
  switch (type) {
    case 'todo': {
      const item = data.todos.todos.find(value => value.id === id)
      const parentItem = data.todos.todos.find(value => value.id === parent)
      title = item ? '编辑待办' : parent ? '新建子任务' : '新建待办'
      save = (form, initial) => {
        const draft = todoForm(form)
        if (id === undefined) return call('saveTodo', { ...draft, parentId: parent ?? null })
        const opened = todoForm(initial)
        const patch = Object.fromEntries((Object.keys(draft) as (keyof typeof draft)[])
          .filter(key => JSON.stringify(draft[key]) !== JSON.stringify(opened[key]))
          .map(key => [key, draft[key]]))
        const edited = draft.reminder, original = opened.reminder
        if (edited?.repeat.kind === 'weekly' && original?.repeat.kind === 'weekly'
          && edited.date === original.date && edited.time === original.time
          && JSON.stringify(edited.repeat.weekdays) === JSON.stringify(original.repeat.weekdays)
          && edited.repeat.interval !== original.repeat.interval) {
          // Keep the original anchor and zone when only the weekly interval changes.
          return call('saveTodo', { id, ...patch, reminder: { repeat: { interval: edited.repeat.interval } } })
        }
        return call('saveTodo', { id, ...patch })
      }
      children = <><TodoFields {...{ item, state }} parent={parentItem} />{item && !item.done && <div className="flex flex-wrap gap-1">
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
      title = item ? '编辑规划' : parent ? '新建子规划' : '新建规划'
      children = <>
        <TextField name="title" label="规划标题" value={item?.title} required autoFocus />
        <TextField name="note" label="备注" value={item?.note} area />
        <div className="grid min-w-0 grid-cols-2 gap-2"><Options name="status" label="状态" value={item?.done ? 'completed' : item?.status ?? 'active'} choices={statusLabels} />
          <Options name="horizonType" label="周期" value={item?.horizonType ?? 'open'} choices={horizonLabels} /></div>
        <TextField name="periodKey" label="目标周期" value={item?.periodKey} placeholder="2027-05 / 2027-Q2 / 2027" />
        <Checkbox name="pinned" defaultChecked={item?.pinned}>置顶</Checkbox>
      </>
      save = form => call('savePlan', { id, parentId: item?.parentId ?? parent ?? null, title: formText(form, 'title'), note: formText(form, 'note'),
        status: formText(form, 'status'), horizonType: formText(form, 'horizonType'), periodKey: formText(form, 'horizonType') === 'open' ? null : formOptional(form, 'periodKey'),
        pinned: formCheck(form, 'pinned') })
      if (id) remove = () => call('deletePlan', { id })
      break
    }
    case 'focus':
      title = '编辑阶段聚焦'
      children = <TextField name="text" label="当前重点" value={data.todos.stageFocus.text} area autoFocus />
      save = form => call('saveFocus', { text: formText(form, 'text') })
      break
    case 'thought': {
      const item = data.thoughts.thoughts.find(value => value.id === id)
      title = item ? '编辑思考主题' : '新建思考主题'
      children = <><TextField name="title" label="主题标题" value={item?.title} required autoFocus />
        <TextField name="content" label="正文" value={item?.content} area /><Checkbox name="pinned" defaultChecked={item?.pinned}>星标</Checkbox></>
      save = form => call('saveThought', { id, title: formText(form, 'title'), content: formText(form, 'content'), pinned: formCheck(form, 'pinned') })
      if (id) remove = () => call('deleteThought', { id })
      break
    }
    case 'journal': {
      const item = data.journals.entries.find(value => value.id === id)
      const suggested = template === 'review' ? { title: '复盘', body: '计划与实际进展\n\n遇到的困难\n\n下一步怎么做\n' }
        : template === 'weekly' ? { title: '周报', body: '本周完成\n\n本周收获与问题\n\n下周重点\n' } : null
      title = item ? '编辑日记' : '新建日记'
      children = <><TextField name="title" label="标题" value={item?.title ?? suggested?.title} autoFocus />
        <div className="grid min-w-0 grid-cols-2 gap-2"><TextField name="dateKey" label="日期" value={item?.dateKey ?? state.today} type="date" required />
          <Options name="mood" label="心情" value={item?.mood ?? ''} choices={{ '': '无', ...moodLabels }} /></div>
        <TextField name="content" label="正文" value={item?.content ?? suggested?.body} area required /></>
      save = form => call('saveJournal', { id, title: formText(form, 'title'), dateKey: formText(form, 'dateKey'), mood: formOptional(form, 'mood'), content: formText(form, 'content') })
      if (id) remove = () => call('deleteJournal', { id })
      break
    }
    case 'rule': {
      const item = data.rewards.rules.find(value => value.id === id)
      title = item ? '编辑积分规则' : '新建积分规则'
      children = <>
        <TextField name="name" label="规则名称" value={item?.name} required autoFocus />
        <Options name="triggerKind" label="触发方式" choices={triggerLabels} value={item?.triggerKind ?? 'manual_action'} />
        <div className="grid min-w-0 grid-cols-2 gap-2"><TextField name="points" label="加分" type="number" min={1} value={item?.points ?? 5} required />
          <TextField name="dailyLimit" label="每日次数上限" type="number" min={1} value={item?.dailyLimit} /></div>
        <details><summary className="cursor-pointer text-sm text-[var(--tb-muted)]">匹配条件</summary><div className="mt-2 grid gap-2">
          <Options name="todoScope" label="待办范围" value={item?.todoScope ?? 'any'} choices={{ any: '全部', top_level: '仅主任务', subtask: '仅子任务', pinned: '仅置顶' }} />
          <Options name="planScope" label="规划范围" value={item?.planScope ?? 'any'} choices={{ any: '全部', top_level: '仅主规划', subplan: '仅子规划' }} />
          <TextField name="keyword" label="关键词" value={item?.keyword} placeholder="多个关键词用逗号分隔" />
          <PlanLink state={state} id={item?.planId} />
          <RecordSelector label="限定分类" name="categoryId" value={item?.categoryId} records={data.todos.categories.filter(live)} />
          <RecordSelector label="限定习惯" name="habitId" value={item?.habitId} records={data.todos.habits.filter(live)} />
          <Options name="usageMetric" label="手机使用指标" value={item?.usageMetric ?? 'unlocks_under'}
            choices={{ unlocks_under: '解锁次数', screen_minutes_under: '屏幕时间', both_under: '解锁次数与屏幕时间' }} />
          <div className="grid min-w-0 grid-cols-2 gap-2">
            <TextField name="maxUnlocks" label="最多解锁次数" type="number" min={0} value={item?.maxUnlocks ?? 25} required />
            <TextField name="maxScreenMinutes" label="最多使用分钟" type="number" min={0} value={item?.maxScreenMinutes ?? 120} required />
          </div>
          <Checkbox name="tierGroup" defaultChecked={item?.tierGroup ?? true}>同指标只取最高分</Checkbox>
        </div></details>
        <Checkbox name="enabled" defaultChecked={item?.enabled ?? true}>启用规则</Checkbox>
      </>
      save = form => call('saveRule', { id, name: formText(form, 'name'), triggerKind: formText(form, 'triggerKind'),
        points: formNumber(form, 'points'), dailyLimit: formNumber(form, 'dailyLimit'), enabled: formCheck(form, 'enabled'),
        todoScope: formText(form, 'todoScope'), planScope: formText(form, 'planScope'), keyword: formText(form, 'keyword'), categoryId: formOptional(form, 'categoryId'),
        habitId: formOptional(form, 'habitId'), planId: formOptional(form, 'planId'), usageMetric: formText(form, 'usageMetric'),
        maxUnlocks: formNumber(form, 'maxUnlocks'), maxScreenMinutes: formNumber(form, 'maxScreenMinutes'), tierGroup: formCheck(form, 'tierGroup') })
      if (id) remove = () => call('deleteRule', { id })
      break
    }
    case 'reward': {
      const item = data.rewards.rewards.find(value => value.id === id)
      title = item ? '编辑奖励' : '新建奖励'
      children = <><TextField name="name" label="奖励名称" value={item?.name} required autoFocus />
        <TextField name="cost" label="兑换积分" type="number" min={1} value={item?.cost ?? 30} required />
        <TextField name="note" label="备注" value={item?.note} area /><Checkbox name="enabled" defaultChecked={item?.enabled ?? true}>启用奖励</Checkbox></>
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
          pat: disconnect ? null : formText(form, 'pat') || undefined })
      }
      break
  }
  return <EditorDialog {...{ title, children, save, remove, close, lock }} />
}

import { useState } from 'react'
import { Badge, Button, Checkbox, DatePicker, Input, Select, TimePicker } from '@toolbox/ui'
import { dayKey, defaultTodoReminder, reminderDisplay } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { EditorDialog, Field, FieldGroup, formCheck, formNumber, formOptional, formText, errorText,
  localDateTime, muted, Options, pointFeedback, recurrenceLabels, signedNumber, TextField } from './shared'
import type { Call, Editor } from './shared'

export function TodoFields({ state, task, date, autoFocus = false }: { state: Snapshot; task?: Todo; date?: string; autoFocus?: boolean }) {
  const [newReminder] = useState(() => task ? null : defaultTodoReminder())
  const reminder = task?.reminder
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
      <FieldGroup label="提醒时间">{id => <TimePicker aria-labelledby={id} name="reminderTime" defaultValue={reminder?.time ?? newReminder?.time ?? ''} clearable placeholder="未设置" />}</FieldGroup>
    </div>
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
  if (repeat !== 'none' && !time) throw new Error('重复提醒需要时间')
  return update
}

const HABIT_DIALOG_QUICK_TIMES = ['07:30', '08:30', '09:00', '12:30', '18:00', '21:00'] as const

function HabitFields({ item }: { item?: Habit }) {
  const [reminderTime, setReminderTime] = useState(item?.reminderTime ?? '')
  return <>
    <TextField label="名称" name="name" value={item?.name} required autoFocus />
    <FieldGroup label="每日提醒时间">{labelId => <div className="grid min-w-0 gap-1.5">
      <div className="flex min-w-0 items-center gap-2">
        <TimePicker aria-labelledby={labelId} name="reminderTime" value={reminderTime} onChange={setReminderTime}
          clearable quickTimes={HABIT_DIALOG_QUICK_TIMES} suggestedTime="09:00" placeholder="未设置（不提醒）" className="min-w-0 flex-1" />
        {!reminderTime && <Button tone="neutral" className="!min-h-[38px] !shrink-0 !px-2.5 !text-[12px]"
          onClick={() => setReminderTime('09:00')}>默认 09:00</Button>}
      </div>
      <p className={muted + ' !text-[12px]'}>
        {reminderTime ? `每日 ${reminderTime} 若尚未打卡将发出提醒，已打卡自动免打扰。` : '可选：设置每日到点提醒，已打卡时自动静默。'}
      </p>
    </div>}</FieldGroup>
    <TextField label="完成加分 (默认 0)" name="rewardPoints" value={item?.rewardPoints ?? 0} type="number" />
    {item && <Checkbox name="archived" defaultChecked={item.archived}>归档习惯</Checkbox>}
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
      <Button onClick={() => void call('openCloud')}>云同步 · Google Drive</Button>
      <details open={s.githubSyncEnabled || undefined}><summary className="cursor-pointer text-[13px] font-semibold text-[var(--tb-text)]">旧版 GitHub 同步</summary>
      <p className={muted}>{state.githubPaused ? '待办与习惯共用旧文件，已暂停 GitHub 写入。可更新凭据后在全局设置重试。' : '迁入 Drive 后，关闭同步不会自动恢复旧版写入。'}</p>
      <div className="grid gap-2.5">
      <Checkbox name="githubSyncEnabled" checked={githubEnabled} aria-disabled={testing || syncingCloud || undefined} onChange={e => {
        if (!testing && !syncingCloud) { setGithubEnabled(e.target.checked); setVerified(false) }
      }}>{state.githubPaused ? '保留 GitHub 配置（已暂停）' : '启用 GitHub 同步'}</Checkbox>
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
          {state.githubPaused ? '重试 Drive 同步' : syncingCloud || state.sync.running ? '同步中…' : githubChanged ? '保存并同步' : '立即同步'}
        </Button>
        {verified && <Badge tone="success">连接成功</Badge>}
      </div>
      {s.lastSyncAt !== null && <p className={muted + ' !text-[12px] tabular-nums'}>上次成功同步 {localDateTime.format(s.lastSyncAt)}</p>}
      {Object.values(state.sync.warnings).length > 0 && <div role="status" className="grid gap-1 text-[12px] text-[var(--tb-warning)]">
        {Object.entries(state.sync.warnings).map(([key, value]) => <p key={key} className="m-0 [overflow-wrap:anywhere]">{errorText(value)}</p>)}
      </div>}
      </div></details>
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
    return dialog(item ? '编辑规划' : parent ? '添加规划' : '新建分类', <>
      <TextField label="标题" name="title" value={item?.title} required autoFocus />
      <TextField label="备注" name="note" value={item?.note} rows={3} area autoGrow />
      <TextField label="完成加分 (默认 0)" name="rewardPoints" value={item?.rewardPoints ?? 0} type="number" />
    </>, form => send('savePlan', { title: formText(form, 'title'), note: formText(form, 'note'),
      ...(parent ? { parentId: parent } : {}), rewardPoints: formNumber(form, 'rewardPoints') ?? 0 }))
  }
  if (type === 'habit') {
    const item = row(state.docs.todos.habits)
    return dialog(item ? '编辑习惯' : '新建习惯', <HabitFields item={item} />,
      form => send('saveHabit', { name: formText(form, 'name'), reminderTime: formOptional(form, 'reminderTime'),
        rewardPoints: formNumber(form, 'rewardPoints') ?? 0, archived: formCheck(form, 'archived') }))
  }
  if (type === 'topic') {
    const item = row(state.docs.journals.reflectionTopics)
    return dialog(item ? '编辑反思主题' : '新建反思主题', <>
      <TextField label="主题名称" name="name" value={item?.name} required autoFocus />
      <TextField label="提示（可选）" name="prompt" value={item?.prompt} area rows={3} autoGrow />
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
  return dialog('待办设置', <SettingsFields {...{ state, call }} />, form => call('configure', {
    vaultEnabled: formCheck(form, 'vaultEnabled'), vaultPath: formText(form, 'vaultPath'),
    githubSyncEnabled: formCheck(form, 'githubSyncEnabled'), githubSyncRepo: formText(form, 'githubSyncRepo'),
    pat: formCheck(form, 'clearPat') ? null : formOptional(form, 'pat') ?? undefined,
  }))
}

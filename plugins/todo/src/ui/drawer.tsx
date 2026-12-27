import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Checkbox, ConfirmDialog, Drawer, IconButton, Input, Strike } from '@toolbox/ui'
import { live } from '../model'
import type { Plan, Snapshot, Todo } from '../model'
import { sortByOrder } from './dnd'
import { taskForm, TodoFields } from './editors'
import { Icon } from './icons'
import { personalPlans } from '../contracts/visibility'
import { planPeriod, type StageId } from './planTree'
import { planColumn, type PlanMove } from '../contracts/planMoves'
import { PlanParentPicker } from './PlanParentPicker'
import { dividers, errorText, formNumber, formText, PointBadge, quiet, Section, TextField } from './shared'
import type { Call, Open, OpenDrawer } from './shared'

function Detail({ title, onClose, save, remove, removeDescription = '此记录将从列表中移除。', children }: {
  title: string; onClose: () => void; save: (form: FormData) => Promise<unknown>; remove: () => Promise<unknown>; removeDescription?: string; children: ReactNode
}) {
  const id = useId()
  const [pending, setPending] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const run = async (action: () => Promise<unknown>) => {
    if (pending) return
    setPending(true)
    setError('')
    try { await action(); onClose() }
    catch (reason) { setError(errorText(reason)) }
    finally { setPending(false); setConfirm(false) }
  }
  return <>
    <Drawer open title={title} onClose={onClose} footer={<div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <Button tone="danger" disabled={pending} onClick={() => setConfirm(true)}><Icon name="trash" />删除</Button>
      <Button tone="primary" form={id} type="submit" disabled={pending}>{pending ? '保存中…' : '保存'}</Button>
    </div>}>
      <form id={id} onSubmit={e => {
        e.preventDefault()
        const form = new FormData(e.currentTarget)
        void run(() => save(form))
      }} className="grid min-w-0 gap-4.5">
        {children}
        {error && <p role="alert" className="m-0 rounded-[8px] border border-solid border-[var(--tb-danger-border)] bg-[var(--tb-danger-surface)] px-3 py-2 text-[12.5px] text-[var(--tb-danger)] [overflow-wrap:anywhere]">{error}</p>}
      </form>
    </Drawer>
    <ConfirmDialog open={confirm} title="删除这条记录？" confirmLabel="删除" cancelLabel="取消" description={removeDescription} onClose={() => setConfirm(false)} onConfirm={() => { void run(remove) }} />
  </>
}

export function TodoDrawer({ todoId, state, call, open, onClose, openDrawer }: {
  todoId: string; state: Snapshot; call: Call; open: Open; onClose: () => void; openDrawer: OpenDrawer
}) {
  const task = state.docs.todos.todos.find(row => live(row) && row.id === todoId)
  return task ? <TodoDetail {...{ task, state, call, open, onClose, openDrawer }} /> : null
}

function TodoDetail({ task, state, call, open, onClose, openDrawer }: {
  task: Todo; state: Snapshot; call: Call; open: Open; onClose: () => void; openDrawer: OpenDrawer
}) {
  const initial = useRef(task).current
  const [snoozing, setSnoozing] = useState(false)
  const children = sortByOrder(state.docs.todos.todos.filter(row => live(row) && row.parentId === task.id))
  const snooze = (mode: '10m' | '15m' | '1h' | 'tomorrow') => {
    if (snoozing) return
    setSnoozing(true)
    void call('snoozeTodo', { id: task.id, mode }).then(() => onClose(), () => {}).finally(() => setSnoozing(false))
  }
  return <Detail title="待办详情" onClose={onClose} save={async form => call('quickPatchTodo', { id: task.id, patch: taskForm(form, state.today, initial) })}
    remove={() => call('deleteTodo', { id: task.id })}>
    <TodoFields task={initial} state={state} />
    {!task.done && task.reminder && <div className="flex min-w-0 flex-wrap items-center gap-1.5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-3 py-2">
      <span className="mr-1 text-[12px] font-medium text-[var(--tb-muted)]">稍后提醒</span>
      {([['10m', '+10 分'], ['15m', '+15 分'], ['1h', '+1 小时'], ['tomorrow', '明天']] as const).map(([mode, label]) =>
        <Button key={mode} tone="neutral" disabled={snoozing} className="!min-h-7 !px-2.5 !py-0.5 !text-[12px]"
          onClick={() => snooze(mode)}>{label}</Button>)}
    </div>}
    {!task.parentId && <div className="rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <Section title="子任务" count={children.length} actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'todo', parent: task.id, date: task.planTarget ?? state.today })}>
        <Icon name="plus" />添加子任务</Button>}>
        {children.length === 0 ? <p className="m-0 text-[12.5px] text-[var(--tb-subtle)]">暂无子任务</p>
          : <div className={dividers}>{children.map(child => <div key={child.id} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 py-2.5">
          <Checkbox aria-label={'完成 ' + child.text} checked={child.done} onChange={e => { void call('toggleTodo', { id: child.id, done: e.currentTarget.checked }).catch(() => {}) }} />
          <button type="button" onClick={() => openDrawer({ kind: 'todo', id: child.id })} className={'min-w-[min(6rem,100%)] flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-[13.5px] [overflow-wrap:anywhere] ' + (child.done ? 'text-[var(--tb-muted)]' : 'text-[var(--tb-text)]')}><Strike done={child.done}>{child.text}</Strike></button>
          {!!state.docs.rewards.pointsRules?.autoSince && <PointBadge points={child.rewardPoints} />}
        </div>)}</div>}
      </Section>
    </div>}
  </Detail>
}

export function PlanDrawer({ planId, state, call, onClose, stage }: {
  planId: string; state: Snapshot; call: Call; onClose: () => void; stage?: StageId
}) {
  const plans = state.docs.todos.plans
  const plan = plans.find(row => live(row) && row.id === planId)
  if (!plan) return null
  const group = personalPlans(plans).has(plan.id) ? 'personal' : 'company'
  const period = stage ?? planPeriod(plan.stage) ?? (planColumn(plans, 'now', group).some(p => p.id === plan.id) ? 'now' : 'later')
  const placement = planColumn(plans, period, group).find(p => p.id === plan.id)
  return <PlanDetail {...{ plan, plans, period, placement, call, onClose }}
    autoPoints={!!state.docs.rewards.pointsRules?.autoSince} allowGroup={!state.settings.tasksFolded && !state.settings.lifeOnly} />
}

function PlanDetail({ plan, plans, period, placement, call, onClose, allowGroup, autoPoints }: {
  plan: Plan; plans: Plan[]; period: StageId; placement?: Plan; call: Call; onClose: () => void; allowGroup: boolean; autoPoints: boolean
}) {
  const initial = useRef(plan).current
  const start = useRef(placement).current
  const initialParent = start ? start.parentId : initial.parentId
  const personal = personalPlans(plans)
  const initialGroup = personal.has(initial.id) ? 'personal' : 'company'
  const [group, setGroup] = useState<'company' | 'personal'>(initialGroup)
  const [milestones, setMilestones] = useState(plan.milestones)
  const [stage, setStage] = useState<Plan['stage']>(plan.stage)
  const [parentId, setParentId] = useState(initialParent ?? '')
  const [color, setColor] = useState<string>(plan.color || 'pine')
  const change = (id: string, patch: Partial<Plan['milestones'][number]>) => setMilestones(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row))
  const theme = Boolean(start && !start.stage)
  const isRoot = theme && !initialParent
  const isSubTheme = theme && !!initialParent
  const inheritsPersonal = theme && !!initial.parentId && personal.has(initial.parentId)
  const showGroup = allowGroup && !inheritsPersonal && (theme ? period : planPeriod(stage)) !== 'later'
  const to = planPeriod(stage) ?? period
  const removeSafely = () => call('deletePlan', { id: plan.id, preserveChildren: theme })
  return <Detail title={isRoot ? '主题详情' : isSubTheme ? '子主题详情' : '规划详情'} onClose={onClose} remove={removeSafely}
    removeDescription={theme ? '删除此主题后，两栏中的下级主题和规划都会保留，并上移一级。' : '此记录将从列表中移除。'}
    save={async form => {
      const title = formText(form, 'title').trim(), note = formText(form, 'note'), rewardPoints = autoPoints ? formNumber(form, 'rewardPoints') ?? 0 : initial.rewardPoints
      const items = milestones.map(row => ({ ...row, title: row.title.trim() })).filter(row => row.title)
      const nextParent = parentId || null
      const from = planPeriod(initial.stage) ?? period
      const parentChanged = nextParent !== initialParent
      const stageChanged = !theme && stage !== initial.stage
      const groupChanged = group !== initialGroup
      const patch = {
        ...(groupChanged ? { planGroup: group } : {}),
        ...(title === initial.title ? {} : { title }),
        ...(note === initial.note ? {} : { note }),
        ...(rewardPoints === initial.rewardPoints ? {} : { rewardPoints }),
        ...(color !== initial.color ? { color } : {}),
        ...(JSON.stringify(items) === JSON.stringify(initial.milestones) ? {} : { milestones: items }),
      }
      // A theme's stored parent is the legacy link shared by both periods.
      // Move only the projected position, and save content on the raw entity.
      const move = !groupChanged && (theme || initial.stage && stage) && (parentChanged || stageChanged)
        && (!parentChanged || !nextParent || planColumn(plans, to, group).some(p => p.id === nextParent))
      if (move) {
        const intent: PlanMove = { id: plan.id, group, from, to,
          ...(stageChanged && !parentChanged ? { keepPath: true } : { parentId: nextParent, beforeId: null }) }
        if (!await call('movePlan', intent)) throw new Error('无法移动到此位置，请重新选择归属。')
      } else if (!theme) {
        if (parentChanged || groupChanged) Object.assign(patch, { parentId: nextParent })
        if (stageChanged) Object.assign(patch, { stage, weight: initial.weight ?? 'secondary' })
      }
      if (Object.keys(patch).length) await call('savePlan', { id: plan.id, ...patch })
    }}>
    <TextField label="标题" name="title" value={initial.title} required />
    {showGroup && <div className="flex gap-1.5" role="group" aria-label="规划分组">
      {(['company', 'personal'] as const).map(value =>
        <Button key={value} tone={group === value ? 'primary' : 'neutral'} aria-pressed={group === value}
          data-plan-group-option={value} className="!min-h-7 !px-3 !py-1 !text-[12px]" onClick={() => {
            if (value === group) return
            setGroup(value)
            setParentId(value === initialGroup ? initialParent ?? '' : '')
          }}>
          {value === 'personal' ? '个人' : '公司'}
        </Button>)}
    </div>}
    <div className="grid min-w-0 gap-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3">
      {!theme && <div className="grid gap-1.5">
        <span className="text-[12px] font-medium text-[var(--tb-muted)]">所属时期</span>
        <div className="flex flex-wrap gap-1.5">
          {([[null, '未挂树'], ['now', '当前'], ['later', '未来']] as const).map(([val, label]) =>
            <button key={label} type="button" onClick={() => setStage(val === 'later' && initial.stage === 'next' ? 'next' : val)}
              className={'cursor-pointer rounded-[7px] border border-solid px-2.5 py-1 font-[inherit] text-[12px] ' +
                (planPeriod(stage) === val ? 'border-[var(--tb-warm)] bg-[var(--tb-warm)] font-semibold text-[var(--tb-warm-fg)]' : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-text)]')}>
              {label}
            </button>)}
        </div>
      </div>}
      {(!theme || group === initialGroup) && <PlanParentPicker key={group} {...{ plans, group, theme }} stage={to}
        excludeId={plan.id} value={parentId} onChange={setParentId} />}
    </div>
    <div className="grid gap-1.5">
      <span className="text-[12px] font-medium text-[var(--tb-muted)]">标记颜色</span>
      <div className="flex flex-wrap gap-2">
        {(['terracotta', 'amber', 'indigo', 'pine', 'slate', 'rose'] as const).map(c =>
          <button key={c} type="button" aria-label={'颜色 ' + c} onClick={() => setColor(c)}
            className={'size-6 cursor-pointer rounded-full border-2 ' + (color === c ? 'border-[var(--tb-text)] scale-110' : 'border-transparent')}
            style={{ backgroundColor: `var(--tb-plan-${c})` }} />)}
      </div>
    </div>
    <TextField label="备注" name="note" value={initial.note} area rows={4} autoGrow />
    {autoPoints && <TextField label="完成加分 (默认 0)" name="rewardPoints" type="number" value={initial.rewardPoints} />}
    <div className="rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <Section title="里程碑" count={milestones.length} actions={<Button tone="quiet" className={quiet} onClick={() => {
        setMilestones(rows => [...rows, { id: crypto.randomUUID(), title: '', done: false }])
      }}><Icon name="plus" />添加里程碑</Button>}>
        {milestones.length === 0 ? <p className="m-0 text-[12.5px] text-[var(--tb-subtle)]">暂无里程碑</p>
          : <div className="grid min-w-0 gap-2">{milestones.map((row, index) => <div key={row.id} className="flex min-w-0 items-center gap-2">
          <Checkbox aria-label={'完成里程碑 ' + (index + 1)} checked={row.done} onChange={e => change(row.id, { done: e.currentTarget.checked })} />
          <Input aria-label={'里程碑 ' + (index + 1)} value={row.title} placeholder="里程碑名称" className="min-w-0 flex-1 !bg-[var(--tb-surface)]" onChange={e => change(row.id, { title: e.currentTarget.value })} />
          <IconButton label={'移除里程碑 ' + (index + 1)} className={quiet} onClick={() => setMilestones(items => items.filter(item => item.id !== row.id))}><Icon name="close" /></IconButton>
        </div>)}</div>}
      </Section>
    </div>
  </Detail>
}

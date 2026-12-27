import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Checkbox, ConfirmDialog, Drawer, IconButton, Input, Strike } from '@toolbox/ui'
import { live } from '../model'
import type { Plan, Snapshot, Todo } from '../model'
import { sortByOrder } from './dnd'
import { taskForm, TodoFields } from './editors'
import { Icon } from './icons'
import { personalPlans } from '../contracts/visibility'
import type { StageId } from './planTree'
import { dividers, errorText, formText, muted, quiet, Section, TextField } from './shared'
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
        </div>)}</div>}
      </Section>
    </div>}
  </Detail>
}

export function PlanDrawer({ planId, state, call, onClose }: {
  planId: string; state: Snapshot; call: Call; onClose: () => void; stage?: StageId
}) {
  const plans = state.docs.todos.plans
  const plan = plans.find(row => live(row) && row.id === planId)
  if (!plan) return null
  const inherited = !!plan.parentId && personalPlans(plans).has(plan.parentId)
  return <PlanDetail {...{ plan, call, onClose }} canMask={!inherited && !state.settings.tasksFolded && !state.settings.lifeOnly} />
}

function PlanDetail({ plan, call, onClose, canMask }: {
  plan: Plan; call: Call; onClose: () => void; canMask: boolean
}) {
  const initial = useRef(plan).current
  const [milestones, setMilestones] = useState(initial.milestones)
  const change = (id: string, patch: Partial<Plan['milestones'][number]>) =>
    setMilestones(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row))
  const masked = initial.planGroup === 'personal'
  return <Detail title="编辑规划原文" onClose={onClose}
    remove={() => call('deletePlan', { id: plan.id, preserveChildren: true })}
    removeDescription="这项规划和它的整理历史将从列表中移除。下级规划和关联待办会保留。"
    save={async form => {
      const title = formText(form, 'title').trim(), note = formText(form, 'note')
      const edited = JSON.stringify(milestones) !== JSON.stringify(initial.milestones)
      const patch = {
        ...(title === initial.title ? {} : { title }),
        ...(note === initial.note ? {} : { note }),
        ...(canMask && form.has('masked') !== masked ? { planGroup: masked ? 'company' : 'personal' } : {}),
        ...(edited ? { milestones: milestones.filter(row => row.title.trim()) } : {}),
      }
      if (!Object.keys(patch).length) return
      if (initial.updatedAt !== plan.updatedAt) throw new Error('规划已变更，请先保留修改，再查看最新内容。')
      await call('savePlan', { id: plan.id, ...patch })
    }}>
    <TextField label="标题" name="title" value={initial.title} required />
    <TextField label="目标原文" name="note" value={initial.note} area rows={5} autoGrow />
    {!!initial.readings?.length && <p className={muted}>原文和整理稿分别保留。要修改阅读页的目标或下一步，请使用「校正」。</p>}
    {canMask && <Checkbox data-plan-mask name="masked" defaultChecked={masked}>隐私模式下隐藏此规划和关联待办</Checkbox>}
    <details>
      <summary className="cursor-pointer text-[13px] text-[var(--tb-muted)]">里程碑 · {milestones.length}</summary>
      <div className="mt-3 grid min-w-0 gap-2">
        {milestones.map((row, index) => <div key={row.id} className="flex min-w-0 items-center gap-2">
          <Checkbox aria-label={'完成里程碑 ' + (index + 1)} checked={row.done} onChange={e => change(row.id, { done: e.currentTarget.checked })} />
          <Input aria-label={'里程碑 ' + (index + 1)} value={row.title} className="min-w-0 flex-1" onChange={e => change(row.id, { title: e.currentTarget.value })} />
          <IconButton label={'移除里程碑 ' + (index + 1)} className={quiet} onClick={() => setMilestones(items => items.filter(item => item.id !== row.id))}><Icon name="close" /></IconButton>
        </div>)}
        <Button tone="quiet" className={quiet} onClick={() => setMilestones(rows => [...rows, { id: crypto.randomUUID(), title: '', done: false }])}><Icon name="plus" />添加里程碑</Button>
      </div>
    </details>
  </Detail>
}

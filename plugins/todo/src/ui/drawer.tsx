import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Checkbox, ConfirmDialog, Drawer, IconButton, Input } from '@toolbox/ui'
import { live } from '../model'
import type { Plan, Snapshot, Todo } from '../model'
import { sortByOrder } from './dnd'
import { taskForm, TodoFields } from './editors'
import { Icon } from './icons'
import { dividers, errorText, formNumber, formText, PointBadge, quiet, Section, TextField } from './shared'
import type { Call, Open, OpenDrawer } from './shared'

function Detail({ title, onClose, save, remove, children }: {
  title: string; onClose: () => void; save: (form: FormData) => Promise<unknown>; remove: () => Promise<unknown>; children: ReactNode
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
    <ConfirmDialog open={confirm} title="删除这条记录？" confirmLabel="删除" cancelLabel="取消" description="此记录将从列表中移除。" onClose={() => setConfirm(false)} onConfirm={() => { void run(remove) }} />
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
  const children = sortByOrder(state.docs.todos.todos.filter(row => live(row) && row.parentId === task.id))
  return <Detail title="待办详情" onClose={onClose} save={async form => call('quickPatchTodo', { id: task.id, patch: taskForm(form, state.today, initial) })}
    remove={() => call('deleteTodo', { id: task.id })}>
    <TodoFields task={initial} state={state} />
    {!task.parentId && <div className="rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <Section title="子任务" count={children.length} actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'todo', parent: task.id, date: task.planTarget ?? state.today })}>
        <Icon name="plus" />添加子任务</Button>}>
        {children.length === 0 ? <p className="m-0 text-[12.5px] text-[var(--tb-subtle)]">还没有子任务，可按步骤拆分。</p>
          : <div className={dividers}>{children.map(child => <div key={child.id} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 py-2.5">
          <Checkbox aria-label={'完成 ' + child.text} checked={child.done} onChange={e => { void call('toggleTodo', { id: child.id, done: e.currentTarget.checked }).catch(() => {}) }} />
          <button type="button" onClick={() => openDrawer({ kind: 'todo', id: child.id })} className={'min-w-[min(6rem,100%)] flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-[13.5px] [overflow-wrap:anywhere] ' + (child.done ? 'text-[var(--tb-muted)] line-through' : 'text-[var(--tb-text)]')}>{child.text}</button>
          <PointBadge points={child.rewardPoints} />
        </div>)}</div>}
      </Section>
    </div>}
  </Detail>
}

export function PlanDrawer({ planId, state, call, onClose }: { planId: string; state: Snapshot; call: Call; onClose: () => void }) {
  const plan = state.docs.todos.plans.find(row => live(row) && row.id === planId)
  return plan ? <PlanDetail {...{ plan, call, onClose }} /> : null
}

function PlanDetail({ plan, call, onClose }: { plan: Plan; call: Call; onClose: () => void }) {
  const initial = useRef(plan).current
  const [milestones, setMilestones] = useState(plan.milestones)
  const change = (id: string, patch: Partial<Plan['milestones'][number]>) => setMilestones(rows => rows.map(row => row.id === id ? { ...row, ...patch } : row))
  return <Detail title={plan.parentId ? '规划详情' : '分类详情'} onClose={onClose} remove={() => call('deletePlan', { id: plan.id })}
    save={async form => {
      const title = formText(form, 'title').trim(), note = formText(form, 'note'), rewardPoints = formNumber(form, 'rewardPoints') ?? 0
      const items = milestones.map(row => ({ ...row, title: row.title.trim() })).filter(row => row.title)
      return call('savePlan', { id: plan.id, ...(title === initial.title ? {} : { title }), ...(note === initial.note ? {} : { note }),
        ...(rewardPoints === initial.rewardPoints ? {} : { rewardPoints }), ...(items === initial.milestones || JSON.stringify(items) === JSON.stringify(initial.milestones) ? {} : { milestones: items }) })
    }}>
    <TextField label="标题" name="title" value={initial.title} required />
    <TextField label="备注" name="note" value={initial.note} area rows={4} autoGrow />
    <TextField label="完成加分 (默认 0)" name="rewardPoints" type="number" value={initial.rewardPoints} />
    <div className="rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
      <Section title="里程碑" count={milestones.length} actions={<Button tone="quiet" className={quiet} onClick={() => {
        setMilestones(rows => [...rows, { id: crypto.randomUUID(), title: '', done: false }])
      }}><Icon name="plus" />添加里程碑</Button>}>
        {milestones.length === 0 ? <p className="m-0 text-[12.5px] text-[var(--tb-subtle)]">添加关键节点，跟踪推进进度。</p>
          : <div className="grid min-w-0 gap-2">{milestones.map((row, index) => <div key={row.id} className="flex min-w-0 items-center gap-2">
          <Checkbox aria-label={'完成里程碑 ' + (index + 1)} checked={row.done} onChange={e => change(row.id, { done: e.currentTarget.checked })} />
          <Input aria-label={'里程碑 ' + (index + 1)} value={row.title} placeholder="里程碑名称" className="min-w-0 flex-1 !bg-[var(--tb-surface)]" onChange={e => change(row.id, { title: e.currentTarget.value })} />
          <IconButton label={'移除里程碑 ' + (index + 1)} className={quiet} onClick={() => setMilestones(items => items.filter(item => item.id !== row.id))}><Icon name="close" /></IconButton>
        </div>)}</div>}
      </Section>
    </div>
  </Detail>
}

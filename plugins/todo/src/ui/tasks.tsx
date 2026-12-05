import { useState } from 'react'
import type { FormEvent, ReactNode, RefObject } from 'react'
import { Badge, Button, Checkbox, IconButton, Input, Tabs } from '@toolbox/ui'
import { dayKey, isCarryover, isToday, reminderDisplay } from '../dates'
import { live } from '../model'
import type { Todo } from '../model'
import { Blank, Section } from './shared'
import { contentText, recurrenceLabels, surface } from './shared'
import type { ViewProps } from './shared'

function TodoRow({ item, children, props, child }: { item: Todo; children: Todo[]; props: ViewProps; child?: boolean }) {
  const { state, call, open } = props
  const data = state.docs.todos
  const category = data.categories.find(value => value.id === item.categoryId && live(value))
  const plan = data.plans.find(value => value.id === item.planId && live(value))
  const folded = state.settings.collapsedTasks.includes(item.id)
  const shownAt = item.reminder && reminderDisplay(item.reminder)
  const isDue = item.reminder && (item.reminder.lastFiredAt !== null || (shownAt !== null && shownAt <= Date.now())) && !item.done
  return <article data-todo-card className={child ? 'min-w-0 border-0 border-l border-solid border-[var(--tb-border)] pl-3' : surface}>
    <div className={'grid min-w-0 gap-2 ' + (child ? 'py-1.5 pr-2' : 'p-3')}>
      <div data-task-row className="flex min-w-0 items-start gap-2.5">
        <Checkbox className="mt-0.5 shrink-0" aria-label={'完成 ' + item.text} checked={item.done}
          onChange={event => { void call('toggleTodo', { id: item.id, done: event.target.checked }) }} />
        <div className={contentText + ' grid gap-1'}>
          <p data-task-title className={'m-0 min-w-0 text-sm leading-snug font-semibold [overflow-wrap:anywhere] ' + (item.done ? 'text-[var(--tb-muted)] line-through' : '')}>{item.text}</p>
          {(category || plan || item.pinned || item.reminder) && <div className="flex min-w-0 flex-wrap gap-1">
            {category && <Badge><span className="[overflow-wrap:anywhere]">{category.name}</span></Badge>}
            {item.pinned && <Badge tone="accent">置顶</Badge>}
            {item.reminder && <Badge tone={isDue ? 'warning' : 'muted'}>{shownAt === null ? item.reminder.date : dayKey(shownAt)} {item.reminder.time}
              {item.reminder.repeat.kind !== 'none' && ' · ' + recurrenceLabels[item.reminder.repeat.kind]}{item.strongAlert && ' · 强提醒'}</Badge>}
            {plan && <Badge tone="accent"><span className="[overflow-wrap:anywhere]">{plan.title}</span></Badge>}
          </div>}
        </div>
        <IconButton label={'编辑 ' + item.text} onClick={() => open({ type: 'todo', id: item.id })}>⋯</IconButton>
      </div>
      {!child && (children.length > 0 || !item.done) && <div className="ml-6 flex min-w-0 flex-wrap items-center gap-1">
        {children.length > 0 && <Button tone="quiet" aria-expanded={!folded} onClick={() => { void call('fold', { id: item.id, closed: !folded }) }}>
          {folded ? '展开子任务' : '折叠子任务'} {children.length}
        </Button>}
        {!item.done && <Button tone="quiet" onClick={() => open({ type: 'todo', parent: item.id })}>添加子任务</Button>}
      </div>}
    </div>
    {!folded && children.length > 0 && <div className="mx-4 mb-2 ml-6 grid min-w-0 gap-1">
      {children.map(value => <TodoRow key={value.id} item={value} children={[]} props={props} child />)}
    </div>}
  </article>
}

function TaskList({ rows, props }: { rows: Todo[]; props: ViewProps }) {
  const ids = new Set(rows.map(item => item.id))
  const sorted = [...rows].sort((a, b) => Number(b.pinned) - Number(a.pinned) ||
    (a.reminder ? reminderDisplay(a.reminder) ?? Infinity : Infinity) - (b.reminder ? reminderDisplay(b.reminder) ?? Infinity : Infinity) || b.createdAt - a.createdAt)
  return <div className="grid min-w-0 gap-2">{sorted.filter(item => !item.parentId || !ids.has(item.parentId)).map(item =>
    <TodoRow key={item.id} item={item} children={sorted.filter(child => child.parentId === item.id)} props={props} />)}</div>
}

function FoldGroup({ title, folded, onFold, children }: { title: string; folded: boolean; onFold: () => void; children: ReactNode }) {
  return <Section title={title} actions={<Button tone="quiet" aria-expanded={!folded} onClick={onFold}>{folded ? '展开' : '折叠'}</Button>}>
    {!folded && children}
  </Section>
}

export function Tasks({ input, ...props }: ViewProps & { input: RefObject<HTMLInputElement | null> }) {
  const { state, call, open } = props
  const [tab, setTab] = useState('today')
  const [quick, setQuick] = useState('')
  const [adding, setAdding] = useState(false)
  const [doneOpen, setDoneOpen] = useState(false)
  const [archived, setArchived] = useState(false)
  const data = state.docs.todos
  const habits = data.habits.filter(live)
  const tasks = data.todos.filter(live)
  const pending = tasks.filter(value => !value.done)
  const today = pending.filter(item => isToday(item, state.today))
  const past = today.filter(item => isCarryover(item, state.today))
  const current = today.filter(item => !isCarryover(item, state.today))
  const legacy = tasks.some(item => item.planScope === 'week' || item.planScope === 'month')
  const categories = data.categories.filter(live)
  const categoryIds = new Set(categories.map(value => value.id))
  const todayDone = tasks.filter(item => item.done && item.doneAt !== null && dayKey(item.doneAt) === state.today)
  const done = tab === 'today' ? todayDone : tasks.filter(item => item.done)
  function groupCategory(value: Todo) {
    const parent = value.parentId && pending.find(item => item.id === value.parentId)
    const category = parent ? parent.categoryId : value.categoryId
    return category && categoryIds.has(category) ? category : null
  }
  const inbox = pending.filter(value => !groupCategory(value))
  async function add(event: FormEvent) {
    event.preventDefault()
    const task = quick.trim()
    if (!task || adding) return
    setAdding(true)
    try { await call('saveTodo', { text: task }); setQuick(''); input.current?.focus() }
    catch { /* call displays the error and the input remains available. */ }
    finally { setAdding(false) }
  }
  return <div className="grid min-w-0 gap-4">
    <form className="flex min-w-0 items-center gap-2" onSubmit={event => { void add(event) }}>
      <Input ref={input} aria-label="快速添加待办" value={quick} onChange={event => setQuick(event.target.value)} placeholder="写下下一件事…" className="min-w-0 flex-1" />
      <Button tone="primary" type="submit" disabled={!quick.trim() || adding}>添加</Button>
    </form>
    <Section title="习惯打卡" actions={<div className="flex flex-wrap gap-1">
      {habits.some(value => value.archived) && <Button tone="quiet" aria-pressed={archived} onClick={() => setArchived(value => !value)}>已归档</Button>}
      <Button tone="quiet" onClick={() => open({ type: 'habit' })}>新增习惯</Button>
    </div>}>
      {habits.filter(value => archived === value.archived).length > 0 && <div className="flex min-w-0 flex-wrap gap-1.5">
        {habits.filter(value => archived === value.archived).map(item => {
          const checked = item.completedDates.includes(state.today)
          return <div key={item.id} className={surface + ' inline-flex max-w-full items-center gap-1 pr-1'}>
            <Button className="min-w-0 shrink" tone={checked ? 'primary' : 'quiet'} disabled={item.archived} aria-pressed={checked}
              onClick={() => { void call('checkHabit', { id: item.id }) }}><span className="[overflow-wrap:anywhere]">{checked ? '✓ ' : ''}{item.name}</span></Button>
            <IconButton label={'编辑习惯 ' + item.name} onClick={() => open({ type: 'habit', id: item.id })}>⋯</IconButton>
          </div>
        })}
      </div>}
    </Section>
    {legacy && <div className="grid gap-1 rounded-lg bg-[var(--tb-surface-2)] p-3 text-sm">
      <span className="text-[var(--tb-warning)]">发现旧版周或月待办</span>
      <div className="flex flex-wrap gap-1"><Button onClick={() => { void call('migrate', { destination: 'plan' }) }}>转为规划</Button>
        <Button onClick={() => { void call('migrate', { destination: 'backlog' }) }}>移入收件箱</Button></div>
    </div>}
    <Tabs label="待办范围" value={tab} onChange={setTab} items={[
      { id: 'today', label: '今日', content: <div className="mt-3 grid min-w-0 gap-4">
        {past.length > 0 && <Section title="往日遗留" actions={<div className="flex items-center gap-2">
          <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-1 text-xs text-[var(--tb-danger)]">{past.length} 项</span>
          <Button tone="quiet" onClick={() => { void call('postpone', { ids: past.map(item => item.id) }) }}>全部顺延今日</Button>
        </div>}><TaskList rows={past} props={props} /></Section>}
        {current.length ? <TaskList rows={current} props={props} /> : <Blank title="今日没有待办" />}
      </div> },
      { id: 'all', label: '全部', content: <div className="mt-3 grid min-w-0 gap-4">
        <div className="flex justify-end"><Button tone="quiet" onClick={() => open({ type: 'category' })}>新增分类</Button></div>
        {inbox.length > 0 && <FoldGroup title="收件箱" folded={data.inboxCollapsed}
          onFold={() => { void call('fold', { kind: 'inbox', closed: !data.inboxCollapsed }) }}><TaskList rows={inbox} props={props} /></FoldGroup>}
        {categories.map(category => <FoldGroup key={category.id} title={category.name} folded={category.collapsed}
          onFold={() => { void call('fold', { kind: 'category', id: category.id, closed: !category.collapsed }) }}>
          <TaskList rows={pending.filter(value => groupCategory(value) === category.id)} props={props} />
        </FoldGroup>)}
        {pending.length === 0 && <Blank title="没有未完成待办" />}
      </div> },
    ]} />
    {state.settings.showDone && done.length > 0 && <FoldGroup title={'已完成 · ' + done.length} folded={!doneOpen} onFold={() => setDoneOpen(value => !value)}>
      <TaskList rows={done} props={props} />
    </FoldGroup>}
  </div>
}

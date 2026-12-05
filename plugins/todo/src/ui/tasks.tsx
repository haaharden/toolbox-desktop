import { memo, useMemo, useRef, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import { Button, Card, Checkbox, IconButton, Input, Tabs } from '@toolbox/ui'
import { addDays, dayKey, reminderDisplay } from '../dates'
import { live } from '../model'
import type { Habit, Snapshot, Todo } from '../model'
import { Icon } from './icons'
import { Blank, PageTitle, Section, appendGroup, contentText, dividers, localTime, muted, recurrenceLabels, reveal } from './shared'
import type { Call, Open, ViewProps } from './shared'

type TaskEntry = {
  item: Todo
  reminderAt: number | null
  reminderLabel: string
  due: boolean
  carryover: boolean
  today: boolean
}
type TaskGroup = { roots: TaskEntry[]; subtasksByParentId: Map<string, TaskEntry[]> }

function taskGroup(entries: TaskEntry[]): TaskGroup {
  const ids = new Set(entries.map(({ item }) => item.id))
  const roots: TaskEntry[] = []
  const subtasksByParentId = new Map<string, TaskEntry[]>()
  for (const entry of entries) {
    const { item } = entry
    if (item.parentId && item.parentId !== item.id && ids.has(item.parentId)) appendGroup(subtasksByParentId, item.parentId, entry)
    else roots.push(entry)
  }
  return { roots, subtasksByParentId }
}

function indexTasks(data: Snapshot['docs']['todos'], today: string, now: number) {
  const categories = data.categories.filter(live)
  const categoriesById = new Map(categories.map(category => [category.id, category]))
  const plansById = new Map(data.plans.filter(live).map(plan => [plan.id, plan]))
  const entries = data.todos.filter(live).map(item => {
    const reminderAt = item.reminder ? reminderDisplay(item.reminder) : null
    const reminderDay = reminderAt !== null ? dayKey(reminderAt) : null
    const scheduledDay = item.planScope === 'day' ? item.planTarget
      : item.planScope === null && !item.done && reminderDay === null ? dayKey(item.createdAt) : null
    const carryoverDay = reminderDay ?? scheduledDay
    const carryover = !item.done && carryoverDay !== null && carryoverDay < today
    const due = !item.done && Boolean(item.reminder && (item.reminder.lastFiredAt !== null || (reminderAt !== null && reminderAt <= now)))
    const shownToday = !item.done && (carryover || (item.reminder ? reminderDay : scheduledDay) === today || (item.reminder
      ? item.reminder.lastFiredAt !== null || item.reminder.nextAt === null || item.reminder.nextAt <= now
      : item.planScope === null && item.pinned))
    const reminderLabel = reminderAt !== null
      ? (reminderDay === today ? '' : reminderDay + ' ') + localTime.format(reminderAt)
      : item.reminder ? `${item.reminder.date} ${item.reminder.time}` : ''
    return { item, reminderAt, reminderLabel, due, carryover, today: shownToday }
  }).sort((a, b) => Number(b.item.pinned) - Number(a.item.pinned) || (a.reminderAt ?? Infinity) - (b.reminderAt ?? Infinity) || b.item.createdAt - a.item.createdAt)
  const pendingById = new Map(entries.filter(({ item }) => !item.done).map(entry => [entry.item.id, entry.item]))
  const allByCategory = new Map<string | null, TaskEntry[]>()
  const todayByCategory = new Map<string | null, TaskEntry[]>()
  const subtaskProgress = new Map<string, { done: number; total: number }>()
  const overdue: TaskEntry[] = []
  const done: TaskEntry[] = []
  const doneToday: TaskEntry[] = []
  let legacy = false
  for (const entry of entries) {
    const { item } = entry
    legacy ||= item.planScope === 'week' || item.planScope === 'month'
    if (item.parentId) {
      const progress = subtaskProgress.get(item.parentId) ?? { done: 0, total: 0 }
      progress.total++
      if (item.done) progress.done++
      subtaskProgress.set(item.parentId, progress)
    }
    if (item.done) {
      done.push(entry)
      if (item.doneAt !== null && dayKey(item.doneAt) === today) doneToday.push(entry)
      continue
    }
    const parent = item.parentId ? pendingById.get(item.parentId) : undefined
    const category = (parent ?? item).categoryId
    const key = category && categoriesById.has(category) ? category : null
    appendGroup(allByCategory, key, entry)
    if (entry.carryover) overdue.push(entry)
    else if (entry.today) appendGroup(todayByCategory, key, entry)
  }
  const sheets = (groups: Map<string | null, TaskEntry[]>) => new Map([...groups].map(([key, rows]) => [key, taskGroup(rows)]))
  return { categories, categoriesById, plansById, subtaskProgress, legacy, overdue, overdueGroup: taskGroup(overdue),
    pendingCount: pendingById.size, allByCategory, all: sheets(allByCategory), today: sheets(todayByCategory),
    done: taskGroup(done), doneToday: taskGroup(doneToday), doneCount: done.length, doneTodayCount: doneToday.length }
}

type TaskIndex = ReturnType<typeof indexTasks>
type RowContext = { index: TaskIndex; folded: Set<string>; call: Call; open: Open }
const noChildren: TaskEntry[] = []

function TodoRow({ entry, context, children = noChildren, child = false }: {
  entry: TaskEntry; context: RowContext; children?: TaskEntry[]; child?: boolean
}) {
  const { item, reminderLabel, due } = entry
  const { index, folded, call, open } = context
  const category = item.categoryId ? index.categoriesById.get(item.categoryId) : undefined
  const plan = item.planId ? index.plansById.get(item.planId) : undefined
  const progress = index.subtaskProgress.get(item.id)
  const closed = folded.has(item.id)
  return <article data-todo-card className="min-w-0">
    <div data-task-row className={'group/row flex min-w-0 items-start gap-2.5 rounded-[9px] px-2 transition-colors duration-150 motion-reduce:transition-none hover:bg-[var(--tb-nav-hover)] ' + (child ? 'py-2' : 'py-2.5')}>
      <Checkbox shape="circle" className="mt-0.5 shrink-0" aria-label={'完成 ' + item.text} checked={item.done}
        onChange={event => { void call('toggleTodo', { id: item.id, done: event.target.checked }) }} />
      <div className={contentText + ' grid gap-1'}>
        <p data-task-title className={'m-0 text-[14px] leading-[1.45] font-normal [overflow-wrap:anywhere] ' + (item.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{item.text}</p>
        {(category || plan || item.pinned || item.reminder || progress) && <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[var(--tb-muted)]">
          {item.pinned && <span className="inline-flex items-center gap-1 font-medium text-[var(--tb-warm)]">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--tb-warm)]" />置顶
          </span>}
          {item.reminder && <span className={'inline-flex items-center gap-1 tabular-nums ' + (due ? 'font-medium text-[var(--tb-warning)]' : 'text-[var(--tb-muted)]')}>
            <Icon name="clock" className="size-3" />
            <span>{reminderLabel}</span>
            {item.strongAlert && <span className="rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-0 text-[11px] font-medium text-[var(--tb-warm)]">强提醒</span>}
          </span>}
          {item.reminder && item.reminder.repeat.kind !== 'none' && <span className="inline-flex items-center gap-1 text-[var(--tb-muted)]">
            <Icon name="repeat" className="size-3" />{recurrenceLabels[item.reminder.repeat.kind]}
          </span>}
          {plan && <span className="inline-flex min-w-0 items-center gap-1.5 text-[var(--tb-muted)]">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-[var(--tb-warm)]/75" />
            <span className="[overflow-wrap:anywhere]">{plan.title}</span>
          </span>}
          {category && <span className="inline-flex min-w-0 items-center rounded-[5px] bg-[var(--tb-surface-2)]/80 px-1.5 py-0 text-[11.5px] text-[var(--tb-muted)]">
            <span className="max-w-full [overflow-wrap:anywhere]">{category.name}</span>
          </span>}
          {progress && (children.length > 0 ? <button type="button" aria-expanded={!closed} className="inline-flex min-h-5 cursor-pointer items-center gap-1 rounded-[5px] border-0 bg-[var(--tb-surface-2)]/80 px-1.5 font-[inherit] text-[11.5px] text-[var(--tb-muted)] tabular-nums transition-colors hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]"
            onClick={() => { void call('fold', { id: item.id, closed: !closed }) }}>
            <Icon name="chevron" className={'size-3 transition-transform ' + (closed ? '' : 'rotate-90')} />子任务 {progress.done}/{progress.total}
          </button> : <span className="text-[11.5px] text-[var(--tb-subtle)] tabular-nums">子任务 {progress.done}/{progress.total}</span>)}
        </div>}
      </div>
      <div className={'-my-0.5 flex shrink-0 items-center gap-0.5 ' + reveal}>
        {!item.done && !item.parentId && <IconButton label="添加子任务" onClick={() => open({ type: 'todo', parent: item.id })}><Icon name="plus" /></IconButton>}
        {!item.done && <IconButton label="顺延到今日" onClick={() => { void call('postpone', { ids: [item.id] }) }}><Icon name="down" /></IconButton>}
        <IconButton label={'编辑 ' + item.text} onClick={() => open({ type: 'todo', id: item.id })}><Icon name="edit" /></IconButton>
      </div>
    </div>
    {!closed && children.length > 0 && <div className={'mb-1.5 ml-6 border-0 border-l border-solid border-[var(--tb-border)] pl-3 ' + dividers}>
      {children.map(subtask => <TodoRow key={subtask.item.id} entry={subtask} context={context} child />)}
    </div>}
  </article>
}

function TaskRows({ group, context }: { group?: TaskGroup; context: RowContext }) {
  return <div className={dividers}>{group?.roots.map(entry => <TodoRow key={entry.item.id} entry={entry} context={context}
    children={group.subtasksByParentId.get(entry.item.id)} />)}</div>
}

function TaskSheet({ title, group, context, count, folded, onFold }: {
  title: string; group?: TaskGroup; context: RowContext; count?: number; folded?: boolean; onFold?: () => void
}) {
  const rowCount = count ?? group?.roots.length
  return <section className="min-w-0">
    <div className="mb-1 flex items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border)] px-2 pb-2">
      {onFold ? <button type="button" aria-expanded={!folded} onClick={onFold}
        className="flex min-h-6 w-full cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-0 font-[inherit] text-left text-[12.5px] font-semibold text-[var(--tb-muted)] transition-colors hover:text-[var(--tb-text)]">
        <Icon name="chevron" className={'size-3.5 transition-transform ' + (folded ? '' : 'rotate-90')} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
        {rowCount !== undefined && <span className="ml-1 text-[11.5px] font-normal text-[var(--tb-subtle)] tabular-nums">{rowCount}</span>}
      </button> : <div className="flex min-w-0 items-center gap-2">
        <h3 className="m-0 text-[12.5px] font-semibold text-[var(--tb-muted)] [overflow-wrap:anywhere]">{title}</h3>
        {rowCount !== undefined && <span className="text-[11.5px] text-[var(--tb-subtle)] tabular-nums">{rowCount}</span>}
      </div>}
    </div>
    {!folded && (group?.roots.length ? <TaskRows {...{ group, context }} /> : <p className={muted + ' px-2 py-3'}>暂无待办</p>)}
  </section>
}

const QuickAddBar = memo(function QuickAddBar({ input, call, open }: { input: RefObject<HTMLInputElement | null>; call: Call; open: Open }) {
  const [quick, setQuick] = useState('')
  const [adding, setAdding] = useState(false)
  const value = useRef('')
  function update(next: string) {
    value.current = next
    setQuick(next)
  }
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!quick.trim() || adding) return
    setAdding(true)
    try {
      await call('saveTodo', { text: quick.trim() })
      if (value.current === quick) update('')
      input.current?.focus()
    } catch { /* The RPC wrapper displays the message and the draft stays available. */ }
    finally { setAdding(false) }
  }
  return <form className="col-span-full row-start-2 flex min-w-0 items-center gap-1.5 rounded-[12px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-2.5 py-1.5 shadow-[var(--tb-shadow-sm)] transition-[border-color,box-shadow] duration-150 motion-reduce:transition-none hover:border-[var(--tb-control-border)] focus-within:border-[var(--tb-warm)] focus-within:ring-3 focus-within:ring-[var(--tb-warm-surface)]"
    onSubmit={event => { void add(event) }}>
    <span aria-hidden="true" className="ml-0.5 hidden shrink-0 text-[var(--tb-subtle)] min-[420px]:inline-flex"><Icon name="plus" /></span>
    <Input ref={input} aria-label="快速添加待办" value={quick} onChange={event => update(event.target.value)} placeholder="输入待办，回车直接添加到今日…"
      className="min-w-0 flex-1 !border-0 !bg-transparent !px-1.5 !py-1 !shadow-none !ring-0 focus:!outline-none" />
    <Button type="submit" tone="quiet" aria-label="快速添加" disabled={!quick.trim() || adding} className="!min-h-7 !gap-1 !px-1.5 disabled:!opacity-65">
      <kbd className="hidden rounded-[5px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-bg)] px-1.5 py-0.5 font-[family-name:var(--tb-mono)] text-[10.5px] font-normal text-[var(--tb-muted)] min-[420px]:inline">Enter</kbd>
      <Icon name="send" className="min-[420px]:hidden" />
    </Button>
    <span aria-hidden="true" className="hidden h-4 w-px shrink-0 bg-[var(--tb-border-strong)] min-[420px]:block" />
    <Button type="button" tone="quiet" className="!min-h-7 !gap-1 !px-2 text-[var(--tb-muted)]" onClick={() => open({ type: 'todo' })}><Icon name="plus" />详细新建</Button>
  </form>
})

function habitStatus(item: Habit, today: string) {
  const checks = new Set(item.completedDates)
  const checked = checks.has(today)
  let streak = 0
  if (item.frequencyKind === 'daily') {
    for (let day = checked ? today : addDays(today, -1); checks.has(day); day = addDays(day, -1)) streak++
  }
  return { item, checked, streak }
}

function TaskContext({ state, index, call, open }: ViewProps & { index: TaskIndex }) {
  const [expanded, setExpanded] = useState(false)
  const [archived, setArchived] = useState(false)
  const { today } = state
  const { active, archivedHabits } = useMemo(() => {
    const active: ReturnType<typeof habitStatus>[] = []
    const archivedHabits: typeof active = []
    for (const item of state.docs.todos.habits) {
      if (live(item)) (item.archived ? archivedHabits : active).push(habitStatus(item, today))
    }
    return { active, archivedHabits }
  }, [state.docs.todos.habits, today])
  const showingArchive = archived && archivedHabits.length > 0
  const habits = showingArchive ? archivedHabits : active
  const checkedCount = active.filter(habit => habit.checked).length
  return <aside data-task-context className="row-start-1 min-w-0 min-[1060px]:col-start-2 min-[1060px]:w-[296px]">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)} className="flex min-h-9 w-full cursor-pointer items-center gap-2 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-1.5 font-[inherit] text-left text-[13px] font-medium text-[var(--tb-text)] shadow-[var(--tb-shadow-sm)] min-[1060px]:hidden">
      <Icon name="chevron" className={expanded ? 'rotate-90' : ''} /><span>习惯与分类</span><span className="ml-auto text-[12px] font-normal text-[var(--tb-muted)] tabular-nums">{checkedCount}/{active.length} 已打卡</span>
    </button>
    <div className={(expanded ? 'mt-3 grid' : 'hidden') + ' min-w-0 gap-4 min-[1060px]:mt-0 min-[1060px]:grid'}>
      <Card className="min-w-0 !p-4">
        <Section title="每日习惯打卡" actions={<span className="text-[12px] font-medium text-[var(--tb-warm)] tabular-nums">{checkedCount}/{active.length}</span>}>
          <div className={dividers}>{habits.map(({ item, checked, streak }) => <div key={item.id} className="group/row flex min-w-0 items-center gap-1.5 py-2">
            <Checkbox shape="circle" className="min-w-0 flex-1" aria-label={'打卡 ' + item.name} disabled={item.archived} checked={checked}
              onChange={() => { void call('checkHabit', { id: item.id, day: today }) }}><span className={'min-w-0 [overflow-wrap:anywhere] ' + (checked ? 'text-[var(--tb-muted)] line-through' : 'text-[var(--tb-text)]')}>{item.name}</span></Checkbox>
            {streak > 0 && <span className="shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--tb-warm)] tabular-nums" title="连续打卡">{streak} 天</span>}
            <IconButton className={reveal} label={'编辑习惯 ' + item.name} onClick={() => open({ type: 'habit', id: item.id })}><Icon name="edit" /></IconButton>
          </div>)}</div>
          {habits.length === 0 && <p className={muted}>暂无习惯</p>}
          <div className="-ml-2 flex flex-wrap gap-1 pt-0.5">
            <Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[12.5px]" onClick={() => open({ type: 'habit' })}><Icon name="plus" />新建习惯</Button>
            {archivedHabits.length > 0 && <Button tone="quiet" className="!min-h-7 !px-2 !text-[12.5px]" aria-pressed={showingArchive} onClick={() => setArchived(value => !value)}>{showingArchive ? '当前习惯' : '已归档'}</Button>}
          </div>
        </Section>
      </Card>
      <Card className="min-w-0 !p-4">
        <Section title="分类管理" actions={<Button tone="quiet" className="-mr-2 !min-h-7 !gap-1 !px-2 !text-[12.5px]" onClick={() => open({ type: 'category' })}><Icon name="plus" />新建分类</Button>}>
          <div className={dividers + ' text-[13.5px]'}>
            <div className="flex min-h-9 items-center gap-2 py-1.5">
              <span className={contentText + ' text-[var(--tb-text)]'}>收件箱</span>
              <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{index.allByCategory.get(null)?.length ?? 0}</span>
              <span aria-hidden="true" className="size-7 shrink-0" />
            </div>
            {index.categories.map(item => <div key={item.id} className="group/row flex min-w-0 items-center gap-2 py-1.5">
              <span className={contentText + ' text-[var(--tb-text)]'}>{item.name}</span>
              <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{index.allByCategory.get(item.id)?.length ?? 0}</span>
              <IconButton className={reveal} label={'编辑分类 ' + item.name} onClick={() => open({ type: 'category', id: item.id })}><Icon name="edit" /></IconButton>
            </div>)}
          </div>
        </Section>
      </Card>
    </div>
  </aside>
}

const todayLabel = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' })

export function Tasks({ input, state, call, open }: ViewProps & { input: RefObject<HTMLInputElement | null> }) {
  const [tab, setTab] = useState('today')
  const [doneOpen, setDoneOpen] = useState(false)
  const data = state.docs.todos
  const index = useMemo(() => indexTasks(data, state.today, Date.now()), [data, state.today])
  const folded = useMemo(() => new Set(state.settings.collapsedTasks), [state.settings.collapsedTasks])
  const context = { index, folded, call, open }
  const all = tab === 'all'
  const groups = all ? index.all : index.today
  const done = all ? index.done : index.doneToday
  const doneCount = all ? index.doneCount : index.doneTodayCount
  const showInbox = groups.has(null)
  const showCategory = (id: string) => all || groups.has(id)
  const panel = <div className="grid min-w-0 items-start gap-6 min-[1060px]:grid-cols-[minmax(0,1fr)_296px]">
    <div data-task-stream className="row-start-2 grid min-w-0 gap-5 min-[1060px]:row-start-1">
      {index.legacy && <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-[10px] border border-solid border-[var(--tb-warning)]/20 bg-[var(--tb-warning-surface)] px-3.5 py-2.5 text-[13px]">
        <Icon name="alert" className="text-[var(--tb-warning)]" /><span className="min-w-0 flex-1 font-medium text-[var(--tb-warning)]">发现旧版周或月待办</span>
        <div className="flex flex-wrap gap-1"><Button tone="quiet" onClick={() => { void call('migrate', { destination: 'plan' }) }}>转为规划</Button>
          <Button tone="quiet" onClick={() => { void call('migrate', { destination: 'backlog' }) }}>移入收件箱</Button></div>
      </div>}
      {!all && index.overdue.length > 0 && <div className="min-w-0 rounded-[12px] border border-solid border-[var(--tb-warning)]/18 bg-[var(--tb-warning-surface)] px-2.5 py-3 [&>section>div:first-child]:px-2">
        <Section title="往日遗留" actions={<Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[12.5px] !text-[var(--tb-warning)]" onClick={() => { void call('postpone', { ids: index.overdue.map(({ item }) => item.id) }) }}>
          <Icon name="down" />顺延到今日
        </Button>}><TaskRows group={index.overdueGroup} context={context} /></Section>
      </div>}
      {showInbox && <TaskSheet title="收件箱" group={groups.get(null)} context={context} folded={all && data.inboxCollapsed}
        onFold={all ? () => { void call('fold', { kind: 'inbox', closed: !data.inboxCollapsed }) } : undefined} />}
      {index.categories.map(category => showCategory(category.id) && <TaskSheet key={category.id} title={category.name} group={groups.get(category.id)}
        context={context} folded={all && category.collapsed} onFold={all ? () => { void call('fold', { kind: 'category', id: category.id, closed: !category.collapsed }) } : undefined} />)}
      {(all ? index.pendingCount === 0 : groups.size === 0 && index.overdue.length === 0) && <Blank title={all ? '没有未完成待办' : '今日没有待办'} />}
      {state.settings.showDone && doneCount > 0 && <TaskSheet title="已完成" count={doneCount} group={done} context={context} folded={!doneOpen} onFold={() => setDoneOpen(value => !value)} />}
    </div>
    <TaskContext {...{ state, index, call, open }} />
  </div>
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-4 min-[840px]:gap-y-5 [&>[role=tabpanel]]:col-span-full [&>[role=tabpanel]]:min-w-0">
    <PageTitle detail={<time dateTime={state.today}>{todayLabel.format(new Date(state.today + 'T12:00:00'))}</time>}>待办</PageTitle>
    <QuickAddBar {...{ input, call, open }} />
    <Tabs label="待办范围" value={tab} onChange={setTab} items={[
      { id: 'today', label: '今日', content: panel }, { id: 'all', label: '全部', content: panel },
    ]} />
  </div>
}

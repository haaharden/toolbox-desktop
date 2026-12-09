import { useState } from 'react'
import { Button, Checkbox, IconButton, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan } from '../model'
import { DragGrip, DropLine, sortByOrder, useSortableList } from './dnd'
import { Icon } from './icons'
import { appendGroup, dividers, listCard, muted, PointBadge, quiet } from './shared'
import type { Call, OpenDrawer, ViewProps } from './shared'

const planColorVar: Record<string, string> = {
  pine: 'var(--tb-plan-pine)',
  terracotta: 'var(--tb-plan-terracotta)',
  amber: 'var(--tb-plan-amber)',
  slate: 'var(--tb-plan-slate)',
  indigo: 'var(--tb-plan-indigo)',
  rose: 'var(--tb-plan-rose)',
}

function PlanRow({ item, nested, pending, onToggle, openDrawer, call, toast, sortable, onReorderSubplans }: {
  item: Plan
  nested?: Plan[]
  pending: string[]
  onToggle: (id: string, done: boolean) => void
  openDrawer: OpenDrawer
  call: Call
  toast?: (text: string) => void
  sortable?: ReturnType<typeof useSortableList>
  onReorderSubplans?: (nextIds: string[]) => void
}) {
  const done = planDone(item)
  const totalMilestones = item.milestones.length
  const doneMilestones = item.milestones.filter(m => m.done).length
  const note = item.note.trim()
  const hasSecondary = Boolean(note) || totalMilestones > 0
  const subList = nested ?? []
  const subSort = useSortableList('plan:sub:' + item.id, subList.map(row => row.id), nextIds => onReorderSubplans?.(nextIds), !onReorderSubplans)
  const dragging = sortable?.isDragging(item.id) ?? false
  const dropPos = sortable?.dropPosition(item.id) ?? null
  const canDrag = Boolean(sortable)

  return <div data-plan-id={item.id}
    {...(sortable ? sortable.itemProps(item.id) : {})}
    className={'relative min-w-0 transition-opacity duration-150 ' + (dragging ? 'opacity-40' : '')}>
    <DropLine position={dropPos} />
    <div className={'group/row relative grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 pr-3.5 pl-4 transition-colors duration-100 hover:bg-[var(--tb-row-hover)] ' +
      (hasSecondary ? 'items-start py-3' : 'min-h-[44px] items-center py-2.5')}>
      {canDrag && <DragGrip className={hasSecondary ? '!top-[16px] !translate-y-0' : ''} />}
      <span className={'flex items-center ' + (hasSecondary ? 'mt-[2.5px]' : '')}>
        <Checkbox tone={done ? 'success' : 'default'} aria-label={'完成规划 ' + item.title} checked={done} disabled={pending.includes(item.id)}
          onChange={e => onToggle(item.id, e.currentTarget.checked)} />
      </span>
      <div className={'flex min-w-0 flex-wrap justify-between gap-x-3 gap-y-1 ' + (hasSecondary ? 'items-start' : 'items-center')}>
        <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
          className="grid min-w-[min(10rem,100%)] flex-1 cursor-pointer gap-1 border-0 bg-transparent p-0 text-left font-[inherit] text-[var(--tb-text)] [overflow-wrap:anywhere]">
          <span className={'text-[14px] leading-[22px] ' + (done ? 'text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]' : 'font-medium text-[var(--tb-text)]')}>
            {item.title}
          </span>
          {note && <span className="line-clamp-2 text-[12.5px] leading-[1.55] whitespace-pre-wrap text-[var(--tb-muted)]">{note}</span>}
          {totalMilestones > 0 && <span className="mt-0.5 inline-flex w-fit items-center gap-2 text-[11.5px] tabular-nums text-[var(--tb-muted)]">
            <span className="h-[3.5px] w-14 overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
              <span className="block h-full rounded-full bg-[var(--tb-success)] transition-[width] duration-200"
                style={{ width: `${Math.round((doneMilestones / totalMilestones) * 100)}%` }} />
            </span>
            <span>里程碑 {doneMilestones}/{totalMilestones}</span>
          </span>}
        </button>
        <div className={'ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5 ' + (hasSecondary ? '-my-[1px]' : '')}>
          <PointBadge points={item.rewardPoints} />
          {!done && <Button tone="quiet" className="!min-h-[24px] !gap-1 !rounded-[7px] !px-2 !py-0 !text-[11.5px] !font-medium !text-[var(--tb-subtle)] transition-[color,background-color] duration-150 group-hover/row:!text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)] hover:!text-[var(--tb-warm)]" onClick={() => {
            void call('sendPlan', { id: item.id }).then(() => toast?.('已加入待办'), () => {})
          }}>→ 今日</Button>}
        </div>
      </div>
    </div>
    {subList.length > 0 && <div className={'min-w-0 border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/55 pl-6 ' + dividers}>
      {subList.map(sub => <PlanRow key={sub.id} item={sub} sortable={subList.length > 1 ? subSort : undefined}
        {...{ pending, onToggle, openDrawer, call, toast }} />)}
    </div>}
  </div>
}

export function Plans({ state, call, open, openDrawer, toast, selected, onSelect }: ViewProps & {
  openDrawer: OpenDrawer; selected: string; onSelect: (id: string) => void
}) {
  const [pending, setPending] = useState<string[]>([])
  const [quickTitle, setQuickTitle] = useState('')
  const [adding, setAdding] = useState(false)
  const plans = state.docs.todos.plans.filter(row => live(row) && row.status !== 'archived')
  const categories = sortByOrder(plans.filter(row => row.parentId === null))
  const category = categories.find(row => row.id === selected) ?? categories[0]

  const childrenByParent = new Map<string, Plan[]>()
  for (const row of plans) {
    if (row.parentId) appendGroup(childrenByParent, row.parentId, row)
  }
  for (const [parentId, items] of childrenByParent) {
    childrenByParent.set(parentId, sortByOrder(items))
  }

  const children = category ? (childrenByParent.get(category.id) ?? []) : []
  const doneChildren = children.filter(planDone).length

  const reorderPlans = (nextIds: string[]) => {
    void call('reorder', { kind: 'plan', ids: nextIds }).catch(() => {})
  }
  const catSortable = useSortableList('plan:root', categories.map(c => c.id), reorderPlans)
  const itemSortable = useSortableList('plan:cat:' + (category?.id ?? ''), children.map(c => c.id), reorderPlans)

  const toggle = (id: string, done: boolean) => {
    setPending(ids => [...ids, id])
    void call('togglePlan', { id, done }).catch(() => {}).finally(() => setPending(ids => ids.filter(item => item !== id)))
  }

  async function addQuickPlan() {
    const title = quickTitle.trim()
    if (!title || !category || adding) return
    setAdding(true)
    try {
      await call('savePlan', { title, note: '', parentId: category.id, rewardPoints: 0 })
      setQuickTitle('')
      toast?.('已添加规划')
    } catch { /* RPC wrapper shows error */ }
    finally { setAdding(false) }
  }

  return <div data-plans-view className="grid min-w-0 items-start gap-5 @min-[680px]/workspace:grid-cols-[232px_minmax(0,1fr)]">
    <aside className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">分类</h2>
          <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{categories.length}</span>
        </div>
        <Button tone="quiet" className={quiet} onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建</Button>
      </div>
      <div className="p-2">
        {categories.length === 0 ? <p className={muted + ' px-2 py-1.5 text-[12.5px]'}>还没有分类。</p>
          : <div className="grid min-w-0 gap-0.5">
            {categories.map(item => {
              const active = category?.id === item.id
              const items = childrenByParent.get(item.id) ?? []
              const doneCount = items.filter(planDone).length
              const ratio = items.length ? Math.round((doneCount / items.length) * 100) : 0
              const dotColor = planColorVar[item.color] ?? 'var(--tb-warm)'
              const dragging = catSortable.isDragging(item.id)
              return <div key={item.id} {...catSortable.itemProps(item.id)}
                className={'group/row relative min-w-0 transition-opacity duration-150 ' + (dragging ? 'opacity-40' : '')}>
                <DropLine position={catSortable.dropPosition(item.id)} />
                <button type="button" data-plan-category={item.id} aria-pressed={active}
                  onClick={() => onSelect(item.id)}
                  className={'relative grid w-full min-w-0 cursor-pointer gap-1.5 rounded-[9px] border border-solid px-2.5 py-2 text-left font-[inherit] transition-[background-color,border-color,box-shadow] duration-150 ' +
                    (active
                      ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] shadow-[var(--tb-segment-shadow)]'
                      : 'border-transparent bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
                  {categories.length > 1 && <DragGrip className="!left-[1px]" />}
                  <div className="flex min-w-0 items-center gap-2">
                    <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
                    <span className={'min-w-0 flex-1 text-[13.5px] leading-snug [overflow-wrap:anywhere] ' + (active ? 'font-semibold text-[var(--tb-text)]' : 'font-medium text-[var(--tb-text)]/85')}>
                      {item.title}
                    </span>
                    <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-muted)]">
                      {items.length > 0 ? `${doneCount}/${items.length}` : '0'}
                    </span>
                  </div>
                  {items.length > 0 && <div aria-hidden="true" className="h-[2px] overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
                    <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${ratio}%`, backgroundColor: dotColor }} />
                  </div>}
                </button>
              </div>
            })}
          </div>}
      </div>
    </aside>

    {category ? <section className={listCard}>
      <header className="grid min-w-0 gap-1.5 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-5 py-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: planColorVar[category.color] ?? 'var(--tb-warm)' }} />
            <h1 className="m-0 min-w-0 font-[family-name:var(--tb-display)] text-[17px] leading-[1.3] font-semibold tracking-[-0.015em] text-[var(--tb-text)] [overflow-wrap:anywhere]">
              {category.title}
            </h1>
            <PointBadge points={category.rewardPoints} />
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {children.length > 0 && <div className="inline-flex items-center gap-2 rounded-full border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-1 text-[11.5px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">
              <span>{doneChildren}/{children.length}</span>
              <span aria-hidden="true" className="h-[3.5px] w-12 overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
                <span className="block h-full rounded-full bg-[var(--tb-success)] transition-[width] duration-200"
                  style={{ width: `${Math.round((doneChildren / children.length) * 100)}%` }} />
              </span>
            </div>}
            <IconButton label={'编辑分类 ' + category.title} className={quiet} onClick={() => openDrawer({ kind: 'plan', id: category.id })}><Icon name="edit" /></IconButton>
            <Button tone="primary" className="!min-h-[28px] !rounded-[8px] !px-2.5 !py-0.5 !text-[12px]" onClick={() => open({ type: 'plan', parent: category.id })}><Icon name="plus" className="size-3.5" />添加规划</Button>
          </div>
        </div>
        {category.note && <p className="m-0 pl-5 text-[12.5px] leading-[1.55] whitespace-pre-wrap text-[var(--tb-muted)] [overflow-wrap:anywhere]">{category.note}</p>}
      </header>

      {children.length === 0 ? <div className="px-5 py-6">
        <p className="m-0 text-[13.5px] font-medium text-[var(--tb-text)]">还没有具体规划</p>
        <p className={muted + ' mt-1 !text-[12.5px]'}>在下方直接输入回车添加，或点击右上角「添加规划」补充备注与加分。</p>
      </div> : <div className={dividers}>
        {children.map(item => <PlanRow key={item.id} item={item} nested={childrenByParent.get(item.id)}
          sortable={children.length > 1 ? itemSortable : undefined}
          onReorderSubplans={reorderPlans}
          pending={pending} onToggle={toggle} openDrawer={openDrawer} call={call} toast={toast} />)}
      </div>}

      <form onSubmit={event => { event.preventDefault(); void addQuickPlan() }}
        className="flex min-w-0 items-center gap-2.5 border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/65 py-2 pr-4 pl-4 transition-colors focus-within:bg-[var(--tb-surface-subtle)]">
        <Icon name="plus" className="size-3.5 text-[var(--tb-subtle)]" />
        <Input aria-label={'快速添加到 ' + category.title} placeholder={`在「${category.title}」下快速添加规划，Enter 确认…`}
          value={quickTitle} readOnly={adding} onChange={e => setQuickTitle(e.currentTarget.value)}
          className="min-w-0 flex-1 !border-0 !bg-transparent !px-1 !py-1 !text-[13.5px] !shadow-none !ring-0" />
        {quickTitle.trim() && <Button type="submit" tone="primary" disabled={adding} className="!min-h-[26px] !px-2.5 !py-0.5 !text-[12px]">添加</Button>}
      </form>
    </section> : <div className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]">
          <Icon name="plans" className="size-4.5" />
        </div>
        <div className="grid gap-0.5">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">建立你的规划分类</h2>
          <p className={muted + ' !text-[12.5px]'}>先新建一个分类（如工作、学习、生活），再把长期目标拆成清晰的可执行项。</p>
        </div>
      </div>
      <Button tone="primary" onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建分类</Button>
    </div>}
  </div>
}

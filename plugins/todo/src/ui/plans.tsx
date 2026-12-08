import { useState } from 'react'
import { Button, Checkbox, IconButton, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan } from '../model'
import { Icon } from './icons'
import { appendGroup, dividers, muted, PointBadge, quiet, reveal } from './shared'
import type { Call, OpenDrawer, ViewProps } from './shared'

const planColorVar: Record<string, string> = {
  pine: 'var(--tb-plan-pine)',
  terracotta: 'var(--tb-plan-terracotta)',
  amber: 'var(--tb-plan-amber)',
  slate: 'var(--tb-plan-slate)',
  indigo: 'var(--tb-plan-indigo)',
  rose: 'var(--tb-plan-rose)',
}

function PlanRow({ item, nested, pending, onToggle, openDrawer, call, toast }: {
  item: Plan
  nested?: Plan[]
  pending: string[]
  onToggle: (id: string, done: boolean) => void
  openDrawer: OpenDrawer
  call: Call
  toast?: (text: string) => void
}) {
  const done = planDone(item)
  const totalMilestones = item.milestones.length
  const doneMilestones = item.milestones.filter(m => m.done).length
  return <div data-plan-id={item.id} className="min-w-0">
    <div className="group/row grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-3 rounded-[10px] px-3 py-3.5 transition-colors duration-150 hover:bg-[var(--tb-nav-hover)]">
      <span className="pt-[3px]">
        <Checkbox tone={done ? 'success' : 'default'} aria-label={'完成规划 ' + item.title} checked={done} disabled={pending.includes(item.id)}
          onChange={e => onToggle(item.id, e.currentTarget.checked)} />
      </span>
      <div className="flex min-w-0 flex-wrap items-start gap-x-2.5 gap-y-1.5">
        <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
          className="grid min-w-[min(10rem,100%)] flex-1 cursor-pointer gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] text-[var(--tb-text)] [overflow-wrap:anywhere]">
          <span className={'text-[14.5px] leading-[1.5] ' + (done ? 'text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]' : 'font-medium text-[var(--tb-text)]')}>
            {item.title}
          </span>
          {item.note && <span className="line-clamp-2 text-[13px] leading-[1.6] whitespace-pre-wrap text-[var(--tb-muted)]">{item.note}</span>}
          {totalMilestones > 0 && <span className="inline-flex w-fit items-center gap-2 pt-0.5 text-[11.5px] tabular-nums text-[var(--tb-muted)]">
            <span className="h-[4px] w-14 overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
              <span className="block h-full rounded-full bg-[var(--tb-success)] transition-[width] duration-200"
                style={{ width: `${Math.round((doneMilestones / totalMilestones) * 100)}%` }} />
            </span>
            <span>里程碑 {doneMilestones}/{totalMilestones}</span>
          </span>}
        </button>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 pt-0.5">
          <PointBadge points={item.rewardPoints} />
          {!done && <Button tone="quiet" className={quiet + ' ' + reveal + ' !text-[var(--tb-warm)] hover:!bg-[var(--tb-warm-surface)]'} onClick={() => {
            void call('sendPlan', { id: item.id }).then(() => toast?.('已加入待办'), () => {})
          }}>→ 今日</Button>}
        </div>
      </div>
    </div>
    {nested && nested.length > 0 && <div className="ml-6 mt-0.5 min-w-0 border-0 border-l-2 border-solid border-[var(--tb-border)] pl-2">
      {nested.map(sub => <PlanRow key={sub.id} item={sub} {...{ pending, onToggle, openDrawer, call, toast }} />)}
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
  const categories = plans.filter(row => row.parentId === null)
  const category = categories.find(row => row.id === selected) ?? categories[0]

  const childrenByParent = new Map<string, Plan[]>()
  for (const row of plans) {
    if (row.parentId) appendGroup(childrenByParent, row.parentId, row)
  }

  const children = category ? (childrenByParent.get(category.id) ?? []) : []
  const doneChildren = children.filter(planDone).length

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

  return <div data-plans-view className="grid min-w-0 items-start gap-6 @min-[680px]/workspace:grid-cols-[232px_minmax(0,1fr)]">
    <aside className="grid min-w-0 gap-3 rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5 shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 px-1">
        <div className="flex items-center gap-1.5">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[14px] font-semibold text-[var(--tb-text)]">分类</h2>
          <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-[var(--tb-muted)]">{categories.length}</span>
        </div>
        <Button tone="quiet" className={quiet} onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建分类</Button>
      </div>
      {categories.length === 0 ? <p className={muted + ' px-1 text-[13px]'}>还没有分类。</p>
        : <div className="grid min-w-0 gap-1">
          {categories.map(item => {
            const active = category?.id === item.id
            const items = childrenByParent.get(item.id) ?? []
            const doneCount = items.filter(planDone).length
            const ratio = items.length ? Math.round((doneCount / items.length) * 100) : 0
            const dotColor = planColorVar[item.color] ?? 'var(--tb-warm)'
            return <button key={item.id} type="button" data-plan-category={item.id} aria-pressed={active}
              onClick={() => onSelect(item.id)}
              className={'grid min-w-0 cursor-pointer gap-1.5 rounded-[10px] border border-solid px-2.5 py-2.5 text-left font-[inherit] transition-[background-color,border-color,box-shadow] duration-150 ' +
                (active
                  ? 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] shadow-[var(--tb-shadow-xs)]'
                  : 'border-transparent bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
              <div className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
                <span className={'min-w-0 flex-1 text-[13.5px] leading-snug [overflow-wrap:anywhere] ' + (active ? 'font-semibold text-[var(--tb-text)]' : 'font-medium text-[var(--tb-text)]/85')}>
                  {item.title}
                </span>
                <span className="shrink-0 text-[11.5px] tabular-nums text-[var(--tb-muted)]">
                  {items.length > 0 ? `${doneCount}/${items.length}` : '0'}
                </span>
              </div>
              {items.length > 0 && <div aria-hidden="true" className="h-[2.5px] w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
                <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${ratio}%`, backgroundColor: dotColor }} />
              </div>}
            </button>
          })}
        </div>}
    </aside>

    {category ? <section className="grid min-w-0 gap-4">
      <header className="grid min-w-0 gap-2.5 pb-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: planColorVar[category.color] ?? 'var(--tb-warm)' }} />
          <h1 className="m-0 min-w-0 flex-1 font-[family-name:var(--tb-display)] text-[22px] leading-[1.25] font-semibold tracking-[-0.02em] text-[var(--tb-text)] [overflow-wrap:anywhere]">
            {category.title}
          </h1>
          <PointBadge points={category.rewardPoints} size="md" />
          <IconButton label={'编辑分类 ' + category.title} className={quiet} onClick={() => openDrawer({ kind: 'plan', id: category.id })}><Icon name="edit" /></IconButton>
          <Button tone="primary" className="!min-h-8 !px-3 !text-[12.5px]" onClick={() => open({ type: 'plan', parent: category.id })}><Icon name="plus" className="size-3.5" />添加规划</Button>
        </div>
        {category.note && <p className="m-0 max-w-[60ch] text-[13.5px] leading-[1.65] whitespace-pre-wrap text-[var(--tb-muted)] [overflow-wrap:anywhere]">{category.note}</p>}
        {children.length > 0 && <div className="flex min-w-0 items-center gap-3 pt-0.5 text-[12px] tabular-nums text-[var(--tb-muted)]">
          <span>已完成 {doneChildren} / {children.length} 项</span>
          <div aria-hidden="true" className="h-[4px] max-w-[160px] flex-1 overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
            <div className="h-full rounded-full bg-[var(--tb-success)] transition-[width] duration-200"
              style={{ width: `${Math.round((doneChildren / children.length) * 100)}%` }} />
          </div>
        </div>}
      </header>

      <form onSubmit={event => { event.preventDefault(); void addQuickPlan() }}
        className="flex min-w-0 items-center gap-2 rounded-[11px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-3 py-1.5 shadow-[var(--tb-shadow-xs)] transition-[border-color,box-shadow] focus-within:border-[var(--tb-warm)] focus-within:ring-3 focus-within:ring-[var(--tb-warm-surface)]">
        <Icon name="plus" className="size-4 text-[var(--tb-subtle)]" />
        <Input aria-label={'快速添加到 ' + category.title} placeholder={`在「${category.title}」下快速添加规划…`}
          value={quickTitle} readOnly={adding} onChange={e => setQuickTitle(e.currentTarget.value)}
          className="min-w-0 flex-1 !border-0 !bg-transparent !px-1 !py-1.5 !text-[14px] !shadow-none !ring-0" />
        {quickTitle.trim() && <Button type="submit" tone="neutral" disabled={adding} className="!min-h-7 !px-2.5 !text-[12px]">添加</Button>}
      </form>

      {children.length === 0 ? <div className="grid min-w-0 justify-items-start gap-2 rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-6 py-7 shadow-[var(--tb-shadow-sm)]">
        <h3 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">还没有具体规划</h3>
        <p className={muted}>在上方输入第一项规划，或点击「添加规划」补充备注与完成加分。</p>
      </div> : <div className={'rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-2 shadow-[var(--tb-shadow-sm)] ' + dividers}>
        {children.map(item => <PlanRow key={item.id} item={item} nested={childrenByParent.get(item.id)}
          pending={pending} onToggle={toggle} openDrawer={openDrawer} call={call} toast={toast} />)}
      </div>}
    </section> : <div className="grid min-w-0 justify-items-start gap-3 rounded-[14px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-6 py-8 shadow-[var(--tb-shadow-sm)]">
      <div className="grid size-10 place-items-center rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]">
        <Icon name="plans" className="size-5" />
      </div>
      <div className="grid gap-1">
        <h2 className="m-0 font-[family-name:var(--tb-display)] text-[16px] font-semibold text-[var(--tb-text)]">建立你的规划分类</h2>
        <p className={muted}>先新建一个分类（如工作、学习、生活），再把长期目标拆成清晰的可执行项。</p>
      </div>
      <Button tone="primary" onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建分类</Button>
    </div>}
  </div>
}

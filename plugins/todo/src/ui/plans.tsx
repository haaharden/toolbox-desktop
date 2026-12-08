import { useState } from 'react'
import { Button, Checkbox, IconButton } from '@toolbox/ui'
import { live, planDone } from '../model'
import { Icon } from './icons'
import { dividers, muted, PointBadge, quiet, reveal } from './shared'
import type { OpenDrawer, ViewProps } from './shared'

export function Plans({ state, call, open, openDrawer, toast, selected, onSelect }: ViewProps & {
  openDrawer: OpenDrawer; selected: string; onSelect: (id: string) => void
}) {
  const [pending, setPending] = useState<string[]>([])
  const plans = state.docs.todos.plans.filter(row => live(row) && row.status !== 'archived')
  const categories = plans.filter(row => row.parentId === null)
  const category = categories.find(row => row.id === selected) ?? categories[0]
  const children = category ? plans.filter(row => row.parentId === category.id) : []
  return <div data-plans-view className="grid min-w-0 items-start gap-x-7 gap-y-5 @min-[640px]/workspace:grid-cols-[204px_minmax(0,1fr)]">
    <aside className="grid min-w-0 gap-2 @min-[640px]/workspace:border-0 @min-[640px]/workspace:border-r @min-[640px]/workspace:border-solid @min-[640px]/workspace:border-[var(--tb-border)] @min-[640px]/workspace:pr-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
        <h2 className="m-0 text-[13px] font-semibold">分类</h2>
        <Button tone="quiet" className={quiet} onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建分类</Button>
      </div>
      <div className="grid min-w-0 gap-0.5">
        {categories.map(item => <button key={item.id} type="button" data-plan-category={item.id} aria-pressed={category?.id === item.id}
          onClick={() => onSelect(item.id)} className={'flex min-w-0 cursor-pointer items-center gap-2 rounded-md border-0 px-2 py-2 text-left text-[13px] text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)] ' +
            (category?.id === item.id ? 'bg-[var(--tb-nav-active)] font-semibold' : 'bg-transparent')}>
          <Icon name="folder" className="size-3.5 shrink-0 text-[var(--tb-muted)]" />
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{item.title}</span>
        </button>)}
      </div>
    </aside>
    {category ? <section className="grid min-w-0 gap-3">
      <header className="grid min-w-0 gap-2 pb-1">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="m-0 min-w-0 flex-1 text-lg font-semibold [overflow-wrap:anywhere]">{category.title}</h2>
          <PointBadge points={category.rewardPoints} />
          <IconButton label={'编辑分类 ' + category.title} className={quiet} onClick={() => openDrawer({ kind: 'plan', id: category.id })}><Icon name="edit" /></IconButton>
          <Button tone="neutral" className={quiet} onClick={() => open({ type: 'plan', parent: category.id })}><Icon name="plus" />添加规划</Button>
        </div>
        {category.note && <p className={muted + ' whitespace-pre-wrap [overflow-wrap:anywhere]'}>{category.note}</p>}
      </header>
      {children.length === 0 && <p className={muted}>在这里添加第一项规划。</p>}
      <div className={dividers}>
        {children.map(item => <div key={item.id} data-plan-id={item.id} className="group/row grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-2.5 px-2 py-3 hover:bg-[var(--tb-nav-hover)]">
          <span className="pt-0.5"><Checkbox aria-label={'完成规划 ' + item.title} checked={planDone(item)} disabled={pending.includes(item.id)} onChange={e => {
            const done = e.currentTarget.checked
            setPending(ids => [...ids, item.id])
            void call('togglePlan', { id: item.id, done }).catch(() => {}).finally(() => setPending(ids => ids.filter(id => id !== item.id)))
          }} /></span>
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })} className="grid min-w-[min(10rem,100%)] flex-1 cursor-pointer gap-1 border-0 bg-transparent p-0 text-left text-[14px] text-[var(--tb-text)] [overflow-wrap:anywhere]">
              <span className={planDone(item) ? 'text-[var(--tb-muted)] line-through' : ''}>{item.title}</span>
              {item.note && <span className="line-clamp-3 text-[12px] leading-relaxed whitespace-pre-wrap text-[var(--tb-muted)]">{item.note}</span>}
            </button>
            <PointBadge points={item.rewardPoints} />
            {!planDone(item) && <Button tone="quiet" className={quiet + ' ' + reveal} onClick={() => {
              void call('sendPlan', { id: item.id }).then(() => toast?.('已加入待办'), () => {})
            }}>→ 今日</Button>}
          </div>
        </div>)}
      </div>
    </section> : <p className={muted}>先新建一个分类，再添加规划。</p>}
  </div>
}

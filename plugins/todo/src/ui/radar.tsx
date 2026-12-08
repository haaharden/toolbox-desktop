import { useMemo } from 'react'
import { Badge, Button, Checkbox, EmptyState } from '@toolbox/ui'
import { isRadarTodo } from '../dates'
import { live } from '../model'
import type { Todo } from '../model'
import { Icon } from './icons'
import {
  PageTitle,
  appendGroup,
  contentText,
  daysBetween,
  dividers,
  planDotColor,
  priorityShort,
  taskTargetDate,
} from './shared'
import type { OpenDrawer, ViewProps } from './shared'

export function Radar({ state, call, open, openDrawer, toast }: ViewProps & { openDrawer: OpenDrawer }) {
  const plansById = useMemo(
    () => new Map(state.docs.todos.plans.filter(live).map(p => [p.id, p])),
    [state.docs.todos.plans],
  )

  const { groups, totalCount } = useMemo(() => {
    const items = state.docs.todos.todos
      .filter(t => live(t) && isRadarTodo(t, state.today))
      .map(item => {
        const target = taskTargetDate(item)
        const days = target ? daysBetween(target, state.today) : null
        return { item, target, days }
      })
      .sort((a, b) => (a.target ?? '9999-12-31').localeCompare(b.target ?? '9999-12-31') || b.item.createdAt - a.item.createdAt)

    const grouped = new Map<string, typeof items>()
    for (const row of items) {
      const month = row.target ? row.target.slice(0, 7) : '未定日期'
      appendGroup(grouped, month, row)
    }
    return { groups: grouped, totalCount: items.length }
  }, [state.docs.todos.todos, state.today])

  function pullIntoActive(task: Todo) {
    void call('quickPatchTodo', { id: task.id, patch: { bucket: 'active' } })
      .then(() => toast?.('已提前拉入活跃执行'), () => {})
  }

  return <div className="grid min-w-0 gap-3.5" data-radar-view>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <PageTitle detail={`${totalCount} 项远期事项 · 自动与今日驾驶舱隔离`}>远期雷达</PageTitle>
      <Button tone="primary" className="!min-h-7 !gap-1 !px-2.5 !text-[12px]"
        onClick={() => open({ type: 'todo', bucket: 'radar' })}>
        <Icon name="plus" className="size-3.5" />记入远期雷达
      </Button>
    </div>

    <p className="m-0 text-[13px] leading-relaxed text-[var(--tb-muted)]">
      14 天以后的订阅续费、账单、家庭纪念日或远期提醒会自动停泊在这里，临近前不会打扰你的今日注意力。
    </p>

    {totalCount === 0 ? <EmptyState title="远期雷达目前一片清朗" description="把明年或下个月才要处理的账单、续费、补贴事项放在这里，到期前再拉入活跃执行。"
      action={<Button tone="primary" onClick={() => open({ type: 'todo', bucket: 'radar' })}><Icon name="plus" />添加远期事项</Button>} />
      : <div className="grid min-w-0 gap-3.5">
        {[...groups.entries()].map(([month, rows]) => <section key={month} data-radar-month={month}
          className="min-w-0 overflow-hidden rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)]">
          <header className="flex items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/75 px-3.5 py-2">
            <h3 className="m-0 font-[family-name:var(--tb-mono)] text-[13px] font-semibold text-[var(--tb-text)] tabular-nums">{month}</h3>
            <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{rows.length} 项</span>
          </header>
          <div className={dividers}>
            {rows.map(({ item, target, days }) => {
              const plan = item.planId ? plansById.get(item.planId) : undefined
              const countdown = days === null ? '未定日期' : days <= 0 ? '已到期' : `还有 ${days} 天`
              const countdownTone = days !== null && days <= 14 ? 'warning' : 'muted'
              return <div key={item.id} data-radar-row={item.id} role="button" tabIndex={0}
                onClick={() => openDrawer({ kind: 'todo', id: item.id })}
                onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openDrawer({ kind: 'todo', id: item.id }) } }}
                className="flex min-w-0 cursor-pointer flex-wrap items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--tb-nav-hover)]">
                <span onClick={e => e.stopPropagation()} className="shrink-0">
                  <Checkbox shape="circle" checked={item.done} aria-label={'完成 ' + item.text}
                    onChange={e => { void call('toggleTodo', { id: item.id, done: e.target.checked }) }} />
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Badge tone={countdownTone}>{countdown}</Badge>
                  {target && <span className="font-[family-name:var(--tb-mono)] text-[12px] text-[var(--tb-muted)] tabular-nums">
                    {target}{item.reminder ? ` ${item.reminder.time}` : ''}
                  </span>}
                </div>
                <div className={contentText + ' min-w-[140px]'}>
                  <span className="whitespace-pre-wrap text-[14px] font-medium text-[var(--tb-text)] [overflow-wrap:anywhere]">{item.text}</span>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--tb-muted)]">
                    {item.priority !== 'p2' && <span className="font-[family-name:var(--tb-mono)] font-semibold">{priorityShort[item.priority]}</span>}
                    {plan && <span className="inline-flex items-center gap-1">
                      <span className="size-1.5 rounded-full" style={{ backgroundColor: planDotColor(plan.color) }} />
                      {plan.title}
                    </span>}
                  </div>
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-1" onClick={e => e.stopPropagation()}>
                  <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => pullIntoActive(item)}>
                    提前拉入活跃执行
                  </Button>
                </div>
              </div>
            })}
          </div>
        </section>)}
      </div>}
  </div>
}

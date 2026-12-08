import { useEffect, useMemo, useState } from 'react'
import { Badge, Button, Checkbox, EmptyState } from '@toolbox/ui'
import { dayKey, isRadarTodo } from '../dates'
import { live } from '../model'
import type { Todo } from '../model'
import { Icon } from './icons'
import { PageTitle, appendGroup, daysBetween, dividers, planDotColor, priorityShort, recurrenceLabels, reveal, taskTargetDate } from './shared'
import type { OpenDrawer, ViewProps } from './shared'

function relativeDate(days: number | null) {
  if (days === null) return '未定日期'
  if (days < 0) return '已逾期'
  if (days === 0) return '今天'
  if (days === 1) return '明天'
  if (days < 30) return `${days} 天后`
  return `约 ${Math.round(days / 30)} 个月后`
}

type RadarUndo = { id: string; patch: Pick<Todo, 'bucket' | 'planScope' | 'planTarget'> }
const actionStyle = '!min-h-7 !shrink-0 !px-2 !text-[12px]'

export function Radar({ state, call, open, openDrawer, toast }: ViewProps & { openDrawer: OpenDrawer }) {
  const [undo, setUndo] = useState<RadarUndo | null>(null)
  const [undoing, setUndoing] = useState(false)
  useEffect(() => {
    if (!undo || undoing) return
    const timer = setTimeout(() => setUndo(null), 8000)
    return () => clearTimeout(timer)
  }, [undo, undoing])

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
    for (const row of items) appendGroup(grouped, row.target?.slice(0, 7) ?? '未定日期', row)
    return { groups: grouped, totalCount: items.length }
  }, [state.docs.todos.todos, state.today])

  async function moveToToday(task: Todo) {
    try {
      await call('quickPatchTodo', { id: task.id, patch: { bucket: 'active', planScope: 'day', planTarget: state.today } })
      setUndo({ id: task.id, patch: { bucket: task.bucket, planScope: task.planScope, planTarget: task.planTarget } })
    } catch { /* RPC wrapper shows the error */ }
  }

  async function undoMove() {
    if (!undo || undoing) return
    setUndoing(true)
    try {
      await call('quickPatchTodo', undo)
      setUndo(current => current === undo ? null : current)
      toast?.('已恢复原排期')
    } catch { /* Keep the undo available for retry */ }
    finally { setUndoing(false) }
  }

  return <div className="grid w-full max-w-[920px] min-w-0 grid-cols-1 gap-4" data-radar-view>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <PageTitle detail={`${totalCount} 项远期事项`}>远期雷达</PageTitle>
      {totalCount > 0 && <Button tone="primary" className="!min-h-7 !gap-1 !px-2.5 !text-[12px]"
        onClick={() => open({ type: 'todo', bucket: 'radar' })}>
        <Icon name="plus" className="size-3.5" />记入远期雷达
      </Button>}
    </div>

    {totalCount === 0 ? <EmptyState title="暂无远期事项" description="把订阅、账单和远期提醒放在这里，需要提前处理时可以移到今日。"
      action={<Button tone="primary" onClick={() => open({ type: 'todo', bucket: 'radar' })}><Icon name="plus" />记入远期雷达</Button>} />
      : [...groups.entries()].map(([month, rows]) => <section key={month} data-radar-month={month}
        className="min-w-0 border-0 border-t border-solid border-[var(--tb-border-strong)]">
        <header className="flex items-center justify-between gap-2 px-2 py-2">
          <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)] tabular-nums">{month}</h3>
          <span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{rows.length} 项</span>
        </header>
        <div className={dividers}>
          {rows.map(({ item, target, days }) => {
            const plan = item.planId ? plansById.get(item.planId) : undefined
            const repeat = item.reminder?.repeat.kind
            const reminderDay = item.reminder?.nextAt != null ? dayKey(item.reminder.nextAt) : item.reminder?.date
            return <div key={item.id} data-radar-row={item.id}
              className="group/row flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-[7px] px-2 py-2 hover:bg-[var(--tb-nav-hover)]">
              <Checkbox shape="circle" className="shrink-0" checked={item.done} aria-label={'完成 ' + item.text}
                onChange={e => { void call('toggleTodo', { id: item.id, done: e.target.checked }) }} />
              <div className="w-[64px] shrink-0 text-[12px] text-[var(--tb-text)] tabular-nums">
                {target ? <time dateTime={target}>{target.slice(5)}</time> : '—'}
                {target && target === reminderDay && item.reminder && <span className="ml-1 text-[10px] text-[var(--tb-subtle)]">{item.reminder.time}</span>}
              </div>
              <span className={'w-[72px] shrink-0 text-[12px] tabular-nums ' + (days !== null && days <= 0 ? 'text-[var(--tb-danger)]' : 'text-[var(--tb-muted)]')}>
                {relativeDate(days)}
              </span>
              <button type="button" onClick={() => openDrawer({ kind: 'todo', id: item.id })}
                className="min-w-[min(130px,100%)] flex-1 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] [overflow-wrap:anywhere]">
                <span className="block whitespace-pre-wrap text-[14px] font-medium text-[var(--tb-text)]">{item.text}</span>
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--tb-muted)]">
                  {item.priority === 'p0' ? <span role="img" title="P0 紧急" aria-label="P0 紧急" className="size-1.5 shrink-0 rounded-full bg-[var(--tb-danger)]" />
                    : item.priority !== 'p2' && <span>{priorityShort[item.priority]}</span>}
                  {repeat && repeat !== 'none' && <Badge className="!px-1.5 !text-[10px]">{recurrenceLabels[repeat]}</Badge>}
                  {plan && <span title={plan.title} className="inline-flex min-w-0 max-w-[12rem] items-center gap-1">
                    <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: planDotColor(plan.color) }} />
                    <span className="truncate">{plan.title}</span>
                  </span>}
                </span>
              </button>
              <div className={'ml-auto flex max-w-full items-center gap-1 ' + reveal}>
                <Button tone="quiet" className={actionStyle} onClick={() => { void moveToToday(item) }}>移到今日</Button>
                <Button tone="quiet" className={actionStyle} title="移出雷达，保留原排期" onClick={() => {
                  void call('quickPatchTodo', { id: item.id, patch: { bucket: 'active' } }).then(() => toast?.('已移出雷达，原排期不变'), () => {})
                }}>移出雷达</Button>
              </div>
            </div>
          })}
        </div>
      </section>)}
    {undo && <div className="sticky bottom-2 z-10 ml-auto flex max-w-full items-center gap-3 rounded-[9px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-3 py-1.5 text-[13px] text-[var(--tb-text)] shadow-[var(--tb-shadow-sm)]">
      <span role="status">已移到今日</span>
      <Button tone="quiet" className={actionStyle} disabled={undoing} onClick={() => { void undoMove() }}>撤销</Button>
    </div>}
  </div>
}

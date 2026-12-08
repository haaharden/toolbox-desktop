import { useMemo, useState } from 'react'
import { Button, Checkbox, EmptyState, IconButton, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'
import { Icon } from './icons'
import type { PlanMilestones } from './pendingField'
import {
  PageTitle, appendGroup, copyToClipboard, effectivePlanStage, effectivePlanWeight, horizonLabels,
  planDotColor, planStageLabels, planWeightLabels, planWeightRank,
} from './shared'
import type { Call, Open, OpenDrawer, ViewProps } from './shared'

type StageKey = 'now' | 'next' | 'later'
const stages: StageKey[] = ['now', 'next', 'later']
const cardGrid = 'grid min-w-0 grid-cols-1 gap-3 @min-[760px]/workspace:grid-cols-2 @min-[1060px]/workspace:grid-cols-3'
const hairline = 'border-0 border-t border-solid border-[var(--tb-border)]'
const quiet = '!min-h-7 !gap-1 !px-2 !text-[12px]'
const cardSort = (a: Plan, b: Plan) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt
const livePlan = (p: Plan) => live(p) && p.status !== 'archived'

type Linked = { done: number; total: number }
function indexPlans(data: Snapshot['docs']['todos']) {
  const liveById = new Map(data.plans.filter(live).map(p => [p.id, p]))
  const roots: Plan[] = []
  const subplansByParent = new Map<string, Plan[]>()
  for (const p of liveById.values()) {
    if (!livePlan(p)) continue
    const parent = p.parentId && p.parentId !== p.id ? liveById.get(p.parentId) : undefined
    if (parent) {
      if (livePlan(parent)) appendGroup(subplansByParent, parent.id, p)
    } else roots.push(p)
  }
  roots.sort((a, b) => planWeightRank[effectivePlanWeight(a)] - planWeightRank[effectivePlanWeight(b)]
    || Number(b.pinned) - Number(a.pinned) || Number(planDone(a)) - Number(planDone(b)) || b.updatedAt - a.updatedAt)

  const linkedTasks = new Map<string, Linked>()
  for (const task of data.todos) {
    if (!live(task) || task.parentId || !task.planId) continue
    const progress = linkedTasks.get(task.planId) ?? { done: 0, total: 0 }
    progress.total++
    if (task.done) progress.done++
    linkedTasks.set(task.planId, progress)
  }
  return { byId: liveById, roots, subplansByParent, linkedTasks }
}

function progressOf(plan: Plan, milestones: Plan['milestones'], linked?: Linked, subs: Plan[] = []) {
  const total = milestones.length + (linked?.total ?? 0) + subs.length
  const done = milestones.filter(m => m.done).length + (linked?.done ?? 0) + subs.filter(planDone).length
  return { total, percent: planDone(plan) ? 100 : total ? Math.floor(done * 100 / total) : Math.min(100, Math.max(0, plan.manualProgress ?? 0)) }
}

function Progress({ title, percent }: { title: string; percent: number }) {
  return <div className="flex min-w-0 items-center gap-2 text-[11px] text-[var(--tb-muted)] tabular-nums">
    <div role="progressbar" aria-label={title + ' 完成进度'} aria-valuenow={percent}
      className="h-[3px] min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--tb-border)]">
      <div className="h-full rounded-full bg-[var(--tb-muted)] transition-[width] motion-reduce:transition-none" style={{ width: `${percent}%` }} />
    </div>
    <span>{percent}%</span>
  </div>
}

type PlanActions = { call: Call; openDrawer: OpenDrawer; toast?: (text: string) => void; planMilestones: PlanMilestones; today: string }
function Milestones({ plan, call, toast, planMilestones, today }: PlanActions & { plan: Plan }) {
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState<string | null>(null)
  const milestones = planMilestones.get(plan)
  const edit = (update: Parameters<PlanMilestones['edit']>[1]) => { void planMilestones.edit(plan, update).catch(() => {}) }
  function add() {
    const title = draft.trim()
    if (!title) return
    const id = globalThis.crypto?.randomUUID?.() ?? 'ms-' + Date.now()
    setDraft('')
    setAdding(false)
    edit(current => [...current, { id, title, done: false }])
  }
  async function send(ms: Plan['milestones'][number]) {
    if (sending) return
    setSending(ms.id)
    try {
      await call('saveTodo', { text: ms.title, planId: plan.id, planScope: 'day', planTarget: today })
      toast?.('已将里程碑添加到今日')
    } catch { /* RPC wrapper shows the error */ }
    finally { setSending(null) }
  }

  return <div className="grid min-w-0 grid-cols-1 gap-1">
    {milestones.length > 0 && <div className="mb-0.5 text-[11px] text-[var(--tb-muted)] tabular-nums">里程碑 {milestones.filter(m => m.done).length}/{milestones.length}</div>}
    {milestones.map(ms => <div key={ms.id} className="flex min-w-0 items-start justify-between gap-1">
      <Checkbox shape="square" checked={ms.done} aria-label={'里程碑 ' + ms.title}
        onChange={() => edit(current => current.map(m => m.id === ms.id ? { ...m, done: !m.done } : m))}
        className="min-w-0 !gap-1.5 !text-[12px]">
        <span className={'min-w-0 [overflow-wrap:anywhere] ' + (ms.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{ms.title}</span>
      </Checkbox>
      {!ms.done && <Button tone="quiet" className="!min-h-6 !shrink-0 !px-1.5 !text-[11px]" disabled={sending !== null}
        onClick={() => { void send(ms) }}>→ 今日</Button>}
    </div>)}
    {adding ? <div className="flex min-w-0 items-center gap-1">
      <Input aria-label="新增里程碑" value={draft} onChange={e => setDraft(e.target.value)} placeholder="里程碑名称…" autoFocus className="min-w-0 !py-1 !text-[12px]"
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add() }
          else if (e.key === 'Escape') setAdding(false)
        }} />
      <Button tone="neutral" className={quiet} disabled={!draft.trim()} onClick={add}>添加</Button>
    </div> : !planDone(plan) && <Button tone="quiet" className={quiet + ' w-fit !px-1'} onClick={() => setAdding(true)}>+ 里程碑</Button>}
  </div>
}

function PlanCard({ plan, parent, linked, compact, ...actions }: PlanActions & {
  plan: Plan; parent?: Plan; linked?: Linked; compact?: boolean
}) {
  const { call, openDrawer, toast, planMilestones } = actions
  const [expanded, setExpanded] = useState(false)
  const collapsed = Boolean(compact && !expanded)
  const done = planDone(plan)
  const stage = effectivePlanStage(plan)
  const milestones = planMilestones.get(plan)
  const progress = progressOf(plan, milestones, linked)

  return <article data-plan-card data-plan-id={plan.id}
    className={'grid min-w-0 grid-cols-1 gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] ' + (collapsed ? 'px-2.5 py-2' : 'p-3')}>
    <div data-plan-row className="flex min-w-0 items-start gap-2">
      <Checkbox shape="circle" className="mt-0.5 shrink-0" checked={done} aria-label={'完成规划 ' + plan.title}
        onChange={event => { void call('togglePlan', { id: plan.id, done: event.target.checked }) }} />
      <div className="min-w-0 flex-1">
        {!collapsed && <div className="mb-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--tb-muted)]">
          <span className="inline-flex min-w-0 max-w-full items-center gap-1">
            <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: planDotColor((parent ?? plan).color) }} />
            <span className="truncate">{parent?.title ?? planWeightLabels[effectivePlanWeight(plan)]}</span>
          </span>
          {plan.horizonType !== 'open' && <span className="tabular-nums">{plan.periodKey || horizonLabels[plan.horizonType]}</span>}
        </div>}
        <button type="button" aria-expanded={collapsed ? false : undefined}
          onClick={() => collapsed ? setExpanded(true) : openDrawer({ kind: 'plan', id: plan.id })}
          className="block w-full cursor-pointer rounded-sm border-0 bg-transparent p-0 text-left font-[inherit]">
          <span data-plan-title className={'block text-[14px] leading-snug font-semibold ' + (collapsed ? 'truncate' : 'whitespace-pre-wrap [overflow-wrap:anywhere]')
            + (done ? ' text-[var(--tb-muted)] line-through' : ' text-[var(--tb-text)]')}>{plan.title}</span>
        </button>
        {!collapsed && plan.note && <p className="mt-1 mb-0 line-clamp-3 whitespace-pre-wrap text-[12px] leading-relaxed text-[var(--tb-muted)] [overflow-wrap:anywhere]">{plan.note}</p>}
      </div>
      {compact && <IconButton label={collapsed ? '展开 ' + plan.title : '收起 ' + plan.title} aria-expanded={!collapsed} className="!size-6 shrink-0"
        onClick={() => setExpanded(collapsed)}><Icon name="chevron" className={'size-3.5 ' + (!collapsed ? 'rotate-90' : '')} /></IconButton>}
    </div>
    {progress.total > 0 && <Progress title={plan.title} percent={progress.percent} />}
    {!collapsed && <>
      {linked && linked.total > 0 && <span className="text-[11px] text-[var(--tb-muted)] tabular-nums">关联待办 {linked.done}/{linked.total}</span>}
      <Milestones {...actions} plan={plan} />
      {!done && <div data-plan-actions className={'flex min-w-0 flex-wrap items-center justify-between gap-1 ' + hairline + ' pt-1.5'}>
        <div className="flex min-w-0 flex-wrap gap-0.5" role="group" aria-label="切换时间视角">
          {stages.map(s => <Button key={s} tone="quiet" aria-pressed={stage === s} data-stage-btn={s}
            onClick={() => {
              if (s !== stage) void call('savePlan', { id: plan.id, stage: s }).then(() => toast?.(`已移至${planStageLabels[s]}`), () => {})
            }}
            className={'!min-h-6 !px-1.5 !text-[11px] ' + (stage === s ? '!bg-[var(--tb-nav-active)] !font-semibold !text-[var(--tb-text)]' : '')}>
            {planStageLabels[s]}
          </Button>)}
        </div>
        <Button tone="quiet" className={quiet + ' !shrink-0'} onClick={() => {
          void call('sendPlan', { id: plan.id }).then(() => toast?.('已发到今日待办'), () => {})
        }}><Icon name="send" className="size-3" />发到今日</Button>
      </div>}
    </>}
  </article>
}

export function Plans({ state, call, open, openDrawer, toast, planMilestones }: ViewProps & { openDrawer: OpenDrawer; planMilestones: PlanMilestones }) {
  const data = state.docs.todos
  const { byId, roots, subplansByParent, linkedTasks } = useMemo(() => indexPlans(data), [data])
  const [selectedTrack, setSelectedTrack] = useState('all')
  const [showCompleted, setShowCompleted] = useState(false)
  const [expandNow, setExpandNow] = useState(false)
  const activeTrack = roots.find(root => root.id === selectedTrack)
  const trackId = activeTrack?.id ?? 'all'
  const actions = { call, openDrawer, toast, planMilestones, today: state.today }
  const boardPlans = (activeTrack ? [activeTrack] : roots).flatMap(root => subplansByParent.get(root.id) ?? [root]).sort(cardSort)
  const done = boardPlans.filter(planDone)
  const visible = stages.map(key => ({ key, items: boardPlans.filter(p => !planDone(p) && effectivePlanStage(p) === key) }))
  const columns = visible.filter(col => !activeTrack || col.key === 'now' || col.items.length > 0)
  const empty = visible.filter(col => !columns.includes(col))
  const nowCount = visible[0]?.items.length ?? 0
  const busyNow = nowCount > 6

  function renderCard(plan: Plan, compact = false) {
    return <PlanCard key={plan.id} plan={plan} parent={plan.parentId ? byId.get(plan.parentId) : undefined} linked={linkedTasks.get(plan.id)} compact={compact} {...actions} />
  }
  function stageHeading(key: StageKey, count: number, opts?: { collapsed?: boolean }) {
    return <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
      <h3 className={'m-0 flex min-w-0 items-baseline gap-1.5 font-semibold ' + (opts?.collapsed ? 'text-[12px] text-[var(--tb-muted)]' : 'text-[13px] text-[var(--tb-text)]')}>
        {planStageLabels[key]} <span className="font-normal text-[var(--tb-subtle)] tabular-nums">{count}</span>
      </h3>
      <IconButton label={`在${planStageLabels[key]}新建规划`} className="!size-6" onClick={() => open({ type: 'plan', parent: activeTrack?.id, stage: key })}>
        <Icon name="plus" className="size-3.5" />
      </IconButton>
    </div>
  }

  return <div className="@container/workspace min-w-0" data-plan-map>
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle detail={`${roots.length} 个方向赛道`}>规划地图</PageTitle>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button tone="quiet" className={quiet} onClick={() => {
            void call('getAgentPrompt', { kind: 'plan_breakdown' }).then(async result => {
              if (result && await copyToClipboard(String(result))) toast?.('已复制规划拆解 Agent 指令')
            }, () => {})
          }}><Icon name="spark" className="size-3.5" />Agent 拆解规划</Button>
          {roots.length > 0 && <Button tone="primary" className={quiet} onClick={() => open({ type: 'plan', parent: activeTrack?.id, stage: 'now' })}>
            <Icon name="plus" className="size-3.5" />{activeTrack ? '新建子规划' : '新建方向'}
          </Button>}
        </div>
      </div>
      {roots.length === 0 ? <EmptyState title="还没有规划方向" description="先建立主线、支线或维护赛道，再安排当前要推进的事项。"
        action={<Button tone="primary" onClick={() => open({ type: 'plan', stage: 'now' })}><Icon name="plus" />新建方向</Button>} />
        : <div className="grid min-w-0 grid-cols-1 items-start gap-4 @min-[820px]/workspace:grid-cols-[204px_minmax(0,1fr)]">
          <aside data-plan-tracks aria-label="规划方向" className="grid min-w-0 grid-cols-1 gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-2">
            <Button tone="quiet" aria-pressed={trackId === 'all'} onClick={() => setSelectedTrack('all')}
              className={'!justify-between ' + (trackId === 'all' ? '!bg-[var(--tb-nav-active)] !font-semibold' : '')}>
              全部方向 <span className="text-[11px] text-[var(--tb-subtle)] tabular-nums">{roots.length}</span>
            </Button>
            {(['primary', 'secondary', 'maintenance'] as const).map(weight => {
              const tracks = roots.filter(root => effectivePlanWeight(root) === weight)
              return tracks.length > 0 && <div key={weight} className="grid min-w-0 grid-cols-1 gap-0.5">
                <h3 className="m-0 px-2 text-[11px] font-medium text-[var(--tb-subtle)]">{planWeightLabels[weight]}赛道</h3>
                {tracks.map(track => {
                  const progress = progressOf(track, planMilestones.get(track), linkedTasks.get(track.id), subplansByParent.get(track.id))
                  return <button key={track.id} type="button" aria-pressed={trackId === track.id} data-track-item={track.id}
                    onClick={() => { setSelectedTrack(track.id); setExpandNow(false) }}
                    className={'flex min-w-0 cursor-pointer items-center gap-2 rounded-[7px] border-0 px-2 py-1.5 text-left font-[inherit] text-[13px] text-[var(--tb-text)] '
                      + (trackId === track.id ? 'bg-[var(--tb-nav-active)] font-semibold' : 'bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: planDotColor(track.color) }} />
                    <span className="min-w-0 flex-1 truncate">{track.title}</span>
                    {progress.total > 0 && <span className="shrink-0 text-[11px] text-[var(--tb-subtle)] tabular-nums">{progress.percent}%</span>}
                  </button>
                })}
              </div>
            })}
            <Button tone="quiet" className={quiet + ' !justify-start'} onClick={() => open({ type: 'plan', stage: 'now' })}><Icon name="plus" className="size-3.5" />新建方向</Button>
          </aside>

          <div className="grid min-w-0 grid-cols-1 gap-4">
            {activeTrack && <section className="grid min-w-0 grid-cols-1 gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3">
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: planDotColor(activeTrack.color) }} />
                  <h3 className="m-0 truncate text-[15px] font-semibold text-[var(--tb-text)]" title={activeTrack.title}>{activeTrack.title}</h3>
                  <span className="shrink-0 text-[11px] text-[var(--tb-muted)]">{planWeightLabels[effectivePlanWeight(activeTrack)]}</span>
                </div>
                <Button tone="quiet" className={quiet} onClick={() => openDrawer({ kind: 'plan', id: activeTrack.id })}><Icon name="edit" className="size-3.5" />编辑赛道</Button>
              </div>
              {subplansByParent.has(activeTrack.id) && <div key={activeTrack.id} className="grid min-w-0 grid-cols-1 gap-2">
                {activeTrack.note && <p className="m-0 whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--tb-muted)] [overflow-wrap:anywhere]">{activeTrack.note}</p>}
                {planMilestones.get(activeTrack).length > 0 && <Milestones {...actions} plan={activeTrack} />}
              </div>}
            </section>}

            <div data-horizon-board className={'grid min-w-0 grid-cols-1 items-start gap-3 '
              + (columns.length > 1 ? '@min-[760px]/workspace:grid-cols-2 ' : '') + (columns.length > 2 ? '@min-[1060px]/workspace:grid-cols-3' : '')}>
              {columns.map(({ key, items }) => <section key={key} data-horizon-column={key} className={'grid min-w-0 grid-cols-1 gap-2 pt-2 ' + hairline}>
                {stageHeading(key, items.length)}
                {key === 'now' && busyNow && <div className="flex min-w-0 flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--tb-muted)]">
                  <span>主攻事项较多，可以先推进少数重点</span>
                  <Button tone="quiet" className={quiet} aria-pressed={expandNow} onClick={() => setExpandNow(v => !v)}>{expandNow ? '紧凑视图' : '展开卡片'}</Button>
                </div>}
                {items.length > 0 ? <div className="grid min-w-0 grid-cols-1 gap-2">{items.map(plan => renderCard(plan, key === 'now' && busyNow && !expandNow))}</div>
                  : <p className="m-0 py-1 text-[12px] text-[var(--tb-subtle)]">暂无事项</p>}
              </section>)}
            </div>
            {empty.length > 0 && <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-1">
              {empty.map(({ key }) => <section key={key} data-horizon-column={key} className={'min-w-[9rem] pt-1 ' + hairline}>{stageHeading(key, 0, { collapsed: true })}</section>)}
            </div>}

            {done.length > 0 && <section className={'min-w-0 pt-2 ' + hairline}>
              <button type="button" aria-expanded={showCompleted} onClick={() => setShowCompleted(v => !v)}
                className="flex w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] font-semibold text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
                <Icon name="chevron" className={'size-3.5 ' + (showCompleted ? 'rotate-90' : '')} />
                已完成 <span className="text-[12px] font-normal text-[var(--tb-subtle)] tabular-nums">{done.length}</span>
              </button>
              {showCompleted && <div className={'mt-2 ' + cardGrid}>{done.map(plan => renderCard(plan))}</div>}
            </section>}
          </div>
        </div>}
    </div>
  </div>
}

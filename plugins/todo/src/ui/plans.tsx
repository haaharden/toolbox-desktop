import { useMemo, useState } from 'react'
import { Badge, Button, Checkbox, EmptyState, IconButton, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'
import { Icon } from './icons'
import type { PlanMilestones } from './pendingField'
import {
  PageTitle,
  appendGroup,
  copyToClipboard,
  effectivePlanStage,
  effectivePlanWeight,
  horizonLabels,
  muted,
  planDotColor,
  planStageLabels,
  planWeightLabels,
  planWeightRank,
} from './shared'
import type { Call, Open, OpenDrawer, ViewProps } from './shared'

type StageKey = 'now' | 'next' | 'later'

const STAGES: { key: StageKey; label: string; hint: string }[] = [
  { key: 'now', label: '🔥 当前主攻 (Now)', hint: '本阶段集中推进的核心事项' },
  { key: 'next', label: '📅 近期排期 (Next)', hint: '接棒排队中的下一批计划' },
  { key: 'later', label: '🌱 远期孵化 (Later)', hint: '构想、备份与长期探索' },
]

function indexPlans(data: Snapshot['docs']['todos']) {
  const plans = data.plans.filter(live)
  const byId = new Map(plans.map(p => [p.id, p]))
  const roots: Plan[] = []
  const subplansByParent = new Map<string, Plan[]>()
  for (const p of plans) {
    if (p.parentId && p.parentId !== p.id && byId.has(p.parentId)) appendGroup(subplansByParent, p.parentId, p)
    else roots.push(p)
  }
  roots.sort((a, b) =>
    planWeightRank[effectivePlanWeight(a)] - planWeightRank[effectivePlanWeight(b)]
    || Number(b.pinned) - Number(a.pinned)
    || Number(planDone(a)) - Number(planDone(b))
    || b.createdAt - a.createdAt,
  )

  const linkedTasks = new Map<string, { done: number; total: number; active: number }>()
  for (const task of data.todos) {
    if (!live(task) || task.parentId || !task.planId) continue
    const progress = linkedTasks.get(task.planId) ?? { done: 0, total: 0, active: 0 }
    progress.total++
    if (task.done) progress.done++
    else progress.active++
    linkedTasks.set(task.planId, progress)
  }

  const progressById = new Map<string, number>()
  for (const plan of plans) {
    const tasks = linkedTasks.get(plan.id)
    const subplans = subplansByParent.get(plan.id) ?? []
    const total = (tasks?.total ?? 0) + subplans.length + plan.milestones.length
    const complete = (tasks?.done ?? 0) + subplans.filter(planDone).length + plan.milestones.filter(m => m.done).length
    progressById.set(plan.id, planDone(plan) ? 100 : total ? Math.floor(complete * 100 / total) : Math.min(100, Math.max(0, plan.manualProgress ?? 0)))
  }

  return { plans, byId, roots, subplansByParent, linkedTasks, progressById }
}

function PlanCard({ plan, parent, progress, activeTaskCount, call, open, openDrawer, toast, planMilestones }: {
  plan: Plan
  planMilestones: PlanMilestones
  parent?: Plan
  progress: number
  activeTaskCount: number
  call: Call
  open: Open
  openDrawer: OpenDrawer
  toast?: (text: string) => void
}) {
  const [addingMs, setAddingMs] = useState(false)
  const [msDraft, setMsDraft] = useState('')
  const done = planDone(plan)
  const stage = effectivePlanStage(plan)
  const weight = effectivePlanWeight(plan)
  const milestones = planMilestones.get(plan)
  const msDone = milestones.filter(m => m.done).length

  function editMilestones(update: Parameters<PlanMilestones['edit']>[1]) {
    void planMilestones.edit(plan, update).catch(() => { /* RPC wrapper shows toast */ })
  }

  function toggleMilestone(mid: string) {
    editMilestones(current => current.map(m => m.id === mid ? { ...m, done: !m.done } : m))
  }

  function addMilestone() {
    const title = msDraft.trim()
    if (!title) return
    const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'ms-' + Date.now()
    setMsDraft('')
    setAddingMs(false)
    editMilestones(current => [...current, { id, title, done: false }])
  }

  return <article data-plan-card data-plan-id={plan.id}
    className="grid min-w-0 gap-2.5 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5 shadow-[var(--tb-shadow-sm)] transition-[border-color] hover:border-[var(--tb-border-strong)]">
    <div data-plan-row className="flex min-w-0 items-start gap-2">
      <Checkbox shape="circle" className="mt-0.5 shrink-0" checked={done} aria-label={'完成规划 ' + plan.title}
        onChange={event => { void call('togglePlan', { id: plan.id, done: event.target.checked }) }} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {parent ? <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--tb-muted)]">
            <span className="size-1.5 rounded-full" style={{ backgroundColor: planDotColor(parent.color) }} />
            <span className="truncate max-w-[140px]">{parent.title}</span>
          </span> : <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--tb-muted)]">
            <span className="size-2 rounded-full" style={{ backgroundColor: planDotColor(plan.color) }} />
            <span>{planWeightLabels[weight]}</span>
          </span>}
          {plan.horizonType !== 'open' && <span className="rounded-[5px] bg-[var(--tb-surface-2)]/80 px-1.5 py-0.5 text-[11px] text-[var(--tb-muted)] tabular-nums">
            {plan.periodKey || horizonLabels[plan.horizonType]}
          </span>}
        </div>
        <button type="button" onClick={() => openDrawer({ kind: 'plan', id: plan.id })}
          className="mt-1 block w-full cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit]">
          <h4 data-plan-title className={'m-0 whitespace-pre-wrap text-[14px] leading-snug font-semibold [overflow-wrap:anywhere] hover:text-[var(--tb-warm)] ' + (done ? 'text-[var(--tb-muted)] line-through' : 'text-[var(--tb-text)]')}>
            {plan.title}
          </h4>
        </button>
        {plan.note && <p className={muted + ' mt-1 line-clamp-3 whitespace-pre-wrap !text-[12px] [overflow-wrap:anywhere]'}>{plan.note}</p>}
      </div>
    </div>

    {/* Milestones inline preview & toggle */}
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--tb-subtle)] tabular-nums">
        <div className="flex items-center gap-2">
          <span>里程碑 {msDone}/{milestones.length}</span>
          {activeTaskCount > 0 && <span>关联待办 {activeTaskCount}</span>}
        </div>
        <span>{progress}%</span>
      </div>
      <div role="progressbar" aria-label={plan.title + ' 完成进度'} aria-valuenow={progress}
        className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
        <div className={'h-full rounded-full transition-[width] duration-300 ' + (done ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-warm)]')}
          style={{ width: `${progress}%` }} />
      </div>
      {milestones.length > 0 && <div className="mt-0.5 grid gap-1">
        {milestones.slice(0, 4).map(ms => <div key={ms.id} className="flex min-w-0 items-start gap-1.5">
          <Checkbox shape="square" checked={ms.done} aria-label={'里程碑 ' + ms.title}
            onChange={() => toggleMilestone(ms.id)} className="!gap-1.5 !text-[12px]">
            <span className={'min-w-0 [overflow-wrap:anywhere] ' + (ms.done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-muted)]')}>{ms.title}</span>
          </Checkbox>
        </div>)}
        {milestones.length > 4 && <button type="button" onClick={() => openDrawer({ kind: 'plan', id: plan.id })}
          className="cursor-pointer border-0 bg-transparent p-0 text-left text-[11px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]">
          查看全部 {milestones.length} 个里程碑…
        </button>}
      </div>}
      {addingMs ? <div className="flex items-center gap-1 pt-0.5">
        <Input aria-label="新增里程碑" value={msDraft} onChange={e => setMsDraft(e.target.value)} placeholder="里程碑名称…"
          autoFocus className="!py-1 !text-[12px]"
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addMilestone() }
            else if (e.key === 'Escape') setAddingMs(false)
          }} />
        <Button tone="neutral" className="!min-h-[28px] !px-2 !text-[11px]" disabled={!msDraft.trim()} onClick={addMilestone}>加</Button>
      </div> : <button type="button" onClick={() => setAddingMs(true)}
        className="w-fit cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:text-[var(--tb-warm)]">
        + 里程碑
      </button>}
    </div>

    {/* Stage Switcher + Actions */}
    <div data-plan-actions className="flex flex-wrap items-center justify-between gap-1.5 border-0 border-t border-solid border-[var(--tb-border)] pt-2">
      <div className="inline-flex rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-[1px]" role="group" aria-label="切换时间视角">
        {(['now', 'next', 'later'] as const).map(s => <button key={s} type="button" aria-pressed={stage === s} data-stage-btn={s}
          onClick={() => { void call('savePlan', { id: plan.id, stage: s }) }}
          className={'cursor-pointer rounded-[5px] border-0 px-1.5 py-0.5 font-[inherit] text-[11px] font-medium transition-colors ' +
            (stage === s
              ? s === 'now' ? 'bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]' : 'bg-[var(--tb-surface)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-shadow-xs)]'
              : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
          {s === 'now' ? 'Now' : s === 'next' ? 'Next' : 'Later'}
        </button>)}
      </div>
      <div className="flex items-center gap-0.5">
        <Button tone="quiet" className="!min-h-[26px] !gap-1 !px-1.5 !text-[12px]" onClick={() => {
          void call('sendPlan', { id: plan.id }).then(() => toast?.('已发到今日待办'), () => {})
        }}><Icon name="send" className="size-3" />发到今日</Button>
        {!plan.parentId && <IconButton label={'新建子规划 ' + plan.title} title="新建子规划"
          onClick={() => open({ type: 'plan', parent: plan.id, stage })}><Icon name="plus" className="size-3.5" /></IconButton>}
        <IconButton label={'编辑规划 ' + plan.title} title="打开详情抽屉"
          onClick={() => openDrawer({ kind: 'plan', id: plan.id })}><Icon name="edit" className="size-3.5" /></IconButton>
      </div>
    </div>
  </article>
}

export function Plans({ state, call, open, openDrawer, toast, planMilestones }: ViewProps & { openDrawer: OpenDrawer; planMilestones: PlanMilestones }) {
  const data = state.docs.todos
  const { byId, roots, subplansByParent, linkedTasks, progressById } = useMemo(() => indexPlans(data), [data])
  const [selectedTrack, setSelectedTrack] = useState<string>('all')
  const [showCompleted, setShowCompleted] = useState(false)

  const activeTrack = selectedTrack === 'all' ? null : byId.get(selectedTrack) ?? null
  const effectiveTrackId = activeTrack ? activeTrack.id : 'all'

  // Plans displayed in the Horizon Board
  const boardPlans = useMemo(() => {
    if (activeTrack) {
      const subs = subplansByParent.get(activeTrack.id) ?? []
      return subs.length > 0 ? subs : [activeTrack]
    }
    const list: Plan[] = []
    for (const root of roots) {
      if (root.status === 'archived') continue
      const subs = (subplansByParent.get(root.id) ?? []).filter(p => p.status !== 'archived')
      if (subs.length > 0) list.push(...subs)
      else list.push(root)
    }
    return list
  }, [activeTrack, roots, subplansByParent])

  const activeByStage = useMemo(() => {
    const map: Record<StageKey, Plan[]> = { now: [], next: [], later: [] }
    const done: Plan[] = []
    for (const p of boardPlans) {
      if (planDone(p)) done.push(p)
      else map[effectivePlanStage(p)].push(p)
    }
    return { map, done }
  }, [boardPlans])

  const tracksByWeight = useMemo(() => {
    const groups: Record<'primary' | 'secondary' | 'maintenance', Plan[]> = { primary: [], secondary: [], maintenance: [] }
    for (const root of roots) {
      if (root.status === 'archived') continue
      groups[effectivePlanWeight(root)].push(root)
    }
    return groups
  }, [roots])

  async function copyBreakdownPrompt() {
    try {
      const prompt = String(await call('getAgentPrompt', { kind: 'plan_breakdown' }) ?? '')
      if (prompt) {
        await copyToClipboard(prompt)
        toast?.('已复制规划拆解 Agent 指令')
      }
    } catch { /* RPC wrapper shows toast */ }
  }

  return <div className="grid min-w-0 gap-3.5" data-plan-map>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <PageTitle detail={`${roots.length} 个方向赛道`}>规划地图</PageTitle>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[12px]" onClick={() => { void copyBreakdownPrompt() }}>
          <Icon name="spark" className="size-3.5 text-[var(--tb-warm)]" />Agent 拆解规划
        </Button>
        <Button tone="primary" className="!min-h-7 !gap-1 !px-2.5 !text-[12px]"
          onClick={() => open({ type: 'plan', parent: activeTrack?.id, stage: 'now' })}>
          <Icon name="plus" className="size-3.5" />{activeTrack ? '新建子规划' : '新建方向'}
        </Button>
      </div>
    </div>

    {roots.length === 0 ? <EmptyState title="还没有规划方向" description="按人生主线、支线和维护建立你的赛道，再按 Now / Next / Later 排期推进。"
      action={<Button tone="primary" onClick={() => open({ type: 'plan', stage: 'now' })}><Icon name="plus" />新建方向</Button>} />
      : <div className="grid min-w-0 items-start gap-4 min-[960px]:grid-cols-[216px_minmax(0,1fr)]">
        {/* Left Domain Tracks Column */}
        <aside data-plan-tracks className="grid min-w-0 gap-2 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-2.5">
          <button type="button" aria-pressed={effectiveTrackId === 'all'} onClick={() => setSelectedTrack('all')}
            className={'flex w-full cursor-pointer items-center justify-between gap-2 rounded-[7px] border-0 px-2.5 py-1.5 text-left font-[inherit] text-[13px] transition-colors ' +
              (effectiveTrackId === 'all' ? 'bg-[var(--tb-nav-active)] font-semibold text-[var(--tb-text)]' : 'bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
            <span>全部方向</span>
            <span className="text-[11px] text-[var(--tb-subtle)] tabular-nums">{roots.length}</span>
          </button>

          {(['primary', 'secondary', 'maintenance'] as const).map(weight => {
            const list = tracksByWeight[weight]
            if (list.length === 0) return null
            return <div key={weight} className="grid gap-0.5 pt-1">
              <div className="px-2 py-0.5 text-[11px] font-medium text-[var(--tb-subtle)]">{planWeightLabels[weight]}赛道</div>
              {list.map(track => {
                const selected = effectiveTrackId === track.id
                const prog = progressById.get(track.id) ?? 0
                return <div key={track.id} className="group/row flex min-w-0 items-center gap-1">
                  <button type="button" aria-pressed={selected} data-track-item={track.id}
                    onClick={() => setSelectedTrack(track.id)}
                    className={'flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[7px] border-0 px-2 py-1.5 text-left font-[inherit] text-[13px] transition-colors ' +
                      (selected ? 'bg-[var(--tb-nav-active)] font-semibold text-[var(--tb-text)]' : 'bg-transparent text-[var(--tb-text)]/85 hover:bg-[var(--tb-nav-hover)]')}>
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: planDotColor(track.color) }} />
                    <span className="min-w-0 flex-1 truncate">{track.title}</span>
                    <span className="shrink-0 text-[11px] text-[var(--tb-subtle)] tabular-nums">{prog}%</span>
                  </button>
                  <IconButton label={'编辑方向 ' + track.title} className="!size-6 shrink-0 opacity-70 hover:opacity-100"
                    onClick={() => openDrawer({ kind: 'plan', id: track.id })}>
                    <Icon name="edit" className="size-3" />
                  </IconButton>
                </div>
              })}
            </div>
          })}

          <Button tone="quiet" className="mt-1 !min-h-7 w-full !justify-start !gap-1.5 !px-2 !text-[12px]"
            onClick={() => open({ type: 'plan', stage: 'now' })}>
            <Icon name="plus" className="size-3.5" />新建方向
          </Button>
        </aside>

        {/* Right 3-Column Horizon Board */}
        <div className="grid min-w-0 gap-3.5">
          {activeTrack && <div className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: planDotColor(activeTrack.color) }} />
              <h3 className="m-0 truncate text-[15px] font-semibold text-[var(--tb-text)]">{activeTrack.title}</h3>
              <Badge tone="warm">{planWeightLabels[effectivePlanWeight(activeTrack)]}</Badge>
              <Badge>{planStageLabels[effectivePlanStage(activeTrack)]}</Badge>
            </div>
            <div className="flex items-center gap-1">
              <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px]" onClick={() => open({ type: 'plan', parent: activeTrack.id, stage: 'now' })}>+ 子规划</Button>
              <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => openDrawer({ kind: 'plan', id: activeTrack.id })}>编辑赛道</Button>
            </div>
          </div>}

          <div data-horizon-board className="grid min-w-0 grid-cols-1 items-start gap-3 min-[1040px]:grid-cols-3">
            {STAGES.map(col => {
              const items = activeByStage.map[col.key]
              return <section key={col.key} data-horizon-column={col.key}
                className="grid min-w-0 gap-2.5 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/70 p-2.5">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="min-w-0">
                    <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-text)]">{col.label}</h3>
                    <p className="m-0 text-[11px] text-[var(--tb-subtle)]">{col.hint}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <span className="text-[12px] font-medium text-[var(--tb-subtle)] tabular-nums">{items.length}</span>
                    <IconButton label={`在 ${col.label} 新建规划`} className="!size-6"
                      onClick={() => open({ type: 'plan', parent: activeTrack?.id, stage: col.key })}>
                      <Icon name="plus" className="size-3.5" />
                    </IconButton>
                  </div>
                </div>
                {items.length > 0 ? <div className="grid min-w-0 gap-2">
                  {items.map(plan => <PlanCard key={plan.id} plan={plan}
                    parent={plan.parentId ? byId.get(plan.parentId) : undefined}
                    progress={progressById.get(plan.id) ?? 0}
                    activeTaskCount={linkedTasks.get(plan.id)?.active ?? 0}
                    {...{ call, open, openDrawer, toast, planMilestones }} />)}
                </div> : <p className={muted + ' px-1.5 py-2 !text-[12px]'}>暂无事项</p>}
              </section>
            })}
          </div>

          {activeByStage.done.length > 0 && <section className="rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3">
            <button type="button" aria-expanded={showCompleted} onClick={() => setShowCompleted(v => !v)}
              className="flex w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-[inherit] text-left text-[13px] font-semibold text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
              <Icon name="chevron" className={'size-3.5 transition-transform ' + (showCompleted ? 'rotate-90' : '')} />
              <span>✅ 已完成规划</span>
              <span className="ml-1 text-[12px] font-normal text-[var(--tb-subtle)] tabular-nums">{activeByStage.done.length}</span>
            </button>
            {showCompleted && <div className="mt-2.5 grid grid-cols-1 gap-2 min-[1040px]:grid-cols-3">
              {activeByStage.done.map(plan => <PlanCard key={plan.id} plan={plan}
                parent={plan.parentId ? byId.get(plan.parentId) : undefined}
                progress={100}
                activeTaskCount={linkedTasks.get(plan.id)?.active ?? 0}
                {...{ call, open, openDrawer, toast, planMilestones }} />)}
            </div>}
          </section>}
        </div>
      </div>}
  </div>
}

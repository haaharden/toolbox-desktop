import { useMemo, useState } from 'react'
import { Button, Checkbox, IconButton, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'

type StageFocus = Snapshot['docs']['todos']['stageFocus']
import { DragGrip, DropLine, sortByOrder, useSortableList } from './dnd'
import { Icon } from './icons'
import { RhythmTableView } from './rhythmTables'
import type { RhythmKind } from './rhythmTables'
import { appendGroup, muted, PointBadge, quiet } from './shared'
import type { Call, OpenDrawer, ViewProps } from './shared'

type StageId = 'now' | 'next' | 'later'
type WeightId = 'primary' | 'secondary' | 'maintenance'

const planColorVar: Record<string, string> = {
  pine: 'var(--tb-plan-pine)',
  terracotta: 'var(--tb-plan-terracotta)',
  amber: 'var(--tb-plan-amber)',
  slate: 'var(--tb-plan-slate)',
  indigo: 'var(--tb-plan-indigo)',
  rose: 'var(--tb-plan-rose)',
}

const PERIODS: { id: StageId; label: string; hint: string; accent: string }[] = [
  { id: 'now', label: '此刻', hint: '当下主战', accent: 'var(--tb-plan-terracotta)' },
  { id: 'next', label: '下一阶段', hint: '接力推进', accent: 'var(--tb-plan-indigo)' },
  { id: 'later', label: '远期', hint: '长期储备', accent: 'var(--tb-plan-pine)' },
]

const WEIGHTS: { id: WeightId; label: string }[] = [
  { id: 'primary', label: '主焦点' },
  { id: 'secondary', label: '推进' },
  { id: 'maintenance', label: '维护' },
]

const weightRank: Record<string, number> = { primary: 0, secondary: 1, maintenance: 2 }

function readPeriodFocus(sf: StageFocus, period: StageId): string {
  if (period === 'now') return sf.text.trim()
  const prefix = period + ':'
  const hit = sf.guardrails.find(line => line.startsWith(prefix))
  return hit ? hit.slice(prefix.length).trim() : ''
}

function buildPeriodFocusPatch(sf: StageFocus, period: StageId, value: string): { text: string; guardrails: string[] } {
  const trimmed = value.trim()
  if (period === 'now') return { text: trimmed, guardrails: sf.guardrails }
  const prefix = period + ':'
  const others = sf.guardrails.filter(line => !line.startsWith(prefix))
  return { text: sf.text, guardrails: trimmed ? [...others, prefix + trimmed] : others }
}

function PeriodFocusInput({ period, value, accent, onSave }: {
  period: StageId
  value: string
  accent: string
  onSave: (next: string) => void
}) {
  const [draft, setDraft] = useState(value)
  const [editing, setEditing] = useState(false)
  const shown = editing ? draft : value

  const commit = () => {
    setEditing(false)
    if (draft.trim() !== value.trim()) onSave(draft.trim())
  }

  return <div data-period-focus={period}
    className="flex items-start gap-1.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-1.5 text-[12px] leading-[1.45]">
    <span className="mt-[1px] shrink-0 rounded-[4px] px-1.5 py-[1px] text-[10.5px] font-semibold"
      style={{ backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)`, color: accent }}>
      本期重点
    </span>
    {editing ? <input autoFocus value={draft} aria-label={period + ' 本期重点'}
      placeholder="写一句这一时期的核心目标…"
      onChange={e => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); commit() }
        else if (e.key === 'Escape') { setDraft(value); setEditing(false) }
      }}
      className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-[12px] font-medium text-[var(--tb-text)] outline-none" />
      : <button type="button" onClick={() => { setDraft(value); setEditing(true) }}
        className={'min-w-0 flex-1 cursor-text border-0 bg-transparent p-0 text-left font-[inherit] text-[12px] [overflow-wrap:anywhere] ' +
          (shown ? 'font-medium text-[var(--tb-text)]' : 'text-[var(--tb-subtle)]')}>
        {shown || '点此标注本期重点…'}
      </button>}
  </div>
}

function TreeNode({ item, subThemeTitle, color, pending, onToggle, openDrawer, onSend, onUpdate, onDragStart }: {
  item: Plan
  subThemeTitle?: string
  color: string
  pending: string[]
  onToggle: (id: string, done: boolean) => void
  openDrawer: OpenDrawer
  onSend: (id: string) => void
  onUpdate: (id: string, patch: Record<string, unknown>) => void
  onDragStart: (id: string) => void
}) {
  const done = planDone(item)
  const weight: WeightId = (item.weight as WeightId | null) ?? 'secondary'
  const totalMs = item.milestones.length
  const doneMs = item.milestones.filter(m => m.done).length
  const nextWeight: WeightId = weight === 'primary' ? 'secondary' : weight === 'secondary' ? 'maintenance' : 'primary'
  const weightLabel = weight === 'primary' ? '主焦点' : weight === 'maintenance' ? '维护' : '推进'

  return <div data-plan-id={item.id} draggable onDragStart={() => onDragStart(item.id)}
    className={'group/node relative rounded-[9px] border bg-[var(--tb-surface)] px-2.5 py-2 transition-[border-color,box-shadow,opacity] duration-150 ' +
      (weight === 'maintenance' ? 'border-dashed border-[var(--tb-border)] opacity-80' : 'border-solid border-[var(--tb-border)]') +
      (done ? ' opacity-55' : ' hover:border-[var(--tb-border-strong)] hover:shadow-[var(--tb-shadow-xs)]')}
    style={weight === 'primary' && !done ? {
      borderLeftWidth: 3,
      borderLeftColor: color,
      backgroundColor: `color-mix(in srgb, ${color} 6%, var(--tb-surface))`,
    } : undefined}>
    <span aria-hidden="true" className="pointer-events-none absolute top-[15px] -left-[10px] h-[1.5px] w-[10px] opacity-45" style={{ backgroundColor: color }} />
    <div className="flex min-w-0 items-start gap-2">
      <span className="mt-[2px] flex shrink-0 items-center">
        <Checkbox tone={done ? 'success' : 'default'} aria-label={'完成规划 ' + item.title} checked={done}
          disabled={pending.includes(item.id)} onChange={e => onToggle(item.id, e.currentTarget.checked)} />
      </span>
      <div className="min-w-0 flex-1">
        <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
          className="grid w-full min-w-0 cursor-pointer gap-0.5 border-0 bg-transparent p-0 text-left font-[inherit] text-[var(--tb-text)] [overflow-wrap:anywhere]">
          <span className={'text-[13px] leading-[1.45] ' +
            (done ? 'text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]'
              : weight === 'primary' ? 'font-semibold text-[var(--tb-text)]' : 'font-medium text-[var(--tb-text)]')}>
            {item.title}
          </span>
          {item.note.trim() && <span className="line-clamp-2 text-[11.5px] leading-[1.45] text-[var(--tb-muted)]">{item.note.trim()}</span>}
        </button>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {subThemeTitle && <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] font-medium text-[var(--tb-muted)]">
            {subThemeTitle}
          </span>}
          <button type="button" title="点击切换权重（主焦点 / 推进 / 维护）"
            onClick={() => onUpdate(item.id, { weight: nextWeight })}
            className="cursor-pointer rounded-full border-0 px-1.5 py-[1px] font-[inherit] text-[10.5px] font-medium transition-opacity hover:opacity-85"
            style={weight === 'primary'
              ? { backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)`, color }
              : { backgroundColor: 'var(--tb-surface-2)', color: 'var(--tb-muted)' }}>
            {weightLabel}
          </button>
          {item.periodKey && <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] tabular-nums text-[var(--tb-muted)]">{item.periodKey}</span>}
          <PointBadge points={item.rewardPoints} />
          {totalMs > 0 && <span className="text-[10.5px] tabular-nums text-[var(--tb-muted)]">里程碑 {doneMs}/{totalMs}</span>}

          <span className="ml-auto flex items-center gap-1 opacity-0 transition-opacity duration-150 group-focus-within/node:opacity-100 group-hover/node:opacity-100">
            {!done && <button type="button" onClick={() => onSend(item.id)}
              className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] font-medium text-[var(--tb-warm)] hover:bg-[var(--tb-warm-surface)]">
              今日
            </button>}
            <button type="button" title="退回未挂树草稿池" onClick={() => onUpdate(item.id, { stage: null })}
              className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
              退回
            </button>
          </span>
        </div>
      </div>
    </div>
  </div>
}

export function Plans({ state, call, open, openDrawer, toast, selected, onSelect }: ViewProps & {
  openDrawer: OpenDrawer; selected: string; onSelect: (id: string) => void
}) {
  const [subTab, setSubTab] = useState<'tree' | RhythmKind>('tree')
  const [pending, setPending] = useState<string[]>([])
  const [quickTitle, setQuickTitle] = useState('')
  const [adding, setAdding] = useState(false)
  const [dragPlanId, setDragPlanId] = useState<string | null>(null)
  const [dragOverPeriod, setDragOverPeriod] = useState<StageId | 'pool' | null>(null)
  const [mountingId, setMountingId] = useState<string | null>(null)
  const [mountPeriod, setMountPeriod] = useState<StageId>('now')
  const [mountWeight, setMountWeight] = useState<WeightId>('secondary')
  const [collapsedThemes, setCollapsedThemes] = useState<Record<string, boolean>>({})

  const activeHabits = useMemo(() => state.docs.todos.habits.filter(h => live(h) && !h.archived), [state.docs.todos.habits])
  const dailyCount = activeHabits.filter(h => h.frequencyKind === 'daily').length
  const weeklyCount = activeHabits.filter(h => h.frequencyKind === 'weekdays' || h.frequencyKind === 'weeklyCount').length
  const monthlyCount = activeHabits.filter(h => h.frequencyKind === 'monthly').length

  const plans = useMemo(
    () => state.docs.todos.plans.filter(row => live(row) && row.status !== 'archived'),
    [state.docs.todos.plans],
  )
  const byId = useMemo(() => new Map(plans.map(row => [row.id, row])), [plans])
  const childrenByParent = useMemo(() => {
    const map = new Map<string, Plan[]>()
    for (const row of plans) {
      if (row.parentId) appendGroup(map, row.parentId, row)
    }
    for (const [parentId, items] of map) map.set(parentId, sortByOrder(items))
    return map
  }, [plans])

  const themes = useMemo(() => sortByOrder(plans.filter(row => row.parentId === null)), [plans])

  // A level-2 plan acts as a Sub-theme if it is marked pinned (created as sub-theme) or has level-3 children.
  const isSubTheme = (item: Plan) =>
    item.parentId !== null && byId.get(item.parentId)?.parentId === null &&
    (item.pinned || (childrenByParent.get(item.id)?.length ?? 0) > 0)

  const rootThemeOf = (item: Plan): Plan | undefined => {
    let cursor: Plan | undefined = item
    const seen = new Set<string>()
    while (cursor?.parentId && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      cursor = byId.get(cursor.parentId)
    }
    return cursor
  }

  const subThemeOf = (item: Plan): Plan | undefined => {
    const parent = item.parentId ? byId.get(item.parentId) : undefined
    return parent && parent.parentId !== null ? parent : undefined
  }

  // Leaf plans are non-root items that are NOT pure empty sub-theme containers.
  const leafPlans = useMemo(
    () => plans.filter(item => item.parentId !== null && !isSubTheme(item)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plans, childrenByParent, byId],
  )

  const selectedPlan = selected ? byId.get(selected) : undefined
  const activeRootTheme = selectedPlan ? rootThemeOf(selectedPlan) : undefined
  const activeSubTheme = selectedPlan && selectedPlan.parentId !== null ? selectedPlan : undefined

  const scopedLeaves = useMemo(() => {
    if (!selectedPlan) return leafPlans
    if (activeSubTheme) return leafPlans.filter(item => item.parentId === activeSubTheme.id)
    return leafPlans.filter(item => rootThemeOf(item)?.id === selectedPlan.id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leafPlans, selectedPlan, activeSubTheme, byId])

  const unmounted = useMemo(() => sortByOrder(scopedLeaves.filter(item => !item.stage)), [scopedLeaves])
  const doneScoped = scopedLeaves.filter(planDone).length

  const reorderPlans = (nextIds: string[]) => {
    void call('reorder', { kind: 'plan', ids: nextIds }).catch(() => {})
  }
  const catSortable = useSortableList('plan:root', themes.map(c => c.id), reorderPlans)

  const toggle = (id: string, done: boolean) => {
    setPending(ids => [...ids, id])
    void call('togglePlan', { id, done }).catch(() => {}).finally(() => setPending(ids => ids.filter(item => item !== id)))
  }

  const updatePlan = (id: string, patch: Record<string, unknown>, message?: string) => {
    void call('savePlan', { id, ...patch }).then(() => { if (message) toast?.(message) }, () => {})
  }

  const sendToToday = (id: string) => {
    void call('sendPlan', { id }).then(() => toast?.('已加入待办'), () => {})
  }

  const saveFocus = (period: StageId, text: string) => {
    const patch = buildPeriodFocusPatch(state.docs.todos.stageFocus, period, text)
    void call('saveStageFocus', patch).catch(() => {})
  }

  async function addQuickDraft() {
    const title = quickTitle.trim()
    const targetParent = activeSubTheme?.id ?? activeRootTheme?.id ?? themes[0]?.id
    if (!title || !targetParent || adding) return
    setAdding(true)
    try {
      await call('savePlan', { title, note: '', parentId: targetParent, stage: null, weight: 'secondary', rewardPoints: 0 })
      setQuickTitle('')
      toast?.('已收入未挂树草稿池')
    } catch { /* RPC wrapper shows error */ }
    finally { setAdding(false) }
  }

  async function addSubTheme(theme: Plan) {
    open({ type: 'plan', parent: theme.id, date: 'subtheme' })
  }

  const mountingItem = mountingId ? byId.get(mountingId) : undefined
  const headerTitle = activeSubTheme
    ? `${activeRootTheme?.title ?? ''} / ${activeSubTheme.title}`
    : activeRootTheme ? activeRootTheme.title : '规划演化树'
  const headerColor = activeRootTheme ? (planColorVar[activeRootTheme.color] ?? 'var(--tb-warm)') : 'var(--tb-warm)'

  const planSubTabs: { id: 'tree' | RhythmKind; label: string; count: number }[] = [
    { id: 'tree', label: '时期演化树', count: leafPlans.length },
    { id: 'daily', label: '每日习惯表', count: dailyCount },
    { id: 'weekly', label: '每周规划表', count: weeklyCount },
    { id: 'monthly', label: '每月规划表', count: monthlyCount },
  ]

  return <div data-plans-view className="grid min-w-0 gap-4">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div role="tablist" aria-label="规划视角"
        className="inline-flex max-w-full flex-wrap gap-0.5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[3px]">
        {planSubTabs.map(tab => {
          const active = subTab === tab.id
          return <button key={tab.id} type="button" role="tab" data-plan-subtab={tab.id} aria-selected={active}
            onClick={() => setSubTab(tab.id)}
            className={'inline-flex min-h-[28px] cursor-pointer items-baseline gap-1.5 rounded-[7px] border-0 px-3 py-1 font-[inherit] text-[13px] transition-[background-color,color,box-shadow] duration-150 ' +
              (active
                ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
                : 'bg-transparent font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            {tab.label}
            <span className={'text-[11px] font-medium tabular-nums ' + (active ? 'text-[var(--tb-text)]/80' : 'text-[var(--tb-subtle)]')}>{tab.count}</span>
          </button>
        })}
      </div>
    </div>

    {subTab !== 'tree' ? <RhythmTableView kind={subTab} {...{ state, call, open, toast }} />
    : <div className="grid min-w-0 items-start gap-5 @min-[680px]/workspace:grid-cols-[232px_minmax(0,1fr)]">
    {/* Left rail: Themes & optional Sub-themes */}
    <aside className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">主题树</h2>
          <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{themes.length}</span>
        </div>
        <Button tone="quiet" className={quiet} onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建</Button>
      </div>
      <div className="grid gap-1 p-2">
        <button type="button" data-plan-all aria-pressed={!selectedPlan} onClick={() => onSelect('')}
          className={'flex w-full cursor-pointer items-center gap-2 rounded-[9px] border border-solid px-2.5 py-2 text-left font-[inherit] text-[13px] transition-colors ' +
            (!selectedPlan
              ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
              : 'border-transparent bg-transparent font-medium text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
          <Icon name="plans" className="size-3.5 text-[var(--tb-warm)]" />
          <span className="flex-1 truncate">全部主题</span>
          <span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{leafPlans.length}</span>
        </button>

        {themes.length === 0 ? <p className={muted + ' px-2 py-1.5 text-[12.5px]'}>还没有主题。</p>
          : <div className="grid min-w-0 gap-0.5">
            {themes.map(theme => {
              const active = selectedPlan?.id === theme.id
              const subThemes = (childrenByParent.get(theme.id) ?? []).filter(isSubTheme)
              const themeLeaves = leafPlans.filter(item => rootThemeOf(item)?.id === theme.id)
              const doneCount = themeLeaves.filter(planDone).length
              const ratio = themeLeaves.length ? Math.round((doneCount / themeLeaves.length) * 100) : 0
              const dotColor = planColorVar[theme.color] ?? 'var(--tb-warm)'
              const dragging = catSortable.isDragging(theme.id)
              const isFolded = collapsedThemes[theme.id] === true

              return <div key={theme.id} {...catSortable.itemProps(theme.id)}
                className={'group/row relative min-w-0 transition-opacity duration-150 ' + (dragging ? 'opacity-40' : '')}>
                <DropLine position={catSortable.dropPosition(theme.id)} />
                <div className={'relative flex w-full min-w-0 items-center rounded-[9px] border border-solid transition-[background-color,border-color,box-shadow] duration-150 ' +
                  (active
                    ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] shadow-[var(--tb-segment-shadow)]'
                    : 'border-transparent bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
                  {themes.length > 1 && <DragGrip className="!left-[1px]" />}
                  <button type="button" data-plan-category={theme.id} aria-pressed={active}
                    onClick={() => onSelect(theme.id)}
                    className="grid min-w-0 flex-1 cursor-pointer gap-1.5 border-0 bg-transparent px-2.5 py-2 text-left font-[inherit]">
                    <div className="flex min-w-0 items-center gap-2">
                      <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
                      <span className={'min-w-0 flex-1 text-[13.5px] leading-snug [overflow-wrap:anywhere] ' + (active ? 'font-semibold text-[var(--tb-text)]' : 'font-medium text-[var(--tb-text)]/85')}>
                        {theme.title}
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-muted)]">
                        {themeLeaves.length > 0 ? `${doneCount}/${themeLeaves.length}` : '0'}
                      </span>
                    </div>
                    {themeLeaves.length > 0 && <div aria-hidden="true" className="h-[2px] overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
                      <div className="h-full rounded-full transition-[width] duration-200" style={{ width: `${ratio}%`, backgroundColor: dotColor }} />
                    </div>}
                  </button>
                  {subThemes.length > 0 && <button type="button" aria-label={isFolded ? '展开子主题' : '收起子主题'}
                    onClick={() => setCollapsedThemes(prev => ({ ...prev, [theme.id]: !prev[theme.id] }))}
                    className="mr-1 grid size-6 shrink-0 cursor-pointer place-items-center rounded-[6px] border-0 bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)]">
                    <Icon name="chevron" className={'size-3 transition-transform ' + (isFolded ? '' : 'rotate-90')} />
                  </button>}
                </div>

                {/* Indented sub-themes only rendered when present */}
                {subThemes.length > 0 && !isFolded && <div className="mt-0.5 ml-4 grid gap-0.5 border-0 border-l border-solid border-[var(--tb-border)] pl-2">
                  {subThemes.map(sub => {
                    const subActive = selectedPlan?.id === sub.id
                    const subItems = childrenByParent.get(sub.id) ?? []
                    const subDone = subItems.filter(planDone).length
                    return <button key={sub.id} type="button" data-plan-subtheme={sub.id} aria-pressed={subActive}
                      onClick={() => onSelect(sub.id)}
                      className={'flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-[7px] border-0 px-2 py-1.5 text-left font-[inherit] text-[12.5px] transition-colors ' +
                        (subActive
                          ? 'bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-text)]'
                          : 'bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
                      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full opacity-70" style={{ backgroundColor: dotColor }} />
                      <span className="min-w-0 flex-1 truncate">{sub.title}</span>
                      <span className="shrink-0 text-[10.5px] tabular-nums opacity-75">{subItems.length ? `${subDone}/${subItems.length}` : '0'}</span>
                    </button>
                  })}
                </div>}
              </div>
            })}
          </div>}
      </div>
    </aside>

    {/* Right workspace: Timeline Evolution Tree + Unmounted Draft Pool */}
    {themes.length > 0 ? <section className="grid min-w-0 gap-4">
      <div className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
        <header className="grid min-w-0 gap-1.5 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-4 py-3">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: headerColor }} />
              <h1 className="m-0 min-w-0 font-[family-name:var(--tb-display)] text-[16.5px] leading-[1.3] font-semibold tracking-[-0.015em] text-[var(--tb-text)] [overflow-wrap:anywhere]">
                {headerTitle}
              </h1>
              {selectedPlan && <PointBadge points={selectedPlan.rewardPoints} />}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              {scopedLeaves.length > 0 && <span className="rounded-full border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2.5 py-1 text-[11.5px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">
                {doneScoped}/{scopedLeaves.length}
              </span>}
              {selectedPlan && <IconButton label={'编辑 ' + selectedPlan.title} className={quiet} onClick={() => openDrawer({ kind: 'plan', id: selectedPlan.id })}><Icon name="edit" /></IconButton>}
              {activeRootTheme && !activeSubTheme && <Button tone="quiet" className={quiet} onClick={() => void addSubTheme(activeRootTheme)}>
                <Icon name="plus" className="size-3.5" />子主题
              </Button>}
              <Button tone="primary" className="!min-h-[28px] !rounded-[8px] !px-2.5 !py-0.5 !text-[12px]"
                onClick={() => open({ type: 'plan', parent: activeSubTheme?.id ?? activeRootTheme?.id ?? themes[0]?.id })}>
                <Icon name="plus" className="size-3.5" />添加规划
              </Button>
            </div>
          </div>
          {selectedPlan?.note && <p className="m-0 pl-5 text-[12.5px] leading-[1.55] whitespace-pre-wrap text-[var(--tb-muted)] [overflow-wrap:anywhere]">{selectedPlan.note}</p>}
        </header>

        {/* 3-Period Timeline Tree */}
        <div className="grid min-w-0 grid-cols-1 gap-3 p-3.5 @min-[760px]/workspace:grid-cols-3">
          {PERIODS.map(period => {
            const periodLeaves = scopedLeaves.filter(item => item.stage === period.id)
            const isOver = dragOverPeriod === period.id
            const focusValue = readPeriodFocus(state.docs.todos.stageFocus, period.id)

            // Group leaves by root theme
            const groupedThemes = themes.map(theme => {
              const items = periodLeaves
                .filter(item => rootThemeOf(item)?.id === theme.id)
                .sort((a, b) => Number(planDone(a)) - Number(planDone(b)) ||
                  (weightRank[a.weight ?? 'secondary'] ?? 1) - (weightRank[b.weight ?? 'secondary'] ?? 1) ||
                  (a.sortOrder ?? 999999) - (b.sortOrder ?? 999999))
              return { theme, items }
            }).filter(group => group.items.length > 0)

            return <div key={period.id} data-plan-period={period.id}
              onDragOver={e => { e.preventDefault(); setDragOverPeriod(period.id) }}
              onDragLeave={() => setDragOverPeriod(cur => cur === period.id ? null : cur)}
              onDrop={e => {
                e.preventDefault()
                setDragOverPeriod(null)
                if (dragPlanId) {
                  updatePlan(dragPlanId, { stage: period.id }, `已挂到「${period.label}」`)
                  setDragPlanId(null)
                }
              }}
              className={'flex min-w-0 flex-col gap-2.5 rounded-[11px] border border-solid p-3 transition-colors ' +
                (isOver ? 'border-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/45'
                  : period.id === 'now' ? 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)]/80'
                    : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/45')}>
              <div className="grid gap-2 border-0 border-b border-dashed border-[var(--tb-border)] pb-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-[family-name:var(--tb-display)] text-[13.5px] font-semibold text-[var(--tb-text)]">{period.label}</span>
                  <span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{period.hint} · {periodLeaves.length}</span>
                </div>
                <PeriodFocusInput period={period.id} value={focusValue} accent={period.accent} onSave={text => saveFocus(period.id, text)} />
              </div>

              {groupedThemes.length === 0 ? <div className="rounded-[8px] border border-dashed border-[var(--tb-border)] px-2.5 py-5 text-center text-[12px] text-[var(--tb-subtle)]">
                暂无规划，可从下方拖入
              </div> : <div className="grid gap-3">
                {groupedThemes.map(({ theme, items }) => {
                  const color = planColorVar[theme.color] ?? 'var(--tb-warm)'
                  return <div key={theme.id} className="relative grid gap-1.5 pl-3.5">
                    <span aria-hidden="true" className="pointer-events-none absolute top-2 bottom-2 left-1 w-[2px] rounded-full opacity-35" style={{ backgroundColor: color }} />
                    <div className="relative flex items-center gap-1.5 text-[11.5px] font-semibold" style={{ color }}>
                      <span aria-hidden="true" className="pointer-events-none absolute -left-2.5 h-[2px] w-2 opacity-60" style={{ backgroundColor: color }} />
                      <span className="truncate">{theme.title}</span>
                    </div>
                    {items.map(item => <TreeNode key={item.id} item={item}
                      subThemeTitle={!activeSubTheme ? subThemeOf(item)?.title : undefined}
                      color={color} pending={pending} onToggle={toggle} openDrawer={openDrawer}
                      onSend={sendToToday} onUpdate={updatePlan} onDragStart={setDragPlanId} />)}
                  </div>
                })}
              </div>}
            </div>
          })}
        </div>
      </div>

      {/* Unmounted Draft Pool ("未挂树 · 规划草稿池") */}
      <div data-plan-pool
        onDragOver={e => { e.preventDefault(); setDragOverPeriod('pool') }}
        onDragLeave={() => setDragOverPeriod(cur => cur === 'pool' ? null : cur)}
        onDrop={e => {
          e.preventDefault()
          setDragOverPeriod(null)
          if (dragPlanId) {
            updatePlan(dragPlanId, { stage: null }, '已退回未挂树草稿池')
            setDragPlanId(null)
          }
        }}
        className={'grid min-w-0 gap-3 rounded-[var(--tb-radius)] border border-dashed bg-[var(--tb-surface)] p-4 transition-colors ' +
          (dragOverPeriod === 'pool' ? 'border-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/30' : 'border-[var(--tb-border-strong)]')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-[family-name:var(--tb-display)] text-[13.5px] font-semibold text-[var(--tb-text)]">未挂树 · 规划草稿池</span>
            <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-[1px] text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">{unmounted.length}</span>
          </div>
          <span className="text-[12px] text-[var(--tb-muted)]">随手写下的想法先停在这里，想好时期后点「挂上树」或直接拖进上方时期列</span>
        </div>

        {mountingItem && !mountingItem.stage && <div className="flex flex-wrap items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/45 px-3 py-2 text-[12.5px]">
          <span className="font-medium text-[var(--tb-text)]">把「{mountingItem.title}」挂到：</span>
          <div className="flex flex-wrap items-center gap-1">
            {PERIODS.map(p => <button key={p.id} type="button" onClick={() => setMountPeriod(p.id)}
              className={'cursor-pointer rounded-[6px] border border-solid px-2 py-0.5 font-[inherit] text-[11.5px] ' +
                (mountPeriod === p.id ? 'border-[var(--tb-warm)] bg-[var(--tb-warm)] font-semibold text-white'
                  : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-text)]')}>
              {p.label}
            </button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {WEIGHTS.map(w => <button key={w.id} type="button" onClick={() => setMountWeight(w.id)}
              className={'cursor-pointer rounded-[6px] border border-solid px-2 py-0.5 font-[inherit] text-[11.5px] ' +
                (mountWeight === w.id ? 'border-[var(--tb-text)] bg-[var(--tb-text)] font-semibold text-[var(--tb-surface)]'
                  : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-text)]')}>
              {w.label}
            </button>)}
          </div>
          <Button tone="primary" className="!min-h-[26px] !px-2.5 !py-0.5 !text-[12px]" onClick={() => {
            updatePlan(mountingItem.id, { stage: mountPeriod, weight: mountWeight }, '已挂上规划树')
            setMountingId(null)
          }}>确认挂上树</Button>
          <Button tone="quiet" className="!min-h-[26px] !px-2 !py-0.5 !text-[12px]" onClick={() => setMountingId(null)}>取消</Button>
        </div>}

        {unmounted.length === 0 ? <p className={muted + ' m-0 text-[12.5px]'}>当前范围的规划都已挂上树，随时可在下方随手记入新想法。</p>
          : <div className="flex flex-wrap gap-2">
            {unmounted.map(item => {
              const theme = rootThemeOf(item)
              const sub = subThemeOf(item)
              const color = theme ? (planColorVar[theme.color] ?? 'var(--tb-warm)') : 'var(--tb-warm)'
              const done = planDone(item)
              return <div key={item.id} data-plan-id={item.id} draggable onDragStart={() => setDragPlanId(item.id)}
                className={'inline-flex max-w-full items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2.5 py-1.5 text-[12.5px] transition-colors hover:border-[var(--tb-border-strong)] ' +
                  (done ? 'opacity-55' : '')}>
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
                  className={'min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[var(--tb-text)] [overflow-wrap:anywhere] ' +
                    (done ? 'line-through text-[var(--tb-muted)]' : 'font-medium')}>
                  {item.title}
                </button>
                {sub && <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] text-[var(--tb-muted)]">{sub.title}</span>}
                <PointBadge points={item.rewardPoints} />
                <button type="button" onClick={() => { setMountingId(cur => cur === item.id ? null : item.id); setMountPeriod('now'); setMountWeight((item.weight as WeightId | null) ?? 'secondary') }}
                  className="shrink-0 cursor-pointer rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2 py-0.5 font-[inherit] text-[11px] font-medium text-[var(--tb-text)] hover:border-[var(--tb-warm)] hover:text-[var(--tb-warm)]">
                  挂上树
                </button>
              </div>
            })}
          </div>}

        <form onSubmit={e => { e.preventDefault(); void addQuickDraft() }}
          className="flex min-w-0 items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/70 px-3 py-1.5">
          <Icon name="plus" className="size-3.5 text-[var(--tb-subtle)]" />
          <Input aria-label="快速收入未挂树草稿池"
            placeholder={`随手写一条规划收入草稿池（归属：${activeSubTheme?.title ?? activeRootTheme?.title ?? themes[0]?.title ?? ''}），Enter 确认…`}
            value={quickTitle} readOnly={adding} onChange={e => setQuickTitle(e.currentTarget.value)}
            className="min-w-0 flex-1 !border-0 !bg-transparent !px-1 !py-0.5 !text-[13px] !shadow-none !ring-0" />
          {quickTitle.trim() && <Button type="submit" tone="primary" disabled={adding} className="!min-h-[26px] !px-2.5 !py-0.5 !text-[12px]">收入草稿池</Button>}
        </form>
      </div>
    </section> : <section className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]">
          <Icon name="plans" className="size-4.5" />
        </div>
        <div className="grid gap-0.5">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">建立你的规划主题</h2>
          <p className={muted + ' !text-[12.5px]'}>先新建一个主题（如健康、学习、工具），再按「此刻 / 下一阶段 / 远期」长出你的规划树。</p>
        </div>
      </div>
      <Button tone="primary" onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建主题</Button>
    </section>}
    </div>}
  </div>
}

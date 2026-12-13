import { useMemo, useState } from 'react'
import { Button, Checkbox, IconButton, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'
import { sortByOrder } from './dnd'
import { Icon } from './icons'
import { RhythmTableView } from './rhythmTables'
import type { RhythmKind } from './rhythmTables'
import { appendGroup, muted, PointBadge, quiet } from './shared'
import type { OpenDrawer, ViewProps } from './shared'

type StageFocus = Snapshot['docs']['todos']['stageFocus']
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
  { id: 'now', label: '现在', hint: '当下主战', accent: 'var(--tb-plan-terracotta)' },
  { id: 'next', label: '之后', hint: '下一阶段', accent: 'var(--tb-plan-indigo)' },
  { id: 'later', label: '未来', hint: '长期储备', accent: 'var(--tb-plan-pine)' },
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
    className="flex items-start gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2 text-[12.5px] leading-[1.5]">
    <span className="mt-[2px] shrink-0 rounded-[5px] px-1.5 py-[1px] text-[10.5px] font-semibold"
      style={{ backgroundColor: `color-mix(in srgb, ${accent} 14%, transparent)`, color: accent }}>
      本期重点
    </span>
    {editing ? <input autoFocus value={draft} aria-label={period + ' 本期重点'}
      placeholder="写一句这一时期的核心重点…"
      onChange={e => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); commit() }
        else if (e.key === 'Escape') { setDraft(value); setEditing(false) }
      }}
      className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-[12.5px] font-medium text-[var(--tb-text)] outline-none" />
      : <button type="button" onClick={() => { setDraft(value); setEditing(true) }}
        className={'min-w-0 flex-1 cursor-text border-0 bg-transparent p-0 text-left font-[inherit] text-[12.5px] [overflow-wrap:anywhere] ' +
          (shown ? 'font-medium text-[var(--tb-text)]' : 'text-[var(--tb-subtle)]')}>
        {shown || '点此标注本期重点…'}
      </button>}
  </div>
}

function TreeNode({ item, color, pending, onToggle, openDrawer, onSend, onUpdate, onDragStart }: {
  item: Plan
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
    className={'group/node relative rounded-[9px] border bg-[var(--tb-surface)] px-3 py-2 transition-[border-color,box-shadow,opacity] duration-150 ' +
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
        <Checkbox tone={done ? 'success' : 'default'} aria-label={(done ? '重开 ' : '完成 ') + item.title}
          checked={done} disabled={pending.includes(item.id)}
          onChange={e => onToggle(item.id, e.currentTarget.checked)} />
      </span>
      <div className="grid min-w-0 flex-1 gap-1">
        <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
          className={'cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[13.5px] leading-[1.45] [overflow-wrap:anywhere] ' +
            (done ? 'text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]'
              : weight === 'primary' ? 'font-semibold text-[var(--tb-text)]' : 'font-medium text-[var(--tb-text)]')}>
          {item.title}
        </button>
        {item.note && <p className="m-0 line-clamp-2 text-[11.5px] leading-[1.45] text-[var(--tb-muted)]">{item.note}</p>}
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button type="button" title="点击切换权重（主焦点 / 推进 / 维护）"
            onClick={() => onUpdate(item.id, { weight: nextWeight })}
            className={'cursor-pointer rounded-full border-0 px-1.5 py-[1px] font-[inherit] text-[10.5px] leading-tight font-medium transition-colors ' +
              (weight === 'primary'
                ? 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
                : weight === 'maintenance'
                  ? 'bg-[var(--tb-surface-2)] text-[var(--tb-subtle)]'
                  : 'bg-[var(--tb-surface-2)] text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            {weightLabel}
          </button>
          {totalMs > 0 && <span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{doneMs}/{totalMs}</span>}
          <PointBadge points={item.rewardPoints} />
          <div className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/node:opacity-100 group-hover/node:opacity-100">
            {!done && <button type="button" title="发送到今日待办" onClick={() => onSend(item.id)}
              className="cursor-pointer rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] font-medium text-[var(--tb-warm)] hover:bg-[var(--tb-warm-surface)]">
              +今日
            </button>}
            <button type="button" title="退回未挂树草稿池" onClick={() => onUpdate(item.id, { stage: null })}
              className="cursor-pointer rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
              退回
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
}

export function Plans({ state, call, open, toast, openDrawer }: ViewProps & { selected: string; onSelect: (id: string) => void; openDrawer: OpenDrawer }) {
  const [subTab, setSubTab] = useState<'tree' | RhythmKind>('tree')
  const [pending, setPending] = useState<string[]>([])
  const [quickTitle, setQuickTitle] = useState('')
  const [quickParentId, setQuickParentId] = useState('')
  const [adding, setAdding] = useState(false)
  const [dragPlanId, setDragPlanId] = useState<string | null>(null)
  const [dragOverPeriod, setDragOverPeriod] = useState<StageId | 'pool' | null>(null)
  const [mountingId, setMountingId] = useState<string | null>(null)
  const [mountPeriod, setMountPeriod] = useState<StageId>('now')
  const [mountWeight, setMountWeight] = useState<WeightId>('secondary')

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

  const leafPlans = useMemo(
    () => plans.filter(item => item.parentId !== null && !isSubTheme(item)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plans, childrenByParent, byId],
  )

  const unmounted = useMemo(() => sortByOrder(leafPlans.filter(item => !item.stage)), [leafPlans])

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

  const effectiveQuickParent = (quickParentId && byId.has(quickParentId)) ? quickParentId : (themes[0]?.id ?? '')

  async function addQuickDraft() {
    const title = quickTitle.trim()
    if (!title || !effectiveQuickParent || adding) return
    setAdding(true)
    try {
      await call('savePlan', { title, note: '', parentId: effectiveQuickParent, stage: null, weight: 'secondary', rewardPoints: 0 })
      setQuickTitle('')
      toast?.('已收入未挂树草稿池')
    } catch { /* RPC wrapper shows error */ }
    finally { setAdding(false) }
  }

  const mountingItem = mountingId ? byId.get(mountingId) : undefined

  const planSubTabs: { id: 'tree' | RhythmKind; label: string; count: number }[] = [
    { id: 'tree', label: '时期演化树', count: leafPlans.length },
    { id: 'daily', label: '每日习惯表', count: dailyCount },
    { id: 'weekly', label: '每周规划表', count: weeklyCount },
    { id: 'monthly', label: '每月规划表', count: monthlyCount },
  ]

  const sortPeriodItems = (items: Plan[]) => [...items].sort((a, b) => {
    const doneDiff = Number(planDone(a)) - Number(planDone(b))
    if (doneDiff !== 0) return doneDiff
    return (weightRank[a.weight ?? 'secondary'] ?? 1) - (weightRank[b.weight ?? 'secondary'] ?? 1)
  })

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

      {subTab === 'tree' && <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button tone="quiet" className={quiet} onClick={() => open({ type: 'plan' })}>
          <Icon name="plus" className="size-3.5" />新建主题
        </Button>
        {themes.length > 0 && <Button tone="primary" className="!min-h-[28px] !rounded-[8px] !px-2.5 !py-0.5 !text-[12px]"
          onClick={() => open({ type: 'plan', parent: themes[0]!.id })}>
          <Icon name="plus" className="size-3.5" />添加规划
        </Button>}
      </div>}
    </div>

    {subTab !== 'tree' ? <RhythmTableView kind={subTab} {...{ state, call, open, toast }} />
    : themes.length === 0 ? <section className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]">
          <Icon name="plans" className="size-4.5" />
        </div>
        <div className="grid gap-0.5">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">建立你的时期演化树</h2>
          <p className={muted + ' !text-[12.5px]'}>按「现在 → 之后 → 未来」三个时期展开不同主题与子主题，先新建第一个主题开始吧。</p>
        </div>
      </div>
      <Button tone="primary" onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建主题</Button>
    </section>
    : <section data-evolution-tree className="grid min-w-0 gap-4">
      {/* Compact theme legend strip (all themes stay visible together in the tree; click to edit or add sub-theme) */}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 px-0.5">
        <span className="text-[11.5px] font-medium text-[var(--tb-subtle)]">主题：</span>
        {themes.map(theme => {
          const dotColor = planColorVar[theme.color] ?? 'var(--tb-warm)'
          const subCount = (childrenByParent.get(theme.id) ?? []).filter(isSubTheme).length
          return <div key={theme.id} data-plan-theme-pill={theme.id}
            className="inline-flex items-center gap-1 rounded-full border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] py-0.5 pr-1 pl-2 text-[11.5px] text-[var(--tb-text)]">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: dotColor }} />
            <button type="button" onClick={() => openDrawer({ kind: 'plan', id: theme.id })} title={'编辑主题：' + theme.title}
              className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[11.5px] font-medium text-[var(--tb-text)] hover:text-[var(--tb-warm)]">
              {theme.title}
            </button>
            {subCount > 0 && <span className="text-[10.5px] text-[var(--tb-subtle)]">({subCount}子)</span>}
            <button type="button" title={'在「' + theme.title + '」下新建子主题'}
              onClick={() => open({ type: 'plan', parent: theme.id, date: 'subtheme' })}
              className="cursor-pointer rounded-full border-0 bg-[var(--tb-surface-subtle)] px-1.5 py-0 font-[inherit] text-[10.5px] text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
              +子主题
            </button>
          </div>
        })}
      </div>

      {/* Full-width 3-period Timeline Evolution Tree: 现在 -> 之后 -> 未来 */}
      <div className="grid min-w-0 gap-4 @min-[860px]/workspace:grid-cols-3">
        {PERIODS.map((period, pIdx) => {
          const periodItems = leafPlans.filter(item => item.stage === period.id)
          const byTheme = new Map<string, Plan[]>()
          for (const item of periodItems) {
            const root = rootThemeOf(item)
            if (root) appendGroup(byTheme, root.id, item)
          }
          const activeThemes = themes.filter(t => byTheme.has(t.id))
          const isOver = dragOverPeriod === period.id

          return <div key={period.id} data-plan-period={period.id}
            onDragOver={e => { if (dragPlanId) { e.preventDefault(); setDragOverPeriod(period.id) } }}
            onDragLeave={() => { if (dragOverPeriod === period.id) setDragOverPeriod(null) }}
            onDrop={e => {
              e.preventDefault()
              if (dragPlanId) updatePlan(dragPlanId, { stage: period.id }, `已移入「${period.label}」`)
              setDragPlanId(null)
              setDragOverPeriod(null)
            }}
            className={'flex min-w-0 flex-col gap-3 rounded-[var(--tb-radius)] border bg-[var(--tb-surface)] p-4 shadow-[var(--tb-shadow-sm)] transition-colors ' +
              (isOver
                ? 'border-solid border-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/30'
                : pIdx === 0 ? 'border-solid border-[var(--tb-warm-border)]' : 'border-solid border-[var(--tb-border)]')}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: period.accent }} />
                <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">{period.label}</h2>
                <span className="text-[11.5px] text-[var(--tb-subtle)]">{period.hint} · {periodItems.length}</span>
              </div>
              <IconButton label={'在「' + period.label + '」新增规划'} className="!size-6 !min-h-6 !p-0 text-[var(--tb-muted)] hover:text-[var(--tb-text)]"
                onClick={() => open({ type: 'plan', parent: themes[0]!.id })}>
                <Icon name="plus" className="size-3.5" />
              </IconButton>
            </div>

            <PeriodFocusInput period={period.id} value={readPeriodFocus(state.docs.todos.stageFocus, period.id)}
              accent={period.accent} onSave={next => saveFocus(period.id, next)} />

            {activeThemes.length === 0 ? <div className="grid flex-1 place-items-center rounded-[10px] border border-dashed border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/50 px-3 py-8 text-center text-[12px] text-[var(--tb-subtle)]">
              暂无节点 · 拖入规划或从草稿池挂上树
            </div>
              : <div className="grid content-start gap-3.5">
                {activeThemes.map(theme => {
                  const color = planColorVar[theme.color] ?? 'var(--tb-warm)'
                  const themeItems = byTheme.get(theme.id) ?? []
                  const directItems = sortPeriodItems(themeItems.filter(it => !subThemeOf(it)))
                  const bySubTheme = new Map<string, Plan[]>()
                  for (const it of themeItems) {
                    const st = subThemeOf(it)
                    if (st) appendGroup(bySubTheme, st.id, it)
                  }
                  const orderedSubs = (childrenByParent.get(theme.id) ?? []).filter(st => bySubTheme.has(st.id))

                  return <div key={theme.id} className="grid gap-2">
                    <div className="group/theme flex items-center gap-1.5 text-[12px] font-semibold text-[var(--tb-text)]">
                      <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                      <button type="button" onClick={() => openDrawer({ kind: 'plan', id: theme.id })}
                        className="cursor-pointer truncate border-0 bg-transparent p-0 font-[inherit] text-[12px] font-semibold text-[var(--tb-text)] hover:text-[var(--tb-warm)]">
                        {theme.title}
                      </button>
                      <span className="text-[11px] font-normal tabular-nums text-[var(--tb-subtle)]">{themeItems.length}</span>
                      <button type="button" title={'在「' + theme.title + '」下新增规划'}
                        onClick={() => open({ type: 'plan', parent: theme.id })}
                        className="ml-auto cursor-pointer rounded-[5px] border-0 bg-transparent px-1 py-0 font-[inherit] text-[11px] text-[var(--tb-muted)] opacity-0 transition-opacity group-hover/theme:opacity-100 hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
                        + 规划
                      </button>
                    </div>

                    <div className="ml-1 grid gap-2 border-0 border-l-[1.5px] border-solid pl-2.5"
                      style={{ borderLeftColor: `color-mix(in srgb, ${color} 45%, transparent)` }}>
                      {directItems.map(item => <TreeNode key={item.id} item={item} color={color}
                        {...{ pending, onToggle: toggle, openDrawer, onSend: sendToToday, onUpdate: updatePlan, onDragStart: setDragPlanId }} />)}

                      {orderedSubs.map(sub => {
                        const subLeaves = sortPeriodItems(bySubTheme.get(sub.id) ?? [])
                        return <div key={sub.id} className="grid gap-1.5 pt-0.5">
                          <div className="group/sub flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--tb-muted)]">
                            <span aria-hidden="true" className="text-[10px] opacity-70">↳</span>
                            <button type="button" onClick={() => openDrawer({ kind: 'plan', id: sub.id })}
                              className="cursor-pointer truncate border-0 bg-transparent p-0 font-[inherit] text-[11.5px] font-semibold text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
                              {sub.title}
                            </button>
                            <button type="button" title={'在子主题「' + sub.title + '」下新增规划'}
                              onClick={() => open({ type: 'plan', parent: sub.id })}
                              className="ml-auto cursor-pointer rounded-[5px] border-0 bg-transparent px-1 py-0 font-[inherit] text-[10.5px] text-[var(--tb-subtle)] opacity-0 transition-opacity group-hover/sub:opacity-100 hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
                              +
                            </button>
                          </div>
                          <div className="ml-1.5 grid gap-1.5 border-0 border-l border-dashed pl-2.5"
                            style={{ borderLeftColor: `color-mix(in srgb, ${color} 40%, transparent)` }}>
                            {subLeaves.map(item => <TreeNode key={item.id} item={item} color={color}
                              {...{ pending, onToggle: toggle, openDrawer, onSend: sendToToday, onUpdate: updatePlan, onDragStart: setDragPlanId }} />)}
                          </div>
                        </div>
                      })}
                    </div>
                  </div>
                })}
              </div>}
          </div>
        })}
      </div>

      {/* Bottom: Unmounted Draft Pool */}
      <div data-plan-draft-pool
        onDragOver={e => { if (dragPlanId) { e.preventDefault(); setDragOverPeriod('pool') } }}
        onDragLeave={() => { if (dragOverPeriod === 'pool') setDragOverPeriod(null) }}
        onDrop={e => {
          e.preventDefault()
          if (dragPlanId) updatePlan(dragPlanId, { stage: null }, '已退回未挂树草稿池')
          setDragPlanId(null)
          setDragOverPeriod(null)
        }}
        className={'grid min-w-0 gap-3 rounded-[var(--tb-radius)] border p-4 shadow-[var(--tb-shadow-sm)] transition-colors ' +
          (dragOverPeriod === 'pool'
            ? 'border-solid border-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/30'
            : 'border-dashed border-[var(--tb-border-strong)] bg-[var(--tb-surface)]')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-[13.5px] font-semibold text-[var(--tb-text)]">未挂树 · 规划草稿池</span>
            <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{unmounted.length}</span>
          </div>
          <span className="text-[11.5px] text-[var(--tb-subtle)]">先写下想法，想好属于「现在 / 之后 / 未来」后再一键挂上树或直接拖入上方时期</span>
        </div>

        {mountingItem && <div className="flex flex-wrap items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/45 px-3 py-2 text-[12.5px]">
          <span className="font-medium text-[var(--tb-text)]">将「{mountingItem.title}」挂上树：</span>
          <div className="inline-flex gap-1">
            {PERIODS.map(p => <button key={p.id} type="button" aria-pressed={mountPeriod === p.id} onClick={() => setMountPeriod(p.id)}
              className={'cursor-pointer rounded-full border border-solid px-2.5 py-0.5 font-[inherit] text-[11.5px] ' +
                (mountPeriod === p.id ? 'border-[var(--tb-warm)] bg-[var(--tb-warm)] font-semibold text-white' : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)]')}>
              {p.label}
            </button>)}
          </div>
          <div className="inline-flex gap-1">
            {WEIGHTS.map(w => <button key={w.id} type="button" aria-pressed={mountWeight === w.id} onClick={() => setMountWeight(w.id)}
              className={'cursor-pointer rounded-full border border-solid px-2 py-0.5 font-[inherit] text-[11px] ' +
                (mountWeight === w.id ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)]' : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)]')}>
              {w.label}
            </button>)}
          </div>
          <Button tone="primary" className="!min-h-[26px] !px-2.5 !py-0 !text-[12px]" onClick={() => {
            updatePlan(mountingItem.id, { stage: mountPeriod, weight: mountWeight }, `已挂上「${PERIODS.find(p => p.id === mountPeriod)?.label}」`)
            setMountingId(null)
          }}>确认挂树</Button>
          <Button tone="quiet" className="!min-h-[26px] !px-2 !py-0 !text-[12px]" onClick={() => setMountingId(null)}>取消</Button>
        </div>}

        {unmounted.length === 0 ? <p className={muted + ' m-0 text-[12.5px]'}>草稿池清空啦，所有规划都已挂在时期演化树上。</p>
          : <div className="flex flex-wrap gap-2">
            {unmounted.map(item => {
              const root = rootThemeOf(item)
              const sub = subThemeOf(item)
              const color = planColorVar[root?.color ?? 'pine'] ?? 'var(--tb-warm)'
              return <div key={item.id} data-plan-id={item.id} draggable onDragStart={() => setDragPlanId(item.id)}
                className="group/draft inline-flex max-w-full cursor-grab items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2.5 py-1.5 text-[13px] transition-colors hover:border-[var(--tb-border-strong)] hover:bg-[var(--tb-surface)]">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
                  className={'max-w-[260px] cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] ' +
                    (planDone(item) ? 'text-[var(--tb-muted)] line-through' : 'font-medium text-[var(--tb-text)]')}>
                  {item.title}
                </button>
                <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] text-[var(--tb-muted)]">
                  {root?.title}{sub ? ` / ${sub.title}` : ''}
                </span>
                <PointBadge points={item.rewardPoints} />
                <button type="button" onClick={() => { setMountingId(item.id); setMountPeriod('now'); setMountWeight('secondary') }}
                  className="cursor-pointer rounded-full border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] px-2 py-[1px] font-[inherit] text-[11px] font-medium text-[var(--tb-warm)] hover:border-[var(--tb-warm)]">
                  挂上树
                </button>
              </div>
            })}
          </div>}

        <form onSubmit={e => { e.preventDefault(); void addQuickDraft() }}
          className="flex min-w-0 flex-wrap items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/70 px-3 py-1.5">
          <Icon name="plus" className="size-3.5 text-[var(--tb-subtle)]" />
          <select aria-label="草稿归属主题" value={effectiveQuickParent} onChange={e => setQuickParentId(e.currentTarget.value)}
            className="h-6 rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-1.5 font-[inherit] text-[12px] text-[var(--tb-text)]">
            {themes.map(theme => {
              const subs = (childrenByParent.get(theme.id) ?? []).filter(isSubTheme)
              return [
                <option key={theme.id} value={theme.id}>{theme.title}</option>,
                ...subs.map(st => <option key={st.id} value={st.id}>{theme.title} / {st.title}</option>),
              ]
            })}
          </select>
          <Input aria-label="快速收入未挂树草稿池"
            placeholder="随手写一条规划收入草稿池，Enter 确认…"
            value={quickTitle} readOnly={adding} onChange={e => setQuickTitle(e.currentTarget.value)}
            className="min-w-[160px] flex-1 !border-0 !bg-transparent !px-1 !py-0.5 !text-[13px] !shadow-none !ring-0" />
          {quickTitle.trim() && <Button type="submit" tone="primary" disabled={adding} className="!min-h-[26px] !px-2.5 !py-0.5 !text-[12px]">收入草稿池</Button>}
        </form>
      </div>
    </section>}
  </div>
}

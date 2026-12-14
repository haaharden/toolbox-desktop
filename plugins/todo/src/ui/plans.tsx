import { useMemo, useState } from 'react'
import { Button, Checkbox, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'
import { sortByOrder } from './dnd'
import { Icon } from './icons'
import { appendGroup, PointBadge } from './shared'
import type { OpenDrawer, ViewProps } from './shared'

type StageFocus = Snapshot['docs']['todos']['stageFocus']
type StageId = 'now' | 'next' | 'later'

const PLAN_COLORS = ['terracotta', 'amber', 'indigo', 'pine', 'rose', 'slate'] as const

const planColorVar: Record<string, string> = {
  pine: 'var(--tb-plan-pine)',
  terracotta: 'var(--tb-plan-terracotta)',
  amber: 'var(--tb-plan-amber)',
  slate: 'var(--tb-plan-slate)',
  indigo: 'var(--tb-plan-indigo)',
  rose: 'var(--tb-plan-rose)',
}

const PERIODS: { id: StageId; label: string; hint: string }[] = [
  { id: 'now', label: '现在', hint: '当下主战' },
  { id: 'next', label: '之后', hint: '下一阶段' },
  { id: 'later', label: '未来', hint: '长期储备' },
]

function isRootTheme(plan: Plan): boolean {
  return plan.parentId === null && !plan.stage && !plan.weight
}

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

function ColorSwatchPopover({ current, onPick }: { current: string; onPick: (next: string) => void }) {
  return <div
    className="inline-flex items-center gap-1.5 rounded-full border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface-elevated)] px-2 py-1 shadow-[var(--tb-shadow-sm)]"
    onClick={e => e.stopPropagation()}>
    {PLAN_COLORS.map(c => <button key={c} type="button" aria-label={'切换颜色 ' + c}
      onClick={() => onPick(c)}
      className={'size-3 cursor-pointer rounded-full border transition-transform hover:scale-115 ' +
        (current === c ? 'border-[var(--tb-text)] scale-115' : 'border-transparent')}
      style={{ backgroundColor: planColorVar[c] }} />)}
  </div>
}

function PeriodFocusLine({ period, value, editing, onStartEdit, onSave, onCancel }: {
  period: StageId
  value: string
  editing: boolean
  onStartEdit: () => void
  onSave: (next: string) => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState(value)
  const isNow = period === 'now'

  if (!editing && !value) return null

  const commit = () => {
    onSave(draft.trim())
  }

  return <div data-period-focus={period}
    className={'mb-4 border-0 border-l-2 border-solid pl-3 ' +
      (isNow ? 'border-l-[var(--tb-warm)]' : 'border-l-[var(--tb-border-strong)]')}>
    {editing ? <input autoFocus value={draft} aria-label={period + ' 本期重点'}
      placeholder="写一句这一时期的核心重点，回车保存…"
      onChange={e => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); commit() }
        else if (e.key === 'Escape') onCancel()
      }}
      className="w-full border-0 border-b border-solid border-[var(--tb-border-strong)] bg-transparent pb-0.5 font-[inherit] text-[13px] leading-[1.6] text-[var(--tb-text)] outline-none" />
      : <button type="button" onClick={() => { setDraft(value); onStartEdit() }}
        className={'w-full cursor-text border-0 bg-transparent p-0 text-left font-[inherit] leading-[1.6] [overflow-wrap:anywhere] transition-colors hover:text-[var(--tb-text)] ' +
          (isNow ? 'text-[13.5px] font-medium text-[var(--tb-text)]' : 'text-[12.5px] text-[var(--tb-muted)]')}>
        {value}
      </button>}
  </div>
}

function InlineQuickAdd({ placeholder, onCommit, onCancel }: {
  placeholder: string
  onCommit: (title: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState('')
  const submit = () => {
    const clean = value.trim()
    if (clean) onCommit(clean)
    else onCancel()
  }
  return <div className="-mx-2 my-1 flex items-center gap-2 rounded-[8px] bg-[var(--tb-nav-hover)] px-2.5 py-1.5">
    <input autoFocus value={value} placeholder={placeholder}
      onChange={e => setValue(e.currentTarget.value)}
      onBlur={submit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); submit() }
        else if (e.key === 'Escape') { e.preventDefault(); onCancel() }
      }}
      className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-[13px] text-[var(--tb-text)] placeholder:text-[var(--tb-subtle)] outline-none" />
    <span className="shrink-0 text-[11px] text-[var(--tb-subtle)]">Enter · Esc</span>
  </div>
}

function PlanRow({ item, inheritedColor, isNow, depth, pending, hasChildren, isCollapsed, onToggleCollapse, onToggle, openDrawer, onUpdate, onStartAddChild, onDragStart, onDropBefore, colorPickerId, setColorPickerId }: {
  item: Plan
  inheritedColor?: string
  isNow: boolean
  depth: number
  pending: string[]
  hasChildren: boolean
  isCollapsed: boolean
  onToggleCollapse: () => void
  onToggle: (id: string, done: boolean) => void
  openDrawer: OpenDrawer
  onUpdate: (id: string, patch: Record<string, unknown>) => void
  onStartAddChild?: () => void
  onDragStart: (id: string) => void
  onDropBefore: (targetId: string) => void
  colorPickerId: string | null
  setColorPickerId: (id: string | null) => void
}) {
  const done = planDone(item)
  const customKey = item.color && planColorVar[item.color] ? item.color : ''
  const effectiveKey = customKey || inheritedColor || 'terracotta'
  const color = planColorVar[effectiveKey] ?? 'var(--tb-warm)'
  const hasCustomColor = Boolean(customKey && customKey !== inheritedColor && customKey !== 'pine')
  const totalMs = item.milestones.length
  const doneMs = item.milestones.filter(m => m.done).length
  const picking = colorPickerId === item.id

  return <div data-plan-id={item.id} draggable
    onDragStart={e => { e.stopPropagation(); onDragStart(item.id) }}
    onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); onDropBefore(item.id) }}
    className={'group/row relative -mx-2 flex min-w-0 cursor-grab items-start gap-2.5 rounded-[8px] px-2 py-[7px] transition-colors duration-120 hover:bg-[var(--tb-nav-hover)] active:cursor-grabbing ' +
      (done ? 'opacity-45' : '')}>
    {hasChildren ? <button type="button" aria-label={isCollapsed ? '展开子项' : '收起子项'}
      onClick={e => { e.stopPropagation(); onToggleCollapse() }}
      className="mt-[2px] grid size-4 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
      <Icon name="chevron" className={'size-3 transition-transform duration-150 ' + (isCollapsed ? '-rotate-90' : 'rotate-0')} />
    </button>
      : <span className="mt-[2px] flex shrink-0 items-center">
        <Checkbox tone={done ? 'success' : 'default'} aria-label={(done ? '重开 ' : '完成 ') + item.title}
          checked={done} disabled={pending.includes(item.id)}
          onChange={e => onToggle(item.id, e.currentTarget.checked)} />
      </span>}

    <div className="min-w-0 flex-1">
      <div className="flex min-w-0 items-baseline gap-1.5">
        <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
          className={'min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] leading-[1.45] [overflow-wrap:anywhere] ' +
            (done
              ? 'text-[13.5px] text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]'
              : depth === 0 && isNow
                ? 'text-[14px] font-medium text-[var(--tb-text)]'
                : depth >= 2
                  ? 'text-[13px] font-normal text-[var(--tb-text)]/90'
                  : 'text-[13.5px] font-medium text-[var(--tb-text)]')}>
          {item.title}
        </button>

        {totalMs > 0 && <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-subtle)]">{doneMs}/{totalMs}</span>}
        <PointBadge points={item.rewardPoints} />

        {/* Restrained color dot: pinned softly if customized, otherwise whisper-only on hover */}
        <button type="button" aria-label="标记颜色" title="标记颜色"
          onClick={e => { e.stopPropagation(); setColorPickerId(picking ? null : item.id) }}
          className={'grid size-4 shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 transition-opacity ' +
            (picking || hasCustomColor ? 'opacity-100' : 'opacity-0 group-hover/row:opacity-80')}>
          <span className="size-[7px] rounded-full" style={{ backgroundColor: color }} />
        </button>

        {onStartAddChild && <button type="button" title="在此条目下新增子规划"
          onClick={e => { e.stopPropagation(); onStartAddChild() }}
          className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] opacity-0 transition-opacity group-hover/row:opacity-100 hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
          +子项
        </button>}
      </div>

      {item.note && <p className="m-0 mt-0.5 truncate text-[12px] leading-[1.45] text-[var(--tb-subtle)]">
        {item.note}
      </p>}

      {picking && <div className="mt-1.5">
        <ColorSwatchPopover current={effectiveKey} onPick={c => { onUpdate(item.id, { color: c }); setColorPickerId(null) }} />
      </div>}
    </div>
  </div>
}

export function Plans({ state, call, open, toast, openDrawer }: ViewProps & { selected: string; onSelect: (id: string) => void; openDrawer: OpenDrawer }) {
  const [pending, setPending] = useState<string[]>([])
  const [quickTitle, setQuickTitle] = useState('')
  const [quickParentId, setQuickParentId] = useState('')
  const [adding, setAdding] = useState(false)
  const [dragState, setDragState] = useState<{ kind: 'theme' | 'subtheme' | 'item'; id: string } | null>(null)
  const [dragOverPeriod, setDragOverPeriod] = useState<StageId | 'pool' | null>(null)
  const [filterMode, setFilterMode] = useState<string>('all') // 'all' | 'free' | themeId
  const [mountingId, setMountingId] = useState<string | null>(null)
  const [mountPeriod, setMountPeriod] = useState<StageId>('now')
  const [colorPickerId, setColorPickerId] = useState<string | null>(null)
  const [collapsedBranches, setCollapsedBranches] = useState<Record<string, boolean>>({})
  const [editingFocusPeriod, setEditingFocusPeriod] = useState<StageId | null>(null)
  const [inlineAdd, setInlineAdd] = useState<{ stage: StageId; parentId: string | null } | null>(null)
  const [showThemeManager, setShowThemeManager] = useState(false)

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

  const themes = useMemo(() => sortByOrder(plans.filter(isRootTheme)), [plans])

  const isSubTheme = (item: Plan) => {
    const parent = item.parentId ? byId.get(item.parentId) : undefined
    if (!parent || !isRootTheme(parent)) return false
    return item.pinned || (!item.stage && (childrenByParent.get(item.id)?.length ?? 0) > 0)
  }

  const rootThemeOf = (item: Plan): Plan | undefined => {
    let cursor: Plan | undefined = item
    const seen = new Set<string>()
    while (cursor?.parentId && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      cursor = byId.get(cursor.parentId)
    }
    return cursor && isRootTheme(cursor) ? cursor : undefined
  }

  const subThemeOf = (item: Plan): Plan | undefined => {
    const parent = item.parentId ? byId.get(item.parentId) : undefined
    return parent && isSubTheme(parent) ? parent : undefined
  }

  // Actionable plans: either under a theme/subtheme/free-plan OR a free-standing root plan (stage/weight set)
  const actionablePlans = useMemo(
    () => plans.filter(item => !isRootTheme(item) && !isSubTheme(item)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plans, childrenByParent, byId],
  )

  // Free-standing root plans (no parent theme required!)
  const freeRootPlans = useMemo(
    () => sortByOrder(actionablePlans.filter(item => item.parentId === null)),
    [actionablePlans],
  )

  const unmounted = useMemo(
    () => sortByOrder(actionablePlans.filter(item => !item.stage && (item.parentId === null || !actionablePlans.some(p => p.id === item.parentId)))),
    [actionablePlans],
  )

  const toggle = (id: string, done: boolean) => {
    setPending(ids => [...ids, id])
    void call('togglePlan', { id, done }).catch(() => {}).finally(() => setPending(ids => ids.filter(item => item !== id)))
  }

  const updatePlan = (id: string, patch: Record<string, unknown>, message?: string) => {
    void call('savePlan', { id, ...patch }).then(() => { if (message) toast?.(message) }, () => {})
  }

  const reorderIds = (ids: string[], movingId: string, beforeId: string) => {
    if (movingId === beforeId) return
    const filtered = ids.filter(x => x !== movingId)
    const targetIdx = filtered.indexOf(beforeId)
    if (targetIdx < 0) return
    filtered.splice(targetIdx, 0, movingId)
    void call('reorder', { kind: 'plan', ids: filtered }).catch(() => {})
  }

  const saveFocus = (period: StageId, text: string) => {
    const patch = buildPeriodFocusPatch(state.docs.todos.stageFocus, period, text)
    void call('saveFocus', patch).catch(() => {})
    setEditingFocusPeriod(null)
  }

  const toggleCollapse = (key: string) => {
    setCollapsedBranches(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const activeFilterTheme = filterMode !== 'all' && filterMode !== 'free' && themes.some(t => t.id === filterMode) ? filterMode : ''
  const effectiveFilter = filterMode === 'free' ? 'free' : activeFilterTheme ? activeFilterTheme : 'all'

  async function commitInlineAdd(stage: StageId, parentId: string | null, title: string) {
    setInlineAdd(null)
    try {
      await call('savePlan', {
        title,
        note: '',
        parentId,
        stage,
        weight: 'secondary',
        rewardPoints: 0,
      })
      const periodLabel = PERIODS.find(p => p.id === stage)?.label ?? ''
      toast?.(parentId ? '已添加子规划' : `已加入「${periodLabel}」`)
    } catch { /* RPC wrapper shows error */ }
  }

  async function addQuickDraft() {
    const title = quickTitle.trim()
    if (!title || adding) return
    setAdding(true)
    try {
      const parentId = quickParentId && byId.has(quickParentId) ? quickParentId : null
      await call('savePlan', { title, note: '', parentId, stage: null, weight: 'secondary', rewardPoints: 0 })
      setQuickTitle('')
      toast?.('已收入草稿池')
    } catch { /* RPC wrapper shows error */ }
    finally { setAdding(false) }
  }

  const mountingItem = mountingId ? byId.get(mountingId) : undefined
  const sortManual = (items: Plan[]) => sortByOrder(items).sort((a, b) => Number(planDone(a)) - Number(planDone(b)))

  const visibleThemesInNav = themes.filter(t =>
    effectiveFilter === t.id || actionablePlans.some(p => rootThemeOf(p)?.id === t.id),
  )
  const hiddenEmptyThemes = themes.filter(t => !visibleThemesInNav.some(v => v.id === t.id))

  const renderPeriod = (period: typeof PERIODS[number]) => {
    const isNow = period.id === 'now'
    const focusVal = readPeriodFocus(state.docs.todos.stageFocus, period.id)
    const isEditingFocus = editingFocusPeriod === period.id
    const isOver = dragOverPeriod === period.id

    // 1. Free-standing plans in this period (no forced theme!)
    const periodFreeRoots = effectiveFilter === 'all' || effectiveFilter === 'free'
      ? sortManual(freeRootPlans.filter(p => p.stage === period.id))
      : []

    // 2. Theme-grouped plans in this period
    const periodThemeItems = effectiveFilter === 'free'
      ? []
      : actionablePlans.filter(item => {
        if (item.stage !== period.id) return false
        const root = rootThemeOf(item)
        if (!root) return false
        return !activeFilterTheme || root.id === activeFilterTheme
      })

    const byTheme = new Map<string, Plan[]>()
    for (const item of periodThemeItems) {
      const root = rootThemeOf(item)
      if (root) appendGroup(byTheme, root.id, item)
    }
    const activeThemes = themes.filter(t => byTheme.has(t.id) && (!activeFilterTheme || t.id === activeFilterTheme))

    const freeChildrenCount = periodFreeRoots.reduce((sum, r) => sum + (childrenByParent.get(r.id)?.length ?? 0), 0)
    const totalCount = periodFreeRoots.length + freeChildrenCount + periodThemeItems.length
    const undoneCount = periodFreeRoots.filter(p => !planDone(p)).length + periodThemeItems.filter(p => !planDone(p)).length
    const isOverloaded = isNow && undoneCount > 5
    const addingAtPeriodRoot = inlineAdd?.stage === period.id && inlineAdd.parentId === (activeFilterTheme || null)
    const isEmpty = periodFreeRoots.length === 0 && activeThemes.length === 0 && !addingAtPeriodRoot

    return <section key={period.id} data-plan-period={period.id}
      onDragOver={e => { if (dragState?.kind === 'item') { e.preventDefault(); setDragOverPeriod(period.id) } }}
      onDragLeave={() => { if (dragOverPeriod === period.id) setDragOverPeriod(null) }}
      onDrop={e => {
        e.preventDefault()
        if (dragState?.kind === 'item') {
          updatePlan(dragState.id, { stage: period.id }, `已移入「${period.label}」`)
        }
        setDragState(null)
        setDragOverPeriod(null)
      }}
      className={'group/stage min-w-0 rounded-[10px] transition-colors ' +
        (isOver ? 'bg-[var(--tb-warm-surface)]/35' : '')}>
      {/* Period Header */}
      <div className="mb-2.5 flex flex-wrap items-center gap-2">
        <h2 className={'m-0 font-[family-name:var(--tb-display)] font-semibold tracking-[-0.015em] ' +
          (isNow ? 'text-[15px] text-[var(--tb-warm)]' : 'text-[13.5px] text-[var(--tb-text)]')}>
          {period.label}
        </h2>
        <span className="text-[12px] tabular-nums text-[var(--tb-subtle)]">
          {period.hint} · {totalCount}
        </span>

        {!focusVal && !isEditingFocus && <button type="button"
          onClick={() => setEditingFocusPeriod(period.id)}
          className="cursor-pointer border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[11.5px] text-[var(--tb-subtle)] opacity-0 transition-opacity group-hover/stage:opacity-100 hover:text-[var(--tb-muted)]">
          + 本期重点
        </button>}

        <div className="ml-auto flex items-center gap-1.5">
          {isOverloaded && <span data-now-overload-hint
            className="rounded-full bg-[var(--tb-warning-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--tb-warning)]">
            较满 · 建议聚焦 3–5 项
          </span>}
          <button type="button"
            onClick={() => setInlineAdd({ stage: period.id, parentId: activeFilterTheme || null })}
            className="cursor-pointer rounded-[6px] border-0 bg-transparent px-2 py-0.5 font-[inherit] text-[12px] text-[var(--tb-subtle)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
            + 添加
          </button>
        </div>
      </div>

      {/* Period Focus Quote (hidden when empty unless hovered/editing) */}
      <PeriodFocusLine
        period={period.id}
        value={focusVal}
        editing={isEditingFocus}
        onStartEdit={() => setEditingFocusPeriod(period.id)}
        onSave={next => saveFocus(period.id, next)}
        onCancel={() => setEditingFocusPeriod(null)}
      />

      {/* Content Tree */}
      <div className="grid gap-1">
        {/* 1. Free-standing plans (no forced theme) + optional child branches */}
        {periodFreeRoots.map(freeItem => {
          const kids = sortManual(childrenByParent.get(freeItem.id) ?? [])
          const branchKey = `${period.id}:${freeItem.id}`
          const collapsed = Boolean(collapsedBranches[branchKey])
          const addingChild = inlineAdd?.stage === period.id && inlineAdd.parentId === freeItem.id

          return <div key={freeItem.id} className="tb-branch-group">
            <PlanRow
              item={freeItem}
              isNow={isNow}
              depth={0}
              pending={pending}
              hasChildren={kids.length > 0}
              isCollapsed={collapsed}
              onToggleCollapse={() => toggleCollapse(branchKey)}
              onToggle={toggle}
              openDrawer={openDrawer}
              onUpdate={updatePlan}
              onStartAddChild={() => {
                setCollapsedBranches(prev => ({ ...prev, [branchKey]: false }))
                setInlineAdd({ stage: period.id, parentId: freeItem.id })
              }}
              onDragStart={id => setDragState({ kind: 'item', id })}
              onDropBefore={targetId => {
                if (dragState?.kind === 'item') {
                  const dragged = byId.get(dragState.id)
                  if (dragged && dragged.stage === period.id && dragged.parentId === null) {
                    reorderIds(periodFreeRoots.map(d => d.id), dragState.id, targetId)
                  } else if (dragged) {
                    updatePlan(dragState.id, { stage: period.id, parentId: null })
                  }
                  setDragState(null)
                  setDragOverPeriod(null)
                }
              }}
              colorPickerId={colorPickerId}
              setColorPickerId={setColorPickerId}
            />

            {!collapsed && (kids.length > 0 || addingChild) && <div className="tb-branch-children">
              {kids.map(child => <div key={child.id} className="tb-branch-item">
                <PlanRow
                  item={child}
                  inheritedColor={freeItem.color || undefined}
                  isNow={isNow}
                  depth={1}
                  pending={pending}
                  hasChildren={false}
                  isCollapsed={false}
                  onToggleCollapse={() => {}}
                  onToggle={toggle}
                  openDrawer={openDrawer}
                  onUpdate={updatePlan}
                  onDragStart={id => setDragState({ kind: 'item', id })}
                  onDropBefore={targetId => {
                    if (dragState?.kind === 'item') {
                      const dragged = byId.get(dragState.id)
                      if (dragged && dragged.parentId === freeItem.id) {
                        reorderIds(kids.map(d => d.id), dragState.id, targetId)
                      } else if (dragged) {
                        updatePlan(dragState.id, { stage: period.id, parentId: freeItem.id })
                      }
                      setDragState(null)
                      setDragOverPeriod(null)
                    }
                  }}
                  colorPickerId={colorPickerId}
                  setColorPickerId={setColorPickerId}
                />
              </div>)}
              {addingChild && <div className="tb-branch-item">
                <InlineQuickAdd
                  placeholder={`在「${freeItem.title}」下新增子规划…`}
                  onCommit={t => void commitInlineAdd(period.id, freeItem.id, t)}
                  onCancel={() => setInlineAdd(null)}
                />
              </div>}
            </div>}
          </div>
        })}

        {/* 2. Self-created Theme Branches (ZERO nested boxes — sleek rounded L-connectors!) */}
        {activeThemes.map(theme => {
          const themeItems = byTheme.get(theme.id) ?? []
          const directItems = sortManual(themeItems.filter(it => !subThemeOf(it)))
          const bySubTheme = new Map<string, Plan[]>()
          for (const it of themeItems) {
            const st = subThemeOf(it)
            if (st) appendGroup(bySubTheme, st.id, it)
          }
          const orderedSubs = (childrenByParent.get(theme.id) ?? []).filter(st => bySubTheme.has(st.id))
          const themeBranchKey = `${period.id}:theme:${theme.id}`
          const themeCollapsed = Boolean(collapsedBranches[themeBranchKey])
          const addingUnderTheme = inlineAdd?.stage === period.id && inlineAdd.parentId === theme.id

          return <div key={theme.id} data-theme-group={theme.id} className="tb-branch-group mt-1.5 first:mt-0">
            {/* Clean flat theme branch header */}
            <div draggable
              onDragStart={e => { e.stopPropagation(); setDragState({ kind: 'theme', id: theme.id }) }}
              onDragOver={e => { if (dragState?.kind === 'theme') { e.preventDefault(); e.stopPropagation() } }}
              onDrop={e => {
                if (dragState?.kind === 'theme') {
                  e.preventDefault()
                  e.stopPropagation()
                  reorderIds(themes.map(t => t.id), dragState.id, theme.id)
                  setDragState(null)
                }
              }}
              className="group/th -mx-2 flex min-w-0 cursor-grab items-center gap-2 rounded-[8px] px-2 py-1.5 transition-colors hover:bg-[var(--tb-nav-hover)]">
              <button type="button" aria-label={themeCollapsed ? '展开主题' : '收起主题'}
                onClick={() => toggleCollapse(themeBranchKey)}
                className="grid size-4 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
                <Icon name="chevron" className={'size-3 transition-transform duration-150 ' + (themeCollapsed ? '-rotate-90' : 'rotate-0')} />
              </button>
              <button type="button" onClick={() => openDrawer({ kind: 'plan', id: theme.id })}
                className="min-w-0 truncate border-0 bg-transparent p-0 text-left font-[family-name:var(--tb-display)] text-[13px] font-semibold text-[var(--tb-muted)] transition-colors hover:text-[var(--tb-text)] cursor-pointer">
                {theme.title}
              </button>
              <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-[var(--tb-nav-hover)] px-1.5 text-[11px] font-medium tabular-nums text-[var(--tb-subtle)]">
                {themeItems.length}
              </span>
              <div className="ml-auto flex items-center gap-0.5 opacity-0 transition-opacity group-hover/th:opacity-100">
                <button type="button" title={'在「' + theme.title + '」下新增子规划'}
                  onClick={e => {
                    e.stopPropagation()
                    setCollapsedBranches(prev => ({ ...prev, [themeBranchKey]: false }))
                    setInlineAdd({ stage: period.id, parentId: theme.id })
                  }}
                  className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
                  +子项
                </button>
                <button type="button" title={'在「' + theme.title + '」下新建子主题'}
                  onClick={e => { e.stopPropagation(); open({ type: 'plan', parent: theme.id, date: 'subtheme' }) }}
                  className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
                  +子主题
                </button>
              </div>
            </div>

            {/* Rounded L-connector children */}
            {!themeCollapsed && <div className="tb-branch-children">
              {directItems.map(item => <div key={item.id} className="tb-branch-item">
                <PlanRow
                  item={item}
                  inheritedColor={theme.color}
                  isNow={isNow}
                  depth={1}
                  pending={pending}
                  hasChildren={false}
                  isCollapsed={false}
                  onToggleCollapse={() => {}}
                  onToggle={toggle}
                  openDrawer={openDrawer}
                  onUpdate={updatePlan}
                  onDragStart={id => setDragState({ kind: 'item', id })}
                  onDropBefore={targetId => {
                    if (dragState?.kind === 'item') {
                      const dragged = byId.get(dragState.id)
                      if (dragged && dragged.stage === period.id && dragged.parentId === theme.id) {
                        reorderIds(directItems.map(d => d.id), dragState.id, targetId)
                      } else if (dragged) {
                        updatePlan(dragState.id, { stage: period.id, parentId: theme.id })
                      }
                      setDragState(null)
                      setDragOverPeriod(null)
                    }
                  }}
                  colorPickerId={colorPickerId}
                  setColorPickerId={setColorPickerId}
                />
              </div>)}

              {/* Subtheme branches with unmistakable "子主题 · N" cue & nested rounded tree connectors */}
              {orderedSubs.map(sub => {
                const subLeaves = sortManual(bySubTheme.get(sub.id) ?? [])
                const subKey = `${period.id}:sub:${sub.id}`
                const subCollapsed = Boolean(collapsedBranches[subKey])
                const addingUnderSub = inlineAdd?.stage === period.id && inlineAdd.parentId === sub.id
                const subColorKey = sub.color && planColorVar[sub.color] ? sub.color : theme.color

                return <div key={sub.id} data-subtheme-group={sub.id} className="tb-branch-item tb-branch-group">
                  <div draggable
                    onDragStart={e => { e.stopPropagation(); setDragState({ kind: 'subtheme', id: sub.id }) }}
                    onDragOver={e => { if (dragState?.kind === 'subtheme') { e.preventDefault(); e.stopPropagation() } }}
                    onDrop={e => {
                      if (dragState?.kind === 'subtheme') {
                        e.preventDefault()
                        e.stopPropagation()
                        const dragged = byId.get(dragState.id)
                        if (dragged && dragged.parentId === theme.id) {
                          reorderIds((childrenByParent.get(theme.id) ?? []).map(c => c.id), dragState.id, sub.id)
                        } else if (dragged) {
                          updatePlan(dragState.id, { parentId: theme.id }, `已移至「${theme.title}」`)
                        }
                        setDragState(null)
                      }
                    }}
                    className="group/sub -mx-2 flex min-w-0 cursor-grab items-center gap-2 rounded-[8px] px-2 py-1.5 transition-colors hover:bg-[var(--tb-nav-hover)]">
                    <button type="button" aria-label={subCollapsed ? '展开子主题' : '收起子主题'}
                      onClick={() => toggleCollapse(subKey)}
                      className="grid size-4 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
                      <Icon name="chevron" className={'size-3 transition-transform duration-150 ' + (subCollapsed ? '-rotate-90' : 'rotate-0')} />
                    </button>
                    <button type="button" onClick={() => openDrawer({ kind: 'plan', id: sub.id })}
                      className="min-w-0 truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] font-medium text-[var(--tb-text)]/90 transition-colors hover:text-[var(--tb-text)] cursor-pointer">
                      {sub.title}
                    </button>
                    <span className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-[var(--tb-nav-hover)] px-1.5 text-[10.5px] font-medium text-[var(--tb-muted)]">
                      子主题 · {subLeaves.length}
                    </span>
                    <button type="button" title={'在子主题「' + sub.title + '」下新增规划'}
                      onClick={e => {
                        e.stopPropagation()
                        setCollapsedBranches(prev => ({ ...prev, [subKey]: false }))
                        setInlineAdd({ stage: period.id, parentId: sub.id })
                      }}
                      className="ml-auto shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] opacity-0 transition-opacity group-hover/sub:opacity-100 hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
                      +子项
                    </button>
                  </div>

                  {!subCollapsed && <div className="tb-branch-children">
                    {subLeaves.map(item => <div key={item.id} className="tb-branch-item">
                      <PlanRow
                        item={item}
                        inheritedColor={subColorKey}
                        isNow={isNow}
                        depth={2}
                        pending={pending}
                        hasChildren={false}
                        isCollapsed={false}
                        onToggleCollapse={() => {}}
                        onToggle={toggle}
                        openDrawer={openDrawer}
                        onUpdate={updatePlan}
                        onDragStart={id => setDragState({ kind: 'item', id })}
                        onDropBefore={targetId => {
                          if (dragState?.kind === 'item') {
                            const dragged = byId.get(dragState.id)
                            if (dragged && dragged.stage === period.id && dragged.parentId === sub.id) {
                              reorderIds(subLeaves.map(d => d.id), dragState.id, targetId)
                            } else if (dragged) {
                              updatePlan(dragState.id, { stage: period.id, parentId: sub.id })
                            }
                            setDragState(null)
                            setDragOverPeriod(null)
                          }
                        }}
                        colorPickerId={colorPickerId}
                        setColorPickerId={setColorPickerId}
                      />
                    </div>)}
                    {addingUnderSub && <div className="tb-branch-item">
                      <InlineQuickAdd
                        placeholder={`在子主题「${sub.title}」下新增规划…`}
                        onCommit={t => void commitInlineAdd(period.id, sub.id, t)}
                        onCancel={() => setInlineAdd(null)}
                      />
                    </div>}
                  </div>}
                </div>
              })}

              {addingUnderTheme && <div className="tb-branch-item">
                <InlineQuickAdd
                  placeholder={`在「${theme.title}」下新增规划…`}
                  onCommit={t => void commitInlineAdd(period.id, theme.id, t)}
                  onCancel={() => setInlineAdd(null)}
                />
              </div>}
            </div>}
          </div>
        })}

        {addingAtPeriodRoot && <InlineQuickAdd
          placeholder={activeFilterTheme ? `在当前主题下新增「${period.label}」规划…` : `直接写一条「${period.label}」规划（无需主题）…`}
          onCommit={t => void commitInlineAdd(period.id, activeFilterTheme || null, t)}
          onCancel={() => setInlineAdd(null)}
        />}

        {isEmpty && <p className="m-0 py-2 text-[12.5px] text-[var(--tb-subtle)]">
          暂无规划，点右上角「+ 添加」直接写，或拖入条目。
        </p>}
      </div>
    </section>
  }

  return <div data-plans-view className="grid min-w-0 gap-5 pb-4">
    {/* Quiet Single-Baseline Header + Underline Filter Nav */}
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-2">
        <h1 className="m-0 font-[family-name:var(--tb-display)] text-[17px] font-semibold tracking-[-0.02em] text-[var(--tb-text)]">
          演化树
        </h1>

        <nav data-plan-themes-bar aria-label="规划筛选" className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          <button type="button" aria-pressed={effectiveFilter === 'all'} onClick={() => setFilterMode('all')}
            className={'relative cursor-pointer border-0 bg-transparent px-0 py-1 font-[inherit] text-[13px] transition-colors ' +
              (effectiveFilter === 'all' ? 'font-semibold text-[var(--tb-text)]' : 'text-[var(--tb-subtle)] hover:text-[var(--tb-muted)]')}>
            全部 <span className="ml-0.5 text-[11px] tabular-nums text-[var(--tb-subtle)]">{actionablePlans.length}</span>
            {effectiveFilter === 'all' && <span aria-hidden="true" className="absolute inset-x-0 -bottom-0.5 h-[1.5px] rounded-full bg-[var(--tb-text)]" />}
          </button>

          <button type="button" aria-pressed={effectiveFilter === 'free'} onClick={() => setFilterMode('free')}
            className={'relative cursor-pointer border-0 bg-transparent px-0 py-1 font-[inherit] text-[13px] transition-colors ' +
              (effectiveFilter === 'free' ? 'font-semibold text-[var(--tb-text)]' : 'text-[var(--tb-subtle)] hover:text-[var(--tb-muted)]')}>
            不限主题 <span className="ml-0.5 text-[11px] tabular-nums text-[var(--tb-subtle)]">{freeRootPlans.length}</span>
            {effectiveFilter === 'free' && <span aria-hidden="true" className="absolute inset-x-0 -bottom-0.5 h-[1.5px] rounded-full bg-[var(--tb-text)]" />}
          </button>

          {visibleThemesInNav.map(theme => {
            const active = effectiveFilter === theme.id
            const count = actionablePlans.filter(it => rootThemeOf(it)?.id === theme.id).length
            return <button key={theme.id} type="button" aria-pressed={active}
              onClick={() => setFilterMode(active ? 'all' : theme.id)}
              className={'relative cursor-pointer border-0 bg-transparent px-0 py-1 font-[inherit] text-[13px] transition-colors ' +
                (active ? 'font-semibold text-[var(--tb-text)]' : 'text-[var(--tb-subtle)] hover:text-[var(--tb-muted)]')}>
              {theme.title} <span className="ml-0.5 text-[11px] tabular-nums text-[var(--tb-subtle)]">{count}</span>
              {active && <span aria-hidden="true" className="absolute inset-x-0 -bottom-0.5 h-[1.5px] rounded-full bg-[var(--tb-text)]" />}
            </button>
          })}

          {themes.length > 0 && <button type="button" onClick={() => setShowThemeManager(v => !v)}
            className="cursor-pointer border-0 bg-transparent px-1 py-1 font-[inherit] text-[12px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]">
            {showThemeManager ? '收起主题管理' : hiddenEmptyThemes.length > 0 ? `管理主题（+${hiddenEmptyThemes.length} 空）` : '管理主题'}
          </button>}
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button tone="quiet" className="!min-h-[28px] !rounded-[7px] !px-2.5 !py-0.5 !text-[12.5px] text-[var(--tb-muted)]"
          onClick={() => open({ type: 'plan', date: 'theme' })}>
          <Icon name="plus" className="size-3.5" />新建主题
        </Button>
        <Button tone="primary" className="!min-h-[28px] !rounded-[7px] !px-3 !py-0.5 !text-[12.5px]"
          onClick={() => open({ type: 'plan', parent: activeFilterTheme || undefined, date: 'now' })}>
          <Icon name="plus" className="size-3.5" />记一条规划
        </Button>
      </div>
    </header>

    {/* On-demand Theme & Subtheme Manager Strip (hidden by default so main view stays serene) */}
    {showThemeManager && <div className="grid gap-2.5 rounded-[12px] bg-[var(--tb-surface-subtle)] px-4 py-3 text-[12.5px]">
      <div className="flex flex-wrap items-center gap-2">
        {themes.map(theme => {
          const subs = (childrenByParent.get(theme.id) ?? []).filter(isSubTheme)
          const count = actionablePlans.filter(it => rootThemeOf(it)?.id === theme.id).length
          return <div key={theme.id}
            className="inline-flex flex-wrap items-center gap-1.5 rounded-[8px] bg-[var(--tb-surface)] px-2.5 py-1">
            <span className="size-2 rounded-full" style={{ backgroundColor: planColorVar[theme.color] ?? 'var(--tb-warm)' }} />
            <button type="button" onClick={() => openDrawer({ kind: 'plan', id: theme.id })}
              className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] font-medium text-[var(--tb-text)] hover:text-[var(--tb-warm)]">
              {theme.title}
            </button>
            <span className="text-[11px] tabular-nums text-[var(--tb-subtle)]">{count}</span>
            <button type="button" onClick={() => open({ type: 'plan', parent: theme.id, date: 'subtheme' })}
              className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
              +子主题
            </button>
            <button type="button" onClick={() => open({ type: 'plan', parent: theme.id, date: 'now' })}
              className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
              +规划
            </button>
            {subs.length > 0 && <span className="flex flex-wrap items-center gap-1 pl-1 text-[11px] text-[var(--tb-subtle)]">
              {subs.map(st => <button key={st.id} type="button" onClick={() => openDrawer({ kind: 'plan', id: st.id })}
                className="cursor-pointer rounded-full border-0 bg-[var(--tb-nav-hover)] px-2 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
                子主题 · {st.title}
              </button>)}
            </span>}
          </div>
        })}
      </div>
    </div>}

    {/* Focus Split Layout: Left Hero ("现在") + Right Quiet Panel ("之后" + "未来") */}
    <div data-evolution-tree className="grid min-w-0 items-start gap-7 @min-[820px]/workspace:grid-cols-[minmax(0,1.32fr)_minmax(0,1fr)]">
      <div className="min-w-0 py-1">
        {renderPeriod(PERIODS[0]!)}
      </div>

      <div className="grid min-w-0 gap-6 rounded-[14px] bg-[var(--tb-surface-subtle)] px-5 py-4.5">
        {renderPeriod(PERIODS[1]!)}
        <div className="border-0 border-t border-solid border-[var(--tb-border)] pt-5">
          {renderPeriod(PERIODS[2]!)}
        </div>
      </div>
    </div>

    {/* Quiet Bottom Draft Pool Shelf (zero heavy outer box) */}
    <footer data-plan-draft-pool
      onDragOver={e => { if (dragState?.kind === 'item') { e.preventDefault(); setDragOverPeriod('pool') } }}
      onDragLeave={() => { if (dragOverPeriod === 'pool') setDragOverPeriod(null) }}
      onDrop={e => {
        e.preventDefault()
        if (dragState?.kind === 'item') updatePlan(dragState.id, { stage: null, weight: 'secondary' }, '已移回草稿池')
        setDragState(null)
        setDragOverPeriod(null)
      }}
      className={'grid min-w-0 gap-2.5 border-0 border-t border-dashed pt-4 transition-colors ' +
        (dragOverPeriod === 'pool' ? 'border-t-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/25' : 'border-t-[var(--tb-border-strong)]')}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--tb-subtle)]">
        <div className="flex items-center gap-2">
          <span className="font-medium text-[var(--tb-muted)]">未挂树草稿池</span>
          <span className="tabular-nums">{unmounted.length}</span>
        </div>
        <span>拖拽条目可跨时期移动 · 悬停主题或条目可继续拆子分支</span>
      </div>

      {mountingItem && <div className="flex flex-wrap items-center gap-2 rounded-[9px] bg-[var(--tb-warm-surface)]/45 px-3 py-2 text-[12.5px]">
        <span className="font-medium text-[var(--tb-text)]">将「{mountingItem.title}」挂入：</span>
        <div className="inline-flex gap-1">
          {PERIODS.map(p => <button key={p.id} type="button" aria-pressed={mountPeriod === p.id} onClick={() => setMountPeriod(p.id)}
            className={'cursor-pointer rounded-full border border-solid px-2.5 py-0.5 font-[inherit] text-[11.5px] ' +
              (mountPeriod === p.id ? 'border-[var(--tb-warm)] bg-[var(--tb-warm)] font-semibold text-white' : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)]')}>
            {p.label}
          </button>)}
        </div>
        <Button tone="primary" className="!min-h-[26px] !px-2.5 !py-0 !text-[12px]" onClick={() => {
          updatePlan(mountingItem.id, { stage: mountPeriod }, `已挂入「${PERIODS.find(p => p.id === mountPeriod)?.label}」`)
          setMountingId(null)
        }}>确认挂树</Button>
        <Button tone="quiet" className="!min-h-[26px] !px-2 !py-0 !text-[12px]" onClick={() => setMountingId(null)}>取消</Button>
      </div>}

      {unmounted.length > 0 && <div className="flex flex-wrap gap-1.5">
        {unmounted.map(item => {
          const root = rootThemeOf(item)
          const sub = subThemeOf(item)
          return <div key={item.id} data-plan-id={item.id} draggable onDragStart={() => setDragState({ kind: 'item', id: item.id })}
            className="inline-flex max-w-full cursor-grab items-center gap-2 rounded-full bg-[var(--tb-surface-subtle)] px-3 py-1 text-[12.5px] transition-colors hover:bg-[var(--tb-nav-active)]">
            <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
              className={'max-w-[240px] cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[12.5px] ' +
                (planDone(item) ? 'text-[var(--tb-muted)] line-through' : 'text-[var(--tb-text)]')}>
              {item.title}
            </button>
            {root && <span className="text-[11px] text-[var(--tb-subtle)]">
              {root.title}{sub ? ` / ${sub.title}` : ''}
            </span>}
            <button type="button" onClick={() => { setMountingId(item.id); setMountPeriod('now') }}
              className="cursor-pointer border-0 bg-transparent px-1 py-0 font-[inherit] text-[11px] font-medium text-[var(--tb-warm)] hover:underline">
              挂树
            </button>
          </div>
        })}
      </div>}

      <form onSubmit={e => { e.preventDefault(); void addQuickDraft() }}
        className="flex min-w-0 flex-wrap items-center gap-2 rounded-[8px] bg-[var(--tb-surface-subtle)] px-2.5 py-1">
        <Icon name="plus" className="size-3.5 text-[var(--tb-subtle)]" />
        <select aria-label="草稿归属主题" value={quickParentId} onChange={e => setQuickParentId(e.currentTarget.value)}
          className="h-6 rounded-[6px] border-0 bg-transparent px-1 font-[inherit] text-[12px] text-[var(--tb-muted)] outline-none">
          <option value="">不限主题</option>
          {themes.map(theme => {
            const subs = (childrenByParent.get(theme.id) ?? []).filter(isSubTheme)
            return [
              <option key={theme.id} value={theme.id}>{theme.title}</option>,
              ...subs.map(st => <option key={st.id} value={st.id}>{theme.title} / {st.title}</option>),
            ]
          })}
        </select>
        <Input aria-label="快速收入未挂树草稿池"
          placeholder="随手记一条想法进草稿池，Enter 确认…"
          value={quickTitle} readOnly={adding} onChange={e => setQuickTitle(e.currentTarget.value)}
          className="min-w-[160px] flex-1 !border-0 !bg-transparent !px-1 !py-0.5 !text-[12.5px] !shadow-none !ring-0" />
        {quickTitle.trim() && <Button type="submit" tone="primary" disabled={adding} className="!min-h-[24px] !px-2.5 !py-0 !text-[11.5px]">收入</Button>}
      </form>
    </footer>
  </div>
}

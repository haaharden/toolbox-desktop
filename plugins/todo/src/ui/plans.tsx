import { useMemo, useState } from 'react'
import { Button, Checkbox, Dialog, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'
import { personalPlans, type PlanGroup } from '../contracts/visibility'
import { sortByOrder } from './dnd'
import { Icon } from './icons'
import { buildPlanTree, currentBranches, planPeriod, sortManualPlans } from './planTree'
import type { StageId } from './planTree'
import { PointBadge } from './shared'
import type { OpenDrawer, ViewProps } from './shared'

type InlineTarget = { mode: 'plan' | 'subtheme' | 'theme'; stage: StageId; parentId: string | null; group?: PlanGroup }
type StageFocus = Snapshot['docs']['todos']['stageFocus']

const PLAN_COLORS = ['terracotta', 'amber', 'indigo', 'pine', 'rose', 'slate'] as const

const planColorVar: Record<string, string> = {
  pine: 'var(--tb-plan-pine)',
  terracotta: 'var(--tb-plan-terracotta)',
  amber: 'var(--tb-plan-amber)',
  slate: 'var(--tb-plan-slate)',
  indigo: 'var(--tb-plan-indigo)',
  rose: 'var(--tb-plan-rose)',
}

const PERIOD_LABEL: Record<StageId, string> = { now: '当前', later: '未来' }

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

function InlineQuickAdd({ placeholder, badge, onCommit, onCancel }: {
  placeholder: string
  badge?: string
  onCommit: (title: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState('')
  const submit = () => {
    const clean = value.trim()
    if (clean) onCommit(clean)
    else onCancel()
  }
  return <div className="my-1 flex min-w-0 items-center gap-2 rounded-[7px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface-2)] px-2.5 py-1.5">
    {badge && <span className="shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-[1px] text-[10px] font-semibold text-[var(--tb-warm)]">{badge}</span>}
    <input autoFocus value={value} placeholder={placeholder}
      onChange={e => setValue(e.currentTarget.value)}
      onBlur={submit}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); submit() }
        else if (e.key === 'Escape') { e.preventDefault(); onCancel() }
      }}
      className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-[12.5px] text-[var(--tb-text)] placeholder:text-[var(--tb-subtle)] outline-none" />
    <span className="shrink-0 text-[10.5px] text-[var(--tb-subtle)]">Enter</span>
  </div>
}

function LeftTaskRow({ item, inheritedColor, pending, expanded, onToggleExpand, onToggle, openDrawer, onUpdate, onMoveStage, onSendToday, onDragStart, onDropBefore, colorPickerId, setColorPickerId }: {
  item: Plan
  inheritedColor?: string
  pending: string[]
  expanded: boolean
  onToggleExpand: () => void
  onToggle: (id: string, done: boolean) => void
  openDrawer: OpenDrawer
  onUpdate: (id: string, patch: Record<string, unknown>) => void
  onMoveStage: (id: string, stage: StageId) => void
  onSendToday: (id: string) => void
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
    className={'group/row relative -mx-1.5 flex min-w-0 cursor-grab items-start gap-2 rounded-[7px] px-1.5 py-[5px] transition-colors duration-140 hover:bg-[var(--tb-nav-hover)] active:cursor-grabbing ' +
      (done ? 'opacity-75' : '')}>
    <span className="mt-[2px] flex shrink-0 items-center">
      <Checkbox tone={done ? 'success' : 'default'} aria-label={(done ? '重开 ' : '完成 ') + item.title}
        checked={done} disabled={pending.includes(item.id)}
        onChange={e => onToggle(item.id, e.currentTarget.checked)} />
    </span>

    <div className="min-w-0 flex-1 overflow-hidden">
      <div className="flex min-w-0 items-center gap-1.5">
        <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
          className={'min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[13.5px] leading-[1.4] [overflow-wrap:anywhere] ' +
            (done ? 'text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]' : 'font-medium text-[var(--tb-text)]')}>
          {item.title}
        </button>

        {totalMs > 0 && <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-subtle)]">{doneMs}/{totalMs}</span>}
        <PointBadge points={item.rewardPoints} />

        {/* Passive custom color dot when not hovered */}
        {hasCustomColor && <span aria-hidden="true" className="size-[6.5px] shrink-0 rounded-full" style={{ backgroundColor: color }} />}
      </div>

      {item.note && <p onClick={e => { e.stopPropagation(); onToggleExpand() }}
        className={'m-0 mt-0.5 cursor-pointer text-[12px] leading-[1.45] [overflow-wrap:anywhere] ' +
          (expanded ? 'text-[var(--tb-muted)]' : 'line-clamp-1 text-[var(--tb-muted)]')}>
        {item.note}
      </p>}

      {picking && <div className="mt-1.5">
        <ColorSwatchPopover current={effectiveKey} onPick={c => { onUpdate(item.id, { color: c }); setColorPickerId(null) }} />
      </div>}
    </div>

    {/* Floating hover action pill — 0px horizontal or vertical layout shift */}
    <div className={'pointer-events-none absolute top-[3px] right-1.5 z-10 inline-flex h-[22px] items-center gap-0.5 rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-elevated)] px-1 shadow-[var(--tb-shadow-sm)] opacity-0 transition-opacity duration-120 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 ' +
      (picking ? '!pointer-events-auto !opacity-100' : '')}>
      <button type="button" aria-label="标记颜色" title="标记颜色"
        onClick={e => { e.stopPropagation(); setColorPickerId(picking ? null : item.id) }}
        className="grid size-[18px] shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 hover:bg-[var(--tb-nav-active)]">
        <span className="size-[6.5px] rounded-full" style={{ backgroundColor: color }} />
      </button>
      <button type="button" onClick={e => { e.stopPropagation(); onSendToday(item.id) }}
        className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] leading-none text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-warm)]">
        发今日
      </button>
      <button type="button" onClick={e => { e.stopPropagation(); onMoveStage(item.id, 'later') }}
        className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] leading-none text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
        未来
      </button>
    </div>
  </div>
}

function RailTaskRow({ item, pending, onToggle, openDrawer, onPromoteNow, onDragStart, onDropBefore }: {
  item: Plan
  pending: string[]
  onToggle: (id: string, done: boolean) => void
  openDrawer: OpenDrawer
  onPromoteNow: (id: string) => void
  onDragStart: (id: string) => void
  onDropBefore: (targetId: string) => void
}) {
  const done = planDone(item)
  return <div data-plan-id={item.id} draggable
    onDragStart={e => { e.stopPropagation(); onDragStart(item.id) }}
    onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); onDropBefore(item.id) }}
    className={'group/rrow relative -mx-1 flex min-w-0 cursor-grab items-center gap-1.5 rounded-[6px] px-1 py-[3.5px] transition-colors duration-140 hover:bg-[var(--tb-nav-hover)] active:cursor-grabbing ' +
      (done ? 'opacity-75' : '')}>
    <span className="flex shrink-0 items-center">
      <Checkbox tone={done ? 'success' : 'default'} aria-label={(done ? '重开 ' : '完成 ') + item.title}
        checked={done} disabled={pending.includes(item.id)}
        onChange={e => onToggle(item.id, e.currentTarget.checked)} />
    </span>
    <button type="button" title={item.note ? `${item.title} — ${item.note}` : item.title}
      onClick={() => openDrawer({ kind: 'plan', id: item.id })}
      className={'min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[12.5px] leading-[1.4] ' +
        (done ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-muted)] group-hover/rrow:text-[var(--tb-text)]')}>
      {item.title}
    </button>
    <button type="button" onClick={e => { e.stopPropagation(); onPromoteNow(item.id) }}
      className="pointer-events-none absolute top-1/2 right-1 z-10 -translate-y-1/2 cursor-pointer rounded-[5px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface-elevated)] px-1.5 py-[2px] font-[inherit] text-[10px] leading-none font-medium text-[var(--tb-warm)] shadow-[var(--tb-shadow-sm)] opacity-0 transition-opacity duration-120 group-hover/rrow:pointer-events-auto group-hover/rrow:opacity-100 group-focus-within/rrow:pointer-events-auto group-focus-within/rrow:opacity-100 hover:bg-[var(--tb-warm)] hover:text-white">
      ← 当前
    </button>
  </div>
}

export function Plans({ state, call, open, toast, openDrawer, hideFocus }: ViewProps & { hideFocus?: boolean; selected: string; onSelect: (id: string) => void; openDrawer: OpenDrawer }) {
  const [pending, setPending] = useState<string[]>([])
  const [quickDraft, setQuickDraft] = useState('')
  const [addingDraft, setAddingDraft] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOverStage, setDragOverStage] = useState<StageId | 'pool' | null>(null)
  const [dragOverNodeKey, setDragOverNodeKey] = useState<string | null>(null)
  const [colorPickerId, setColorPickerId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({})
  const [editingFocus, setEditingFocus] = useState(false)
  const [focusDraft, setFocusDraft] = useState('')
  const [inlineAdd, setInlineAdd] = useState<InlineTarget | null>(null)
  const [showDraftPool, setShowDraftPool] = useState(false)
  const [manageThemesOpen, setManageThemesOpen] = useState(false)
  const [managerThemeName, setManagerThemeName] = useState('')
  const [managerInlineSubFor, setManagerInlineSubFor] = useState<string | null>(null)

  const plans = useMemo(
    () => state.docs.todos.plans.filter(row => live(row) && row.status !== 'archived'),
    [state.docs.todos.plans],
  )
  const tree = useMemo(() => buildPlanTree(plans), [plans])
  const { byId, childrenByParent, themes, actionable, isSubTheme, rootThemeOf, directSubThemes, directTasks, subtreeTasks, hasAncestor } = tree

  const personal = useMemo(() => personalPlans(state.docs.todos.plans), [state.docs.todos.plans])
  const groupOf = (row: Plan): PlanGroup => personal.has(row.id) ? 'personal' : 'company'
  const branches = useMemo(() => ({
    company: currentBranches(tree, row => !personal.has(row.id)),
    personal: currentBranches(tree, row => personal.has(row.id)),
  }), [tree, personal])
  const nowPlans = useMemo(() => actionable.filter(p => p.stage === 'now'), [actionable])
  const laterPlans = useMemo(() => actionable.filter(p => planPeriod(p.stage) === 'later'), [actionable])
  const unmounted = useMemo(() => sortByOrder(actionable.filter(p => !p.stage)), [actionable])

  // Pinned themes stay inside their groups, independent of the shared statement.
  const leadTheme = useMemo(() => {
    return themes.find(t => t.pinned)
      ?? themes.find(t => nowPlans.some(p => rootThemeOf(p)?.id === t.id))
      ?? themes[0]
  }, [themes, nowPlans, rootThemeOf])

  const toggle = (id: string, done: boolean) => {
    setPending(ids => [...ids, id])
    void call('togglePlan', { id, done }).catch(() => {}).finally(() => setPending(ids => ids.filter(item => item !== id)))
  }

  const updatePlan = (id: string, patch: Record<string, unknown>, message?: string) => {
    void call('savePlan', { id, ...patch }).then(() => { if (message) toast?.(message) }, () => {})
  }

  const sendToToday = (id: string) => {
    void call('sendPlan', { id }).then(res => {
      const r = res as { alreadyExists?: boolean; reminderSummary?: string } | undefined
      toast?.(r?.alreadyExists ? '今日待办中已有此项' : `已发到今日待办${r?.reminderSummary ? `（${r.reminderSummary}）` : ''}`)
    }, () => {})
  }

  const pinTheme = async (themeId: string) => {
    const prevPinned = themes.filter(t => t.pinned && t.id !== themeId)
    for (const old of prevPinned) {
      await call('savePlan', { id: old.id, pinned: false }).catch(() => {})
    }
    await call('savePlan', { id: themeId, pinned: true }).catch(() => {})
    const title = byId.get(themeId)?.title
    toast?.(title ? `已置顶「${title}」` : '已置顶主题')
  }

  const deleteThemeSafely = async (theme: Plan) => {
    try {
      // Reparent all actionable descendants under this theme to free-standing so user plans are NEVER lost
      const allUnder = subtreeTasks(theme.id)
      for (const item of allUnder) {
        await call('savePlan', { id: item.id, parentId: null, weight: item.weight ?? 'secondary' })
      }
      await call('deletePlan', { id: theme.id })
      toast?.(allUnder.length ? `已删除主题「${theme.title}」（${allUnder.length} 项保留为自由推进）` : `已删除主题「${theme.title}」`)
    } catch { /* RPC wrapper shows error */ }
  }

  const deleteSubThemeSafely = async (sub: Plan) => {
    try {
      // Hoist all immediate children (tasks AND deeper sub-themes) up to sub's parent so nothing is ever lost
      const immediateChildren = childrenByParent.get(sub.id) ?? []
      const parentTitle = (sub.parentId ? byId.get(sub.parentId)?.title : undefined) ?? '上级主题'
      for (const child of immediateChildren) {
        if (isSubTheme(child)) {
          await call('savePlan', { id: child.id, parentId: sub.parentId ?? null })
        } else {
          await call('savePlan', { id: child.id, parentId: sub.parentId ?? null, weight: child.weight ?? 'secondary' })
        }
      }
      await call('deletePlan', { id: sub.id })
      toast?.(immediateChildren.length ? `已删除子主题「${sub.title}」（${immediateChildren.length} 个下级已归入「${parentTitle}」）` : `已删除子主题「${sub.title}」`)
    } catch { /* RPC wrapper shows error */ }
  }

  const reorderIds = (ids: string[], movingId: string, beforeId: string) => {
    if (movingId === beforeId) return
    const filtered = ids.filter(x => x !== movingId)
    const targetIdx = filtered.indexOf(beforeId)
    if (targetIdx < 0) return
    filtered.splice(targetIdx, 0, movingId)
    void call('reorder', { kind: 'plan', ids: filtered }).catch(() => {})
  }

  const saveFocus = (nextText: string) => {
    const sf: StageFocus = state.docs.todos.stageFocus
    setEditingFocus(false)
    if (nextText.trim() !== sf.text.trim()) {
      void call('saveFocus', { text: nextText.trim() }).catch(() => {})
    }
  }

  async function commitInlineAdd(target: InlineTarget, title: string) {
    setInlineAdd(null)
    try {
      const group = target.group === 'personal' && !(target.parentId && personal.has(target.parentId))
        ? { planGroup: 'personal' } : {}
      if (target.mode === 'theme') {
        await call('savePlan', { title, note: '', parentId: null, stage: null, color: 'pine', rewardPoints: 0 })
        toast?.(`已新建主题「${title}」`)
      } else if (target.mode === 'subtheme') {
        const parent = target.parentId ? byId.get(target.parentId) : undefined
        await call('savePlan', { title, note: '', ...group, parentId: target.parentId, pinned: true, stage: null, color: parent?.color || 'terracotta', rewardPoints: 0 })
        if (target.parentId) {
          const key = target.stage === 'now' ? 'now:' + (target.group ?? 'company') : target.stage
          setCollapsed(p => ({ ...p, [key + ':' + target.parentId]: false }))
        }
        toast?.(`已在「${parent?.title ?? '主题'}」下新建子主题「${title}」`)
      } else {
        await call('savePlan', { title, note: '', ...group, parentId: target.parentId, stage: target.stage, weight: 'secondary', rewardPoints: 0 })
        toast?.(`已加入「${PERIOD_LABEL[target.stage]}」`)
      }
    } catch { /* RPC wrapper shows error */ }
  }

  async function addQuickDraft() {
    const title = quickDraft.trim()
    if (!title || addingDraft) return
    setAddingDraft(true)
    try {
      await call('savePlan', { title, note: '', parentId: null, stage: null, weight: 'secondary', rewardPoints: 0 })
      setQuickDraft('')
      toast?.('已收入草稿池')
    } catch { /* RPC wrapper shows error */ }
    finally { setAddingDraft(false) }
  }

  const toggleCollapse = (key: string) => setCollapsed(prev => ({ ...prev, [key]: !prev[key] }))
  const toggleNote = (id: string) => setExpandedNotes(prev => ({ ...prev, [id]: !prev[id] }))

  const focusRaw = state.docs.todos.stageFocus.text.trim()
  const dashIdx = focusRaw.indexOf(' —— ')
  const focusHead = dashIdx >= 0 ? focusRaw.slice(0, dashIdx) : focusRaw
  const focusSub = dashIdx >= 0 ? focusRaw.slice(dashIdx + 4) : ''

  const renderLeftBranch = (node: Plan, depth: number, inheritedColor: string | undefined, isLead: boolean, group: PlanGroup) => {
    const belongs = (row: Plan) => groupOf(row) === group
    const totalCount = subtreeTasks(node.id, 'now').filter(belongs).length
    const directItems = directTasks(node.id, 'now').filter(belongs)
    const childSubs = directSubThemes(node.id).filter(sub => branches[group].has(sub.id))
    const branchColor = node.color || inheritedColor || 'terracotta'
    const key = 'now:' + group + ':' + node.id
    const isClosed = Boolean(collapsed[key])
    const addingPlanHere = inlineAdd?.mode === 'plan' && inlineAdd.stage === 'now' && inlineAdd.group === group && inlineAdd.parentId === node.id
    const addingSubHere = inlineAdd?.mode === 'subtheme' && inlineAdd.stage === 'now' && inlineAdd.group === group && inlineAdd.parentId === node.id
    const isDropHere = dragOverNodeKey === key

    const titleClass = depth === 0
      ? 'text-[13px] font-semibold text-[var(--tb-text)]'
      : depth === 1
        ? 'text-[12.5px] font-medium text-[var(--tb-text)]'
        : 'text-[12px] font-medium text-[var(--tb-text)]/92'

    return <div key={node.id}
      {...(depth === 0 ? { 'data-theme-group': node.id } : { 'data-subtheme-group': node.id })}
      data-branch-depth={depth}
      className={(depth > 0 ? 'tb-branch-item ' : '') + 'tb-branch-group min-w-0'}>
      <div
        onDragOver={e => {
          if (!dragId) return
          e.preventDefault()
          e.stopPropagation()
          setDragOverNodeKey(key)
          setDragOverStage(null)
        }}
        onDragLeave={() => { if (dragOverNodeKey === key) setDragOverNodeKey(null) }}
        onDrop={e => {
          e.preventDefault()
          e.stopPropagation()
          if (dragId && dragId !== node.id) {
            updatePlan(dragId, { stage: 'now', parentId: node.id, planGroup: group }, `已移入「${node.title}」`)
            setCollapsed(p => ({ ...p, [key]: false }))
          }
          setDragId(null)
          setDragOverStage(null)
          setDragOverNodeKey(null)
        }}
        className={'group/br tb-branch-heading relative flex min-h-[30px] min-w-0 items-center gap-1.5 rounded-[6px] px-0.5 transition-colors ' +
          (isDropHere ? 'bg-[var(--tb-warm-surface)]' : 'hover:bg-[var(--tb-nav-hover)]')}>
        <button type="button" aria-expanded={!isClosed} aria-label={isClosed ? (depth === 0 ? '展开主题' : '展开子主题') : (depth === 0 ? '收起主题' : '收起子主题')} onClick={() => toggleCollapse(key)}
          className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-muted)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
          <Icon name="chevron" className={'size-3.5 transition-transform duration-150 ' + (isClosed ? 'rotate-0' : 'rotate-90')} />
        </button>
        <button type="button" title={node.title} onClick={() => openDrawer({ kind: 'plan', id: node.id })}
          className={'min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] ' + titleClass}>
          {node.title}
        </button>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-muted)]">{totalCount}</span>
        <div className="tb-branch-tools pointer-events-none ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/br:pointer-events-auto group-hover/br:opacity-100 group-focus-within/br:pointer-events-auto group-focus-within/br:opacity-100">
          {depth === 0 && !isLead && <button type="button" onClick={() => void pinTheme(node.id)}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-warm)]">
            置顶
          </button>}
          <button type="button" onClick={() => { setCollapsed(p => ({ ...p, [key]: false })); setInlineAdd({ mode: 'plan', stage: 'now', parentId: node.id, group }) }}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
            +规划
          </button>
          <button type="button" onClick={() => { setCollapsed(p => ({ ...p, [key]: false })); setInlineAdd({ mode: 'subtheme', stage: 'now', parentId: node.id, group }) }}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-warm)]">
            +子主题
          </button>
          <button type="button" onClick={() => void (depth === 0 ? deleteThemeSafely(node) : deleteSubThemeSafely(node))}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-danger)]">
            删
          </button>
        </div>
      </div>

      {!isClosed && <div className="tb-branch-children">
        {directItems.map(item => <div key={item.id} className="tb-branch-item">
          <LeftTaskRow
            item={item}
            inheritedColor={branchColor}
            pending={pending}
            expanded={Boolean(expandedNotes[item.id])}
            onToggleExpand={() => toggleNote(item.id)}
            onToggle={toggle}
            openDrawer={openDrawer}
            onUpdate={updatePlan}
            onMoveStage={(id, st) => updatePlan(id, { stage: st }, `已移到「${PERIOD_LABEL[st]}」`)}
            onSendToday={sendToToday}
            onDragStart={setDragId}
            onDropBefore={targetId => {
              if (!dragId) return
              const dragged = byId.get(dragId)
              if (dragged && dragged.stage === 'now' && groupOf(dragged) === group && dragged.parentId === node.id) {
                reorderIds(directItems.map(d => d.id), dragId, targetId)
              } else if (dragged) {
                updatePlan(dragId, { stage: 'now', parentId: node.id, planGroup: group })
              }
              setDragId(null)
              setDragOverStage(null)
              setDragOverNodeKey(null)
            }}
            colorPickerId={colorPickerId}
            setColorPickerId={setColorPickerId}
          />
        </div>)}

        {childSubs.map(sub => renderLeftBranch(sub, depth + 1, branchColor, false, group))}

        {addingPlanHere && <div className="tb-branch-item">
          <InlineQuickAdd placeholder={`在「${node.title}」下新增规划…`}
            onCommit={t => void commitInlineAdd({ mode: 'plan', stage: 'now', parentId: node.id, group }, t)}
            onCancel={() => setInlineAdd(null)} />
        </div>}

        {addingSubHere && <div className="tb-branch-item">
          <InlineQuickAdd placeholder={`在「${node.title}」下新建子主题…`}
            badge={depth >= 1 ? `L${depth + 1} 子主题` : '子主题'}
            onCommit={t => void commitInlineAdd({ mode: 'subtheme', stage: 'now', parentId: node.id, group }, t)}
            onCancel={() => setInlineAdd(null)} />
        </div>}

        {directItems.length === 0 && childSubs.length === 0 && !addingPlanHere && !addingSubHere && <div className="py-1 text-[11.5px] text-[var(--tb-subtle)]">
          {depth === 0 ? '空主题 · 悬停可 +规划 / +子主题 / 删' : '空子主题 · 悬停可 +规划 / +子主题 / 删'}
        </div>}
      </div>}
    </div>
  }

  const renderRailBranch = (node: Plan, stageId: 'later', depth: number) => {
    const totalCount = subtreeTasks(node.id, stageId).length
    const direct = directTasks(node.id, stageId)
    const activeSubs = directSubThemes(node.id).filter(sub =>
      subtreeTasks(sub.id, stageId).length > 0 ||
      (inlineAdd?.stage === stageId && hasAncestor(inlineAdd.parentId, sub.id)),
    )
    const key = `${stageId}:${node.id}`
    const isClosed = Boolean(collapsed[key])
    const addingPlanHere = inlineAdd?.mode === 'plan' && inlineAdd.stage === stageId && inlineAdd.parentId === node.id
    const addingSubHere = inlineAdd?.mode === 'subtheme' && inlineAdd.stage === stageId && inlineAdd.parentId === node.id
    const isDropHere = dragOverNodeKey === key

    return <div key={node.id} className={(depth > 0 ? 'tb-branch-item ' : '') + 'tb-branch-group tb-branch-rail min-w-0'}>
      <div
        onDragOver={e => {
          if (!dragId) return
          e.preventDefault()
          e.stopPropagation()
          setDragOverNodeKey(key)
          setDragOverStage(null)
        }}
        onDragLeave={() => { if (dragOverNodeKey === key) setDragOverNodeKey(null) }}
        onDrop={e => {
          e.preventDefault()
          e.stopPropagation()
          if (dragId && dragId !== node.id) {
            updatePlan(dragId, { stage: stageId, parentId: node.id }, `已移入「${node.title}」（${PERIOD_LABEL[stageId]}）`)
            setCollapsed(p => ({ ...p, [key]: false }))
          }
          setDragId(null)
          setDragOverStage(null)
          setDragOverNodeKey(null)
        }}
        className={'group/rbr tb-branch-heading relative flex min-h-[26px] min-w-0 items-center gap-1 rounded-[5px] px-0.5 transition-colors ' +
          (isDropHere ? 'bg-[var(--tb-warm-surface)]' : 'hover:bg-[var(--tb-nav-hover)]')}>
        <button type="button" aria-expanded={!isClosed} aria-label={isClosed ? '展开' : '收起'} onClick={() => toggleCollapse(key)}
          className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-muted)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
          <Icon name="chevron" className={'size-3.5 transition-transform duration-150 ' + (isClosed ? 'rotate-0' : 'rotate-90')} />
        </button>
        <button type="button" title={node.title} onClick={() => openDrawer({ kind: 'plan', id: node.id })}
          className={'min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[11.5px] ' +
            (depth === 0 ? 'font-semibold text-[var(--tb-muted)] hover:text-[var(--tb-text)]' : 'font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
          {node.title}
        </button>
        <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-muted)]">{totalCount}</span>
        <div className="tb-branch-tools pointer-events-none ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/rbr:pointer-events-auto group-hover/rbr:opacity-100 group-focus-within/rbr:pointer-events-auto group-focus-within/rbr:opacity-100">
          <button type="button" title={`在「${node.title}」下新增规划`} onClick={() => { setCollapsed(p => ({ ...p, [key]: false })); setInlineAdd({ mode: 'plan', stage: stageId, parentId: node.id }) }}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1 py-0 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
            +
          </button>
          <button type="button" title={`在「${node.title}」下新建子主题`} onClick={() => { setCollapsed(p => ({ ...p, [key]: false })); setInlineAdd({ mode: 'subtheme', stage: stageId, parentId: node.id }) }}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1 py-0 font-[inherit] text-[10px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-warm)]">
            +子
          </button>
          <button type="button" title={`删除「${node.title}」`} onClick={() => void (depth === 0 ? deleteThemeSafely(node) : deleteSubThemeSafely(node))}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1 py-0 font-[inherit] text-[10.5px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-danger)]">
            删
          </button>
        </div>
      </div>

      {!isClosed && <div className="tb-branch-children">
        {direct.map(item => <div key={item.id} className="tb-branch-item">
          <RailTaskRow
            item={item}
            pending={pending}
            onToggle={toggle}
            openDrawer={openDrawer}
            onPromoteNow={id => updatePlan(id, { stage: 'now' }, '已提入「当前」')}
            onDragStart={setDragId}
            onDropBefore={targetId => {
              if (!dragId) return
              const dragged = byId.get(dragId)
              if (dragged && planPeriod(dragged.stage) === stageId && dragged.parentId === node.id) {
                reorderIds(direct.map(d => d.id), dragId, targetId)
              } else if (dragged) {
                updatePlan(dragId, { stage: stageId, parentId: node.id })
              }
              setDragId(null)
              setDragOverStage(null)
              setDragOverNodeKey(null)
            }}
          />
        </div>)}

        {activeSubs.map(sub => renderRailBranch(sub, stageId, depth + 1))}

        {addingPlanHere && <div className="tb-branch-item">
          <InlineQuickAdd placeholder={`添加到「${node.title}」…`}
            onCommit={t => void commitInlineAdd({ mode: 'plan', stage: stageId, parentId: node.id }, t)}
            onCancel={() => setInlineAdd(null)} />
        </div>}

        {addingSubHere && <div className="tb-branch-item">
          <InlineQuickAdd placeholder={`在「${node.title}」下建子主题…`}
            badge="子主题"
            onCommit={t => void commitInlineAdd({ mode: 'subtheme', stage: stageId, parentId: node.id }, t)}
            onCancel={() => setInlineAdd(null)} />
        </div>}
      </div>}
    </div>
  }

  const renderRailStage = (stageId: 'later', stagePlans: Plan[]) => {
    const isOver = dragOverStage === stageId
    const freeItems = sortManualPlans(stagePlans.filter(p => !rootThemeOf(p)))
    const activeThemes = themes.filter(t =>
      subtreeTasks(t.id, stageId).length > 0 ||
      (inlineAdd?.stage === stageId && hasAncestor(inlineAdd.parentId, t.id)),
    )
    const addingFreeHere = inlineAdd?.mode === 'plan' && inlineAdd.stage === stageId && inlineAdd.parentId === null

    return <section key={stageId} data-plan-period={stageId}
      onDragOver={e => { if (dragId) { e.preventDefault(); setDragOverStage(stageId) } }}
      onDragLeave={() => { if (dragOverStage === stageId) setDragOverStage(null) }}
      onDrop={e => {
        e.preventDefault()
        if (dragId) updatePlan(dragId, { stage: stageId }, `已移到「${PERIOD_LABEL[stageId]}」`)
        setDragId(null)
        setDragOverStage(null)
        setDragOverNodeKey(null)
      }}
      className={'min-w-0 rounded-[8px] transition-colors ' +
        (isOver ? 'bg-[var(--tb-warm-surface)]/45 ring-1 ring-[var(--tb-warm-border)]' : '')}>
      <div className="mb-2 flex items-center gap-1.5">
        <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full border border-solid border-[var(--tb-subtle)]" />
        <h2 className="m-0 font-[family-name:var(--tb-display)] text-[12.5px] font-semibold text-[var(--tb-text)]">{PERIOD_LABEL[stageId]}</h2>
        <span className="text-[11px] tabular-nums text-[var(--tb-subtle)]">{stagePlans.length}</span>
        <button type="button" title={`在「${PERIOD_LABEL[stageId]}」新增规划`}
          onClick={() => setInlineAdd({ mode: 'plan', stage: stageId, parentId: null })}
          className="ml-auto cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[12px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
          +
        </button>
      </div>

      <div className="grid min-w-0 gap-2">
        {activeThemes.map(theme => renderRailBranch(theme, stageId, 0))}

        {(freeItems.length > 0 || addingFreeHere) && <div className="min-w-0">
          {activeThemes.length > 0 && <div className="mb-0.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--tb-subtle)]">
            <span>自由项</span>
            <span className="tabular-nums">{freeItems.length}</span>
          </div>}
          <div className="grid min-w-0 gap-0.5">
            {freeItems.map(item => <RailTaskRow key={item.id}
              item={item}
              pending={pending}
              onToggle={toggle}
              openDrawer={openDrawer}
              onPromoteNow={id => updatePlan(id, { stage: 'now' }, '已提入「当前」')}
              onDragStart={setDragId}
              onDropBefore={targetId => {
                if (!dragId) return
                const dragged = byId.get(dragId)
                if (dragged && planPeriod(dragged.stage) === stageId && !rootThemeOf(dragged)) {
                  reorderIds(freeItems.map(d => d.id), dragId, targetId)
                } else if (dragged) {
                  updatePlan(dragId, { stage: stageId, parentId: null })
                }
                setDragId(null)
                setDragOverStage(null)
                setDragOverNodeKey(null)
              }}
            />)}
          </div>
          {addingFreeHere && <InlineQuickAdd placeholder={`添加到「${PERIOD_LABEL[stageId]}」…`}
            onCommit={t => void commitInlineAdd({ mode: 'plan', stage: stageId, parentId: null }, t)}
            onCancel={() => setInlineAdd(null)} />}
        </div>}

        {activeThemes.length === 0 && freeItems.length === 0 && !addingFreeHere && <p className="m-0 text-[11.5px] text-[var(--tb-subtle)]">
          空 · 可拖入或点 +
        </p>}
      </div>
    </section>
  }

  const renderManagerSubtree = (parentId: string, depth: number) => {
    const subs = directSubThemes(parentId)
    if (subs.length === 0 && managerInlineSubFor !== parentId) return null
    return <div className="tb-branch-children mt-1">
      {subs.map(sub => {
        const subCount = subtreeTasks(sub.id).length
        return <div key={sub.id} className="tb-branch-item">
          <div className="flex min-h-[24px] min-w-0 items-center gap-1.5">
            <span className={'min-w-0 flex-1 truncate text-[12px] ' + (depth === 1 ? 'text-[var(--tb-text)]' : 'text-[var(--tb-muted)]')}>{sub.title}</span>
            <span className={'shrink-0 rounded-full px-1.5 py-[1px] text-[10px] tabular-nums text-[var(--tb-warm)] ' +
              (depth === 1 ? 'bg-[var(--tb-warm-surface)]' : 'border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/55')}>
              L{depth} 子主题 · {subCount}
            </span>
            <button type="button" onClick={() => setManagerInlineSubFor(sub.id)}
              className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-warm)]">
              +子主题
            </button>
            <button type="button" onClick={() => { setManageThemesOpen(false); openDrawer({ kind: 'plan', id: sub.id }) }}
              className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
              编辑
            </button>
            <button type="button" onClick={() => void deleteSubThemeSafely(sub)}
              className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] font-medium text-[var(--tb-danger)] hover:bg-[var(--tb-danger-surface)]">
              删除
            </button>
          </div>
          {renderManagerSubtree(sub.id, depth + 1)}
        </div>
      })}
      {managerInlineSubFor === parentId && <div className="tb-branch-item">
        <InlineQuickAdd placeholder="输入子主题名称，回车创建…" badge={`L${depth} 子主题`}
          onCommit={title => {
            setManagerInlineSubFor(null)
            void commitInlineAdd({ mode: 'subtheme', stage: 'now', parentId }, title)
          }}
          onCancel={() => setManagerInlineSubFor(null)} />
      </div>}
    </div>
  }

  const renderCurrentGroup = (group: PlanGroup) => {
    const paths = branches[group]
    const groupThemes = themes.filter(t => paths.has(t.id))
      .sort((a, b) => Number(b.id === leadTheme?.id) - Number(a.id === leadTheme?.id))
    const freeNowItems = sortManualPlans(nowPlans.filter(p => groupOf(p) === group && !rootThemeOf(p)))
    const addingFreeNow = inlineAdd?.mode === 'plan' && inlineAdd.stage === 'now' && inlineAdd.parentId === null && inlineAdd.group === group

    return <div key={group} data-plan-group={group} className="grid min-w-0 gap-2.5">
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-semibold text-[var(--tb-text)]">{group === 'personal' ? '个人' : '公司'}</span>
        <span aria-hidden="true" className="h-px flex-1 bg-[var(--tb-border)]" />
        <button type="button" onClick={() => setInlineAdd({ mode: 'plan', stage: 'now', parentId: null, group })}
          className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11.5px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
          + 记一条
        </button>
      </div>
      <div className="grid min-w-0 gap-2.5">
        {groupThemes.map(theme => renderLeftBranch(theme, 0, theme.color, theme.id === leadTheme?.id, group))}

        {(freeNowItems.length > 0 || addingFreeNow) && <div className="min-w-0">
          <div className="mb-0.5 flex min-h-[22px] items-center gap-1.5">
            <span className="text-[12.5px] font-semibold text-[var(--tb-muted)]">自由推进</span>
            <span className="inline-flex h-4 items-center rounded-full bg-[var(--tb-nav-hover)] px-1.5 text-[10.5px] tabular-nums text-[var(--tb-subtle)]">
              {freeNowItems.length}
            </span>
          </div>
          <div className="grid min-w-0">
            {freeNowItems.map(item => <LeftTaskRow key={item.id}
              item={item}
              pending={pending}
              expanded={Boolean(expandedNotes[item.id])}
              onToggleExpand={() => toggleNote(item.id)}
              onToggle={toggle}
              openDrawer={openDrawer}
              onUpdate={updatePlan}
              onMoveStage={(id, st) => updatePlan(id, { stage: st }, `已移到「${PERIOD_LABEL[st]}」`)}
              onSendToday={sendToToday}
              onDragStart={setDragId}
              onDropBefore={targetId => {
                if (!dragId) return
                const dragged = byId.get(dragId)
                if (dragged && dragged.stage === 'now' && !rootThemeOf(dragged) && groupOf(dragged) === group) {
                  reorderIds(freeNowItems.map(d => d.id), dragId, targetId)
                } else if (dragged) {
                  updatePlan(dragId, { stage: 'now', parentId: null, planGroup: group })
                }
                setDragId(null)
                setDragOverStage(null)
              }}
              colorPickerId={colorPickerId}
              setColorPickerId={setColorPickerId}
            />)}
            {addingFreeNow && <InlineQuickAdd placeholder="直接写一条不限主题的当下规划…"
              onCommit={t => void commitInlineAdd({ mode: 'plan', stage: 'now', parentId: null, group }, t)}
              onCancel={() => setInlineAdd(null)} />}
          </div>
        </div>}
      </div>
    </div>
  }

  const undoneNow = nowPlans.filter(p => !planDone(p)).length
  const undoneLater = laterPlans.filter(p => !planDone(p)).length
  const addingRootTheme = inlineAdd?.mode === 'theme'

  return <div data-plans-view onDragEnd={() => { setDragId(null); setDragOverNodeKey(null); setDragOverStage(null) }} className="grid min-w-0 gap-3.5 pb-4">
    {/* Slim 36px Header — ONLY Title + counts + Add Theme + Add Plan */}
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border)] pb-2.5">
      <div className="flex min-w-0 items-baseline gap-2.5">
        <h1 className="m-0 font-[family-name:var(--tb-display)] text-[16px] font-semibold tracking-[-0.015em] text-[var(--tb-text)]">
          规划
        </h1>
        <span className="truncate text-[11.5px] tabular-nums text-[var(--tb-subtle)]">
          当前 {undoneNow} · 未来 {undoneLater}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button tone="quiet" className="!min-h-[26px] !rounded-[6px] !px-2.5 !py-0 !text-[12px] text-[var(--tb-muted)]"
          onClick={() => setManageThemesOpen(true)}>
          管理主题
        </Button>
        <Button tone="quiet" className="!min-h-[26px] !rounded-[6px] !px-2.5 !py-0 !text-[12px] text-[var(--tb-muted)]"
          onClick={() => setInlineAdd({ mode: 'theme', stage: 'now', parentId: null })}>
          <Icon name="plus" className="size-3" />主题
        </Button>
        <Button tone="primary" className="!min-h-[26px] !rounded-[6px] !px-2.5 !py-0 !text-[12px]"
          onClick={() => open({ type: 'plan', date: 'now' })}>
          <Icon name="plus" className="size-3" />规划
        </Button>
      </div>
    </header>

    {addingRootTheme && <InlineQuickAdd placeholder="输入新主题名称，回车创建…" badge="新主题"
      onCommit={t => void commitInlineAdd({ mode: 'theme', stage: 'now', parentId: null }, t)}
      onCancel={() => setInlineAdd(null)} />}

    <div data-evolution-tree className="grid min-w-0 items-start gap-5 @min-[640px]/workspace:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      {/* LEFT 2/3: NOW */}
      <section data-plan-period="now"
        onDragOver={e => { if (dragId) { e.preventDefault(); setDragOverStage('now') } }}
        onDragLeave={() => { if (dragOverStage === 'now') setDragOverStage(null) }}
        onDrop={e => {
          e.preventDefault()
          if (dragId) updatePlan(dragId, { stage: 'now' }, '已提入「当前」')
          setDragId(null)
          setDragOverStage(null)
        }}
        className={'grid min-w-0 gap-3.5 overflow-hidden rounded-[10px] transition-colors ' +
          (dragOverStage === 'now' ? 'bg-[var(--tb-warm-surface)]/30 ring-1 ring-[var(--tb-warm-border)]' : '')}>
        <h2 className="m-0 flex items-center gap-2 text-[14px] font-semibold text-[var(--tb-text)]">
          <span aria-hidden="true" className="size-[7px] rounded-full bg-[var(--tb-warm)]" />当前
          <span className="text-[11px] font-normal tabular-nums text-[var(--tb-subtle)]">{nowPlans.length}</span>
        </h2>
        {!hideFocus && !state.settings.tasksFolded && <div data-period-focus="now"
          className="grid min-w-0 gap-1 rounded-[9px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface)] px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-semibold text-[var(--tb-warm)]">当前主线</span>
            {undoneNow > 5 && <span data-now-overload-hint className="text-[11px] text-[var(--tb-muted)]">建议聚焦 3–5 项</span>}
            {nowPlans.length > 0 && <span className="ml-auto text-[11px] tabular-nums text-[var(--tb-muted)]">
              已完成 {nowPlans.length - undoneNow}/{nowPlans.length}
            </span>}
          </div>
          {editingFocus ? <form data-focus-form onSubmit={event => { event.preventDefault(); saveFocus(focusDraft) }}>
            <textarea data-focus-editor autoFocus value={focusDraft} aria-label="编辑当前主线"
              rows={2} placeholder="写下现在最重要的一件事，回车保存"
              onChange={e => setFocusDraft(e.currentTarget.value)}
              onBlur={() => saveFocus(focusDraft)}
              onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); saveFocus(focusDraft) }
                else if (e.key === 'Escape') { e.preventDefault(); setEditingFocus(false) }
              }}
              className="w-full resize-y border-0 border-b border-solid border-[var(--tb-warm)] bg-transparent p-0 font-[inherit] text-[14px] leading-[1.45] text-[var(--tb-text)] outline-none" />
          </form>
            : <button type="button" onClick={() => { setFocusDraft(focusRaw); setEditingFocus(true) }}
              className="group/focus flex min-w-0 cursor-text items-start gap-2 border-0 bg-transparent p-0 text-left font-[inherit] text-[14.5px] font-semibold leading-[1.45] text-[var(--tb-text)]">
              <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
                {focusRaw ? <>{focusHead}{focusSub && <span className="mt-0.5 block text-[12px] font-normal text-[var(--tb-muted)]">{focusSub}</span>}</>
                  : <span className="font-normal text-[var(--tb-muted)]">写下现在最重要的一件事…</span>}
              </span>
              <span className="text-[11.5px] font-normal text-[var(--tb-muted)] group-hover/focus:text-[var(--tb-warm)]">编辑</span>
            </button>}
        </div>}
        {!state.settings.lifeOnly && renderCurrentGroup('company')}
        {!state.settings.tasksFolded && renderCurrentGroup('personal')}
      </section>

      <aside className="grid min-w-0 gap-4 overflow-hidden border-0 border-t border-solid border-[var(--tb-border)] pt-4 @min-[640px]/workspace:border-t-0 @min-[640px]/workspace:border-l @min-[640px]/workspace:pt-0 @min-[640px]/workspace:pl-4">
        {renderRailStage('later', laterPlans)}
      </aside>
    </div>

    {/* Ultra-quiet collapsible Draft Pool footer (0 visual noise when empty) */}
    <footer data-plan-draft-pool
      onDragOver={e => { if (dragId) { e.preventDefault(); setDragOverStage('pool') } }}
      onDragLeave={() => { if (dragOverStage === 'pool') setDragOverStage(null) }}
      onDrop={e => {
        e.preventDefault()
        if (dragId) updatePlan(dragId, { stage: null, weight: 'secondary' }, '已移回草稿池')
        setDragId(null)
        setDragOverStage(null)
      }}
      className={'grid min-w-0 gap-2 border-0 border-t border-solid pt-2.5 transition-colors ' +
        (dragOverStage === 'pool' ? 'border-t-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/25' : 'border-t-[var(--tb-border)]')}>
      <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--tb-subtle)]">
        <button type="button" onClick={() => setShowDraftPool(v => !v)}
          className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-[inherit] text-[11.5px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]">
          <span>草稿池 · {unmounted.length}</span>
          <span>{showDraftPool || unmounted.length > 0 ? '▾' : '▸'}</span>
        </button>
        <span>拖拽条目可跨栏移动 · 点击备注展开全文</span>
      </div>

      {(showDraftPool || unmounted.length > 0) && <div className="grid min-w-0 gap-2">
        {unmounted.length > 0 && <div className="flex flex-wrap gap-1.5">
          {unmounted.map(item => <div key={item.id} data-plan-id={item.id} draggable onDragStart={() => setDragId(item.id)}
            className="inline-flex max-w-full cursor-grab items-center gap-1.5 rounded-full bg-[var(--tb-surface-subtle)] px-2.5 py-0.5 text-[12px] hover:bg-[var(--tb-nav-active)]">
            <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
              className="max-w-[220px] cursor-pointer truncate border-0 bg-transparent p-0 font-[inherit] text-[12px] text-[var(--tb-text)]">
              {item.title}
            </button>
            <button type="button" onClick={() => updatePlan(item.id, { stage: 'now' }, '已挂入「当前」')}
              className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[11px] font-medium text-[var(--tb-warm)] hover:underline">
              → 当前
            </button>
          </div>)}
        </div>}

        <form onSubmit={e => { e.preventDefault(); void addQuickDraft() }}
          className="flex min-w-0 items-center gap-2 rounded-[7px] bg-[var(--tb-surface-subtle)] px-2.5 py-1">
          <Icon name="plus" className="size-3 text-[var(--tb-subtle)]" />
          <Input aria-label="快速收入草稿池" placeholder="随手记一条想法进草稿池，Enter 确认…"
            value={quickDraft} readOnly={addingDraft} onChange={e => setQuickDraft(e.currentTarget.value)}
            className="min-w-0 flex-1 !border-0 !bg-transparent !px-0 !py-0.5 !text-[12px] !shadow-none !ring-0" />
          {quickDraft.trim() && <Button type="submit" tone="primary" disabled={addingDraft} className="!min-h-[22px] !px-2 !py-0 !text-[11px]">收入</Button>}
        </form>
      </div>}
    </footer>

    <Dialog open={manageThemesOpen} size="sm" title="管理主题" onClose={() => { setManageThemesOpen(false); setManagerThemeName(''); setManagerInlineSubFor(null) }}>
      <div className="grid gap-3">
        <form onSubmit={e => {
          e.preventDefault()
          const clean = managerThemeName.trim()
          if (!clean) return
          setManagerThemeName('')
          void commitInlineAdd({ mode: 'theme', stage: 'now', parentId: null }, clean)
        }} className="flex items-center gap-2">
          <Input value={managerThemeName} placeholder="输入新主题名称…" aria-label="新建主题名称"
            onChange={e => setManagerThemeName(e.currentTarget.value)}
            className="min-w-0 flex-1 !py-1.5 !text-[13px]" />
          <Button type="submit" tone="primary" disabled={!managerThemeName.trim()} className="!min-h-[34px] !px-3 !text-[12.5px]">
            新建
          </Button>
        </form>

        {themes.length === 0 ? <p className="m-0 py-3 text-center text-[12.5px] text-[var(--tb-subtle)]">还没有主题，可在上方新建。</p>
          : <div className="grid gap-1.5">
            {themes.map(theme => {
              const isLead = theme.id === leadTheme?.id
              const totalCount = subtreeTasks(theme.id).length
              const dot = planColorVar[theme.color] ?? 'var(--tb-warm)'
              return <div key={theme.id} className="tb-branch-group grid gap-1 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2.5 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: dot }} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--tb-text)]">{theme.title}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-subtle)]">{totalCount} 项</span>
                  {isLead ? <span className="shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--tb-warm)]">已置顶</span>
                    : <button type="button" onClick={() => void pinTheme(theme.id)}
                      className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-warm)]">
                      置顶
                    </button>}
                  <button type="button" onClick={() => setManagerInlineSubFor(theme.id)}
                    className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
                    +子主题
                  </button>
                  <button type="button" onClick={() => { setManageThemesOpen(false); openDrawer({ kind: 'plan', id: theme.id }) }}
                    className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
                    编辑
                  </button>
                  <button type="button" onClick={() => void deleteThemeSafely(theme)}
                    className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] font-medium text-[var(--tb-danger)] hover:bg-[var(--tb-danger-surface)]">
                    删除
                  </button>
                </div>

                {renderManagerSubtree(theme.id, 1)}
              </div>
            })}
          </div>}

        <p className="m-0 text-[11.5px] leading-[1.5] text-[var(--tb-subtle)]">
          删除主题时，下属规划会自动保留为「自由推进」；删除中间层子主题时，其下级子主题和规划会自动向上归入父节点，不会丢失。
        </p>
      </div>
    </Dialog>
  </div>
}

import { useMemo, useState } from 'react'
import { Button, Checkbox, Dialog, Input } from '@toolbox/ui'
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

const PERIOD_LABEL: Record<StageId, string> = { now: '现在', next: '之后', later: '未来' }

function isRootTheme(plan: Plan): boolean {
  return plan.parentId === null && !plan.stage && !plan.weight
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
  return <div className="my-1 flex min-w-0 items-center gap-2 rounded-[7px] bg-[var(--tb-surface-2)] px-2.5 py-1.5">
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
    className={'group/row relative -mx-1.5 flex min-w-0 cursor-grab items-start gap-2 rounded-[7px] px-1.5 py-[5px] transition-colors duration-110 hover:bg-[var(--tb-nav-hover)] active:cursor-grabbing ' +
      (done ? 'opacity-45' : '')}>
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
          (expanded ? 'text-[var(--tb-muted)]' : 'line-clamp-1 text-[var(--tb-subtle)]')}>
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
      <button type="button" onClick={e => { e.stopPropagation(); onMoveStage(item.id, 'next') }}
        className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] leading-none text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
        之后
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
    className={'group/rrow relative -mx-1 flex min-w-0 cursor-grab items-center gap-1.5 rounded-[6px] px-1 py-[3.5px] transition-colors duration-110 hover:bg-[var(--tb-nav-hover)] active:cursor-grabbing ' +
      (done ? 'opacity-45' : '')}>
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
      ← 现在
    </button>
  </div>
}

export function Plans({ state, call, open, toast, openDrawer }: ViewProps & { selected: string; onSelect: (id: string) => void; openDrawer: OpenDrawer }) {
  const [pending, setPending] = useState<string[]>([])
  const [quickDraft, setQuickDraft] = useState('')
  const [addingDraft, setAddingDraft] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOverStage, setDragOverStage] = useState<StageId | 'pool' | null>(null)
  const [colorPickerId, setColorPickerId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({})
  const [editingFocus, setEditingFocus] = useState(false)
  const [focusDraft, setFocusDraft] = useState('')
  const [inlineAdd, setInlineAdd] = useState<{ stage: StageId; parentId: string | null; isTheme?: boolean } | null>(null)
  const [showDraftPool, setShowDraftPool] = useState(false)
  const [manageThemesOpen, setManageThemesOpen] = useState(false)
  const [managerThemeName, setManagerThemeName] = useState('')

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

  const actionable = useMemo(
    () => plans.filter(item => !isRootTheme(item) && !isSubTheme(item)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plans, childrenByParent, byId],
  )

  const sortManual = (items: Plan[]) => sortByOrder(items).sort((a, b) => Number(planDone(a)) - Number(planDone(b)))

  const nowPlans = useMemo(() => actionable.filter(p => p.stage === 'now'), [actionable])
  const nextPlans = useMemo(() => actionable.filter(p => p.stage === 'next'), [actionable])
  const laterPlans = useMemo(() => actionable.filter(p => p.stage === 'later'), [actionable])
  const unmounted = useMemo(() => sortByOrder(actionable.filter(p => !p.stage)), [actionable])

  // Pinned mainline theme: explicit `pinned` flag on a root theme, else first theme active in `now`, else first theme
  const leadTheme = useMemo(() => {
    return themes.find(t => t.pinned)
      ?? themes.find(t => nowPlans.some(p => rootThemeOf(p)?.id === t.id))
      ?? themes[0]
  }, [themes, nowPlans])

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

  const pinAsMainline = async (themeId: string) => {
    const prevPinned = themes.filter(t => t.pinned && t.id !== themeId)
    for (const old of prevPinned) {
      await call('savePlan', { id: old.id, pinned: false }).catch(() => {})
    }
    await call('savePlan', { id: themeId, pinned: true }).catch(() => {})
    const title = byId.get(themeId)?.title
    toast?.(title ? `已将「${title}」设为主线` : '已切换主线')
  }

  const deleteThemeSafely = async (theme: Plan) => {
    try {
      // Reparent all actionable items under this theme to free-standing so user plans are NEVER lost
      const allUnder = actionable.filter(p => rootThemeOf(p)?.id === theme.id)
      for (const item of allUnder) {
        await call('savePlan', { id: item.id, parentId: null, weight: item.weight ?? 'secondary' })
      }
      await call('deletePlan', { id: theme.id })
      toast?.(allUnder.length ? `已删除主题「${theme.title}」（${allUnder.length} 项保留为自由推进）` : `已删除主题「${theme.title}」`)
    } catch { /* RPC wrapper shows error */ }
  }

  const deleteSubThemeSafely = async (sub: Plan) => {
    try {
      const children = actionable.filter(p => p.parentId === sub.id)
      for (const item of children) {
        await call('savePlan', { id: item.id, parentId: sub.parentId ?? null, weight: item.weight ?? 'secondary' })
      }
      await call('deletePlan', { id: sub.id })
      toast?.(children.length ? `已删除子主题「${sub.title}」（${children.length} 项已回收到所属主题）` : `已删除子主题「${sub.title}」`)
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
      void call('saveFocus', { text: nextText.trim(), guardrails: sf.guardrails }).catch(() => {})
    }
  }

  async function commitInlineAdd(target: { stage: StageId; parentId: string | null; isTheme?: boolean }, title: string) {
    setInlineAdd(null)
    try {
      if (target.isTheme) {
        await call('savePlan', { title, note: '', parentId: null, stage: null, color: 'pine', rewardPoints: 0 })
        toast?.(`已新建主题「${title}」`)
      } else {
        await call('savePlan', { title, note: '', parentId: target.parentId, stage: target.stage, weight: 'secondary', rewardPoints: 0 })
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

  // Mainline progress
  const leadNowItems = useMemo(
    () => (leadTheme ? nowPlans.filter(p => rootThemeOf(p)?.id === leadTheme.id) : []),
    [leadTheme, nowPlans],
  )
  const leadDoneCount = leadNowItems.filter(planDone).length
  const leadPct = leadNowItems.length ? Math.round((leadDoneCount / leadNowItems.length) * 100) : 0

  const focusRaw = state.docs.todos.stageFocus.text.trim()
  const dashIdx = focusRaw.indexOf(' —— ')
  const focusHead = dashIdx >= 0 ? focusRaw.slice(0, dashIdx) : focusRaw
  const focusSub = dashIdx >= 0 ? focusRaw.slice(dashIdx + 4) : ''

  const renderLeftThemeBranch = (theme: Plan, isLead: boolean) => {
    const themeItems = nowPlans.filter(p => rootThemeOf(p)?.id === theme.id)
    const directItems = sortManual(themeItems.filter(p => !subThemeOf(p)))
    const bySub = new Map<string, Plan[]>()
    for (const it of themeItems) {
      const st = subThemeOf(it)
      if (st) appendGroup(bySub, st.id, it)
    }
    const themeSubs = (childrenByParent.get(theme.id) ?? []).filter(st => isSubTheme(st))
    const key = 'now:' + theme.id
    const isClosed = Boolean(collapsed[key])
    const addingUnderTheme = inlineAdd?.stage === 'now' && inlineAdd.parentId === theme.id

    return <div key={theme.id} data-theme-group={theme.id} className="tb-branch-group min-w-0">
      <div className="group/th flex min-h-[24px] min-w-0 items-center gap-1.5">
        <button type="button" aria-label={isClosed ? '展开主题' : '收起主题'} onClick={() => toggleCollapse(key)}
          className="grid size-4 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
          <Icon name="chevron" className={'size-2.5 transition-transform duration-140 ' + (isClosed ? '-rotate-90' : 'rotate-0')} />
        </button>
        <button type="button" onClick={() => openDrawer({ kind: 'plan', id: theme.id })}
          className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[12.5px] font-semibold text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
          {theme.title}
        </button>
        <span className="inline-flex h-4 shrink-0 items-center rounded-full bg-[var(--tb-nav-hover)] px-1.5 text-[10.5px] tabular-nums text-[var(--tb-subtle)]">
          {themeItems.length}
        </span>
        <div className="pointer-events-none ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/th:pointer-events-auto group-hover/th:opacity-100 group-focus-within/th:pointer-events-auto group-focus-within/th:opacity-100">
          {!isLead && <button type="button" onClick={() => void pinAsMainline(theme.id)}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-warm)]">
            设为主线
          </button>}
          <button type="button" onClick={() => { setCollapsed(p => ({ ...p, [key]: false })); setInlineAdd({ stage: 'now', parentId: theme.id }) }}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
            +规划
          </button>
          <button type="button" onClick={() => open({ type: 'plan', parent: theme.id, date: 'subtheme' })}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
            +子主题
          </button>
          <button type="button" onClick={() => void deleteThemeSafely(theme)}
            className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-danger)]">
            删
          </button>
        </div>
      </div>

      {!isClosed && <div className="tb-branch-children">
        {directItems.map(item => <div key={item.id} className="tb-branch-item">
          <LeftTaskRow
            item={item}
            inheritedColor={theme.color}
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
              if (dragged && dragged.stage === 'now' && dragged.parentId === theme.id) {
                reorderIds(directItems.map(d => d.id), dragId, targetId)
              } else if (dragged) {
                updatePlan(dragId, { stage: 'now', parentId: theme.id })
              }
              setDragId(null)
              setDragOverStage(null)
            }}
            colorPickerId={colorPickerId}
            setColorPickerId={setColorPickerId}
          />
        </div>)}

        {themeSubs.map(sub => {
          const subLeaves = sortManual(bySub.get(sub.id) ?? [])
          const sk = 'now:' + sub.id
          const subClosed = Boolean(collapsed[sk])
          const addingUnderSub = inlineAdd?.stage === 'now' && inlineAdd.parentId === sub.id
          return <div key={sub.id} data-subtheme-group={sub.id} className="tb-branch-item tb-branch-group">
            <div className="group/sub flex min-h-[24px] min-w-0 items-center gap-1.5">
              <button type="button" aria-label={subClosed ? '展开子主题' : '收起子主题'} onClick={() => toggleCollapse(sk)}
                className="grid size-4 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
                <Icon name="chevron" className={'size-2.5 transition-transform duration-140 ' + (subClosed ? '-rotate-90' : 'rotate-0')} />
              </button>
              <button type="button" onClick={() => openDrawer({ kind: 'plan', id: sub.id })}
                className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[12.5px] font-medium text-[var(--tb-text)]">
                {sub.title}
              </button>
              <span className="inline-flex h-4 shrink-0 items-center rounded-full bg-[var(--tb-warm-surface)] px-1.5 text-[10px] font-medium text-[var(--tb-warm)]">
                子主题 · {subLeaves.length}
              </span>
              <div className="pointer-events-none ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/sub:pointer-events-auto group-hover/sub:opacity-100 group-focus-within/sub:pointer-events-auto group-focus-within/sub:opacity-100">
                <button type="button" onClick={() => { setCollapsed(p => ({ ...p, [sk]: false })); setInlineAdd({ stage: 'now', parentId: sub.id }) }}
                  className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
                  +规划
                </button>
                <button type="button" onClick={() => void deleteSubThemeSafely(sub)}
                  className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-danger)]">
                  删
                </button>
              </div>
            </div>
            {!subClosed && <div className="tb-branch-children">
              {subLeaves.map(item => <div key={item.id} className="tb-branch-item">
                <LeftTaskRow
                  item={item}
                  inheritedColor={sub.color || theme.color}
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
                    if (dragged && dragged.stage === 'now' && dragged.parentId === sub.id) {
                      reorderIds(subLeaves.map(d => d.id), dragId, targetId)
                    } else if (dragged) {
                      updatePlan(dragId, { stage: 'now', parentId: sub.id })
                    }
                    setDragId(null)
                    setDragOverStage(null)
                  }}
                  colorPickerId={colorPickerId}
                  setColorPickerId={setColorPickerId}
                />
              </div>)}
              {addingUnderSub && <div className="tb-branch-item">
                <InlineQuickAdd placeholder={`子主题「${sub.title}」下的规划…`}
                  onCommit={t => void commitInlineAdd({ stage: 'now', parentId: sub.id }, t)}
                  onCancel={() => setInlineAdd(null)} />
              </div>}
            </div>}
          </div>
        })}

        {addingUnderTheme && <div className="tb-branch-item">
          <InlineQuickAdd placeholder={`在「${theme.title}」下新增规划…`}
            onCommit={t => void commitInlineAdd({ stage: 'now', parentId: theme.id }, t)}
            onCancel={() => setInlineAdd(null)} />
        </div>}

        {directItems.length === 0 && themeSubs.length === 0 && !addingUnderTheme && <div className="py-1 text-[11.5px] text-[var(--tb-subtle)]">
          空主题 · 悬停可 +规划 / +子主题 / 删
        </div>}
      </div>}
    </div>
  }

  const renderRailStage = (stageId: 'next' | 'later', stagePlans: Plan[]) => {
    const isOver = dragOverStage === stageId
    const freeItems = sortManual(stagePlans.filter(p => !rootThemeOf(p)))
    const activeThemes = themes.filter(t =>
      stagePlans.some(p => rootThemeOf(p)?.id === t.id) || (inlineAdd?.stage === stageId && inlineAdd.parentId === t.id),
    )
    const addingFreeHere = inlineAdd?.stage === stageId && inlineAdd.parentId === null && !inlineAdd.isTheme

    return <section key={stageId} data-plan-period={stageId}
      onDragOver={e => { if (dragId) { e.preventDefault(); setDragOverStage(stageId) } }}
      onDragLeave={() => { if (dragOverStage === stageId) setDragOverStage(null) }}
      onDrop={e => {
        e.preventDefault()
        if (dragId) updatePlan(dragId, { stage: stageId }, `已移到「${PERIOD_LABEL[stageId]}」`)
        setDragId(null)
        setDragOverStage(null)
      }}
      className={'min-w-0 rounded-[8px] transition-colors ' +
        (isOver ? 'bg-[var(--tb-warm-surface)]/45 ring-1 ring-[var(--tb-warm-border)]' : '')}>
      <div className="mb-2 flex items-center gap-1.5">
        <span aria-hidden="true" className={'size-[7px] shrink-0 rounded-full ' +
          (stageId === 'next' ? 'bg-[var(--tb-muted)]' : 'border border-solid border-[var(--tb-subtle)]')} />
        <h2 className="m-0 font-[family-name:var(--tb-display)] text-[12.5px] font-semibold text-[var(--tb-text)]">{PERIOD_LABEL[stageId]}</h2>
        <span className="text-[11px] tabular-nums text-[var(--tb-subtle)]">{stagePlans.length}</span>
        <button type="button" title={`在「${PERIOD_LABEL[stageId]}」新增规划`}
          onClick={() => setInlineAdd({ stage: stageId, parentId: null })}
          className="ml-auto cursor-pointer rounded-[4px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[12px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
          +
        </button>
      </div>

      <div className="grid min-w-0 gap-2">
        {activeThemes.map(theme => {
          const tPlans = stagePlans.filter(p => rootThemeOf(p)?.id === theme.id)
          const direct = sortManual(tPlans.filter(p => !subThemeOf(p)))
          const bySub = new Map<string, Plan[]>()
          for (const it of tPlans) {
            const st = subThemeOf(it)
            if (st) appendGroup(bySub, st.id, it)
          }
          const subs = (childrenByParent.get(theme.id) ?? []).filter(st =>
            isSubTheme(st) && (bySub.has(st.id) || (inlineAdd?.stage === stageId && inlineAdd.parentId === st.id)),
          )
          const key = `${stageId}:${theme.id}`
          const isClosed = Boolean(collapsed[key])
          const addingHere = inlineAdd?.stage === stageId && inlineAdd.parentId === theme.id

          return <div key={theme.id} className="tb-branch-group tb-branch-rail min-w-0">
            <div className="group/rth flex min-h-[22px] min-w-0 items-center gap-1">
              <button type="button" aria-label={isClosed ? '展开' : '收起'} onClick={() => toggleCollapse(key)}
                className="grid size-3.5 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
                <Icon name="chevron" className={'size-2.5 transition-transform duration-140 ' + (isClosed ? '-rotate-90' : 'rotate-0')} />
              </button>
              <button type="button" onClick={() => openDrawer({ kind: 'plan', id: theme.id })}
                className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[11.5px] font-semibold text-[var(--tb-subtle)] hover:text-[var(--tb-text)]">
                {theme.title}
              </button>
              <span className="inline-flex h-4 shrink-0 items-center rounded-full bg-[var(--tb-nav-hover)] px-1.5 text-[10px] tabular-nums text-[var(--tb-subtle)]">
                {tPlans.length}
              </span>
              <div className="pointer-events-none ml-auto flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/rth:pointer-events-auto group-hover/rth:opacity-100 group-focus-within/rth:pointer-events-auto group-focus-within/rth:opacity-100">
                <button type="button" title={`在「${theme.title}」下新增`} onClick={() => { setCollapsed(p => ({ ...p, [key]: false })); setInlineAdd({ stage: stageId, parentId: theme.id }) }}
                  className="cursor-pointer rounded-[4px] border-0 bg-transparent px-1 py-0 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-active)] hover:text-[var(--tb-text)]">
                  +
                </button>
                <button type="button" title={`删除主题「${theme.title}」`} onClick={() => void deleteThemeSafely(theme)}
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
                  onPromoteNow={id => updatePlan(id, { stage: 'now' }, `已提入「现在」`)}
                  onDragStart={setDragId}
                  onDropBefore={targetId => {
                    if (!dragId) return
                    const dragged = byId.get(dragId)
                    if (dragged && dragged.stage === stageId && dragged.parentId === theme.id) {
                      reorderIds(direct.map(d => d.id), dragId, targetId)
                    } else if (dragged) {
                      updatePlan(dragId, { stage: stageId, parentId: theme.id })
                    }
                    setDragId(null)
                    setDragOverStage(null)
                  }}
                />
              </div>)}

              {subs.map(sub => {
                const subLeaves = sortManual(bySub.get(sub.id) ?? [])
                const sk = `${stageId}:${sub.id}`
                const subClosed = Boolean(collapsed[sk])
                return <div key={sub.id} className="tb-branch-item tb-branch-group tb-branch-rail">
                  <div className="flex min-h-[22px] min-w-0 items-center gap-1">
                    <button type="button" aria-label={subClosed ? '展开' : '收起'} onClick={() => toggleCollapse(sk)}
                      className="grid size-3.5 shrink-0 cursor-pointer place-items-center rounded-[4px] border-0 bg-transparent p-0 text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
                      <Icon name="chevron" className={'size-2.5 transition-transform duration-140 ' + (subClosed ? '-rotate-90' : 'rotate-0')} />
                    </button>
                    <button type="button" onClick={() => openDrawer({ kind: 'plan', id: sub.id })}
                      className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[inherit] text-[11.5px] font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
                      {sub.title}
                    </button>
                    <span className="inline-flex h-4 shrink-0 items-center rounded-full bg-[var(--tb-warm-surface)] px-1.5 text-[9.5px] font-medium text-[var(--tb-warm)]">
                      子主题
                    </span>
                  </div>
                  {!subClosed && <div className="tb-branch-children">
                    {subLeaves.map(item => <div key={item.id} className="tb-branch-item">
                      <RailTaskRow
                        item={item}
                        pending={pending}
                        onToggle={toggle}
                        openDrawer={openDrawer}
                        onPromoteNow={id => updatePlan(id, { stage: 'now' }, `已提入「现在」`)}
                        onDragStart={setDragId}
                        onDropBefore={targetId => {
                          if (!dragId) return
                          const dragged = byId.get(dragId)
                          if (dragged && dragged.stage === stageId && dragged.parentId === sub.id) {
                            reorderIds(subLeaves.map(d => d.id), dragId, targetId)
                          } else if (dragged) {
                            updatePlan(dragId, { stage: stageId, parentId: sub.id })
                          }
                          setDragId(null)
                          setDragOverStage(null)
                        }}
                      />
                    </div>)}
                  </div>}
                </div>
              })}

              {addingHere && <div className="tb-branch-item">
                <InlineQuickAdd placeholder={`添加到「${theme.title}」…`}
                  onCommit={t => void commitInlineAdd({ stage: stageId, parentId: theme.id }, t)}
                  onCancel={() => setInlineAdd(null)} />
              </div>}
            </div>}
          </div>
        })}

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
              onPromoteNow={id => updatePlan(id, { stage: 'now' }, `已提入「现在」`)}
              onDragStart={setDragId}
              onDropBefore={targetId => {
                if (!dragId) return
                const dragged = byId.get(dragId)
                if (dragged && dragged.stage === stageId && !rootThemeOf(dragged)) {
                  reorderIds(freeItems.map(d => d.id), dragId, targetId)
                } else if (dragged) {
                  updatePlan(dragId, { stage: stageId, parentId: null })
                }
                setDragId(null)
                setDragOverStage(null)
              }}
            />)}
          </div>
          {addingFreeHere && <InlineQuickAdd placeholder={`添加到「${PERIOD_LABEL[stageId]}」…`}
            onCommit={t => void commitInlineAdd({ stage: stageId, parentId: null }, t)}
            onCancel={() => setInlineAdd(null)} />}
        </div>}

        {activeThemes.length === 0 && freeItems.length === 0 && !addingFreeHere && <p className="m-0 text-[11.5px] text-[var(--tb-subtle)]">
          空 · 可拖入或点 +
        </p>}
      </div>
    </section>
  }

  const otherThemes = themes.filter(t => t.id !== leadTheme?.id)
  const freeNowItems = sortManual(nowPlans.filter(p => !rootThemeOf(p)))
  const undoneNow = nowPlans.filter(p => !planDone(p)).length
  const undoneNext = nextPlans.filter(p => !planDone(p)).length
  const undoneLater = laterPlans.filter(p => !planDone(p)).length
  const addingFreeNow = inlineAdd?.stage === 'now' && inlineAdd.parentId === null && !inlineAdd.isTheme

  return <div data-plans-view className="grid min-w-0 gap-3.5 pb-4">
    {/* Slim 36px Header — ONLY Title + counts + Add Theme + Add Plan */}
    <header className="flex min-w-0 items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border)] pb-2.5">
      <div className="flex min-w-0 items-baseline gap-2.5">
        <h1 className="m-0 font-[family-name:var(--tb-display)] text-[16px] font-semibold tracking-[-0.015em] text-[var(--tb-text)]">
          规划
        </h1>
        <span className="truncate text-[11.5px] tabular-nums text-[var(--tb-subtle)]">
          现在 {undoneNow} · 之后 {undoneNext} · 未来 {undoneLater}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button tone="quiet" className="!min-h-[26px] !rounded-[6px] !px-2.5 !py-0 !text-[12px] text-[var(--tb-muted)]"
          onClick={() => setManageThemesOpen(true)}>
          管理主题
        </Button>
        <Button tone="quiet" className="!min-h-[26px] !rounded-[6px] !px-2.5 !py-0 !text-[12px] text-[var(--tb-muted)]"
          onClick={() => setInlineAdd({ stage: 'now', parentId: null, isTheme: true })}>
          <Icon name="plus" className="size-3" />主题
        </Button>
        <Button tone="primary" className="!min-h-[26px] !rounded-[6px] !px-2.5 !py-0 !text-[12px]"
          onClick={() => open({ type: 'plan', date: 'now' })}>
          <Icon name="plus" className="size-3" />规划
        </Button>
      </div>
    </header>

    {inlineAdd?.isTheme && <InlineQuickAdd placeholder="输入新主题名称，回车创建…"
      onCommit={t => void commitInlineAdd({ stage: 'now', parentId: null, isTheme: true }, t)}
      onCancel={() => setInlineAdd(null)} />}

    {/* Strict 2:1 Split: Left 2/3 Now (Mainline Hero + Compact Single-Flow) | Right 1/3 Next & Later Grouped by Theme */}
    <div data-evolution-tree className="grid min-w-0 items-start gap-5 @min-[640px]/workspace:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      {/* LEFT 2/3: NOW */}
      <section data-plan-period="now"
        onDragOver={e => { if (dragId) { e.preventDefault(); setDragOverStage('now') } }}
        onDragLeave={() => { if (dragOverStage === 'now') setDragOverStage(null) }}
        onDrop={e => {
          e.preventDefault()
          if (dragId) updatePlan(dragId, { stage: 'now' }, '已提入「现在」')
          setDragId(null)
          setDragOverStage(null)
        }}
        className={'grid min-w-0 gap-3.5 overflow-hidden rounded-[10px] transition-colors ' +
          (dragOverStage === 'now' ? 'bg-[var(--tb-warm-surface)]/30 ring-1 ring-[var(--tb-warm-border)]' : '')}>
        {/* Unified Mainline Hero Card (Focus Statement + Pinned Mainline Theme) */}
        <div data-period-focus="now"
          className="min-w-0 overflow-hidden rounded-[11px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface)] px-3.5 pt-3 pb-2.5">
          <div className="mb-1.5 flex items-center gap-2">
            <span className="inline-flex items-center rounded-full bg-[var(--tb-warm-surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--tb-warm)]">
              唯一主线
            </span>
            {undoneNow > 5 && <span data-now-overload-hint
              className="rounded-full bg-[var(--tb-warning-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--tb-warning)]">
              较满 · 建议聚焦 3–5 项
            </span>}
            {leadNowItems.length > 0 && <div className="ml-auto flex shrink-0 items-center gap-1.5">
              <span className="text-[11px] tabular-nums text-[var(--tb-subtle)]">{leadDoneCount}/{leadNowItems.length} 完成</span>
              <span aria-hidden="true" className="h-1 w-11 overflow-hidden rounded-full bg-[var(--tb-border-strong)]">
                <span className="block h-full rounded-full bg-[var(--tb-warm)] transition-[width] duration-180" style={{ width: `${leadPct}%` }} />
              </span>
            </div>}
          </div>

          {editingFocus ? <input autoFocus value={focusDraft} aria-label="唯一主线宣言"
            placeholder="写下当下最核心的主线，回车保存…"
            onChange={e => setFocusDraft(e.currentTarget.value)}
            onBlur={() => saveFocus(focusDraft)}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); saveFocus(focusDraft) }
              else if (e.key === 'Escape') setEditingFocus(false)
            }}
            className="w-full border-0 border-b border-solid border-[var(--tb-warm)] bg-transparent pb-0.5 font-[inherit] text-[14px] font-medium leading-[1.45] text-[var(--tb-text)] outline-none" />
            : <button type="button" onClick={() => { setFocusDraft(focusRaw); setEditingFocus(true) }}
              className="w-full cursor-text border-0 bg-transparent p-0 text-left font-[inherit] text-[14.5px] font-semibold leading-[1.45] text-[var(--tb-text)] [overflow-wrap:anywhere]">
              {focusRaw ? <>
                <span>{focusHead}</span>
                {focusSub && <span className="mt-0.5 block text-[12px] font-normal text-[var(--tb-muted)]">{focusSub}</span>}
              </> : <span className="font-normal text-[var(--tb-subtle)]">点此写下当下最核心的主线宣言…</span>}
            </button>}

          {leadTheme && <div className="mt-2.5 border-0 border-t border-solid border-[var(--tb-border)] pt-2">
            {renderLeftThemeBranch(leadTheme, true)}
          </div>}
        </div>

        {/* Parallel Active Items ("同步推进" — Single-Flow Compact) */}
        <div className="grid min-w-0 gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11.5px] font-semibold tracking-[0.02em] text-[var(--tb-subtle)]">同步推进</span>
            <span aria-hidden="true" className="h-px flex-1 bg-[var(--tb-border)]" />
            <button type="button" onClick={() => setInlineAdd({ stage: 'now', parentId: null })}
              className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11.5px] text-[var(--tb-subtle)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
              + 记一条
            </button>
          </div>

          <div className="grid min-w-0 gap-2.5">
            {otherThemes.map(theme => renderLeftThemeBranch(theme, false))}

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
                    if (dragged && dragged.stage === 'now' && !rootThemeOf(dragged)) {
                      reorderIds(freeNowItems.map(d => d.id), dragId, targetId)
                    } else if (dragged) {
                      updatePlan(dragId, { stage: 'now', parentId: null })
                    }
                    setDragId(null)
                    setDragOverStage(null)
                  }}
                  colorPickerId={colorPickerId}
                  setColorPickerId={setColorPickerId}
                />)}
                {addingFreeNow && <InlineQuickAdd placeholder="直接写一条不限主题的当下规划…"
                  onCommit={t => void commitInlineAdd({ stage: 'now', parentId: null }, t)}
                  onCancel={() => setInlineAdd(null)} />}
              </div>
            </div>}
          </div>
        </div>
      </section>

      {/* RIGHT 1/3: NEXT & LATER (Compact, Grouped by Theme & Subtheme) */}
      <aside className="grid min-w-0 gap-4 overflow-hidden border-0 border-t border-solid border-[var(--tb-border)] pt-4 @min-[640px]/workspace:border-t-0 @min-[640px]/workspace:border-l @min-[640px]/workspace:pt-0 @min-[640px]/workspace:pl-4">
        {renderRailStage('next', nextPlans)}
        <div className="min-w-0 border-0 border-t border-solid border-[var(--tb-border)] pt-3.5">
          {renderRailStage('later', laterPlans)}
        </div>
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
            <button type="button" onClick={() => updatePlan(item.id, { stage: 'now' }, '已挂入「现在」')}
              className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[11px] font-medium text-[var(--tb-warm)] hover:underline">
              → 现在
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

    <Dialog open={manageThemesOpen} size="sm" title="管理主题" onClose={() => { setManageThemesOpen(false); setManagerThemeName('') }}>
      <div className="grid gap-3">
        <form onSubmit={e => {
          e.preventDefault()
          const clean = managerThemeName.trim()
          if (!clean) return
          setManagerThemeName('')
          void commitInlineAdd({ stage: 'now', parentId: null, isTheme: true }, clean)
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
              const totalCount = actionable.filter(p => rootThemeOf(p)?.id === theme.id).length
              const subs = (childrenByParent.get(theme.id) ?? []).filter(isSubTheme)
              const dot = planColorVar[theme.color] ?? 'var(--tb-warm)'
              return <div key={theme.id} className="grid gap-1 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2.5 py-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: dot }} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[var(--tb-text)]">{theme.title}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-subtle)]">{totalCount} 项</span>
                  {isLead ? <span className="shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--tb-warm)]">主线</span>
                    : <button type="button" onClick={() => void pinAsMainline(theme.id)}
                      className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-warm)]">
                      设主线
                    </button>}
                  <button type="button" onClick={() => { setManageThemesOpen(false); open({ type: 'plan', parent: theme.id, date: 'subtheme' }) }}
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

                {subs.length > 0 && <div className="mt-1 grid gap-1 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-1.5 pl-4">
                  {subs.map(sub => {
                    const subCount = actionable.filter(p => p.parentId === sub.id).length
                    return <div key={sub.id} className="flex min-w-0 items-center gap-1.5">
                      <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--tb-muted)]">{sub.title}</span>
                      <span className="shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-[1px] text-[10px] text-[var(--tb-warm)]">子主题 · {subCount}</span>
                      <button type="button" onClick={() => { setManageThemesOpen(false); openDrawer({ kind: 'plan', id: sub.id }) }}
                        className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">
                        编辑
                      </button>
                      <button type="button" onClick={() => void deleteSubThemeSafely(sub)}
                        className="shrink-0 cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] font-medium text-[var(--tb-danger)] hover:bg-[var(--tb-danger-surface)]">
                        删除
                      </button>
                    </div>
                  })}
                </div>}
              </div>
            })}
          </div>}

        <p className="m-0 text-[11.5px] leading-[1.5] text-[var(--tb-subtle)]">
          删除主题时，下属规划会自动保留为「自由推进」，不会丢失；删除子主题时，下属规划会回到所属主题下。
        </p>
      </div>
    </Dialog>
  </div>
}

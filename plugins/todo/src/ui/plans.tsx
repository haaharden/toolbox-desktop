import { useMemo, useState } from 'react'
import { Button, Checkbox, IconButton, Input } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'
import { sortByOrder } from './dnd'
import { Icon } from './icons'
import { appendGroup, muted, PointBadge, quiet } from './shared'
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

const PERIODS: { id: StageId; label: string; hint: string; accent: string }[] = [
  { id: 'now', label: '现在', hint: '当下主战', accent: 'var(--tb-plan-terracotta)' },
  { id: 'next', label: '之后', hint: '下一阶段', accent: 'var(--tb-plan-indigo)' },
  { id: 'later', label: '未来', hint: '长期储备', accent: 'var(--tb-plan-pine)' },
]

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
    className="flex items-start gap-2 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-3 py-2 text-[12.5px] leading-[1.5]">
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

function ColorSwatchPopover({ current, onPick }: { current: string; onPick: (next: string) => void }) {
  return <div className="inline-flex items-center gap-1 rounded-full border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-1.5 py-1 shadow-[var(--tb-shadow-sm)]"
    onClick={e => e.stopPropagation()}>
    {PLAN_COLORS.map(c => <button key={c} type="button" aria-label={'切换颜色 ' + c}
      onClick={() => onPick(c)}
      className={'size-3.5 cursor-pointer rounded-full border transition-transform hover:scale-110 ' +
        (current === c ? 'border-[var(--tb-text)] scale-110' : 'border-transparent')}
      style={{ backgroundColor: planColorVar[c] }} />)}
  </div>
}

function TreeNode({ item, inheritedColor, pending, onToggle, openDrawer, onUpdate, onDragStart, onDropBefore, colorPickerId, setColorPickerId }: {
  item: Plan
  inheritedColor: string
  pending: string[]
  onToggle: (id: string, done: boolean) => void
  openDrawer: OpenDrawer
  onUpdate: (id: string, patch: Record<string, unknown>) => void
  onDragStart: (kind: 'item', id: string) => void
  onDropBefore: (targetId: string) => void
  colorPickerId: string | null
  setColorPickerId: (id: string | null) => void
}) {
  const done = planDone(item)
  const effectiveKey = item.color && planColorVar[item.color] ? item.color : inheritedColor
  const color = planColorVar[effectiveKey] ?? 'var(--tb-warm)'
  const hasCustomColor = item.color !== inheritedColor && Boolean(planColorVar[item.color])
  const totalMs = item.milestones.length
  const doneMs = item.milestones.filter(m => m.done).length
  const picking = colorPickerId === item.id

  return <div data-plan-id={item.id} draggable
    onDragStart={e => { e.stopPropagation(); onDragStart('item', item.id) }}
    onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
    onDrop={e => { e.preventDefault(); e.stopPropagation(); onDropBefore(item.id) }}
    className={'group/node relative cursor-grab rounded-[9px] border border-solid px-3 py-2.5 transition-[border-color,background-color,box-shadow,opacity] duration-150 active:cursor-grabbing ' +
      (done ? 'opacity-50' : 'hover:shadow-[var(--tb-shadow-xs)]')}
    style={{
      borderColor: hasCustomColor && !done
        ? `color-mix(in srgb, ${color} 32%, var(--tb-border))`
        : 'var(--tb-border)',
      backgroundColor: hasCustomColor && !done
        ? `color-mix(in srgb, ${color} 9%, var(--tb-surface))`
        : 'var(--tb-surface)',
    }}>
    <div className="flex min-w-0 items-start gap-2">
      <span className="mt-[2px] flex shrink-0 items-center">
        <Checkbox tone={done ? 'success' : 'default'} aria-label={(done ? '重开 ' : '完成 ') + item.title}
          checked={done} disabled={pending.includes(item.id)}
          onChange={e => onToggle(item.id, e.currentTarget.checked)} />
      </span>
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex min-w-0 items-start gap-1.5">
          <button type="button" onClick={() => openDrawer({ kind: 'plan', id: item.id })}
            className={'min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[13.5px] leading-[1.45] [overflow-wrap:anywhere] ' +
              (done ? 'text-[var(--tb-muted)] line-through decoration-[var(--tb-subtle)]' : 'font-medium text-[var(--tb-text)]')}>
            {item.title}
          </button>
          <button type="button" aria-label="自定义框颜色" title="自定义框颜色"
            onClick={e => { e.stopPropagation(); setColorPickerId(picking ? null : item.id) }}
            className={'mt-[4px] size-3 shrink-0 cursor-pointer rounded-full border border-solid border-[var(--tb-border-strong)] transition-opacity ' +
              (picking || hasCustomColor ? 'opacity-100' : 'opacity-0 group-hover/node:opacity-85')}
            style={{ backgroundColor: color }} />
        </div>
        {item.note && <p className="m-0 line-clamp-2 text-[12px] leading-[1.45] text-[var(--tb-muted)]">{item.note}</p>}
        {(totalMs > 0 || item.rewardPoints !== 0 || picking) && <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {totalMs > 0 && <span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{doneMs}/{totalMs}</span>}
          <PointBadge points={item.rewardPoints} />
          {picking && <div className="ml-auto">
            <ColorSwatchPopover current={effectiveKey} onPick={c => { onUpdate(item.id, { color: c }); setColorPickerId(null) }} />
          </div>}
        </div>}
      </div>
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
  const [filterThemeId, setFilterThemeId] = useState<string>('')
  const [mountingId, setMountingId] = useState<string | null>(null)
  const [mountPeriod, setMountPeriod] = useState<StageId>('now')
  const [colorPickerId, setColorPickerId] = useState<string | null>(null)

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
  }

  const activeFilterTheme = filterThemeId && themes.some(t => t.id === filterThemeId) ? filterThemeId : ''
  const defaultNewPlanParent = activeFilterTheme || themes[0]?.id || ''
  const effectiveQuickParent = (quickParentId && byId.has(quickParentId)) ? quickParentId : defaultNewPlanParent

  async function addQuickDraft() {
    const title = quickTitle.trim()
    if (!title || !effectiveQuickParent || adding) return
    setAdding(true)
    try {
      await call('savePlan', { title, note: '', parentId: effectiveQuickParent, stage: null, rewardPoints: 0 })
      setQuickTitle('')
      toast?.('已收入未挂树草稿池')
    } catch { /* RPC wrapper shows error */ }
    finally { setAdding(false) }
  }

  const mountingItem = mountingId ? byId.get(mountingId) : undefined

  const sortManual = (items: Plan[]) => sortByOrder(items).sort((a, b) => Number(planDone(a)) - Number(planDone(b)))

  return <div data-plans-view className="grid min-w-0 gap-4">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <div className="flex items-baseline gap-2">
        <h1 className="m-0 font-[family-name:var(--tb-display)] text-[16px] font-semibold tracking-[-0.015em] text-[var(--tb-text)]">时期演化树</h1>
        <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">{leafPlans.length}</span>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Button tone="quiet" className={quiet} onClick={() => open({ type: 'plan' })}>
          <Icon name="plus" className="size-3.5" />新建主题
        </Button>
        {themes.length > 0 && <Button tone="primary" className="!min-h-[28px] !rounded-[8px] !px-2.5 !py-0.5 !text-[12px]"
          onClick={() => open({ type: 'plan', parent: defaultNewPlanParent })}>
          <Icon name="plus" className="size-3.5" />添加规划
        </Button>}
      </div>
    </div>

    {themes.length > 0 && <div data-plan-themes-bar className="grid min-w-0 gap-2 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2.5 shadow-[var(--tb-shadow-xs)]">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" aria-pressed={!activeFilterTheme} onClick={() => setFilterThemeId('')}
          className={'cursor-pointer rounded-full border border-solid px-2.5 py-1 font-[inherit] text-[12px] transition-colors ' +
            (!activeFilterTheme
              ? 'border-[var(--tb-border-strong)] bg-[var(--tb-surface-2)] font-semibold text-[var(--tb-text)]'
              : 'border-transparent bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
          全部主题 · {themes.length}
        </button>
        {themes.map(theme => {
          const color = planColorVar[theme.color] ?? 'var(--tb-warm)'
          const selected = activeFilterTheme === theme.id
          const count = leafPlans.filter(it => rootThemeOf(it)?.id === theme.id).length
          return <div key={theme.id} draggable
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
            className={'group/tchip inline-flex items-center gap-1 rounded-full border border-solid py-0.5 pr-1 pl-2.5 text-[12px] transition-colors ' +
              (selected ? 'font-semibold text-[var(--tb-text)]' : 'text-[var(--tb-text)]/90 hover:border-[var(--tb-border-strong)]')}
            style={{
              borderColor: selected ? color : `color-mix(in srgb, ${color} 28%, var(--tb-border))`,
              backgroundColor: selected
                ? `color-mix(in srgb, ${color} 15%, var(--tb-surface))`
                : `color-mix(in srgb, ${color} 6%, var(--tb-surface-subtle))`,
            }}>
            <button type="button" onClick={() => setFilterThemeId(selected ? '' : theme.id)}
              className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-[inherit] text-[12px] text-inherit">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} />
              <span>{theme.title}</span>
              <span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{count}</span>
            </button>
            <button type="button" title={'在「' + theme.title + '」下添加规划'}
              onClick={e => { e.stopPropagation(); open({ type: 'plan', parent: theme.id }) }}
              className="cursor-pointer rounded-full border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
              +规划
            </button>
            <button type="button" title={'在「' + theme.title + '」下新建子主题'}
              onClick={e => { e.stopPropagation(); open({ type: 'plan', parent: theme.id, date: 'subtheme' }) }}
              className="cursor-pointer rounded-full border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
              +子主题
            </button>
            <button type="button" aria-label={'编辑或删除主题 ' + theme.title} title="编辑 / 改色 / 删除主题"
              onClick={e => { e.stopPropagation(); openDrawer({ kind: 'plan', id: theme.id }) }}
              className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
              <Icon name="edit" className="size-3" />
            </button>
          </div>
        })}
      </div>
      {(() => {
        const subThemesToShow = (activeFilterTheme ? themes.filter(t => t.id === activeFilterTheme) : themes)
          .flatMap(t => (childrenByParent.get(t.id) ?? []).filter(isSubTheme).map(st => ({ theme: t, sub: st })))
        if (subThemesToShow.length === 0) return null
        return <div className="flex flex-wrap items-center gap-1.5 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2">
          <span className="text-[11px] font-medium text-[var(--tb-subtle)]">子主题</span>
          {subThemesToShow.map(({ theme, sub }) => {
            const subColor = planColorVar[sub.color && planColorVar[sub.color] ? sub.color : theme.color] ?? 'var(--tb-warm)'
            const subCount = leafPlans.filter(it => it.parentId === sub.id).length
            return <div key={sub.id} className="inline-flex items-center gap-1 rounded-full border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] py-0.5 pr-1 pl-2 text-[11.5px]">
              <span aria-hidden="true" className="size-[7px] shrink-0 rounded-full border-[1.6px] border-solid" style={{ borderColor: subColor }} />
              <button type="button" onClick={() => openDrawer({ kind: 'plan', id: sub.id })}
                className="cursor-pointer border-0 bg-transparent p-0 font-[inherit] text-[11.5px] text-[var(--tb-text)] hover:text-[var(--tb-warm)]">
                {activeFilterTheme ? sub.title : `${theme.title} / ${sub.title}`}
              </button>
              <span className="text-[10.5px] tabular-nums text-[var(--tb-subtle)]">{subCount}</span>
              <button type="button" title={'在子主题「' + sub.title + '」下添加规划'}
                onClick={() => open({ type: 'plan', parent: sub.id })}
                className="cursor-pointer rounded-full border-0 bg-transparent px-1 py-0 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
                +
              </button>
            </div>
          })}
        </div>
      })()}
    </div>}

    {themes.length === 0 ? <section className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]">
          <Icon name="plans" className="size-4.5" />
        </div>
        <div className="grid gap-0.5">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">建立你的时期演化树</h2>
          <p className={muted + ' !text-[12.5px]'}>按「现在 → 之后 → 未来」三个时期展开主题与子主题，上下拖拽即可表达优先级。</p>
        </div>
      </div>
      <Button tone="primary" onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建主题</Button>
    </section>
    : <section data-evolution-tree className="grid min-w-0 gap-4">
      {/* Full-width 3-period Evolution Tree: 现在 -> 之后 -> 未来 */}
      <div className="grid min-w-0 gap-4 @min-[860px]/workspace:grid-cols-3">
        {PERIODS.map((period, pIdx) => {
          const periodItems = leafPlans.filter(item =>
            item.stage === period.id && (!activeFilterTheme || rootThemeOf(item)?.id === activeFilterTheme),
          )
          const activeUndoneCount = periodItems.filter(it => !planDone(it)).length
          const isOverloaded = period.id === 'now' && activeUndoneCount > 5
          const byTheme = new Map<string, Plan[]>()
          for (const item of periodItems) {
            const root = rootThemeOf(item)
            if (root) appendGroup(byTheme, root.id, item)
          }
          const activeThemes = themes.filter(t => byTheme.has(t.id) && (!activeFilterTheme || t.id === activeFilterTheme))
          const isOver = dragOverPeriod === period.id

          return <div key={period.id} data-plan-period={period.id}
            onDragOver={e => { if (dragState?.kind === 'item') { e.preventDefault(); setDragOverPeriod(period.id) } }}
            onDragLeave={() => { if (dragOverPeriod === period.id) setDragOverPeriod(null) }}
            onDrop={e => {
              e.preventDefault()
              if (dragState?.kind === 'item') updatePlan(dragState.id, { stage: period.id }, `已移入「${period.label}」`)
              setDragState(null)
              setDragOverPeriod(null)
            }}
            className={'flex min-w-0 flex-col gap-3.5 rounded-[var(--tb-radius)] border bg-[var(--tb-surface)] p-4 shadow-[var(--tb-shadow-sm)] transition-colors ' +
              (isOver
                ? 'border-solid border-[var(--tb-warm)] bg-[var(--tb-warm-surface)]/30'
                : pIdx === 0 ? 'border-solid border-[var(--tb-warm-border)]' : 'border-solid border-[var(--tb-border)]')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span aria-hidden="true" className="size-2.5 rounded-full" style={{ backgroundColor: period.accent }} />
                <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">{period.label}</h2>
                <span className="text-[11.5px] text-[var(--tb-subtle)]">{period.hint} · {periodItems.length}</span>
              </div>
              <div className="flex items-center gap-1.5">
                {isOverloaded && <span data-now-overload-hint
                  className="rounded-full border border-solid border-[var(--tb-warning)]/35 bg-[var(--tb-warning-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--tb-warning)]">
                  较满 · 建议聚焦 3–5 项
                </span>}
                <IconButton label={'在「' + period.label + '」新增规划'} className="!size-6 !min-h-6 !p-0 text-[var(--tb-muted)] hover:text-[var(--tb-text)]"
                  onClick={() => open({ type: 'plan', parent: defaultNewPlanParent, date: period.id })}>
                  <Icon name="plus" className="size-3.5" />
                </IconButton>
              </div>
            </div>

            <PeriodFocusInput period={period.id} value={readPeriodFocus(state.docs.todos.stageFocus, period.id)}
              accent={period.accent} onSave={next => saveFocus(period.id, next)} />

            {activeThemes.length === 0 ? <div className="grid flex-1 place-items-center rounded-[11px] border border-dashed border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/50 px-3 py-8 text-center text-[12px] text-[var(--tb-subtle)]">
              暂无内容 · 可拖入规划或从下方草稿池挂上树
            </div>
              : <div className="grid content-start gap-3.5">
                {activeThemes.map(theme => {
                  const color = planColorVar[theme.color] ?? 'var(--tb-warm)'
                  const themeItems = byTheme.get(theme.id) ?? []
                  const directItems = sortManual(themeItems.filter(it => !subThemeOf(it)))
                  const bySubTheme = new Map<string, Plan[]>()
                  for (const it of themeItems) {
                    const st = subThemeOf(it)
                    if (st) appendGroup(bySubTheme, st.id, it)
                  }
                  const orderedSubs = (childrenByParent.get(theme.id) ?? []).filter(st => bySubTheme.has(st.id))
                  const pickingThemeColor = colorPickerId === theme.id

                  return <div key={theme.id} data-theme-group={theme.id} draggable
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
                    className="grid gap-2.5 rounded-[12px] border border-solid p-3 transition-shadow hover:shadow-[var(--tb-shadow-xs)]"
                    style={{
                      borderColor: `color-mix(in srgb, ${color} 24%, var(--tb-border))`,
                      backgroundColor: `color-mix(in srgb, ${color} 6%, var(--tb-surface-subtle))`,
                    }}>
                    {/* Distinct Theme Header inside Theme Container */}
                    <div className="group/theme flex min-w-0 items-center gap-2">
                      <button type="button" aria-label={'切换主题颜色 ' + theme.title} title="点击修改主题框颜色"
                        onClick={e => { e.stopPropagation(); setColorPickerId(pickingThemeColor ? null : theme.id) }}
                        className="size-3 shrink-0 cursor-pointer rounded-full border border-solid border-[var(--tb-border-strong)] transition-transform hover:scale-110"
                        style={{ backgroundColor: color }} />
                      <button type="button" onClick={() => openDrawer({ kind: 'plan', id: theme.id })}
                        className="min-w-0 flex-1 cursor-pointer truncate border-0 bg-transparent p-0 text-left font-[family-name:var(--tb-display)] text-[13.5px] font-semibold text-[var(--tb-text)] hover:text-[var(--tb-warm)]">
                        {theme.title}
                      </button>
                      <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-subtle)]">{themeItems.length}</span>
                      <button type="button" title={'在「' + theme.title + '」下新建子主题'}
                        onClick={() => open({ type: 'plan', parent: theme.id, date: 'subtheme' })}
                        className="shrink-0 cursor-pointer rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] opacity-0 transition-opacity group-hover/theme:opacity-100 hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
                        +子主题
                      </button>
                      <button type="button" title={'在「' + theme.title + '」下添加规划'}
                        onClick={() => open({ type: 'plan', parent: theme.id })}
                        className="shrink-0 cursor-pointer rounded-[6px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] opacity-0 transition-opacity group-hover/theme:opacity-100 hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
                        +规划
                      </button>
                    </div>

                    {pickingThemeColor && <ColorSwatchPopover current={theme.color}
                      onPick={c => { updatePlan(theme.id, { color: c }); setColorPickerId(null) }} />}

                    {/* Direct Plan Cards under Theme */}
                    {directItems.length > 0 && <div className="grid gap-2">
                      {directItems.map(item => <TreeNode key={item.id} item={item} inheritedColor={theme.color}
                        pending={pending} onToggle={toggle} openDrawer={openDrawer} onUpdate={updatePlan}
                        onDragStart={(k, id) => setDragState({ kind: k, id })}
                        onDropBefore={targetId => {
                          if (dragState?.kind === 'item') {
                            const dragged = byId.get(dragState.id)
                            if (dragged && dragged.stage === period.id && dragged.parentId === item.parentId) {
                              reorderIds(directItems.map(d => d.id), dragState.id, targetId)
                            } else if (dragged) {
                              updatePlan(dragState.id, { stage: period.id, parentId: item.parentId })
                            }
                            setDragState(null)
                            setDragOverPeriod(null)
                          }
                        }}
                        colorPickerId={colorPickerId} setColorPickerId={setColorPickerId} />)}
                    </div>}

                    {/* Clean Sub-theme Groups: Hollow Circle Dot + Subtle Divider Line (No nested heavy box!) */}
                    {orderedSubs.map(sub => {
                      const subLeaves = sortManual(bySubTheme.get(sub.id) ?? [])
                      const subColorKey = sub.color && planColorVar[sub.color] ? sub.color : theme.color
                      const subColor = planColorVar[subColorKey] ?? color
                      const pickingSubColor = colorPickerId === sub.id
                      return <div key={sub.id} data-subtheme-group={sub.id} draggable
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
                        className="mt-1 grid gap-2">
                        <div className="group/sub flex items-center gap-2 px-0.5">
                          <button type="button" aria-label={'切换子主题颜色 ' + sub.title} title="点击修改子主题颜色"
                            onClick={e => { e.stopPropagation(); setColorPickerId(pickingSubColor ? null : sub.id) }}
                            className="size-[8px] shrink-0 cursor-pointer rounded-full border-[1.8px] border-solid bg-transparent p-0 transition-transform hover:scale-125"
                            style={{ borderColor: subColor }} />
                          <button type="button" onClick={() => openDrawer({ kind: 'plan', id: sub.id })}
                            className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[12px] font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
                            {sub.title}
                          </button>
                          <span aria-hidden="true" className="h-px flex-1 bg-[var(--tb-border)]" />
                          <button type="button" title={'在子主题「' + sub.title + '」下新增规划'}
                            onClick={() => open({ type: 'plan', parent: sub.id })}
                            className="cursor-pointer rounded-[5px] border-0 bg-transparent px-1 py-0 font-[inherit] text-[11px] text-[var(--tb-subtle)] opacity-0 transition-opacity group-hover/sub:opacity-100 hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)]">
                            +
                          </button>
                        </div>
                        {pickingSubColor && <ColorSwatchPopover current={subColorKey}
                          onPick={c => { updatePlan(sub.id, { color: c }); setColorPickerId(null) }} />}
                        <div className="grid gap-1.5 pl-3">
                          {subLeaves.map(item => <TreeNode key={item.id} item={item} inheritedColor={subColorKey}
                            pending={pending} onToggle={toggle} openDrawer={openDrawer} onUpdate={updatePlan}
                            onDragStart={(k, id) => setDragState({ kind: k, id })}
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
                            colorPickerId={colorPickerId} setColorPickerId={setColorPickerId} />)}
                        </div>
                      </div>
                    })}
                  </div>
                })}
              </div>}
          </div>
        })}
      </div>

      {/* Bottom: Unmounted Draft Pool (collapsible or calm) */}
      <div data-plan-draft-pool
        onDragOver={e => { if (dragState?.kind === 'item') { e.preventDefault(); setDragOverPeriod('pool') } }}
        onDragLeave={() => { if (dragOverPeriod === 'pool') setDragOverPeriod(null) }}
        onDrop={e => {
          e.preventDefault()
          if (dragState?.kind === 'item') updatePlan(dragState.id, { stage: null }, '已移回草稿池')
          setDragState(null)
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
          <span className="text-[11.5px] text-[var(--tb-subtle)]">上下拖拽大主题或卡片调整顺序 · 拖到上方时期即可挂上树</span>
        </div>

        {mountingItem && <div className="flex flex-wrap items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/45 px-3 py-2 text-[12.5px]">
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

        {unmounted.length === 0 ? <p className={muted + ' m-0 text-[12.5px]'}>草稿池为空。</p>
          : <div className="flex flex-wrap gap-2">
            {unmounted.map(item => {
              const root = rootThemeOf(item)
              const sub = subThemeOf(item)
              const color = planColorVar[item.color || root?.color || 'pine'] ?? 'var(--tb-warm)'
              return <div key={item.id} data-plan-id={item.id} draggable onDragStart={() => setDragState({ kind: 'item', id: item.id })}
                className="inline-flex max-w-full cursor-grab items-center gap-2 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2.5 py-1.5 text-[13px] transition-colors hover:border-[var(--tb-border-strong)] hover:bg-[var(--tb-surface)]">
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
                <button type="button" onClick={() => { setMountingId(item.id); setMountPeriod('now') }}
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
          {quickTitle.trim() && <Button type="submit" tone="primary" disabled={adding} className="!min-h-[26px] !px-2.5 !py-0 !text-[12px]">收入草稿池</Button>}
        </form>
      </div>
    </section>}
  </div>
}

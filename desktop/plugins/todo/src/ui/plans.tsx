import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Button, Checkbox, Dialog, Input, Strike } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan, Snapshot } from '../model'
import { personalPlans, type PlanGroup } from '../contracts/visibility'
import type { PlanMove } from '../contracts/planMoves'
import { settle, sortByOrder } from './dnd'
import { Icon } from './icons'
import { PlanDrag } from './PlanDrag'
import { branchKey, columnFor, futureRootGroup, indexColumn, otherStage, periodLabel, type Columns, type PlanColumn } from './planColumns'
import type { StageId } from './planTree'
import { PointBadge } from './shared'
import type { OpenDrawer, ViewProps } from './shared'

type InlineTarget = { mode: 'plan' | 'subtheme' | 'theme'; stage: StageId; parentId: string | null; group: PlanGroup }
type StageFocus = Snapshot['docs']['todos']['stageFocus']
const smallAction = 'cursor-pointer rounded-[5px] border-0 bg-transparent px-1.5 py-0.5 font-[inherit] text-[11.5px] text-[var(--tb-muted)] hover:text-[var(--tb-warm)]'
const tools = 'pointer-events-none absolute right-0 z-10 inline-flex items-center rounded-[6px] bg-[var(--tb-bg)] opacity-0 transition-opacity duration-150 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100'
const tool = 'grid size-[22px] shrink-0 cursor-pointer place-items-center rounded-[5px] border-0 bg-transparent p-0 text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-warm)]'
const titleStyle = 'min-w-0 cursor-pointer rounded-[4px] border-0 bg-transparent p-0 text-left font-[inherit] text-[var(--tb-text)]/90 transition-colors duration-150 group-hover/row:text-[var(--tb-text)] aria-[current=true]:bg-[var(--tb-warm-surface)] aria-[current=true]:text-[var(--tb-warm)]'

const PLAN_COLORS = ['terracotta', 'amber', 'indigo', 'pine', 'rose', 'slate'] as const

const planColorVar: Record<string, string> = {
  pine: 'var(--tb-plan-pine)',
  terracotta: 'var(--tb-plan-terracotta)',
  amber: 'var(--tb-plan-amber)',
  slate: 'var(--tb-plan-slate)',
  indigo: 'var(--tb-plan-indigo)',
  rose: 'var(--tb-plan-rose)',
}

function ColorSwatchPopover({ current, onPick }: { current: string; onPick: (next: string) => void }) {
  return <div
    data-plan-tools className="inline-flex items-center gap-1.5 rounded-full border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface-elevated)] px-2 py-1 shadow-[var(--tb-shadow-sm)]"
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
  const submitted = useRef(false)
  const submit = () => {
    if (submitted.current) return
    submitted.current = true
    const clean = value.trim()
    if (clean) onCommit(clean)
    else onCancel()
  }
  return <div className="@container/quick my-1 flex min-w-0 items-center gap-2 rounded-[7px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface-2)] px-2.5 py-1.5">
    {badge && <span className="hidden shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-[1px] text-[10px] font-semibold text-[var(--tb-warm)] @min-[165px]/quick:block">{badge}</span>}
    <input autoFocus value={value} placeholder={placeholder}
      onChange={e => setValue(e.currentTarget.value)}
      onBlur={submit}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Enter') { e.preventDefault(); submit() }
        else if (e.key === 'Escape') { e.preventDefault(); submitted.current = true; onCancel() }
      }}
      className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[inherit] text-[12.5px] text-[var(--tb-text)] placeholder:text-[var(--tb-subtle)] outline-none" />
    <span className="hidden shrink-0 text-[10.5px] text-[var(--tb-subtle)] @min-[210px]/quick:block">Enter</span>
  </div>
}

export function Plans({ state, call, open, toast, openDrawer, hideFocus, selected, onSelect }: ViewProps & {
  hideFocus?: boolean; selected: string; onSelect: (id: string) => void; openDrawer: OpenDrawer
}) {
  const board = useRef<HTMLDivElement>(null)
  const [selectedStage, setSelectedStage] = useState<StageId>()
  const [pending, setPending] = useState<string[]>([])
  const [quickDraft, setQuickDraft] = useState('')
  const [addingDraft, setAddingDraft] = useState(false)
  const [colorPickerId, setColorPickerId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({})
  const [editingFocus, setEditingFocus] = useState(false)
  const [focusDraft, setFocusDraft] = useState('')
  const [editingFuture, setEditingFuture] = useState(false)
  const [futureDraft, setFutureDraft] = useState('')
  const [inlineAdd, setInlineAdd] = useState<InlineTarget | null>(null)
  const [showDraftPool, setShowDraftPool] = useState(false)
  const [manageThemesOpen, setManageThemesOpen] = useState(false)
  const [managerThemeName, setManagerThemeName] = useState('')
  const [managerStage, setManagerStage] = useState<StageId>('now')
  const defaultGroup = state.settings.lifeOnly ? 'personal' : 'company'
  const [managerGroup, setManagerGroup] = useState<PlanGroup>(defaultGroup)
  const plans = state.docs.todos.plans
  const groups = useMemo<PlanGroup[]>(() => state.settings.tasksFolded ? ['company'] :
    state.settings.lifeOnly ? ['personal'] : ['company', 'personal'], [state.settings.tasksFolded, state.settings.lifeOnly])
  const columns = useMemo<Columns>(() => ({
    now: groups.map(group => indexColumn(plans, 'now', group)),
    later: indexColumn(plans, 'later'),
  }), [plans, groups])
  const byId = useMemo(() => new Map(plans.map(p => [p.id, p])), [plans])
  const personal = useMemo(() => personalPlans(plans), [plans])
  const groupOf = (row: Plan): PlanGroup => personal.has(row.id) ? 'personal' : 'company'
  const nowPlans = columns.now.flatMap(c => c.tasks)
  const laterPlans = columns.later.tasks
  const unmounted = useMemo(() => {
    const mounted = new Set([...columns.now, columns.later].flatMap(c => c.rows.map(p => p.id)))
    return sortByOrder(plans.filter(p => live(p) && p.status !== 'archived' && !p.stage && p.weight && !mounted.has(p.id)
      && groups.includes(personal.has(p.id) ? 'personal' : 'company')))
  }, [columns, plans, groups, personal])

  const toggle = (id: string, done: boolean) => {
    setPending(ids => [...ids, id])
    void call('togglePlan', { id, done }).catch(() => {}).finally(() => setPending(ids => ids.filter(item => item !== id)))
  }

  const updatePlan = (id: string, patch: Record<string, unknown>, message?: string) => {
    void call('savePlan', { id, ...patch }).then(() => { if (message) toast?.(message) }, () => {})
  }

  const sendToToday = (id: string) => {
    void call('sendPlan', { id }).then(res => {
      const r = res as { reused?: boolean; alreadyExists?: boolean; reminderSummary?: string } | undefined
      toast?.((r?.alreadyExists || r?.reused) ? '今日待办中已有此项' : `已发到今日待办${r?.reminderSummary ? `（${r.reminderSummary}）` : ''}`)
    }, () => {})
  }

  const saveFocus = (nextText: string) => {
    const sf: StageFocus = state.docs.todos.stageFocus
    setEditingFocus(false)
    if (nextText.trim() !== sf.text.trim()) {
      void call('saveFocus', { text: nextText.trim() }).catch(() => {})
    }
  }

  const saveFuture = (nextText: string) => {
    const trimmed = nextText.trim()
    const previous = state.docs.todos.stageFocus.guardrails
    const guardrails = previous.filter(line => !line.startsWith('later:') && !line.startsWith('next:'))
    if (trimmed) guardrails.push('later:' + trimmed)
    setEditingFuture(false)
    if (trimmed !== futureRaw) {
      void call('saveFocus', { text: state.docs.todos.stageFocus.text, guardrails }).catch(() => {})
    }
  }


  function expand(stage: StageId, group: PlanGroup, id: string) {
    const path = columnFor(columns, stage, group)?.path(id) ?? []
    setCollapsed(prev => {
      const next = { ...prev }
      for (const key of path) next[branchKey(stage, group, key)] = false
      return next
    })
  }

  function select(id: string, stage: StageId) {
    onSelect(id)
    setSelectedStage(stage)
  }

  function jump(id: string, stage: StageId, group: PlanGroup) {
    expand(stage, group, id)
    select(id, stage)
    requestAnimationFrame(() => {
      const node = board.current?.querySelector<HTMLElement>(
        '[data-plan-id="' + CSS.escape(id) + '"][data-plan-stage=' + stage + '] [data-plan-title]')
      node?.focus({ preventScroll: true })
      node?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    })
  }

  function move(intent: PlanMove) {
    void call('movePlan', intent).then(result => {
      if (!result || !board.current) return
      if (intent.parentId) expand(intent.to, intent.group, intent.parentId)
      select(intent.id, intent.to)
      requestAnimationFrame(() => settle(board.current?.querySelector<HTMLElement>(
        '[data-plan-id="' + CSS.escape(intent.id) + '"][data-plan-stage=' + intent.to + ']')))
    }, () => {})
  }

  async function pinTheme(theme: Plan, column: PlanColumn) {
    const roots = column.children.get(null) ?? []
    try {
      // The legacy pinned flag also affects Current. Future uses its own order only.
      if (column.stage === 'now') {
        for (const row of roots) {
          if (!row.stage && row.pinned && row.id !== theme.id) await call('savePlan', { id: row.id, pinned: false })
        }
        await call('savePlan', { id: theme.id, pinned: true })
      }
      if (roots[0]?.id !== theme.id) {
        move({ id: theme.id, from: column.stage, to: column.stage, group: groupOf(theme), parentId: null, beforeId: roots[0]?.id })
      } else toast?.('已置顶主题')
    } catch { /* RPC wrapper shows error */ }
  }

  async function removeTheme(theme: Plan) {
    if (typeof window !== 'undefined' && !window.confirm(`确定删除主题「${theme.title}」吗？下级内容将上移一级。`)) return
    try {
      await call('deletePlan', { id: theme.id, preserveChildren: true })
      toast?.('已删除主题，下级内容已上移一级')
    } catch { /* RPC wrapper shows error */ }
  }

  async function commitInlineAdd(target: InlineTarget, title: string) {
    setInlineAdd(null)
    const { mode, group, parentId, stage } = target
    const parent = parentId ? byId.get(parentId) : undefined
    const common = { title, parentId, planGroup: group, rewardPoints: 0 }
    try {
      await call('savePlan', mode === 'plan' ? { ...common, stage, weight: 'secondary' } : {
        ...common, stage: null, themeStage: stage, color: parent?.color || 'pine',
      })
      if (parentId) expand(stage, group, parentId)
      toast?.('已加入「' + periodLabel[stage] + '」')
    } catch { /* RPC wrapper shows error */ }
  }

  function inline(column: PlanColumn, parentId: string | null) {
    if (!inlineAdd || inlineAdd.parentId !== parentId || inlineAdd.stage !== column.stage) return null
    if (column.group && inlineAdd.group !== column.group) return null
    const label = inlineAdd.mode === 'theme' ? '主题' : inlineAdd.mode === 'subtheme' ? '子主题' : '规划'
    return <InlineQuickAdd key={inlineAdd.mode} placeholder={parentId
      ? '在「' + byId.get(parentId)?.title + '」下新增' + label + '…'
      : '输入新' + label + '，回车创建…'} badge={periodLabel[column.stage] + ' · ' + label}
      onCommit={title => void commitInlineAdd(inlineAdd, title)} onCancel={() => setInlineAdd(null)} />
  }

  async function addQuickDraft() {
    const title = quickDraft.trim()
    if (!title || addingDraft) return
    setAddingDraft(true)
    try {
      await call('savePlan', { title, note: '', parentId: null, planGroup: defaultGroup, stage: null, weight: 'secondary', rewardPoints: 0 })
      setQuickDraft('')
      toast?.('已收入草稿池')
    } catch { /* RPC wrapper shows error */ }
    finally { setAddingDraft(false) }
  }

  const toggleCollapse = (key: string) => setCollapsed(prev => ({ ...prev, [key]: !prev[key] }))
  const toggleNote = (id: string) => setExpandedNotes(prev => ({ ...prev, [id]: !prev[id] }))

  const focusRaw = state.docs.todos.stageFocus.text.trim()
  const futureRaw = state.docs.todos.stageFocus.guardrails
    .find(line => line.startsWith('later:'))?.slice('later:'.length).trim() ||
    state.docs.todos.stageFocus.guardrails.find(line => line.startsWith('next:'))?.slice('next:'.length).trim() || ''

  function renderRow(item: Plan, column: PlanColumn, depth: number, inheritedColor?: string): ReactNode {
    const { stage } = column
    const group = groupOf(item)
    const id = item.id
    const rail = stage === 'later'
    const other = otherStage(stage)
    const key = branchKey(stage, group, id)
    const closed = Boolean(collapsed[key])
    const active = selected === id && (!selectedStage || selectedStage === stage)
    const color = item.color || inheritedColor || 'terracotta'
    const attrs = { 'data-plan-id': id, 'data-plan-stage': stage, 'data-plan-group': group }
    const edit = () => {
      select(id, stage)
      openDrawer({ kind: 'plan', id, stage })
    }
    const branchClass = depth ? 'tb-branch-item before:!top-[calc(var(--tb-joint)-6px)]' : 'min-w-0'
    if (item.stage) {
      const done = planDone(item)
      const picking = colorPickerId === id
      const count = item.milestones.length
      const dot = planColorVar[color] ?? 'var(--tb-warm)'
      return <div key={id} className={branchClass}>
        <div {...attrs} className={'group/row relative flex min-w-0 cursor-grab touch-none select-none items-start gap-2 py-[5px] active:cursor-grabbing ' +
          (done ? 'opacity-75' : '')}>
          <span className="mt-[1px] flex shrink-0">
            <Checkbox tone={done ? 'success' : 'default'} aria-label={(done ? '重开 ' : '完成 ') + item.title}
              checked={done} disabled={pending.includes(id)} onChange={e => toggle(id, e.currentTarget.checked)} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start gap-1.5">
              <button type="button" data-plan-title title={item.title} aria-current={active} onClick={edit}
                className={titleStyle + ' leading-[1.42] [overflow-wrap:anywhere] ' + (rail ? 'text-[12.5px] ' : 'text-[13.5px] ') +
                  (done ? '!text-[var(--tb-muted)]' : 'font-medium')}>
                <Strike done={done}>{item.title}</Strike>
              </button>
              {count > 0 && <span className="shrink-0 text-[11px] tabular-nums text-[var(--tb-subtle)]">{item.milestones.filter(m => m.done).length}/{count}</span>}
              {!!state.docs.rewards.pointsRules?.autoSince && <PointBadge points={item.rewardPoints} />}
              {item.color && item.color !== inheritedColor && item.color !== 'pine' &&
                <span aria-hidden className="mt-1.5 size-[6px] shrink-0 rounded-full" style={{ backgroundColor: dot }} />}
            </div>
            {item.note && <p onClick={() => toggleNote(id)}
              className={'m-0 mt-0.5 cursor-pointer text-[12px] leading-[1.45] text-[var(--tb-muted)] [overflow-wrap:anywhere] ' +
                (expandedNotes[id] ? '' : 'line-clamp-1')}>{item.note}</p>}
            {picking && <div className="mt-1.5">
              <ColorSwatchPopover current={color} onPick={c => { updatePlan(id, { color: c }); setColorPickerId(null) }} />
            </div>}
          </div>
          <div data-plan-tools className={tools + ' top-[3px] ' + (picking ? '!pointer-events-auto !opacity-100' : '')}>
            <button type="button" className={tool} title="标记颜色" aria-label="标记颜色" onClick={() => setColorPickerId(picking ? null : id)}>
              <span className="size-[7px] rounded-full" style={{ backgroundColor: dot }} />
            </button>
            {!rail && <button type="button" className={smallAction} onClick={() => sendToToday(id)}>发今日</button>}
            <button type="button" className={smallAction} onClick={() => move({ id, from: stage, to: other, group, keepPath: true })}>
              {rail ? '← 当前' : '未来'}
            </button>
          </div>
        </div>
      </div>
    }

    const shared = columnFor(columns, other, group)?.byId.has(id)
    const add = (mode: 'plan' | 'subtheme') => {
      expand(stage, group, id)
      setInlineAdd({ mode, stage, group, parentId: id })
    }
    const children = column.children.get(id) ?? []
    const creating = !manageThemesOpen && inline(column, id)
    const pinned = depth === 0 && (rail || item.pinned) && column.children.get(null)?.[0]?.id === id
    return <div key={id} {...(depth ? { 'data-subtheme-group': id } : { 'data-theme-group': id })}
      data-branch-depth={depth} className={'tb-branch-group ' + branchClass}>
      <div {...attrs}
        className={'group/row tb-branch-heading @container/heading relative flex min-w-0 cursor-grab touch-none select-none items-center gap-1 px-0.5 active:cursor-grabbing ' +
          (rail ? 'min-h-[27px]' : 'min-h-[30px]')}>
        <button type="button" aria-expanded={!closed} aria-label={(closed ? '展开' : '收起') + (depth ? '子主题' : '主题')}
          onClick={() => toggleCollapse(key)}
          className="grid size-5 shrink-0 cursor-pointer place-items-center border-0 bg-transparent p-0 text-[var(--tb-muted)] transition-colors duration-150 group-hover/row:text-[var(--tb-text)]">
          <Icon name="chevron" className={'size-3.5 transition-transform duration-150 ' + (closed ? '' : 'rotate-90')} />
        </button>
        <button type="button" title={item.title} data-plan-title aria-current={active} onClick={edit}
          className={titleStyle + ' truncate leading-[1.5] group-data-[plan-drop]/row:!bg-[var(--tb-warm-surface)] group-data-[plan-drop]/row:!text-[var(--tb-warm)] ' +
            (depth ? 'text-[12.5px] font-medium' : 'text-[13px] font-semibold')}>
          {item.title}
        </button>
        {!depth && !rail && <Icon name="pin" filled={pinned} className={pinned ? 'size-3 text-[var(--tb-warm)]' : 'absolute invisible size-3'} />}
        <span className="shrink-0 px-0.5 text-[11px] tabular-nums text-[var(--tb-muted)]">{column.counts.get(id) ?? 0}</span>
        <div data-plan-tools className={tools}>
          {shared && <button type="button" data-plan-jump={other} title={'定位到' + periodLabel[other] + '的同一主题'}
            aria-label={'定位到' + periodLabel[other] + '的同一主题'} className={tool} onClick={() => jump(id, other, group)}>
            <Icon name="arrowUpRight" className={'size-3.5 ' + (rail ? '-scale-x-100' : '')} />
          </button>}
          {!depth && !pinned && <button type="button" className={tool + ' @max-[210px]/heading:hidden'} title="置顶" aria-label="置顶" onClick={() => void pinTheme(item, column)}>
            <Icon name="pin" className="size-3.5" />
          </button>}
          <button type="button" data-plan-add="plan" className={tool} title={'在「' + item.title + '」下新增规划'} aria-label="新增规划" onClick={() => add('plan')}>
            <Icon name="plus" className="size-4" />
          </button>
          <button type="button" data-plan-add="subtheme" className={tool} title={'在「' + item.title + '」下新建子主题'} aria-label="新建子主题" onClick={() => add('subtheme')}>
            <Icon name="folder" className="size-3.5" />
          </button>
          <button type="button" className={tool + ' @max-[185px]/heading:hidden hover:!text-[var(--tb-danger)]'} title="删除主题" aria-label="删除主题" onClick={() => void removeTheme(item)}>
            <Icon name="trash" className="size-3.5" />
          </button>
        </div>
      </div>
      {!closed && (children.length > 0 || creating) && <div className="tb-branch-children" data-plan-children
        style={{ paddingInlineStart: 'clamp(0px, 100% - 125px, var(--tb-indent))' }}>
        {creating && <div className="tb-branch-item">{creating}</div>}
        {children.map(child => renderRow(child, column, depth + 1, color))}
      </div>}
    </div>
  }

  function renderColumn(column: PlanColumn) {
    const { stage, group } = column
    const roots = column.children.get(null) ?? []
    const creating = !manageThemesOpen && inline(column, null)
    const add = (mode: 'plan' | 'theme') => setInlineAdd({ mode, stage, group: group ?? futureRootGroup(state.settings), parentId: null })
    return <div key={group ?? stage} data-plan-group={group} className="min-w-0">
      <div className={'flex min-w-0 items-center gap-2 ' + (group ? '' : 'mb-2')}>
        {!group && header(stage, column.tasks.length)}
        <div data-plan-root="start" className="flex min-h-6 min-w-0 flex-1 items-center justify-end gap-1.5">
          {group && <>
            <span className="text-[12.5px] font-semibold text-[var(--tb-muted)]">{group === 'personal' ? '个人' : '公司'}</span>
            <span aria-hidden className="h-px flex-1 bg-[var(--tb-border)]" />
          </>}
          <button type="button" data-plan-add="theme" className={smallAction} onClick={() => add('theme')}>+ 主题</button>
          <button type="button" data-plan-add="plan" className={smallAction} onClick={() => add('plan')}>+ 记一条</button>
        </div>
      </div>
      {creating}
      {roots.map(item => renderRow(item, column, 0))}
      <div data-plan-root="end" className={'flex min-h-4 items-center text-[11px] text-[var(--tb-muted)] ' +
        (!group ? 'group-data-[plan-dragging]/board:opacity-100' :
          group === 'company' ? 'group-data-[plan-dragging=company]/board:opacity-100' : 'group-data-[plan-dragging=personal]/board:opacity-100') +
        (roots.length || creating ? ' opacity-0' : '')}>
        {roots.length || creating ? '移到顶层' : '空 · 可拖入顶层'}
      </div>
    </div>
  }

  const header = (stage: StageId, count: number) => <h2 data-plan-header={stage}
    className="m-0 flex min-h-6 items-center gap-2 text-[14px] font-semibold text-[var(--tb-text)]">
    <span aria-hidden className={'size-[7px] rounded-full ' + (stage === 'now' ? 'bg-[var(--tb-warm)]' : 'border border-solid border-[var(--tb-subtle)]')} />
    <span className="rounded px-0.5 transition-colors duration-150 in-data-[plan-drop]:bg-[var(--tb-warm-surface)]">{periodLabel[stage]}</span>
    <span className="text-[11px] font-normal tabular-nums text-[var(--tb-subtle)]">{count}</span>
  </h2>

  const manager = columnFor(columns, managerStage, managerGroup) ?? columns.now[0]!
  function manage(parentId: string | null, depth: number): ReactNode {
    const themes = manager.children.get(parentId)?.filter(p => !p.stage) ?? []
    return themes.map(theme => {
      const { id } = theme
      const { stage } = manager
      const group = groupOf(theme)
      return <div key={id} className="min-w-0">
        <div className="flex min-h-8 min-w-0 items-center gap-1 border-0 border-b border-solid border-[var(--tb-border)]"
          style={{ paddingInlineStart: 'min(' + depth * 14 + 'px,25%)' }}>
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: planColorVar[theme.color] }} />
          <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--tb-text)]" title={theme.title}>{theme.title}</span>
          <span className="shrink-0 text-[11px] text-[var(--tb-muted)]">{manager.counts.get(id) ?? 0} 项</span>
          {!depth && <button type="button" className={smallAction} onClick={() => void pinTheme(theme, manager)}>
            {(stage === 'later' || theme.pinned) && manager.children.get(null)?.[0]?.id === id ? '已置顶' : '置顶'}
          </button>}
          <button type="button" className={smallAction} onClick={() => setInlineAdd({ mode: 'subtheme', stage, group, parentId: id })}>+子主题</button>
          <button type="button" className={smallAction} onClick={() => {
            setManageThemesOpen(false)
            openDrawer({ kind: 'plan', stage, id })
          }}>编辑</button>
          <button type="button" className={smallAction + ' !text-[var(--tb-danger)]'} onClick={() => void removeTheme(theme)}>删除</button>
        </div>
        {manageThemesOpen && inline(manager, id)}
        {manage(id, depth + 1)}
      </div>
    })
  }
  const undoneNow = nowPlans.filter(p => !planDone(p)).length
  const undoneLater = laterPlans.filter(p => !planDone(p)).length

  function focusCard(kind: 'now' | 'future') {
    const isFuture = kind === 'future'
    const editing = isFuture ? editingFuture : editingFocus
    const value = isFuture ? futureRaw : focusRaw
    const draft = isFuture ? futureDraft : focusDraft
    const setDraft = isFuture ? setFutureDraft : setFocusDraft
    const save = isFuture ? saveFuture : saveFocus
    return <div data-period-focus={kind} className={'grid min-w-0 gap-1 rounded-[9px] border border-solid px-3.5 py-2.5 ' +
      (isFuture ? 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]' : 'border-[var(--tb-warm-border)] bg-[var(--tb-surface)]')}>
      <div className="flex min-w-0 items-center gap-2">
        <span className={'text-[11.5px] font-semibold ' + (isFuture ? 'text-[var(--tb-muted)]' : 'text-[var(--tb-warm)]')}>
          {isFuture ? '思考未来' : '当前主线'}
        </span>
        {!isFuture && undoneNow > 5 && <span data-now-overload-hint className="text-[11px] text-[var(--tb-muted)]">建议聚焦 3–5 项</span>}
        {!isFuture && nowPlans.length > 0 && <span className="ml-auto text-[11px] tabular-nums text-[var(--tb-muted)]">
          已完成 {nowPlans.length - undoneNow}/{nowPlans.length}
        </span>}
      </div>
      {editing ? <form data-focus-form={kind} onSubmit={event => { event.preventDefault(); save(draft) }}>
        <textarea data-focus-editor={kind} autoFocus value={draft}
          aria-label={isFuture ? '编辑对未来的判断' : '编辑当前主线'}
          rows={isFuture ? 3 : 2} placeholder={isFuture ? '写下你对未来的判断…' : '写下现在最重要的一件事，回车保存'}
          onChange={e => setDraft(e.currentTarget.value)}
          onBlur={() => save(draft)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(draft) }
            else if (e.key === 'Escape') { e.preventDefault(); isFuture ? setEditingFuture(false) : setEditingFocus(false) }
          }}
          className="w-full resize-y border-0 border-b border-solid border-[var(--tb-warm)] bg-transparent p-0 font-[inherit] text-[14px] leading-[1.45] text-[var(--tb-text)] outline-none" />
      </form>
        : <button type="button" onClick={() => { setDraft(value); isFuture ? setEditingFuture(true) : setEditingFocus(true) }}
          className="group/focus flex min-w-0 cursor-text items-start gap-2 border-0 bg-transparent p-0 text-left font-[inherit] text-[14.5px] font-semibold leading-[1.45] text-[var(--tb-text)]">
          <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">
            {value || <span className="font-normal text-[var(--tb-muted)]">{isFuture ? '写下你对未来的判断…' : '写下现在最重要的一件事…'}</span>}
          </span>
          <span className="text-[11.5px] font-normal text-[var(--tb-muted)] group-hover/focus:text-[var(--tb-warm)]">编辑</span>
        </button>}
    </div>
  }

  return <div data-plans-view ref={board} className="group/board relative grid min-w-0 gap-3.5 pb-4 data-[plan-dragging]:[&_[data-plan-tools]]:invisible"
    style={{ '--tb-tree-line-hi': 'var(--tb-tree-line)' } as CSSProperties}>
    <PlanDrag board={board} plans={plans} columns={columns} expand={expand} move={move}
      draft={(id, stage, parentId) => updatePlan(id, { stage, weight: 'secondary', ...(parentId === undefined ? {} : { parentId }) },
        stage ? '已移入「' + periodLabel[stage] + '」' : '已移回草稿池')} />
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
          onClick={() => { setInlineAdd(null); setManageThemesOpen(true) }}>
          管理主题
        </Button>
        <Button tone="quiet" className="!min-h-[26px] !rounded-[6px] !px-2.5 !py-0 !text-[12px] text-[var(--tb-muted)]"
          onClick={() => setInlineAdd({ mode: 'theme', stage: 'now', group: defaultGroup, parentId: null })}>
          <Icon name="plus" className="size-3" />主题
        </Button>
        <Button tone="primary" className="!min-h-[26px] !rounded-[6px] !px-2.5 !py-0 !text-[12px]"
          onClick={() => open({ type: 'plan', date: 'now' })}>
          <Icon name="plus" className="size-3" />规划
        </Button>
      </div>
    </header>

    <div data-evolution-tree className="grid min-w-0 gap-5">
      <section data-plan-period="now" className="grid min-h-[180px] min-w-0 content-start gap-2 pb-3">
        {header('now', nowPlans.length)}
        {!hideFocus && !state.settings.tasksFolded && <div className="grid min-w-0 gap-2 @min-[560px]/workspace:grid-cols-2">
          {focusCard('now')}
          {focusCard('future')}
        </div>}
        <div className={'grid min-w-0 gap-4 ' + (columns.now.length > 1 ? '@min-[540px]/workspace:grid-cols-2' : '')}>
          {columns.now.map(renderColumn)}
        </div>
      </section>
      <section data-plan-period="later"
        className="tb-branch-rail grid min-h-[180px] min-w-0 content-start gap-2 border-0 border-t border-solid border-[var(--tb-border)] pt-4 pb-3">
        {renderColumn(columns.later)}
      </section>
    </div>

    <footer data-plan-draft-pool className="grid min-w-0 gap-2 border-0 border-t border-solid border-[var(--tb-border)] pt-2.5">
      <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--tb-subtle)]">
        <button type="button" onClick={() => setShowDraftPool(v => !v)}
          className="inline-flex cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-[inherit] text-[11.5px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]">
          <span>草稿池 · {unmounted.length}</span>
          <Icon name="chevron" className={showDraftPool || unmounted.length > 0 ? 'size-3 rotate-90' : 'size-3'} />
        </button>
      </div>

      {(showDraftPool || unmounted.length > 0) && <div className="grid min-w-0 gap-2">
        {unmounted.length > 0 && <div className="flex flex-wrap gap-1.5">
          {unmounted.map(item => <div key={item.id} data-plan-id={item.id} data-plan-stage="draft" data-plan-group={groupOf(item)}
            className="inline-flex max-w-full cursor-grab touch-none select-none items-center gap-1.5 rounded-full bg-[var(--tb-surface-subtle)] px-2.5 py-0.5 text-[12px] hover:bg-[var(--tb-nav-active)]">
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

    <Dialog open={manageThemesOpen} size="sm" title="管理主题"
      onClose={() => { setManageThemesOpen(false); setManagerThemeName(''); setInlineAdd(null) }}>
      <div className="grid min-w-0 gap-3" style={{ '--tb-tree-line-hi': 'var(--tb-tree-line)' } as CSSProperties}>
        <div className="flex items-center gap-1.5">
          {(['now', 'later'] as const).map(stage => <Button key={stage} tone={stage === managerStage ? 'primary' : 'quiet'}
            onClick={() => setManagerStage(stage)}>{periodLabel[stage]}</Button>)}
          <span className="flex-1" />
          {managerStage === 'now' && groups.map(group => <Button key={group} tone={group === manager.group ? 'primary' : 'quiet'}
            onClick={() => setManagerGroup(group)}>{group === 'personal' ? '个人' : '公司'}</Button>)}
        </div>
        <form onSubmit={e => {
          e.preventDefault()
          const clean = managerThemeName.trim()
          if (!clean) return
          setManagerThemeName('')
          void commitInlineAdd({ mode: 'theme', stage: manager.stage, group: manager.group ?? futureRootGroup(state.settings), parentId: null }, clean)
        }} className="flex items-center gap-2">
          <Input value={managerThemeName} placeholder="输入新主题名称…" aria-label="新建主题名称"
            onChange={e => setManagerThemeName(e.currentTarget.value)} className="min-w-0 flex-1 !py-1.5 !text-[13px]" />
          <Button type="submit" tone="primary" disabled={!managerThemeName.trim()}>新建</Button>
        </form>
        {manager.rows.some(p => !p.stage) ? <div>{manage(null, 0)}</div>
          : <p className="m-0 py-3 text-center text-[12.5px] text-[var(--tb-subtle)]">还没有主题，可在上方新建。</p>}
        <p className="m-0 text-[11.5px] leading-[1.5] text-[var(--tb-subtle)]">删除主题后，两栏中的下级主题和规划都会保留，并上移一级。</p>
      </div>
    </Dialog>
  </div>
}

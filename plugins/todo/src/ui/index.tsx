import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Card } from '@toolbox/ui'
import { isRadarTodo } from '../dates'
import { live, planDone } from '../model'
import type { Plan, Snapshot, Todo } from '../model'
import { CommandPalette } from './commandPalette'
import { Points, Thinking } from './domains'
import { PlanDrawer, TodoDrawer } from './drawer'
import { Edit } from './editors'
import { Icon } from './icons'
import { usePendingFields } from './pendingField'
import type { PlanDrafts, PlanMilestones, TodoDrafts } from './pendingField'
import { Plans } from './plans'
import { Radar } from './radar'
import { copyToClipboard, errorText, localDateTime } from './shared'
import type { Call, DrawerTarget, Editor, Open } from './shared'
import { Tasks } from './tasks'

const domains = [
  { id: 'today', title: '今日', fullTitle: '今日驾驶舱' },
  { id: 'plans', title: '规划', fullTitle: '规划地图' },
  { id: 'radar', title: '雷达', fullTitle: '远期雷达' },
  { id: 'thinking', title: '思考', fullTitle: '思考与复盘' },
  { id: 'points', title: '积分', fullTitle: '积分与习惯' },
] as const
type Domain = typeof domains[number]['id']

const createActions = {
  today: { type: 'todo', label: '新建待办' },
  plans: { type: 'plan', label: '新建规划' },
  radar: { type: 'todo', label: '记入雷达', bucket: 'radar' as const },
  thought: { type: 'thought', label: '新建主题' },
  journal: { type: 'journal', label: '新建复盘' },
  points: { type: 'rule', label: '新建规则' },
} as const

const SIDEBAR_STORAGE_KEY = 'toolbox.todo.sidebarWidth'
const SIDEBAR_DEFAULT = 168
const SIDEBAR_MIN = 148
const SIDEBAR_MAX = 240
const SIDEBAR_COLLAPSED_KEY = 'toolbox.todo.sidebarCollapsed'

function readSidebarCollapsed() {
  try { return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === 'true' }
  catch { return false }
}

function clampSidebarWidth(value: number) {
  return Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(value)))
}

function readSidebarWidth() {
  try {
    const raw = localStorage.getItem(SIDEBAR_STORAGE_KEY)
    if (!raw) return SIDEBAR_DEFAULT
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? clampSidebarWidth(parsed) : SIDEBAR_DEFAULT
  } catch {
    return SIDEBAR_DEFAULT
  }
}

function writeSidebarWidth(width: number) {
  try { localStorage.setItem(SIDEBAR_STORAGE_KEY, String(clampSidebarWidth(width))) }
  catch { /* ignore storage restrictions */ }
}

// The host can remount the same UI module while the service keeps its quick-add counter.
let handledHotkey = 0

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
}

const utilityButton = 'grid size-7 shrink-0 cursor-pointer place-items-center rounded-[7px] border-0 bg-transparent p-0 text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-45'

function SyncButton({ state, running, enabled, warnings, syncStatus, onManualSync, open }: {
  state?: Snapshot; running: boolean; enabled: boolean; warnings: string[]; syncStatus: string
  onManualSync: () => void; open: Open
}) {
  return <button type="button" aria-label="同步" title={warnings.join('\n') || syncStatus} disabled={!state || running}
    onClick={() => { if (!enabled || warnings.length) open({ type: 'settings' }); else onManualSync() }} className={utilityButton}>
    <Icon name={warnings.length && !running ? 'alert' : 'sync'} className={'size-3.5 ' + (running ? 'motion-safe:animate-spin' : '')} />
  </button>
}

function WorkspaceNav({
  state, domain, choose, action, call, onManualSync, onOpenPalette, onCopyAgentPrompt, open, onNewTodo,
  sidebarWidth, collapsed, onToggleCollapsed, dragging, onResizeStart, onResizeReset, onResizeStep,
}: {
  state?: Snapshot
  domain: Domain
  choose: (id: Domain) => void
  action: typeof createActions[keyof typeof createActions]
  call: Call
  onManualSync: () => void
  onOpenPalette: () => void
  onCopyAgentPrompt: () => void
  open: Open
  onNewTodo: () => void
  sidebarWidth: number
  collapsed: boolean
  onToggleCollapsed: () => void
  dragging: boolean
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void
  onResizeReset: () => void
  onResizeStep: (delta: number) => void
}) {
  const docs = state?.docs
  const todayKey = state?.today ?? ''
  const counts = useMemo(() => {
    if (!docs) return undefined
    let activeCount = 0
    let radarCount = 0
    for (const item of docs.todos.todos) {
      if (!live(item) || item.done) continue
      if (isRadarTodo(item, todayKey)) radarCount++
      else activeCount++
    }
    return {
      today: activeCount,
      plans: docs.todos.plans.filter(item => live(item) && !planDone(item)).length,
      radar: radarCount,
      thinking: docs.thoughts.thoughts.filter(live).length + docs.journals.entries.filter(live).length,
      points: docs.rewards.rules.filter(live).length + docs.rewards.rewards.filter(live).length,
    }
  }, [docs, todayKey])

  const warnings = Object.values(state?.sync.warnings ?? {}).map(errorText)
  const running = state?.sync.running ?? false
  const enabled = state?.settings.githubSyncEnabled ?? false
  const lastSync = state?.settings.lastSyncAt
  const syncStatus = running ? '正在同步' : warnings.length ? '同步有警告' : !enabled ? '未启用同步'
    : lastSync != null ? `上次同步 ${localDateTime.format(lastSync)}` : '等待首次同步'

  const vault = state?.vault
  const vaultTitle = !vault ? 'Markdown Vault'
    : !vault.enabled ? 'Markdown Vault 已关闭'
      : vault.warning ? `Vault 警告：${vault.warning}\n目录：${vault.path}`
        : `Markdown Vault 已同步\n目录：${vault.path}`

  const sidebarStyle = { '--todo-sidebar-w': `${collapsed ? 52 : sidebarWidth}px` } as CSSProperties
  const railLabel = collapsed ? ' min-[840px]:sr-only' : ''

  return <aside data-todo-sidebar data-sidebar-collapsed={collapsed} style={sidebarStyle}
    className={'relative flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] px-3 py-2 min-[840px]:w-[var(--todo-sidebar-w)] min-[840px]:flex-nowrap min-[840px]:flex-col min-[840px]:justify-start min-[840px]:gap-2 min-[840px]:border-r min-[840px]:border-b-0 min-[840px]:py-2.5 ' +
      (collapsed ? 'min-[840px]:items-center min-[840px]:px-1' : 'min-[840px]:items-stretch min-[840px]:px-2.5')}>
    <div className={'hidden min-w-0 items-center gap-1 min-[840px]:flex ' + (collapsed ? 'flex-col' : '')}>
      <button type="button" aria-label="打开命令搜索" title="搜索与命令 (Ctrl+K)" data-palette-trigger disabled={!state} onClick={onOpenPalette}
        className={collapsed ? utilityButton + ' ml-0.5' : 'flex min-h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[7px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-1.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:border-[var(--tb-control-border)] hover:text-[var(--tb-text)] disabled:opacity-45'}>
        <Icon name="search" className="size-3.5" /><span className={'truncate' + railLabel}>搜索</span>
        {!collapsed && <kbd className="ml-auto whitespace-nowrap text-[10px] text-[var(--tb-subtle)]">Ctrl K</kbd>}
      </button>
      <button type="button" data-sidebar-toggle aria-label={collapsed ? '展开侧栏' : '折叠侧栏'} aria-expanded={!collapsed}
        onClick={onToggleCollapsed} className={utilityButton} title={collapsed ? '展开侧栏' : '折叠侧栏'}>
        <Icon name="sidebar" className={'size-4 ' + (collapsed ? '-scale-x-100' : '')} />
      </button>
    </div>

    <Button tone="primary" aria-label={action.label} title={action.label} disabled={!state}
      className={'min-w-0 !min-h-[30px] !rounded-[7px] !gap-1.5 !px-2.5 !py-1 !text-[13px] ' + (collapsed ? 'min-[840px]:!w-8 min-[840px]:!px-0' : 'min-[840px]:w-full min-[840px]:!justify-start')}
      onClick={() => action === createActions.today ? onNewTodo() : open({ type: action.type, ...('bucket' in action ? { bucket: action.bucket } : {}) })}>
      <Icon name="plus" /><span className={'truncate' + railLabel}>{action.label}</span>
    </Button>

    <nav aria-label="待办主导航" className="order-last grid w-full min-w-0 grid-cols-5 gap-1 min-[840px]:order-none min-[840px]:grid-cols-1 min-[840px]:gap-0.5">
      {domains.map(({ id, title, fullTitle }) => {
        const active = id === domain
        return <button key={id} data-domain={id} aria-label={title} title={fullTitle} aria-current={active ? 'page' : undefined} type="button"
          className={'flex min-h-8 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-[7px] border-0 px-1 font-[inherit] text-[12px] transition-colors motion-reduce:transition-none min-[840px]:text-[13px] ' +
            (collapsed ? 'min-[840px]:mx-auto min-[840px]:w-8 ' : 'min-[840px]:justify-start min-[840px]:gap-2 min-[840px]:px-2 ') +
            (active ? 'bg-[var(--tb-nav-active)] font-semibold text-[var(--tb-text)]' : 'bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}
          onClick={() => choose(id)}>
          <Icon name={id} className={'max-[460px]:hidden ' + (active ? 'text-[var(--tb-text)]' : 'text-[var(--tb-muted)]')} />
          <span className={'truncate' + railLabel}>{title}</span>
          {counts && !collapsed && <span className="ml-auto hidden text-[12px] text-[var(--tb-subtle)] tabular-nums min-[840px]:inline" aria-hidden="true">{counts[id]}</span>}
        </button>
      })}
    </nav>

    <span role="status" className="sr-only">{syncStatus}</span>

    <div className={'flex min-w-0 flex-wrap items-center gap-0.5 min-[840px]:mt-auto min-[840px]:border-0 min-[840px]:border-t min-[840px]:border-solid min-[840px]:border-[var(--tb-border)] min-[840px]:pt-2 ' +
      (collapsed ? 'min-[840px]:flex-col' : 'min-[840px]:grid min-[840px]:grid-cols-[minmax(0,1fr)_auto] min-[840px]:gap-1')}>
      {vault && <button data-vault-pill type="button" aria-label="打开明文目录" title={vaultTitle} disabled={!vault.enabled} onClick={() => { void call('openVault').catch(() => {}) }}
        className="flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-[7px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-1.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-55 min-[840px]:justify-self-start">
        <span data-vault-dot={vault.warning ? 'warning' : vault.enabled ? 'synced' : 'off'} aria-hidden="true"
          className={'size-1.5 shrink-0 rounded-full ' + (vault.enabled && !vault.warning ? 'bg-[var(--tb-text)]' : 'bg-[var(--tb-subtle)]')} />
        <span className={'truncate' + railLabel}>{vault.warning ? 'Vault 警告' : vault.enabled ? '明文 Vault' : 'Vault 关闭'}</span>
        {collapsed && <Icon name="folder" className="hidden size-3.5 min-[840px]:block" />}
      </button>}
      {vault && <button type="button" aria-label="复制 Agent 整理指令" title="复制 Agent 整理指令" onClick={onCopyAgentPrompt} className={utilityButton}>
        <Icon name="spark" className="size-3.5" />
      </button>}
      <button type="button" aria-label="搜索" title="搜索与命令 (Ctrl+K)" disabled={!state} onClick={onOpenPalette} className={utilityButton + ' min-[840px]:hidden'}>
        <Icon name="search" className="size-3.5" />
      </button>
      <SyncButton {...{ state, running, enabled, warnings, syncStatus, onManualSync, open }} />
      <button type="button" aria-label="待办设置" title="待办设置" disabled={!state} onClick={() => open({ type: 'settings' })} className={utilityButton}>
        <Icon name="settings" className="size-3.5" />
      </button>
    </div>

    {!collapsed &&     <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="调整侧栏宽度"
      aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={sidebarWidth}
      title="拖动调整宽度，双击还原默认" data-sidebar-resizer
      onPointerDown={onResizeStart} onDoubleClick={onResizeReset}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); onResizeStep(-8) }
        else if (event.key === 'ArrowRight') { event.preventDefault(); onResizeStep(8) }
        else if (event.key === 'Home') { event.preventDefault(); onResizeReset() }
      }}
      className={'group/resizer absolute inset-y-0 -right-[2px] z-20 hidden w-[5px] cursor-col-resize select-none min-[840px]:block after:absolute after:inset-y-0 after:left-[2px] after:w-[2px] after:transition-colors ' +
        (dragging ? 'after:bg-[var(--tb-control-border)]' : 'hover:after:bg-[var(--tb-control-border)]')} />}
  </aside>
}

export default function DeskTodo({ invoke, onEvent, toast }: PluginUIProps) {
  const [state, setState] = useState<Snapshot>()
  const [domain, setDomain] = useState<Domain>('today')
  const [thinkingMode, setThinkingMode] = useState('thought')
  const [thinkingSelected, setThinkingSelected] = useState({ thought: '', journal: '' })
  const [editor, setEditor] = useState<Editor>()
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [quickCaptureDraft, setQuickCaptureDraft] = useState('')
  const [capturePending, setCapturePending] = useState(false)
  const [captureFocus, requestCaptureFocus] = useState(0)
  const onCaptureFocused = useCallback(() => requestCaptureFocus(0), [])
  const [memoJump, setMemoJump] = useState<{ id: string } | null>(null)
  const finishMemoJump = useCallback(() => setMemoJump(null), [])
  const [error, setError] = useState('')
  const [reloading, setReloading] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth)
  const [dragging, setDragging] = useState(false)
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed)
  function onToggleCollapsed() {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next)) }
    catch { /* ignore storage restrictions */ }
    requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>('[data-sidebar-toggle]')?.focus())
  }
  const activePointerIdRef = useRef<number | null>(null)
  const cleanupDragRef = useRef<(() => void) | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const workspace = useRef<HTMLElement>(null)
  const scrollByDomain = useRef<Record<Domain, number>>({ today: 0, plans: 0, radar: 0, thinking: 0, points: 0 })
  const closeEditor = useCallback(() => setEditor(undefined), [])
  const closeDrawer = useCallback(() => setDrawer(null), [])

  useEffect(() => () => { cleanupDragRef.current?.() }, [])

  const onResizeStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || activePointerIdRef.current !== null) return
    event.preventDefault()
    cleanupDragRef.current?.()
    const handle = event.currentTarget
    const pointerId = event.pointerId
    activePointerIdRef.current = pointerId
    try { handle.setPointerCapture(pointerId) } catch { /* synthetic events may not have active pointer */ }
    const startX = event.clientX
    const startWidth = sidebarWidth
    let latestWidth = startWidth
    setDragging(true)
    const handleMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== activePointerIdRef.current) return
      latestWidth = clampSidebarWidth(startWidth + (moveEvent.clientX - startX))
      setSidebarWidth(latestWidth)
    }
    const cleanup = () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      try { handle.releasePointerCapture(pointerId) } catch { /* already released or synthetic */ }
      activePointerIdRef.current = null
      cleanupDragRef.current = null
      setDragging(false)
    }
    const finish = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== activePointerIdRef.current) return
      cleanup()
      writeSidebarWidth(latestWidth)
    }
    cleanupDragRef.current = cleanup
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }, [sidebarWidth])

  const onResizeReset = useCallback(() => {
    setSidebarWidth(SIDEBAR_DEFAULT)
    writeSidebarWidth(SIDEBAR_DEFAULT)
  }, [])

  const onResizeStep = useCallback((delta: number) => {
    setSidebarWidth(current => {
      const next = clampSidebarWidth(current + delta)
      writeSidebarWidth(next)
      return next
    })
  }, [])

  const receive = useCallback((value: unknown) => {
    const next = value as Snapshot
    setState(previous => !previous || next.revision > previous.revision ? next : previous)
    setError('')
  }, [])

  const loadState = useCallback(() => {
    setReloading(true)
    return invoke('state').then(receive, reason => setError(errorText(reason))).finally(() => setReloading(false))
  }, [invoke, receive])

  useEffect(() => {
    let mounted = true
    const unsubscribe = onEvent('state', receive)
    void invoke('state').then(value => { if (mounted) receive(value) }, reason => { if (mounted) setError(errorText(reason)) })
    return () => { mounted = false; unsubscribe() }
  }, [invoke, onEvent, receive])

  const choose = useCallback((next: Domain) => {
    if (workspace.current) scrollByDomain.current[domain] = workspace.current.scrollTop
    setDomain(next)
  }, [domain])

  useLayoutEffect(() => {
    if (workspace.current) {
      workspace.current.scrollTo({ top: scrollByDomain.current[domain] ?? 0, behavior: 'instant' })
    }
  }, [domain])

  const focusQuickCapture = useCallback(() => {
    closeEditor()
    closeDrawer()
    setPaletteOpen(false)
    if (domain !== 'today') choose('today')
    requestCaptureFocus(value => value + 1)
  }, [domain, choose, closeEditor, closeDrawer])

  const quickAdd = state?.quickAdd
  useEffect(() => {
    if (quickAdd === undefined) return
    if (quickAdd < handledHotkey) handledHotkey = 0
    if (quickAdd === handledHotkey) return
    handledHotkey = quickAdd
    focusQuickCapture()
  }, [quickAdd, focusQuickCapture])

  const call = useCallback<Call>((method, payload) => {
    const request = invoke(method, payload)
    void request.catch(reason => toast(errorText(reason)))
    return request
  }, [invoke, toast])

  const { get: getTodoDraft, failed: failedTodoDraft, track: trackTodo } = usePendingFields<Todo, keyof Parameters<TodoDrafts['save']>[1]>(state?.docs.todos.todos)
  const saveTodoDraft = useCallback<TodoDrafts['save']>((id, patch) => {
    const request = call('quickPatchTodo', { id, patch }) as Promise<Todo>
    trackTodo(id, patch, request)
    return request
  }, [call, trackTodo])
  const todoDrafts: TodoDrafts = { get: getTodoDraft, failed: failedTodoDraft, save: saveTodoDraft }

  const { get: getPlanDraft, failed: failedPlanDraft, track: trackPlan } = usePendingFields<Plan, keyof Parameters<PlanDrafts['save']>[1]>(state?.docs.todos.plans)
  const savePlanDraft = useCallback<PlanDrafts['save']>((id, patch) => {
    const request = call('savePlan', { id, ...patch }) as Promise<Plan>
    trackPlan(id, patch, request)
    return request
  }, [call, trackPlan])
  const planDrafts: PlanDrafts = { get: getPlanDraft, failed: failedPlanDraft, save: savePlanDraft }
  const planMilestones: PlanMilestones = {
    get: plan => getPlanDraft(plan, 'milestones'),
    edit: (plan, update) => savePlanDraft(plan.id, { milestones: update(getPlanDraft(plan, 'milestones')) }),
  }

  const onManualSync = useCallback(() => {
    void call('sync').then(result => {
      const snap = result as Snapshot | undefined
      const warningCount = Object.keys(snap?.sync?.warnings ?? {}).length
      toast(warningCount > 0 ? '同步完成，存在警告' : '同步完成')
    }, () => {})
  }, [call, toast])

  const onCopyAgentPrompt = useCallback(() => {
    void call('getAgentPrompt', { kind: 'triage_inbox' }).then(async result => {
      const text = String(result ?? '')
      if (text) {
        await copyToClipboard(text)
        toast('已复制 Agent 整理指令')
      }
    }, () => {})
  }, [call, toast])

  const action = createActions[domain === 'thinking' ? thinkingMode === 'journal' ? 'journal' : 'thought' : domain]

  useEffect(() => {
    if (!state) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.shiftKey) return
      if (!event.ctrlKey && !event.metaKey) return
      const root = rootRef.current
      if (!root || !root.isConnected || root.closest('[hidden]') || root.offsetParent === null) return
      const key = event.key.toLowerCase()
      if (key === 'n') {
        event.preventDefault()
        if (!event.repeat) focusQuickCapture()
        return
      }
      if (event.altKey || document.querySelector('dialog[open]')) return
      if (key === 'k') {
        if (!paletteOpen && (isEditableTarget(event.target) || isEditableTarget(document.activeElement))) return
        event.preventDefault()
        setPaletteOpen(v => !v)
        return
      }
      if (editor || paletteOpen) return
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return
      if (key === 'z' && state.canUndo) {
        event.preventDefault()
        void call('undoTodo')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state, editor, paletteOpen, call, focusQuickCapture])

  const paletteActions = useMemo(() => ({
    newTodo: focusQuickCapture,
    newPlan: () => { closeDrawer(); choose('plans'); setEditor({ type: 'plan' }) },
    newThought: () => { closeDrawer(); choose('thinking'); setThinkingMode('thought'); setEditor({ type: 'thought' }) },
    newJournal: () => { closeDrawer(); choose('thinking'); setThinkingMode('journal'); setEditor({ type: 'journal' }) },
    openSettings: () => setEditor({ type: 'settings' }),
    navigate: (next: Domain) => { closeDrawer(); choose(next) },
    startFocus: () => {
      if (!state) return
      const candidates = state.docs.todos.todos.filter(t => live(t) && !t.done && !isRadarTodo(t, state.today))
      const top = candidates.find(t => t.focusOrder === 1) ?? candidates.find(t => t.focusOrder !== null) ?? candidates[0]
      closeDrawer()
      choose('today')
      if (top) {
        void call('focusControl', { action: 'start', todoId: top.id, durationMin: 25 }).then(() => toast('已开始 25 分钟专注'), () => {})
      } else {
        toast('暂无可专注的活跃待办')
      }
    },
    openVault: () => { void call('openVault') },
    copyAgentPrompt: onCopyAgentPrompt,
    syncCloud: onManualSync,
    openTodo: (id: string, radar: boolean) => {
      choose(radar ? 'radar' : 'today')
      setDrawer({ kind: 'todo', id })
    },
    openPlan: (id: string) => {
      choose('plans')
      setDrawer({ kind: 'plan', id })
    },
    openThought: (id: string) => {
      closeDrawer()
      choose('thinking')
      setThinkingMode('thought')
      setThinkingSelected(prev => ({ ...prev, thought: id }))
    },
    openJournal: (id: string) => {
      closeDrawer()
      choose('thinking')
      setThinkingMode('journal')
      setThinkingSelected(prev => ({ ...prev, journal: id }))
    },
    jumpInbox: (id: string) => {
      closeDrawer()
      choose('today')
      setMemoJump({ id })
    },
  }), [state, choose, closeDrawer, call, toast, focusQuickCapture, onCopyAgentPrompt, onManualSync])

  return <div ref={rootRef} className={'flex h-full min-h-full min-w-0 flex-col overflow-hidden bg-[var(--tb-bg)] font-[family-name:var(--tb-font)] min-[840px]:flex-row' + (dragging ? ' select-none cursor-col-resize' : '')} data-desk-todo>
    <WorkspaceNav {...{
      state, domain, action, choose, call, onManualSync, onCopyAgentPrompt, sidebarWidth, collapsed, onToggleCollapsed, dragging,
      onResizeStart, onResizeReset, onResizeStep,
    }} onOpenPalette={() => setPaletteOpen(true)} onNewTodo={focusQuickCapture} open={setEditor} />

    <section ref={workspace} data-todo-workspace={domain}
      onScroll={event => { scrollByDomain.current[domain] = event.currentTarget.scrollTop }}
      className="@container/workspace min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto scroll-smooth bg-[var(--tb-bg)] px-4 py-3.5 motion-reduce:scroll-auto min-[840px]:px-5 min-[840px]:py-4 min-[1200px]:px-6">
      {error && <Card role="alert" className="mx-auto my-4 grid max-w-md justify-items-start gap-3 border-[var(--tb-border-strong)] bg-[var(--tb-surface)]">
        <div className="flex items-center gap-2 text-[var(--tb-text)]">
          <Icon name="alert" className="size-4" />
          <span className="text-[14px] font-semibold">无法读取待办数据</span>
        </div>
        <p className="m-0 text-[13px] leading-relaxed text-[var(--tb-muted)] [overflow-wrap:anywhere]">{error}</p>
        <Button tone="neutral" disabled={reloading} onClick={() => { void loadState() }}>
          {reloading ? '正在重试…' : '重试'}
        </Button>
      </Card>}
      {!error && !state && <p role="status" className="text-sm text-[var(--tb-muted)]">正在读取待办…</p>}
      {state && domain === 'today' && <Tasks {...{ state, call, input, toast, memoJump, finishMemoJump, onCopyAgentPrompt,
        quickCaptureDraft, setQuickCaptureDraft, captureFocus, onCaptureFocused, capturePending, setCapturePending }} open={setEditor} openDrawer={setDrawer} onJumpDomain={choose} />}
      {state && domain === 'plans' && <Plans {...{ state, call, toast, planMilestones }} open={setEditor} openDrawer={setDrawer} />}
      {state && domain === 'radar' && <Radar {...{ state, call, toast }} open={setEditor} openDrawer={setDrawer} />}
      {state && domain === 'thinking' && <Thinking {...{ state, call, toast }} open={setEditor} mode={thinkingMode} onMode={setThinkingMode}
        selectedIds={thinkingSelected} onSelectId={(kind, id) => setThinkingSelected(prev => ({ ...prev, [kind]: id }))} />}
      {state && domain === 'points' && <Points {...{ state, call, toast }} open={setEditor} />}
    </section>

    {/* Right Slide-Over Auto-Saving Detail Drawers */}
    {state && drawer?.kind === 'todo' && <TodoDrawer key={'todo:' + drawer.id} todoId={drawer.id} state={state} call={call}
      drafts={todoDrafts}
      onClose={closeDrawer} onSelectTodo={id => setDrawer({ kind: 'todo', id })} toast={toast} />}
    {state && drawer?.kind === 'plan' && <PlanDrawer key={'plan:' + drawer.id} planId={drawer.id} state={state} call={call}
      onClose={closeDrawer} open={setEditor} openDrawer={setDrawer} toast={toast} drafts={planDrafts} planMilestones={planMilestones} />}

    {/* Global Ctrl+K Command Palette */}
    {state && <CommandPalette open={paletteOpen} state={state} onClose={() => setPaletteOpen(false)} actions={paletteActions} />}

    {/* Modal Dialogs for Creation & Settings */}
    {editor && state && <Edit key={[editor.type, editor.id, editor.parent, editor.template, editor.bucket, editor.stage].join(':')}
      {...{ editor, state, call }} close={closeEditor} open={setEditor} />}
  </div>
}

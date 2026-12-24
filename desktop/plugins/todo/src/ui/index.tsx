import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Card } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Snapshot } from '../model'
import { Articles } from '../articles/ui'
import { Meals } from '../meals/ui'
import { LocalScore } from './Balance'
import { CommandPalette } from './commandPalette'
import { DropLine, useSortableList } from './dnd'
import { FocusPage } from './focusPage'
import { Points, Thinking } from './domains'
import { PlanDrawer, TodoDrawer } from './drawer'
import { Edit } from './editors'
import { Icon } from './icons'
import { ModeSwitch, type Mode } from './ModeSwitch'
import { available, domains, type Domain } from './navigation'
import { Plans } from './plans'
import { hiddenIds, visibleState } from '../contracts/visibility'
import { WritingSession } from './writing'
import { useIdeaDrafts } from './thoughtIdeas'
import { Reflections } from './reflections'
import { errorText } from './shared'
import type { Call, DrawerTarget, Editor } from './shared'
import { taskRange, Tasks } from './tasks'
import type { QuickReminder, TaskRange } from './tasks'

const SIDEBAR_STORAGE_KEY = 'toolbox.todo.sidebarWidth'
const SIDEBAR_DEFAULT = 192
const SIDEBAR_MIN = 176
const SIDEBAR_MAX = 248
const SIDEBAR_COLLAPSED_KEY = 'toolbox.todo.sidebarCollapsed'
const DOMAIN_ORDER_KEY = 'toolbox.todo.domainOrder'

function readDomainOrder(): Domain[] {
  const allIds = domains.map(d => d.id)
  try {
    const raw = localStorage.getItem(DOMAIN_ORDER_KEY)
    if (!raw) return allIds
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return allIds
    const valid = parsed.filter((id): id is Domain => typeof id === 'string' && allIds.includes(id as Domain))
    const missing = allIds.filter(id => !valid.includes(id))
    return [...new Set([...valid, ...missing])]
  } catch {
    return allIds
  }
}

function writeDomainOrder(order: Domain[]) {
  try { localStorage.setItem(DOMAIN_ORDER_KEY, JSON.stringify(order)) }
  catch { /* ignore storage restrictions */ }
}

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

const railControl = 'flex min-h-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent p-0 font-[inherit] text-[13px] text-[var(--tb-muted)] transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-45'

function WorkspaceNav({
  state, domain, choose, onManualSync, onOpenPalette, mode, pending, onMode,
  sidebarWidth, collapsed, onToggleCollapsed, dragging, onResizeStart, onResizeReset, onResizeStep,
}: {
  mode: Mode
  pending: boolean
  onMode: (mode: Mode) => void
  state?: Snapshot
  domain: Domain
  choose: (id: Domain) => void
  onManualSync: () => void
  onOpenPalette: () => void
  sidebarWidth: number
  collapsed: boolean
  onToggleCollapsed: () => void
  dragging: boolean
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void
  onResizeReset: () => void
  onResizeStep: (delta: number) => void
}) {
  const docs = state?.docs
  const counts = useMemo<Partial<Record<Domain, number>>>(() => !docs ? {} : ({
    tasks: docs.todos.todos.filter(item => live(item) && !item.done).length,
    plans: docs.todos.plans.filter(item => live(item) && !planDone(item) && item.status !== 'archived' && item.stage).length,
    reflections: docs.journals.reflectionTopics.filter(item => live(item) && !item.archived).length,
    thinking: docs.thoughts.thoughts.filter(live).length,
  }), [docs])

  const [domainOrder, setDomainOrder] = useState<Domain[]>(readDomainOrder)
  const orderedDomains = useMemo(() => {
    const byId = new Map(domains.map(d => [d.id, d]))
    return domainOrder.map(id => byId.get(id)).filter((d): d is typeof domains[number] => Boolean(d))
  }, [domainOrder])
  const navSortable = useSortableList('sidebar:domains', orderedDomains.map(d => d.id), nextIds => {
    const next = nextIds as Domain[]
    setDomainOrder(next)
    writeDomainOrder(next)
  })

  const sidebarStyle = { '--todo-sidebar-w': `${collapsed ? 52 : sidebarWidth}px` } as CSSProperties
  const railLabel = collapsed ? ' min-[840px]:sr-only' : ''
  const footerControl = railControl + ' gap-2 px-2 text-[12px] min-[840px]:min-h-9 min-[840px]:gap-3 min-[840px]:text-[13px] ' +
    (collapsed ? 'min-[840px]:w-9 min-[840px]:px-0' : 'min-[840px]:w-full min-[840px]:justify-start min-[840px]:px-3')

  return <aside data-todo-sidebar data-sidebar-collapsed={collapsed} style={sidebarStyle}
    className={'relative grid min-w-0 shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-1 gap-y-1.5 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] px-3 py-2 min-[840px]:flex min-[840px]:min-h-0 min-[840px]:w-[var(--todo-sidebar-w)] min-[840px]:flex-col min-[840px]:gap-4 min-[840px]:border-r min-[840px]:border-b-0 min-[840px]:py-4 ' +
      (collapsed ? 'min-[840px]:px-1.5' : 'min-[840px]:items-stretch')}>
    <div className={'group/search flex min-w-0 shrink-0 items-center rounded-[9px] bg-[var(--tb-nav-hover)] [-webkit-app-region:no-drag] ' +
      (collapsed ? 'min-[840px]:flex-col min-[840px]:gap-1 min-[840px]:bg-transparent' : '')}>
      <button type="button" aria-label="打开命令搜索" title="搜索与命令 (Ctrl+K)" aria-keyshortcuts="Control+K" data-palette-trigger disabled={!state} onClick={onOpenPalette}
        className={railControl + ' h-8 min-w-0 flex-1 !justify-start gap-2 px-2.5 ' +
          (collapsed ? 'min-[840px]:w-9 min-[840px]:!justify-center min-[840px]:px-0' : 'min-[840px]:gap-3 min-[840px]:px-3 min-[840px]:text-[13.5px]')}>
        <Icon name="search" className="size-4" />
        <span className={'truncate' + railLabel}>搜索</span>
      </button>
      <button type="button" data-sidebar-toggle aria-label={collapsed ? '展开侧栏' : '折叠侧栏'} aria-expanded={!collapsed}
        onClick={onToggleCollapsed} className={railControl + ' hidden min-[840px]:flex ' + (collapsed
          ? 'min-[840px]:order-first min-[840px]:w-9'
          : 'w-8 transition-opacity duration-150 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/search:opacity-100 group-has-focus-visible/search:opacity-100 motion-reduce:transition-none')}
        title={collapsed ? '展开侧栏' : '折叠侧栏'}>
        <Icon name="chevron" className={collapsed ? 'size-4' : 'size-3.5 rotate-180'} />
      </button>
    </div>

    {state && <ModeSwitch mode={mode} pending={pending} collapsed={collapsed} change={onMode} />}
    <nav aria-label="待办主导航" className="order-last col-span-full grid w-full min-w-0 grid-cols-8 gap-0.5 min-[840px]:order-none min-[840px]:min-h-0 min-[840px]:grid-cols-1 min-[840px]:overflow-y-auto min-[840px]:[scrollbar-width:none]">
      {orderedDomains.filter(item => available(item.id, state?.settings)).map(({ id, title }) => {
        const active = id === domain
        const isDraggingNav = navSortable.isDragging(id)
        return <div key={id} className={'relative min-w-0 ' + (isDraggingNav ? 'opacity-45' : '')} {...navSortable.itemProps(id)}>
          <DropLine position={navSortable.dropPosition(id)} />
          <button data-domain={id} aria-label={title} title={title + '（可上下拖动排序）'} aria-current={active ? 'page' : undefined} type="button"
            className={'flex min-h-8 w-full min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] border-0 px-1 font-[inherit] text-[12.5px] transition-colors motion-reduce:transition-none focus-visible:outline-offset-[-2px] min-[840px]:min-h-[37px] min-[840px]:text-[13.5px] ' +
              (collapsed ? 'min-[840px]:mx-auto min-[840px]:w-9 ' : 'min-[840px]:justify-start min-[840px]:gap-3 min-[840px]:px-3 ') +
              (active
                ? 'bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-text)]'
                : 'bg-transparent font-medium text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}
            onClick={() => choose(id)}>
            <Icon name={id} className={'size-4 max-[540px]:hidden ' + (active ? 'text-[var(--tb-warm)]' : '')} />
            <span className={'truncate' + railLabel}>{title}</span>
            {!!counts[id] && !collapsed && <span className="ml-auto hidden text-[12px] leading-none font-normal text-[var(--tb-muted)] tabular-nums min-[840px]:inline" aria-hidden="true">{counts[id]}</span>}
          </button>
        </div>
      })}
    </nav>

    <div className="flex shrink-0 items-center gap-0.5 min-[840px]:mt-auto min-[840px]:flex-col">
      <button type="button" aria-label="云同步" title="Google Drive 同步设置" disabled={!state} onClick={onManualSync} className={footerControl}>
        <Icon name="cloud" className="size-4" /><span className={'max-[410px]:sr-only' + railLabel}>云同步</span>
      </button>
    </div>

    {!collapsed && <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="调整侧栏宽度"
      aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={sidebarWidth}
      title="拖动调整宽度，双击还原默认" data-sidebar-resizer
      onPointerDown={onResizeStart} onDoubleClick={onResizeReset}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); onResizeStep(-8) }
        else if (event.key === 'ArrowRight') { event.preventDefault(); onResizeStep(8) }
        else if (event.key === 'Home') { event.preventDefault(); onResizeReset() }
      }}
      className={'group/resizer absolute inset-y-0 right-0 z-20 hidden w-[5px] cursor-col-resize select-none min-[840px]:block after:absolute after:inset-y-0 after:right-0 after:w-[2px] after:transition-colors ' +
        (dragging ? 'after:bg-[var(--tb-control-border)]' : 'hover:after:bg-[var(--tb-control-border)]')} />}
  </aside>
}

export default function DeskTodo({ invoke, onEvent, toast: notify }: PluginUIProps) {
  const [snapshot, setState] = useState<Snapshot>()
  const [requested, setDomain] = useState<Domain>('tasks')
  const [switching, setSwitching] = useState<Mode>()
  const [unsavedMode, setUnsavedMode] = useState(false)
  const pendingMode = useRef<{ target: Mode } | null>(null)
  const confirmed: Mode = snapshot?.settings.tasksFolded ? 'work' : snapshot?.settings.lifeOnly ? 'life' : 'both'
  // Redact synchronously before the preferences write. Never blank the entire
  // workspace or reveal more than the service's most recent projection.
  const mode = switching && switching !== 'both' ? switching : confirmed
  const state = useMemo(() => {
    if (!snapshot || mode === confirmed) return snapshot
    const settings = { ...snapshot.settings, tasksFolded: mode === 'work', lifeOnly: mode === 'life' }
    return visibleState({ ...snapshot, settings, canUndo: false }, hiddenIds(snapshot.docs.todos, settings.lifeOnly))
  }, [snapshot, mode, confirmed])
  const activeMode = useRef(mode)
  const planUndo = useRef({ token: '' })
  const [moveNotice, setMoveNotice] = useState<{ message: string }>()
  useEffect(() => {
    if (!moveNotice) return
    const timeout = window.setTimeout(() => setMoveNotice(undefined), 2100)
    return () => clearTimeout(timeout)
  }, [moveNotice])
  const toast = useCallback<PluginUIProps['toast']>((...args) => {
    if (activeMode.current === mode) notify(...args)
  }, [mode, notify])
  const domain = available(requested, state?.settings) ? requested : 'tasks'
  const [writing] = useState(() => new Map<string, object>())
  const drafts = useRef(new Map<Mode, { text: string; reminder?: QuickReminder }>())
  const [range, setRange] = useState<TaskRange>('today')
  const [planSelected, setPlanSelected] = useState('')
  const [thoughtSelected, setThoughtSelected] = useState('')
  const ideaDrafts = useIdeaDrafts()
  const [photoRequest, openPhotos] = useState<string>()
  const handledPhoto = useCallback(() => openPhotos(undefined), [])
  const [reflectionFocusTick, setReflectionFocusTick] = useState(0)
  const [editor, setEditor] = useState<Editor>()
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [quickReminder, setQuickReminder] = useState<QuickReminder>()
  const [focusRequest, requestCaptureFocus] = useState(0)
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
  const scrollByDomain = useRef<Partial<Record<Domain, number>>>({})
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
  }, [state?.settings])

  const pendingScoreWrites = useRef(0)
  const scoreRevision = useRef(-1)
  const receive = useCallback((value: unknown) => {
    const next = value as Snapshot
    if (pendingScoreWrites.current) scoreRevision.current = next.revision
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

  useLayoutEffect(() => {
    activeMode.current = mode
    planUndo.current = { token: '' }
    setMoveNotice(undefined)
    closeEditor()
    closeDrawer()
    setPaletteOpen(false)
    setPlanSelected('')
    setThoughtSelected('')
    setDomain(current => available(current, state?.settings) ? current : 'tasks')
    setDraft(drafts.current.get(mode)?.text ?? '')
    setQuickReminder(drafts.current.get(mode)?.reminder)
    window.dispatchEvent(new Event('toolbox:clear-feedback'))
  }, [mode, closeDrawer, closeEditor])

  // An item may become hidden while editing, including through a sync event.
  // Unmount stale forms before paint and never reopen them on restore.
  useLayoutEffect(() => {
    if (!state || mode === 'both') return
    const { todos, plans, habits } = state.docs.todos
    const has = (kind: 'todo' | 'plan' | 'habit', id: string) =>
      (kind === 'todo' ? todos : kind === 'plan' ? plans : habits).some(item => live(item) && item.id === id)
    if (drawer && !has(drawer.kind, drawer.id)) closeDrawer()
    if (editor && (editor.type === 'todo' || editor.type === 'plan' || editor.type === 'habit') &&
      ((editor.id && !has(editor.type, editor.id)) || (editor.parent && !has(editor.type, editor.parent)))) closeEditor()
  }, [state, editor, drawer, closeEditor, closeDrawer])

  const choose = useCallback((next: Domain) => {
    if (!available(next, state?.settings)) return
    setDomain(current => {
      if (workspace.current) scrollByDomain.current[current] = workspace.current.scrollTop
      return next
    })
  }, [state?.settings])

  useEffect(() => onEvent('navigate', payload => {
    if (!payload || typeof payload !== 'object') return
    const target = payload as { domain?: unknown; range?: unknown; photoKey?: unknown }
    if (typeof target.domain === 'string' && domains.some(item => item.id === target.domain)) {
      closeEditor()
      closeDrawer()
      setPaletteOpen(false)
      choose(target.domain as Domain)
      if (target.domain === 'meals' && typeof target.photoKey === 'string') openPhotos(target.photoKey)
      if (target.domain === 'reflections') setReflectionFocusTick(v => v + 1)
    }
    if (target.range === 'today' || target.range === 'week' || target.range === 'future') {
      setRange(target.range)
    }
  }), [onEvent, choose, closeEditor, closeDrawer])

  useLayoutEffect(() => {
    if (workspace.current) {
      workspace.current.scrollTo({ top: scrollByDomain.current[domain] ?? 0, behavior: 'instant' })
    }
  }, [domain])

  const focusQuickCapture = useCallback(() => {
    if (rootRef.current?.querySelector('[data-meals-view] dialog[open]')) return
    closeEditor()
    closeDrawer()
    setPaletteOpen(false)
    if (domain !== 'tasks') choose('tasks')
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

  const call = useCallback<Call>((method, payload, feedback) => {
    const request = invoke(method, payload)
    if (['earn', 'revoke', 'redeem', 'adjustPoints', 'toggleTodo', 'undoTodo'].includes(method)) {
      // The service publishes before resolving. Tie feedback to that revision
      // even if React batches it, and close the gate on either outcome.
      pendingScoreWrites.current++
      const finish = () => { pendingScoreWrites.current-- }
      void request.then(finish, finish)
    }
    if (method === 'saveThought' && payload && typeof payload === 'object' && !('id' in payload && payload.id)) {
      void request.then(result => {
        if (result && typeof result === 'object' && 'id' in result && typeof result.id === 'string') setThoughtSelected(result.id)
      }, () => {})
    }
    if (method === 'movePlan' || method === 'undoPlanMove') {
      // Keep the token in this mode's session, even for a late RPC response.
      const history = planUndo.current
      void request.then(result => {
        if (history !== planUndo.current) return
        if (method === 'undoPlanMove') {
          setMoveNotice({ message: result ? '已撤销移动' : '位置已变化，无法撤销' })
        } else if (result && typeof result === 'object' && 'token' in result && typeof result.token === 'string') {
          history.token = result.token
          setMoveNotice({ message: '已移动 · Ctrl+Z 撤销' })
        }
      }, () => {})
    }
    if (feedback !== 'inline') void request.catch(reason => toast(errorText(reason)))
    return request
  }, [invoke, toast])



  const onManualSync = useCallback(() => { closeDrawer(); void call('openCloud') }, [call, closeDrawer])



  useEffect(() => {
    if (!state) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.shiftKey) return
      const root = rootRef.current
      if (!root || !root.isConnected || root.closest('[hidden]') || root.offsetParent === null) return
      const key = event.key.toLowerCase()
      if (!event.ctrlKey && !event.metaKey) {
        if (event.altKey || editor || drawer || paletteOpen || document.querySelector('dialog[open], [data-ui-popover]')) return
        if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return
        if (key === 'n' && !event.repeat && domain === 'tasks') {
          event.preventDefault()
          focusQuickCapture()
        }
        return
      }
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
      if (key === 'z' && domain === 'plans') {
        const { token } = planUndo.current
        if (!token || drawer || event.repeat) return
        event.preventDefault()
        planUndo.current.token = ''
        setPlanSelected('')
        void call('undoPlanMove', { token }).catch(() => {})
      } else if (key === 'z' && state.canUndo) {
        event.preventDefault()
        void call('undoTodo')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state, domain, editor, drawer, paletteOpen, call, focusQuickCapture])

  const paletteActions = useMemo(() => ({
    newTodo: focusQuickCapture,
    newPlan: () => { closeDrawer(); choose('plans'); setEditor({ type: 'plan' }) },
    newThought: () => { closeDrawer(); choose('thinking'); setEditor({ type: 'thought' }) },
    newTopic: () => { closeDrawer(); choose('reflections'); setEditor({ type: 'topic' }) },
    navigate: (next: Domain) => { closeDrawer(); choose(next) },
    startFocus: () => {
      closeDrawer()
      choose('focus')
      requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>('[data-focus-toggle]')?.click())
    },
    syncCloud: onManualSync,
    openTodo: (id: string) => {
      if (!state) return
      const byId = new Map(state.docs.todos.todos.filter(live).map(row => [row.id, row]))
      const row = byId.get(id)
      if (!row) return
      setRange(taskRange(row, state.today, byId))
      choose('tasks')
      setDrawer({ kind: 'todo', id })
    },
    openPlan: (id: string) => {
      const row = state?.docs.todos.plans.find(item => item.id === id && live(item))
      if (!row) return
      setPlanSelected(row.id)
      choose('plans')
      setDrawer({ kind: 'plan', id })
    },
    openThought: (id: string) => { closeDrawer(); choose('thinking'); setThoughtSelected(id) },
  }), [state, choose, closeDrawer, call, focusQuickCapture, onManualSync])

  function onMode(next: Mode) {
    if (!state) return
    if (pendingMode.current ? pendingMode.current.target === next : !switching && confirmed === next) return
    // Assistive activation may invoke click without moving focus first.
    rootRef.current?.querySelector<HTMLFormElement>('[data-focus-form]')?.requestSubmit()
    const dirty = Array.from(rootRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input,textarea') ?? [])
      .some(el => !el.hasAttribute('data-focus-editor') && el.type !== 'checkbox' && el.type !== 'hidden' && el.getAttribute('aria-label') !== '添加待办' &&
        (el.value !== el.defaultValue || (el.value && (el.type === 'textarea' || el.type === 'text'))))
    if (dirty && !window.confirm('切换会关闭当前编辑。放弃未保存的输入并切换？')) return
    drafts.current.set(mode, { text: draft, reminder: quickReminder })
    const request = { target: next }
    pendingMode.current = request
    setUnsavedMode(false)
    setSwitching(next)
    closeDrawer()
    closeEditor()
    setPaletteOpen(false)
    window.dispatchEvent(new Event('toolbox:clear-feedback'))
    // A previous write may publish a matching mode on its way to a different
    // one. Keep projecting the last request until its own snapshot arrives.
    void invoke('configure', { tasksFolded: next === 'work', lifeOnly: next === 'life' }).then(value => {
      if (pendingMode.current !== request) return
      pendingMode.current = null
      receive(value)
      setSwitching(undefined)
    }, reason => {
      if (pendingMode.current !== request) return
      pendingMode.current = null
      // Keep a restricted projection on screen even if persistence fails.
      if (next === 'both') setSwitching(undefined)
      else setUnsavedMode(true)
      notify(errorText(reason))
    })
  }

  return <div ref={rootRef} className={'flex h-full min-h-full min-w-0 flex-col overflow-hidden bg-[var(--tb-bg)] font-[family-name:var(--tb-font)] min-[840px]:flex-row' + (dragging ? ' select-none cursor-col-resize' : '')} data-desk-todo>
    <WorkspaceNav {...{
      state, domain, choose, mode: switching ?? confirmed, pending: !unsavedMode && switching !== undefined && switching !== confirmed,
      onMode, onManualSync, sidebarWidth, collapsed, onToggleCollapsed, dragging,
      onResizeStart, onResizeReset, onResizeStep,
    }} onOpenPalette={() => setPaletteOpen(true)} />

    <WritingSession.Provider value={writing}>
    <LocalScore value={pendingScoreWrites.current > 0 || scoreRevision.current === state?.revision}>
    <section key={mode} ref={workspace} data-todo-workspace={domain}
      onScroll={event => { scrollByDomain.current[domain] = event.currentTarget.scrollTop }}
      className="@container/workspace min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto scroll-smooth bg-[var(--tb-bg)] px-4 py-3.5 motion-reduce:scroll-auto min-[840px]:px-6 min-[840px]:py-4.5 min-[1200px]:px-8">
      <div className="mx-auto min-w-0 max-w-[1180px]">
      {error && <Card role="alert" className="mx-auto my-4 grid max-w-md justify-items-start gap-3 border-[var(--tb-border-strong)] bg-[var(--tb-surface)]">
        <div className="flex items-center gap-2 text-[var(--tb-text)]">
          <Icon name="alert" className="size-4 text-[var(--tb-danger)]" />
          <span className="text-[14.5px] font-semibold">无法读取待办数据</span>
        </div>
        <p className="m-0 text-[13.5px] leading-relaxed text-[var(--tb-muted)] [overflow-wrap:anywhere]">{error}</p>
        <Button tone="neutral" disabled={reloading} onClick={() => { void loadState() }}>
          {reloading ? '正在重试…' : '重试'}
        </Button>
      </Card>}
      {!error && !state && <p role="status" className="text-sm text-[var(--tb-muted)]">正在读取待办…</p>}
      {state && state.dueAlerts.reflection && !state.settings.tasksFolded && domain === 'tasks' && (
        <div
          data-reflection-due-banner
          role="region"
          aria-label="今晚反思提醒"
          className="mb-3.5 flex min-w-0 flex-wrap items-center justify-between gap-2.5 rounded-[11px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/80 px-3.5 py-2.5 text-[13px] text-[var(--tb-text)]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Icon name="bell" className="size-4 shrink-0 text-[var(--tb-warm)]" />
            <span className="font-medium">
              今日反思待完成（{state.dueAlerts.reflection.time}）
            </span>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              tone="primary"
              data-banner-open-reflection
              className="!min-h-7 !rounded-[7px] !px-2.5 !text-[12px]"
              onClick={() => {
                setReflectionFocusTick(v => v + 1)
                choose('reflections')
              }}
            >
              立即填写今日反思
            </Button>
            <Button
              tone="neutral"
              data-banner-snooze-reflection
              className="!min-h-7 !rounded-[7px] !px-2.5 !text-[12px]"
              onClick={() => void call('snoozeReflection', { minutes: 30 }).then(() => toast('已延后 30 分钟提醒（仅限今日）'), () => {})}
            >
              稍后提醒
            </Button>
            <Button
              tone="quiet"
              data-banner-dismiss-reflection
              className="!min-h-7 !rounded-[7px] !px-2 !text-[12px]"
              onClick={() => void call('dismissAlert', { kind: 'reflection' })}
            >
              知道了
            </Button>
          </div>
        </div>
      )}
      {state && domain === 'tasks' && <Tasks {...{ state, call, input, toast, draft, range, focusRequest }} open={setEditor} openDrawer={setDrawer}
        onRange={setRange} onDraft={setDraft} selection={quickReminder} onReminder={setQuickReminder}
        manageReflections={() => { setReflectionFocusTick(v => v + 1); choose('reflections') }} manageRules={() => choose('points')} />}
      {state && domain === 'focus' && <FocusPage {...{ state, call, toast }} />}
      {state && domain === 'plans' && <Plans {...{ state, call, toast }} hideFocus={confirmed === 'work'} selected={planSelected} onSelect={setPlanSelected} open={setEditor} openDrawer={setDrawer} />}
      {domain === 'plans' && moveNotice && !drawer && !editor && !paletteOpen &&
        <div role="status" className="pointer-events-none fixed bottom-4 left-1/2 z-20 -translate-x-1/2 rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-elevated)] px-3 py-1.5 text-[12px] text-[var(--tb-muted)] shadow-[var(--tb-shadow-sm)]">
          {moveNotice.message}
        </div>}
      {state && domain === 'meals' && <Meals request={photoRequest} onHandled={handledPhoto} invoke={invoke} onEvent={onEvent} toast={toast}
        mealReward={state.docs.rewards.mealReward} call={call} />}
      {state && domain === 'reflections' && <Reflections {...{ state, call, toast }} focusTodayTick={reflectionFocusTick} open={setEditor} openThinking={() => choose('thinking')} />}
      {state && domain === 'thinking' && <Thinking {...{ state, call, toast, ideaDrafts }} open={setEditor} selected={thoughtSelected} onSelect={setThoughtSelected} />}
      {state && domain === 'articles' && <Articles invoke={invoke} onEvent={onEvent} toast={toast} />}
      {state && domain === 'points' && <Points {...{ state, call, toast }} open={setEditor} />}
      </div>
    </section>
    </LocalScore>
    </WritingSession.Provider>

    {state && drawer?.kind === 'todo' && <TodoDrawer key={'todo:' + drawer.id} todoId={drawer.id} state={state} call={call}
      onClose={closeDrawer} open={setEditor} openDrawer={setDrawer} />}
    {state && drawer?.kind === 'plan' && <PlanDrawer key={'plan:' + drawer.id} planId={drawer.id} stage={drawer.stage} state={state} call={call} onClose={closeDrawer} />}

    {/* Global Ctrl+K Command Palette */}
    {state && <CommandPalette open={paletteOpen} state={state} onClose={() => setPaletteOpen(false)} actions={paletteActions} />}

    {/* Modal Dialogs for Creation & Settings */}
    {editor && state && !(mode === 'work' && ['adjustPoints', 'rule', 'reward'].includes(editor.type)) && <Edit key={[editor.type, editor.id, editor.parent, editor.date].join(':')}
      {...{ editor, state, call, toast }} close={closeEditor} />}
  </div>
}

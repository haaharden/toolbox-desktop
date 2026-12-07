import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Card } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Snapshot } from '../model'
import { Plans, Points, Thinking } from './domains'
import { Edit } from './editors'
import { Icon } from './icons'
import { errorText, localDateTime } from './shared'
import type { Call, Editor, Open } from './shared'
import { Tasks } from './tasks'

const domains = [
  { id: 'tasks', title: '待办' }, { id: 'plans', title: '规划' },
  { id: 'thinking', title: '思考' }, { id: 'points', title: '积分' },
] as const
type Domain = typeof domains[number]['id']
const createActions = {
  tasks: { type: 'todo', label: '新建待办' }, plans: { type: 'plan', label: '新建规划' },
  thought: { type: 'thought', label: '新建主题' }, journal: { type: 'journal', label: '新建日记' },
  points: { type: 'rule', label: '新建规则' },
} as const

const SIDEBAR_STORAGE_KEY = 'toolbox.todo.sidebarWidth'
const SIDEBAR_DEFAULT = 164
const SIDEBAR_MIN = 132
const SIDEBAR_MAX = 260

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

function SyncCircleButton({ state, running, enabled, warnings, syncStatus, onManualSync, open, className = '' }: {
  state?: Snapshot; running: boolean; enabled: boolean; warnings: string[]; syncStatus: string
  onManualSync: () => void; open: Open; className?: string
}) {
  const hasWarnings = warnings.length > 0 && !running
  return <button type="button" aria-label="同步" title={warnings.join('\n') || syncStatus} disabled={!state || running}
    onClick={() => { if (!enabled || warnings.length) open({ type: 'settings' }); else onManualSync() }}
    className={'relative grid size-7 shrink-0 cursor-pointer place-items-center rounded-full border border-solid p-0 shadow-[var(--tb-shadow-xs)] transition-[background-color,border-color,color,transform] duration-150 motion-reduce:transition-none enabled:active:scale-95 disabled:cursor-default disabled:opacity-45 ' +
      (hasWarnings
        ? 'border-[var(--tb-warning)]/45 bg-[var(--tb-warning-surface)] text-[var(--tb-warning)] enabled:hover:border-[var(--tb-warning)]/70'
        : 'border-[var(--tb-border-strong)] bg-[var(--tb-surface)] text-[var(--tb-muted)] enabled:hover:border-[var(--tb-control-border)] enabled:hover:bg-[var(--tb-surface-2)] enabled:hover:text-[var(--tb-text)]') +
      (className ? ' ' + className : '')}>
    <Icon name={hasWarnings ? 'alert' : 'sync'} className={'size-3.5 ' + (running ? 'motion-safe:animate-spin text-[var(--tb-warm)]' : '')} />
  </button>
}

function WorkspaceNav({ state, domain, choose, action, call, onManualSync, open, sidebarWidth, dragging, onResizeStart, onResizeReset, onResizeStep }: {
  state?: Snapshot; domain: Domain; choose: (id: Domain) => void; action: typeof createActions[keyof typeof createActions]
  call: Call; onManualSync: () => void; open: Open; sidebarWidth: number; dragging: boolean
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void
  onResizeReset: () => void
  onResizeStep: (delta: number) => void
}) {
  const docs = state?.docs
  const counts = useMemo(() => docs ? {
    tasks: docs.todos.todos.filter(item => live(item) && !item.done).length,
    plans: docs.todos.plans.filter(item => live(item) && !planDone(item)).length,
    thinking: docs.thoughts.thoughts.filter(live).length + docs.journals.entries.filter(live).length,
    points: docs.rewards.rules.filter(live).length + docs.rewards.rewards.filter(live).length,
  } : undefined, [docs])
  const warnings = Object.values(state?.sync.warnings ?? {}).map(errorText)
  const running = state?.sync.running ?? false
  const enabled = state?.settings.githubSyncEnabled ?? false
  const lastSync = state?.settings.lastSyncAt
  const syncStatus = running ? '正在同步' : warnings.length ? '同步有警告' : !enabled ? '未启用同步'
    : lastSync != null ? `上次同步 ${localDateTime.format(lastSync)}` : '等待首次同步'
  const sidebarStyle = { '--todo-sidebar-w': `${sidebarWidth}px` } as CSSProperties

  return <aside data-todo-sidebar style={sidebarStyle}
    className="relative grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] px-3 pt-2.5 pb-2 min-[840px]:flex min-[840px]:w-[var(--todo-sidebar-w)] min-[840px]:flex-col min-[840px]:items-stretch min-[840px]:gap-0 min-[840px]:border-r min-[840px]:border-b-0 min-[840px]:px-2.5 min-[840px]:py-3">
    <div className="mb-2.5 hidden min-w-0 items-center justify-between gap-1.5 px-1 py-0.5 min-[840px]:flex">
      <div className="flex min-w-0 items-center gap-1.5">
        <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--tb-warm)]" />
        <span className="truncate font-[family-name:var(--tb-display)] text-[13px] font-semibold text-[var(--tb-text)]">DeskTodo</span>
      </div>
      <SyncCircleButton {...{ state, running, enabled, warnings, syncStatus, onManualSync, open }} />
    </div>
    <Button tone="primary" className="min-w-0 justify-self-start !min-h-[30px] !rounded-[7px] !gap-1.5 !px-2.5 !py-1 !text-[13px] min-[840px]:mb-2.5 min-[840px]:w-full min-[840px]:!justify-start min-[840px]:!px-2.5" disabled={!state}
      onClick={() => open({ type: action.type })}><Icon name="plus" /><span className="truncate">{action.label}</span></Button>
    <nav aria-label="待办主导航" className="order-last col-span-2 grid min-w-0 grid-cols-4 gap-1 min-[840px]:order-none min-[840px]:grid-cols-1 min-[840px]:gap-0.5">
      {domains.map(({ id, title }) => {
        const active = id === domain
        return <button key={id} data-domain={id} aria-label={title} aria-current={active ? 'page' : undefined} type="button"
          className={'flex min-h-8 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-[7px] border-0 px-1 font-[inherit] text-[12px] transition-[background-color,color,transform] duration-150 motion-reduce:transition-none active:scale-[0.985] min-[840px]:min-h-[30px] min-[840px]:justify-start min-[840px]:gap-2 min-[840px]:px-2 min-[840px]:text-[13px] ' +
            (active
              ? 'bg-[var(--tb-nav-active)] font-semibold text-[var(--tb-text)]'
              : 'bg-transparent font-normal text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}
          onClick={() => choose(id)}>
          <Icon name={id} className={'max-[399px]:hidden ' + (active ? 'text-[var(--tb-text)]' : 'text-[var(--tb-muted)]')} />
          <span className="shrink-0">{title}</span>
          {counts && <span className={'ml-0.5 min-w-0 truncate text-[12px] tabular-nums min-[840px]:ml-auto ' + (active ? 'font-semibold text-[var(--tb-text)]/80' : 'text-[var(--tb-subtle)]')} aria-hidden="true">{counts[id]}</span>}
        </button>
      })}
    </nav>
    <span role="status" className="sr-only">{syncStatus}</span>
    <div className="flex items-center gap-1 min-[840px]:mt-auto min-[840px]:border-0 min-[840px]:border-t min-[840px]:border-solid min-[840px]:border-[var(--tb-border)] min-[840px]:pt-2">
      <SyncCircleButton {...{ state, running, enabled, warnings, syncStatus, onManualSync, open }} className="min-[840px]:hidden" />
      <Button tone="quiet" aria-label="待办设置" title="待办设置" disabled={!state}
        className="!min-h-7 !gap-1.5 !px-1.5 !py-0.5 !text-[12px] !font-normal min-[840px]:min-w-0 min-[840px]:flex-1 min-[840px]:!justify-start min-[840px]:!px-2"
        onClick={() => open({ type: 'settings' })}>
        <Icon name="settings" /><span className="hidden truncate min-[840px]:inline">设置</span>
      </Button>
      {state?.canUndo && <Button tone="quiet" aria-label="撤销" title="撤销完成待办 (Ctrl+Z)"
        className="!min-h-7 !px-1.5 !py-0.5 !text-[12px] !font-normal"
        onClick={() => { void call('undoTodo') }}>
        <Icon name="undo" />
      </Button>}
    </div>
    <div role="separator" tabIndex={0} aria-orientation="vertical" aria-label="调整侧栏宽度"
      aria-valuemin={SIDEBAR_MIN} aria-valuemax={SIDEBAR_MAX} aria-valuenow={sidebarWidth}
      title="拖动调整宽度，双击还原默认" data-sidebar-resizer
      onPointerDown={onResizeStart} onDoubleClick={onResizeReset}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); onResizeStep(-8) }
        else if (event.key === 'ArrowRight') { event.preventDefault(); onResizeStep(8) }
        else if (event.key === 'Home') { event.preventDefault(); onResizeReset() }
      }}
      className={'group/resizer absolute inset-y-0 -right-[2px] z-20 hidden w-[5px] cursor-col-resize select-none min-[840px]:block after:absolute after:inset-y-0 after:left-[2px] after:w-[2px] after:transition-colors ' +
        (dragging ? 'after:bg-[var(--tb-warm)]' : 'hover:after:bg-[var(--tb-warm)]/65')} />
  </aside>
}

export default function DeskTodo({ invoke, onEvent, toast }: PluginUIProps) {
  const [state, setState] = useState<Snapshot>()
  const [domain, setDomain] = useState<Domain>('tasks')
  const [thinking, setThinking] = useState('thought')
  const [editor, setEditor] = useState<Editor>()
  const [error, setError] = useState('')
  const [reloading, setReloading] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState(readSidebarWidth)
  const [dragging, setDragging] = useState(false)
  const activePointerIdRef = useRef<number | null>(null)
  const cleanupDragRef = useRef<(() => void) | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const workspace = useRef<HTMLElement>(null)
  const scrollByDomain = useRef<Record<Domain, number>>({ tasks: 0, plans: 0, thinking: 0, points: 0 })
  const close = useCallback(() => setEditor(undefined), [])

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

  const quickAdd = state?.quickAdd
  useEffect(() => {
    if (quickAdd === undefined) return
    if (quickAdd < handledHotkey) handledHotkey = 0
    if (quickAdd === handledHotkey) return
    if (editor) close()
    if (domain !== 'tasks') choose('tasks')
    else if (input.current && !editor) {
      handledHotkey = quickAdd
      input.current.focus()
      input.current.scrollIntoView({ block: 'nearest' })
    }
  }, [quickAdd, domain, editor, close, choose])

  const call = useCallback<Call>((method, payload) => {
    const request = invoke(method, payload)
    void request.catch(reason => toast(errorText(reason)))
    return request
  }, [invoke, toast])

  const onManualSync = useCallback(() => {
    void call('sync').then(result => {
      const snap = result as Snapshot | undefined
      const warningCount = Object.keys(snap?.sync?.warnings ?? {}).length
      toast(warningCount > 0 ? '同步完成，存在警告' : '同步完成')
    }, () => {})
  }, [call, toast])

  const action = createActions[domain === 'thinking' ? thinking === 'journal' ? 'journal' : 'thought' : domain]

  useEffect(() => {
    if (!state || editor) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.shiftKey) return
      if (!event.ctrlKey && !event.metaKey) return
      const root = rootRef.current
      if (!root || !root.isConnected || root.closest('[hidden]') || root.offsetParent === null) return
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return
      if (document.querySelector('dialog[open]')) return
      const key = event.key.toLowerCase()
      if (key === 'z' && state.canUndo) {
        event.preventDefault()
        void call('undoTodo')
      } else if (key === 'n') {
        event.preventDefault()
        setEditor({ type: action.type })
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [state, editor, call, action.type])

  return <div ref={rootRef} className={'flex h-full min-h-full min-w-0 flex-col overflow-hidden bg-[var(--tb-bg)] font-[family-name:var(--tb-font)] min-[840px]:flex-row' + (dragging ? ' select-none cursor-col-resize' : '')} data-desk-todo>
    <WorkspaceNav {...{ state, domain, action, choose, call, onManualSync, sidebarWidth, dragging, onResizeStart, onResizeReset, onResizeStep }} open={setEditor} />
    <section ref={workspace} data-todo-workspace={domain}
      onScroll={event => { scrollByDomain.current[domain] = event.currentTarget.scrollTop }}
      className="min-h-0 min-w-0 flex-1 overflow-y-auto scroll-smooth bg-[var(--tb-bg)] px-4 py-3.5 motion-reduce:scroll-auto min-[840px]:px-5 min-[840px]:py-4 min-[1200px]:px-6">
      {error && <Card role="alert" className="mx-auto my-4 grid max-w-md justify-items-start gap-3 border-[var(--tb-danger)]/25 bg-[var(--tb-surface)]">
        <div className="flex items-center gap-2 text-[var(--tb-danger)]">
          <Icon name="alert" className="size-4" />
          <span className="text-[14px] font-semibold">无法读取待办数据</span>
        </div>
        <p className="m-0 text-[13px] leading-relaxed text-[var(--tb-muted)] [overflow-wrap:anywhere]">{error}</p>
        <Button tone="neutral" disabled={reloading} onClick={() => { void loadState() }}>
          {reloading ? '正在重试…' : '重试'}
        </Button>
      </Card>}
      {!error && !state && <p role="status" className="text-sm text-[var(--tb-muted)]">正在读取待办…</p>}
      {state && domain === 'tasks' && <Tasks {...{ state, call, input }} open={setEditor} />}
      {state && domain === 'plans' && <Plans {...{ state, call }} open={setEditor} />}
      {state && domain === 'thinking' && <Thinking {...{ state, call }} open={setEditor} mode={thinking} onMode={setThinking} />}
      {state && domain === 'points' && <Points {...{ state, call }} open={setEditor} />}
    </section>
    {editor && state && <Edit key={[editor.type, editor.id, editor.parent, editor.template].join(':')}
      {...{ editor, state, call, close }} open={setEditor} />}
  </div>
}

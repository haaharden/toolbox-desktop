import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, Card, IconButton } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Snapshot } from '../model'
import { CommandPalette } from './commandPalette'
import { Points, Thinking } from './domains'
import { PlanDrawer, TodoDrawer } from './drawer'
import { Edit } from './editors'
import { Icon } from './icons'
import { Plans } from './plans'
import { Reflections } from './reflections'
import { errorText, localDateTime } from './shared'
import type { Call, DrawerTarget, Editor, Open } from './shared'
import { taskRange, Tasks } from './tasks'
import type { QuickReminder, TaskRange } from './tasks'

const domains = [
  { id: 'tasks', title: '待办' },
  { id: 'plans', title: '规划' },
  { id: 'reflections', title: '反思' },
  { id: 'thinking', title: '思考' },
  { id: 'points', title: '积分' },
] as const
type Domain = typeof domains[number]['id']

const SIDEBAR_STORAGE_KEY = 'toolbox.todo.sidebarWidth'
const SIDEBAR_DEFAULT = 192
const SIDEBAR_MIN = 176
const SIDEBAR_MAX = 248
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

const utilityButton = 'grid size-7 shrink-0 cursor-pointer place-items-center rounded-[8px] border-0 bg-transparent p-0 text-[var(--tb-muted)] transition-[background-color,color,transform] duration-150 hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] active:scale-95 disabled:cursor-default disabled:opacity-45'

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
  state, domain, choose, call, onManualSync, onOpenPalette, open,
  sidebarWidth, collapsed, onToggleCollapsed, dragging, onResizeStart, onResizeReset, onResizeStep,
}: {
  state?: Snapshot
  domain: Domain
  choose: (id: Domain) => void
  call: Call
  onManualSync: () => void
  onOpenPalette: () => void
  open: Open
  sidebarWidth: number
  collapsed: boolean
  onToggleCollapsed: () => void
  dragging: boolean
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void
  onResizeReset: () => void
  onResizeStep: (delta: number) => void
}) {
  const docs = state?.docs
  const counts = useMemo(() => !docs ? undefined : ({
    tasks: docs.todos.todos.filter(item => live(item) && !item.done).length,
    plans: docs.todos.plans.filter(item => live(item) && !planDone(item) && item.parentId !== null && item.status !== 'archived').length,
    reflections: docs.journals.reflectionTopics.filter(item => live(item) && !item.archived).length,
    thinking: docs.thoughts.thoughts.filter(live).length,
  }), [docs])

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
    className={'relative flex min-w-0 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-2 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] px-3 py-2.5 min-[840px]:w-[var(--todo-sidebar-w)] min-[840px]:flex-nowrap min-[840px]:flex-col min-[840px]:justify-start min-[840px]:gap-3 min-[840px]:border-r min-[840px]:border-b-0 min-[840px]:py-3.5 ' +
      (collapsed ? 'min-[840px]:items-center min-[840px]:px-1.5' : 'min-[840px]:items-stretch min-[840px]:px-3')}>
    <div className={'hidden min-w-0 items-center gap-1.5 min-[840px]:flex ' + (collapsed ? 'flex-col' : '')}>
      <button type="button" aria-label="打开命令搜索" title="搜索与命令 (Ctrl+K)" data-palette-trigger disabled={!state} onClick={onOpenPalette}
        className={collapsed ? utilityButton : 'flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2 font-[inherit] text-[12px] text-[var(--tb-muted)] transition-[background-color,border-color,color] duration-150 hover:border-[var(--tb-border-strong)] hover:bg-[var(--tb-surface)] hover:text-[var(--tb-text)] disabled:opacity-45'}>
        <Icon name="search" className="size-3.5 shrink-0 text-[var(--tb-subtle)]" /><span className={'shrink-0 whitespace-nowrap' + railLabel}>搜索</span>
        {!collapsed && <kbd className="ml-auto shrink-0 whitespace-nowrap rounded-[5px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-1 py-0.5 font-[family-name:var(--tb-mono)] text-[10px] leading-none text-[var(--tb-subtle)]">Ctrl K</kbd>}
      </button>
      <button type="button" data-sidebar-toggle aria-label={collapsed ? '展开侧栏' : '折叠侧栏'} aria-expanded={!collapsed}
        onClick={onToggleCollapsed} className={utilityButton} title={collapsed ? '展开侧栏' : '折叠侧栏'}>
        <Icon name="sidebar" className={'size-4 ' + (collapsed ? '-scale-x-100' : '')} />
      </button>
    </div>

    <nav aria-label="待办主导航" className="order-last grid w-full min-w-0 grid-cols-5 gap-1 min-[840px]:order-none min-[840px]:grid-cols-1 min-[840px]:gap-1">
      {domains.map(({ id, title }) => {
        const active = id === domain
        return <button key={id} data-domain={id} aria-label={title} title={title} aria-current={active ? 'page' : undefined} type="button"
          className={'relative flex min-h-9 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-[9px] border border-solid px-1.5 font-[inherit] text-[12.5px] transition-[background-color,border-color,color,box-shadow] duration-150 motion-reduce:transition-none min-[840px]:text-[13.5px] ' +
            (collapsed ? 'min-[840px]:mx-auto min-[840px]:w-9 ' : 'min-[840px]:justify-start min-[840px]:gap-2.5 min-[840px]:px-2.5 ') +
            (active
              ? 'border-[var(--tb-border)] bg-[var(--tb-surface)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
              : 'border-transparent bg-transparent font-medium text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}
          onClick={() => choose(id)}>
          {active && !collapsed && <span aria-hidden="true" className="hidden min-[840px]:block absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-r-full bg-[var(--tb-warm)]" />}
          <Icon name={id} className={'size-[15px] max-[460px]:hidden ' + (active ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-muted)]')} />
          <span className={'truncate' + railLabel}>{title}</span>
          {counts && id !== 'points' && !collapsed && <span className={'ml-auto hidden rounded-full px-1.5 py-0.5 text-[11.5px] leading-none tabular-nums min-[840px]:inline ' + (active ? 'bg-[var(--tb-surface-2)] font-semibold text-[var(--tb-text)]' : 'text-[var(--tb-subtle)]')} aria-hidden="true">{counts[id]}</span>}
        </button>
      })}
    </nav>

    <span role="status" className="sr-only">{syncStatus}</span>

    <div className={'flex min-w-0 flex-wrap items-center gap-1 min-[840px]:mt-auto min-[840px]:border-0 min-[840px]:border-t min-[840px]:border-solid min-[840px]:border-[var(--tb-border)] min-[840px]:pt-3 ' +
      (collapsed ? 'min-[840px]:flex-col' : 'min-[840px]:flex-nowrap min-[840px]:justify-between')}>
      {vault && <button data-vault-pill type="button" aria-label="打开明文目录" title={vaultTitle} disabled={!vault.enabled} onClick={() => { void call('openVault').catch(() => {}) }}
        className="flex h-7 min-w-0 cursor-pointer items-center justify-center gap-1.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-2 font-[inherit] text-[11.5px] font-medium text-[var(--tb-muted)] shadow-[var(--tb-shadow-xs)] transition-[background-color,border-color,color] duration-150 hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-55">
        <span data-vault-dot={vault.warning ? 'warning' : vault.enabled ? 'synced' : 'off'} aria-hidden="true"
          className={'size-1.5 shrink-0 rounded-full ' + (vault.warning ? 'bg-[var(--tb-warning)]' : vault.enabled ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-subtle)]')} />
        <span className={'truncate' + railLabel}>{vault.warning ? 'Vault 警告' : vault.enabled ? '明文 Vault' : 'Vault 关闭'}</span>
        {collapsed && <Icon name="folder" className="hidden size-3.5 min-[840px]:block" />}
      </button>}

      <div className={'flex shrink-0 items-center gap-0.5 ' + (collapsed ? 'min-[840px]:flex-col' : '')}>
        <button type="button" aria-label="搜索" title="搜索与命令 (Ctrl+K)" disabled={!state} onClick={onOpenPalette} className={utilityButton + ' min-[840px]:hidden'}>
          <Icon name="search" className="size-3.5" />
        </button>
        <SyncButton {...{ state, running, enabled, warnings, syncStatus, onManualSync, open }} />
        <button type="button" aria-label="待办设置" title="待办设置" disabled={!state} onClick={() => open({ type: 'settings' })} className={utilityButton}>
          <Icon name="settings" className="size-3.5" />
        </button>
      </div>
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
      className={'group/resizer absolute inset-y-0 right-0 z-20 hidden w-[5px] cursor-col-resize select-none min-[840px]:block after:absolute after:inset-y-0 after:right-0 after:w-[2px] after:transition-colors ' +
        (dragging ? 'after:bg-[var(--tb-control-border)]' : 'hover:after:bg-[var(--tb-control-border)]')} />}
  </aside>
}

function DueAlertsBanner({ state, call, toast, onFocusReflection, onOpenTodo }: {
  state: Snapshot
  call: Call
  toast: PluginUIProps['toast']
  onFocusReflection: () => void
  onOpenTodo: (id: string) => void
}) {
  const { dueAlerts, today } = state
  const [busyIds, setBusyIds] = useState<string[]>([])
  const hasAlerts = Boolean(dueAlerts.reflection) || dueAlerts.habits.length > 0 || dueAlerts.todos.length > 0
  if (!hasAlerts) return null

  const runBusy = (key: string, op: () => Promise<unknown>) => {
    setBusyIds(ids => [...ids, key])
    void op().catch(() => {}).finally(() => setBusyIds(ids => ids.filter(id => id !== key)))
  }

  return <div data-due-alerts role="region" aria-label="到期提醒"
    className="mb-3.5 grid min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-warm-border)] bg-[linear-gradient(90deg,var(--tb-warm-surface)_0%,var(--tb-surface)_42%)] shadow-[var(--tb-shadow-sm)] [&>*+*]:border-0 [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-[var(--tb-warm-border)]/40">
    {dueAlerts.reflection && <div data-due-alert="reflection" className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 py-2.5">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]">
          <Icon name="bell" className="size-3.5" />
        </span>
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-[13px] font-semibold text-[var(--tb-text)]">今晚反思</span>
          <span className="rounded-full border border-solid border-[var(--tb-warm-border)]/70 bg-[var(--tb-surface)] px-1.5 py-[1px] text-[11px] font-medium tabular-nums text-[var(--tb-warm)]">
            {dueAlerts.reflection.time}
          </span>
          <span className="text-[12.5px] text-[var(--tb-muted)] [overflow-wrap:anywhere]">
            {dueAlerts.reflection.totalCount > 0 ? `还有 ${dueAlerts.reflection.pendingCount} 个主题待记录` : '花几分钟记录今天的反思'}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button tone="warm" className="!min-h-[26px] !rounded-[7px] !px-2.5 !py-0.5 !text-[12px]" onClick={onFocusReflection}>
          去反思
        </Button>
        <IconButton label="关闭反思提醒" title="关闭提醒" className="!size-6 !min-h-6"
          onClick={() => { void call('dismissAlert', { kind: 'reflection' }).catch(() => {}) }}>
          <Icon name="close" className="size-3.5" />
        </IconButton>
      </div>
    </div>}

    {dueAlerts.habits.map(alert => {
      const busy = busyIds.includes('habit:' + alert.id)
      return <div key={alert.id} data-due-alert="habit" data-due-habit-id={alert.id}
        className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]">
            <Icon name="clock" className="size-3.5" />
          </span>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-[1px] text-[11px] font-semibold text-[var(--tb-warm)]">习惯提醒</span>
            <span className="min-w-0 text-[13px] font-medium text-[var(--tb-text)] [overflow-wrap:anywhere]">{alert.name}</span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button tone="neutral" disabled={busy}
            className="!min-h-[26px] !rounded-[7px] !border-[var(--tb-warm-border)] !bg-[var(--tb-surface)] !px-2.5 !py-0.5 !text-[12px] !font-semibold !text-[var(--tb-warm)] enabled:hover:!bg-[var(--tb-warm-surface)]"
            onClick={() => runBusy('habit:' + alert.id, () => call('checkHabit', { id: alert.id, day: today }).then(() => toast('已打卡')))}>
            <Icon name="check" className="size-3" />打卡
          </Button>
          <IconButton label={'关闭习惯提醒 ' + alert.name} title="关闭提醒" className="!size-6 !min-h-6" disabled={busy}
            onClick={() => { void call('dismissAlert', { kind: 'habit', id: alert.id }).catch(() => {}) }}>
            <Icon name="close" className="size-3.5" />
          </IconButton>
        </div>
      </div>
    })}

    {dueAlerts.todos.map(alert => {
      const busy = busyIds.includes('todo:' + alert.id)
      return <div key={alert.id} data-due-alert="todo" data-due-todo-id={alert.id}
        className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center rounded-[7px] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]">
            <Icon name={alert.strongAlert ? 'alert' : 'clock'} className="size-3.5" />
          </span>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="shrink-0 rounded-full bg-[var(--tb-warm-surface)] px-1.5 py-[1px] text-[11px] font-semibold text-[var(--tb-warm)]">待办提醒</span>
            <button type="button" onClick={() => onOpenTodo(alert.id)}
              className="min-w-0 cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-[13px] font-medium text-[var(--tb-text)] [overflow-wrap:anywhere] hover:underline">
              {alert.text}
            </button>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button tone="neutral" disabled={busy}
            className="!min-h-[26px] !rounded-[7px] !px-2 !py-0.5 !text-[12px]"
            onClick={() => runBusy('todo:' + alert.id, () => call('toggleTodo', { id: alert.id, done: true }).then(() => toast('已完成')))}>
            完成
          </Button>
          <Button tone="quiet" disabled={busy}
            className="!min-h-[26px] !rounded-[7px] !px-2 !py-0.5 !text-[12px]"
            onClick={() => runBusy('todo:' + alert.id, () => call('snoozeTodo', { id: alert.id, mode: '15m' }).then(() => toast('已延后 15 分钟')))}>
            15分后
          </Button>
          <IconButton label={'关闭待办提醒 ' + alert.text} title="关闭提醒" className="!size-6 !min-h-6" disabled={busy}
            onClick={() => { void call('dismissAlert', { kind: 'todo', id: alert.id }).catch(() => {}) }}>
            <Icon name="close" className="size-3.5" />
          </IconButton>
        </div>
      </div>
    })}
  </div>
}

export default function DeskTodo({ invoke, onEvent, toast }: PluginUIProps) {
  const [state, setState] = useState<Snapshot>()
  const [domain, setDomain] = useState<Domain>('tasks')
  const [range, setRange] = useState<TaskRange>('today')
  const [planSelected, setPlanSelected] = useState('')
  const [thoughtSelected, setThoughtSelected] = useState('')
  const [editor, setEditor] = useState<Editor>()
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [quickReminder, setQuickReminder] = useState<QuickReminder>()
  const [focusRequest, requestCaptureFocus] = useState(0)
  const [reflectionFocusRequest, requestReflectionFocus] = useState(0)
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
  const scrollByDomain = useRef<Record<Domain, number>>({ tasks: 0, plans: 0, reflections: 0, thinking: 0, points: 0 })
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
    if (domain !== 'tasks') choose('tasks')
    requestCaptureFocus(value => value + 1)
  }, [domain, choose, closeEditor, closeDrawer])

  const focusTodayReflection = useCallback(() => {
    closeEditor()
    closeDrawer()
    setPaletteOpen(false)
    if (domain !== 'reflections') {
      setRange('today')
      if (domain !== 'tasks') choose('tasks')
    }
    requestReflectionFocus(value => value + 1)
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



  const onManualSync = useCallback(() => {
    void call('sync').then(result => {
      const snap = result as Snapshot | undefined
      const warningCount = Object.keys(snap?.sync?.warnings ?? {}).length
      toast(warningCount > 0 ? '同步完成，存在警告' : '同步完成')
    }, () => {})
  }, [call, toast])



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
      if (key === 'z' && state.canUndo) {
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
    openSettings: () => setEditor({ type: 'settings' }),
    navigate: (next: Domain) => { closeDrawer(); choose(next) },
    startFocus: () => {
      closeDrawer()
      choose('tasks')
      void call('standaloneFocus', { action: 'start' }).catch(() => {})
    },
    openVault: () => { void call('openVault').catch(() => {}) },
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
      setPlanSelected(row.parentId ?? row.id)
      choose('plans')
      setDrawer({ kind: 'plan', id })
    },
    openThought: (id: string) => { closeDrawer(); choose('thinking'); setThoughtSelected(id) },
  }), [state, choose, closeDrawer, call, focusQuickCapture, onManualSync])

  return <div ref={rootRef} className={'flex h-full min-h-full min-w-0 flex-col overflow-hidden bg-[var(--tb-bg)] font-[family-name:var(--tb-font)] min-[840px]:flex-row' + (dragging ? ' select-none cursor-col-resize' : '')} data-desk-todo>
    <WorkspaceNav {...{
      state, domain, choose, call, onManualSync, sidebarWidth, collapsed, onToggleCollapsed, dragging,
      onResizeStart, onResizeReset, onResizeStep,
    }} onOpenPalette={() => setPaletteOpen(true)} open={setEditor} />

    <section ref={workspace} data-todo-workspace={domain}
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
      {state && <DueAlertsBanner state={state} call={call} toast={toast} onFocusReflection={focusTodayReflection} onOpenTodo={paletteActions.openTodo} />}
      {state && domain === 'tasks' && <Tasks {...{ state, call, input, toast, draft, range, focusRequest, reflectionFocusRequest }} open={setEditor} openDrawer={setDrawer}
        onRange={setRange} onDraft={setDraft} selection={quickReminder} onReminder={setQuickReminder} manageReflections={() => choose('reflections')} />}
      {state && domain === 'plans' && <Plans {...{ state, call, toast }} selected={planSelected} onSelect={setPlanSelected} open={setEditor} openDrawer={setDrawer} />}
      {state && domain === 'reflections' && <Reflections {...{ state, call, toast }} focusRequest={reflectionFocusRequest} open={setEditor} />}
      {state && domain === 'thinking' && <Thinking {...{ state, call, toast }} open={setEditor} selected={thoughtSelected} onSelect={setThoughtSelected} />}
      {state && domain === 'points' && <Points {...{ state, call, toast }} open={setEditor} />}
      </div>
    </section>

    {state && drawer?.kind === 'todo' && <TodoDrawer key={'todo:' + drawer.id} todoId={drawer.id} state={state} call={call}
      onClose={closeDrawer} open={setEditor} openDrawer={setDrawer} />}
    {state && drawer?.kind === 'plan' && <PlanDrawer key={'plan:' + drawer.id} planId={drawer.id} state={state} call={call} onClose={closeDrawer} />}

    {/* Global Ctrl+K Command Palette */}
    {state && <CommandPalette open={paletteOpen} state={state} onClose={() => setPaletteOpen(false)} actions={paletteActions} />}

    {/* Modal Dialogs for Creation & Settings */}
    {editor && state && <Edit key={[editor.type, editor.id, editor.parent, editor.date].join(':')}
      {...{ editor, state, call }} close={closeEditor} />}
  </div>
}

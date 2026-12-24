import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button, EmptyState, ToastHost } from '@toolbox/ui'
import type { ToastMessage } from '@toolbox/ui'
import type { ResolvedTheme, ToastInput } from '@toolbox/sdk'
import type { Destination, HostSnapshot, InstalledPlugin, WindowState } from '../bridge'
import { HostIcon } from './icons'
import { GlobalSettings, Management, message } from './Management'
import { PluginSurface } from './PluginSurface'
import { TopBar } from './TopBar'

const host = window.toolboxHost
const dark = matchMedia('(prefers-color-scheme: dark)')
const initialWindowState: WindowState = { maximized: false, fullscreen: false }

type Badge = { revision: string; value: string | number | undefined; live: boolean }

function App() {
  useEffect(() => {
    const resume = () => { void host.cloud('sync') }
    window.addEventListener('online', resume)
    return () => window.removeEventListener('online', resume)
  }, [])
  const [snapshot, setSnapshot] = useState<HostSnapshot>()
  const [selection, setSelection] = useState<Destination>()
  const [systemDark, setSystemDark] = useState(dark.matches)
  const [messages, setMessages] = useState<ToastMessage[]>([])
  const [mounted, setMounted] = useState(new Map<string, string>())
  const [readySurfaces, setReadySurfaces] = useState(new Set<string>())
  const rendererSignalled = useRef(false)
  const surfaceReady = useCallback((revision: string) => {
    if (!rendererSignalled.current) setReadySurfaces(old => old.has(revision) ? old : new Set(old).add(revision))
  }, [])
  const [badges, setBadges] = useState(new Map<string, Badge>())
  const revisions = useRef(new Map<string, string>())
  const scroll = useRef(new Map<string, number>())
  const viewport = useRef<HTMLElement>(null)
  const serial = useRef(0)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const destination = useRef(0)
  const setBadge = useCallback((id: string, revision: string, value: unknown, live: boolean) => {
    if (typeof value !== 'string' && typeof value !== 'number' && value !== undefined) return
    setBadges(current => {
      if (!live && current.get(id)?.revision === revision && current.get(id)?.live) return current
      return new Map(current).set(id, { revision, value, live })
    })
  }, [])
  const initialBadge = useCallback(({ id, revision }: InstalledPlugin, value: unknown) => {
    if (revisions.current.get(id) === revision) setBadge(id, revision, value, false)
  }, [setBadge])
  const dismiss = useCallback((id: number) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setMessages(old => old.filter(item => item.id !== id))
  }, [])
  useEffect(() => {
    const clear = () => { for (const id of timers.current.keys()) dismiss(id) }
    window.addEventListener('toolbox:clear-feedback', clear)
    return () => window.removeEventListener('toolbox:clear-feedback', clear)
  }, [dismiss])
  const toast = useCallback((input: ToastInput) => {
    const { text, action, durationMs } = typeof input === 'string' ? { text: input } : input
    const id = ++serial.current
    if (timers.current.size >= 3) {
      const oldest = timers.current.keys().next().value
      if (oldest !== undefined) dismiss(oldest)
    }
    timers.current.set(id, setTimeout(() => dismiss(id), durationMs ?? (action ? 5000 : 3200)))
    setMessages(old => [...old, { id, text, action }])
  }, [dismiss])

  useEffect(() => {
    let received = false
    let live = true
    const accept = (data: HostSnapshot) => {
      received = true
      const enabled = new Map(data.plugins.filter(plugin => plugin.enabled).map(({ id, revision }) => [id, revision]))
      for (const [id, revision] of revisions.current) {
        if (enabled.get(id) !== revision) scroll.current.delete(revision)
      }
      revisions.current = enabled
      setMounted(current => new Map([...current].filter(([id, revision]) => enabled.get(id) === revision)))
      setBadges(current => new Map([...current].filter(([id, badge]) => enabled.get(id) === badge.revision)))
      setSnapshot(data)
      if (data.destinationId !== destination.current) {
        destination.current = data.destinationId
        setSelection(data.destination)
      }
    }
    const unsubscribe = host.subscribe(accept)
    const unsubscribeEvents = host.subscribeEvents((id, event, value) => {
      const revision = revisions.current.get(id)
      if (revision && event === 'badge') setBadge(id, revision, value, true)
    })
    void host.snapshot().then(data => { if (live && !received) accept(data) }).catch(error => { if (live) toast(message(error)) })
    const preference = () => setSystemDark(dark.matches)
    dark.addEventListener('change', preference)
    return () => {
      live = false
      unsubscribe()
      unsubscribeEvents()
      dark.removeEventListener('change', preference)
      for (const timer of timers.current.values()) clearTimeout(timer)
      timers.current.clear()
    }
  }, [setBadge, toast])

  const mode = snapshot?.settings.theme ?? 'system'
  const theme: ResolvedTheme = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode
  useLayoutEffect(() => { document.documentElement.dataset.theme = mode }, [mode])
  const panel = selection && 'panel' in selection ? selection.panel : undefined
  const plugins = snapshot?.plugins ?? []
  const updates = snapshot?.updates
  const hasAnyUpdate = updates?.host.isNewer ?? false
  const plugin = panel ? undefined : (selection && 'pluginId' in selection
    ? plugins.find(item => item.id === selection.pluginId && item.enabled) : undefined) ?? plugins.find(item => item.enabled)
  const { id: activeId, revision: activeRevision } = plugin ?? {}
  const lastActiveId = useRef<string | undefined>(undefined)
  const returnPlugin = plugins.find(item => item.enabled && item.id === lastActiveId.current) ?? plugins.find(item => item.enabled)
  const page = activeRevision ?? panel ?? 'home'
  useLayoutEffect(() => {
    if (activeId && activeRevision) {
      lastActiveId.current = activeId
      setMounted(current => current.get(activeId) === activeRevision ? current : new Map(current).set(activeId, activeRevision))
    }
    if (viewport.current) viewport.current.scrollTop = scroll.current.get(page) ?? 0
  }, [activeId, activeRevision, page])

  const initialContentReady = Boolean(snapshot && (!activeRevision || readySurfaces.has(activeRevision)))
  useEffect(() => {
    if (!initialContentReady || rendererSignalled.current) return
    let afterPaint = 0
    const frame = requestAnimationFrame(() => {
      afterPaint = requestAnimationFrame(() => {
        rendererSignalled.current = true
        void host.rendererReady().catch(console.warn)
      })
    })
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(afterPaint) }
  }, [initialContentReady, page])

  const badgeValues = useMemo(() => Object.fromEntries([...badges].map(([id, badge]) => [id, badge.value])), [badges])

  return <div data-maximized={snapshot?.windowState.maximized ? 'true' : 'false'}
    className="relative flex size-full flex-col overflow-hidden bg-[var(--tb-bg)]">
    <TopBar plugins={plugins} pluginId={activeId} panel={panel}
      badges={badgeValues}
      hasAnyUpdate={hasAnyUpdate} state={snapshot?.windowState ?? initialWindowState}
      open={pluginId => setSelection({ pluginId })} navigate={next => setSelection({ panel: next })} />
    <main ref={viewport} className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--tb-bg)]"
      onScroll={event => scroll.current.set(page, event.currentTarget.scrollTop)}>
      {plugins.map(item => item.enabled && (item.revision === activeRevision || mounted.get(item.id) === item.revision) &&
        <div key={item.revision} hidden={item.revision !== activeRevision} className="h-full">
          <PluginSurface plugin={item} {...{ theme, toast, initialBadge, surfaceReady }} />
        </div>)}
      {snapshot && (panel === 'plugins' ? <Management plugins={plugins} updates={snapshot.updates} updateRepo={snapshot.settings.updateRepo} toast={toast} />
        : panel === 'settings' ? <GlobalSettings dark={theme === 'dark'} back={returnPlugin ? () => setSelection({ pluginId: returnPlugin.id }) : undefined} cloud={snapshot.cloud} settings={snapshot.settings} dataDir={snapshot.dataDir} toast={toast} />
        : !plugin && <div className="mx-auto max-w-2xl px-6 py-8">
          <EmptyState title="打开你的工具箱" description="在插件管理中启用内置插件，即可从顶栏打开。"
            icon={<HostIcon name="packagePlus" size={19} strokeWidth={1.6} />} action={<Button tone="primary" onClick={() => setSelection({ panel: 'plugins' })}>插件管理</Button>} />
        </div>)}
    </main>
    <ToastHost {...{ messages, dismiss }} dismissLabel="关闭提示" />
  </div>
}

createRoot(document.querySelector('[data-toolbox-root]')!).render(<App />)

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { Copy, Maximize2, Minimize2, Minus, PackagePlus, Square, X } from 'lucide-react'
import { Button, EmptyState, ToastHost } from '@toolbox/ui'
import type { ResolvedTheme } from '@toolbox/sdk'
import type { Destination, HostSnapshot, InstalledPlugin, Panel, WindowState } from '../bridge'
import { GlobalSettings, Management, message } from './Management'
import { evictPluginSurfaces, PluginSurface } from './PluginSurface'
import { PluginVerticalRail } from './PluginVerticalRail'

const host = window.toolboxHost
const dark = matchMedia('(prefers-color-scheme: dark)')
const panelNames = { plugins: '插件管理', settings: '全局设置' }
const initialWindowState: WindowState = { maximized: false, fullscreen: false }

type Badge = { revision: string; value: string | number | undefined; live: boolean }

function CaptionButton({ label, action, children, close, disabled }: {
  label: string; action: () => Promise<void>; children: ReactNode; close?: boolean; disabled?: boolean
}) {
  const hover = close
    ? 'hover:bg-[#C83A3A] hover:text-white'
    : 'enabled:hover:bg-[var(--tb-surface-2)] enabled:hover:text-[var(--tb-text)]'
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={() => void action()}
    className={'grid h-full w-10 place-items-center border-0 bg-transparent text-[var(--tb-muted)] transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-offset-[-3px] disabled:opacity-30 ' + hover}>
    {children}
  </button>
}

function Titlebar({ panel, state }: { panel?: Panel; state: WindowState }) {
  return <header className="flex h-[38px] shrink-0 select-none items-center justify-between border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] pl-3.5 [-webkit-app-region:drag]"
    onDoubleClick={() => void host.toggleMaximize()}>
    <div className="flex min-w-0 items-center gap-2">
      <svg aria-hidden="true" className="size-5 shrink-0" viewBox="0 0 24 24">
        <path fill="#D46D39" d="M5.2,7.4 C4.1,7.7 3.5,8.8 3.8,9.9 L5.7,17.3 C6.0,18.4 7.1,19.0 8.2,18.7 L12.8,17.5 L11.5,16.9 C9.6,16.4 8.5,14.5 9.0,12.6 L10.2,6.2 Z" />
        <path fill="currentColor" fillRule="evenodd" d="M10.4,4.9 L18.0,6.6 C19.3,6.9 20.1,8.2 19.8,9.5 L18.1,17.1 C17.8,18.4 16.5,19.2 15.2,18.9 L7.6,17.2 C6.3,16.9 5.5,15.6 5.8,14.3 L7.5,6.7 C7.8,5.4 9.1,4.6 10.4,4.9 Z M13.4,8.6 Q13.1,11.3 15.6,12.3 Q12.9,12.1 12.1,14.9 Q12.4,12.2 9.9,11.2 Q12.6,11.4 13.4,8.6 Z" />
      </svg>
      <span className="text-[12.5px] font-medium tracking-[-0.01em] text-[var(--tb-text)]">Toolbox</span>
      {panel && <span className="ml-1 truncate border-0 border-l border-solid border-[var(--tb-border-strong)] pl-2.5 text-[12px] text-[var(--tb-muted)]">{panelNames[panel]}</span>}
    </div>
    <div className="flex h-full shrink-0 [-webkit-app-region:no-drag]" onDoubleClick={event => event.stopPropagation()}>
      <CaptionButton label={state.fullscreen ? '退出全屏 (F11)' : '全屏 (F11)'} action={host.toggleFullscreen}>
        {state.fullscreen ? <Minimize2 size={13} strokeWidth={1.6} /> : <Maximize2 size={13} strokeWidth={1.6} />}
      </CaptionButton>
      <CaptionButton label="最小化" action={host.minimize}><Minus size={14} strokeWidth={1.6} /></CaptionButton>
      <CaptionButton label={state.maximized ? '还原' : '最大化'} action={host.toggleMaximize} disabled={state.fullscreen}>
        {state.maximized ? <Copy size={12.5} strokeWidth={1.6} /> : <Square size={12} strokeWidth={1.6} />}
      </CaptionButton>
      <CaptionButton label="关闭并退出" action={host.close} close><X size={15} strokeWidth={1.6} /></CaptionButton>
    </div>
  </header>
}

function App() {
  const [snapshot, setSnapshot] = useState<HostSnapshot>()
  const [selection, setSelection] = useState<Destination>()
  const [systemDark, setSystemDark] = useState(dark.matches)
  const [messages, setMessages] = useState<{ id: number; text: string }[]>([])
  const [mounted, setMounted] = useState(new Map<string, string>())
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
  const toast = useCallback((text: string) => {
    const id = ++serial.current
    setMessages(old => [...old.slice(-2), { id, text }])
    timers.current.set(id, setTimeout(() => dismiss(id), 5000))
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
      evictPluginSurfaces(enabled)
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
    }
  }, [setBadge, toast])

  const mode = snapshot?.settings.theme ?? 'system'
  const theme: ResolvedTheme = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode
  useLayoutEffect(() => { document.documentElement.dataset.theme = mode }, [mode])
  const panel = selection && 'panel' in selection ? selection.panel : undefined
  const plugins = snapshot?.plugins ?? []
  const plugin = panel ? undefined : (selection && 'pluginId' in selection
    ? plugins.find(item => item.id === selection.pluginId && item.enabled) : undefined) ?? plugins.find(item => item.enabled)
  const { id: activeId, revision: activeRevision } = plugin ?? {}
  const page = activeRevision ?? panel ?? 'home'
  useLayoutEffect(() => {
    if (activeId && activeRevision) {
      setMounted(current => current.get(activeId) === activeRevision ? current : new Map(current).set(activeId, activeRevision))
    }
    if (viewport.current) viewport.current.scrollTop = scroll.current.get(page) ?? 0
  }, [activeId, activeRevision, page])

  return <div className="relative flex size-full flex-col overflow-hidden bg-[var(--tb-bg)]">
    <Titlebar panel={panel} state={snapshot?.windowState ?? initialWindowState} />
    <div className="flex min-h-0 flex-1">
      <PluginVerticalRail plugins={plugins} pluginId={activeId} panel={panel}
        badges={Object.fromEntries([...badges].map(([id, badge]) => [id, badge.value]))}
        open={pluginId => setSelection({ pluginId })} navigate={next => setSelection({ panel: next })} />
      <main ref={viewport} className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto bg-[var(--tb-bg)]"
        onScroll={event => scroll.current.set(page, event.currentTarget.scrollTop)}>
        {plugins.map(item => item.enabled && (item.revision === activeRevision || mounted.get(item.id) === item.revision) &&
          <div key={item.revision} hidden={item.revision !== activeRevision} className="h-full">
            <PluginSurface plugin={item} {...{ theme, toast, initialBadge }} />
          </div>)}
        {snapshot && (panel === 'plugins' ? <Management {...{ plugins, toast }} />
          : panel === 'settings' ? <GlobalSettings settings={snapshot.settings} dataDir={snapshot.dataDir} toast={toast} />
          : !plugin && <div className="mx-auto max-w-2xl px-8 py-12">
            <EmptyState title="打开你的工具箱" description={plugins.length ? '在插件管理中启用插件，即可从侧栏打开。' : '安装一个签名插件，即可从侧栏打开。'}
              icon={<PackagePlus size={19} strokeWidth={1.6} />} action={<Button tone="primary" onClick={() => setSelection({ panel: 'plugins' })}>插件管理</Button>} />
          </div>)}
      </main>
    </div>
    <ToastHost {...{ messages, dismiss }} dismissLabel="关闭提示" />
  </div>
}

createRoot(document.querySelector('[data-toolbox-root]')!).render(<App />)

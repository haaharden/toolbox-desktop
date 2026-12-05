import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Minus, PackagePlus, Pin, PinOff } from 'lucide-react'
import { Button, Card, EmptyState, IconButton, ToastHost } from '@toolbox/ui'
import type { ResolvedTheme } from '@toolbox/sdk'
import type { Destination, HostSnapshot, InstalledPlugin } from '../bridge'
import { GlobalSettings, Management, message } from './Management'
import { importUI, PluginSurface } from './PluginSurface'
import { PluginVerticalRail } from './PluginVerticalRail'

const host = window.toolboxHost
const dark = matchMedia('(prefers-color-scheme: dark)')

function useBadges(plugins: InstalledPlugin[] | undefined) {
  const revisions = useRef(new Map<string, string>())
  const [badges, setBadges] = useState<Record<string, string | number | undefined>>({})
  const update = useCallback((id: string, value: unknown) => {
    if (typeof value === 'string' || typeof value === 'number' || value === undefined) setBadges(old => ({ ...old, [id]: value }))
  }, [])
  useEffect(() => host.subscribeEvents((id, event, value) => { if (event === 'badge') update(id, value) }), [update])
  useEffect(() => {
    const active = new Set<string>()
    for (const plugin of plugins ?? []) {
      if (!plugin.enabled) continue
      const { id, revision } = plugin
      active.add(id)
      if (revisions.current.get(id) === revision) continue
      revisions.current.set(id, revision)
      update(id, undefined)
      void importUI(plugin).then(module => module.getBadge?.()).then(value => {
        if (revisions.current.get(id) === revision) update(id, value)
      }).catch(() => {})
    }
    for (const id of revisions.current.keys()) if (!active.has(id)) revisions.current.delete(id)
  }, [plugins, update])
  return badges
}

function App() {
  const [snapshot, setSnapshot] = useState<HostSnapshot>()
  const [selection, setSelection] = useState<Destination>()
  const [systemDark, setSystemDark] = useState(dark.matches)
  const [messages, setMessages] = useState<{ id: number; text: string }[]>([])
  const serial = useRef(0)
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>())
  const destination = useRef(0)
  const badges = useBadges(snapshot?.plugins)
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
      setSnapshot(data)
      if (data.destinationId !== destination.current) {
        destination.current = data.destinationId
        setSelection(data.destination)
      }
    }
    const unsubscribe = host.subscribe(accept)
    void host.snapshot().then(data => { if (live && !received) accept(data) }).catch(error => { if (live) toast(message(error)) })
    const preference = () => setSystemDark(dark.matches)
    dark.addEventListener('change', preference)
    return () => {
      live = false
      unsubscribe()
      dark.removeEventListener('change', preference)
      for (const timer of timers.current.values()) clearTimeout(timer)
    }
  }, [toast])

  const mode = snapshot?.settings.theme ?? 'system'
  const theme: ResolvedTheme = mode === 'system' ? (systemDark ? 'dark' : 'light') : mode
  useEffect(() => { document.documentElement.dataset.theme = mode }, [mode])
  const panel = selection && 'panel' in selection ? selection.panel : undefined
  const plugins = snapshot?.plugins ?? []
  const plugin = panel ? undefined : (selection && 'pluginId' in selection
    ? plugins.find(item => item.id === selection.pluginId && item.enabled) : undefined) ?? plugins.find(item => item.enabled)
  const title = panel === 'plugins' ? '插件管理' : panel === 'settings' ? '全局设置' : plugin?.name ?? 'Toolbox'
  const pinned = snapshot?.pinned ?? false

  return <div className="relative flex size-full overflow-hidden">
    <PluginVerticalRail plugins={plugins} pluginId={plugin?.id} {...{ panel, badges }}
      open={pluginId => setSelection({ pluginId })} navigate={next => setSelection({ panel: next })} />
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 [-webkit-app-region:drag]">
        <h1 className="m-0 truncate text-sm font-semibold tracking-tight">{title}</h1>
        <div className="flex shrink-0 gap-1 [-webkit-app-region:no-drag]">
          <IconButton label={pinned ? '取消固定窗口' : '固定窗口'} aria-pressed={pinned} onClick={() => host.setPinned(!pinned)}>
            {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </IconButton>
          <IconButton label="隐藏窗口" onClick={host.hide}><Minus size={17} /></IconButton>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-auto">
        {snapshot && (panel === 'plugins' ? <Management {...{ plugins, toast }} />
          : panel === 'settings' ? <GlobalSettings settings={snapshot.settings} {...{ toast }} />
          : plugin ? <PluginSurface key={plugin.id + ':' + plugin.revision} {...{ plugin, theme, toast }} />
          : <div className="p-4 sm:p-5"><Card>
            <EmptyState title="打开你的工具箱" description={plugins.length ? '在插件管理中启用插件，即可从侧栏打开。' : '安装一个签名插件，即可从侧栏打开。'}
              icon={<PackagePlus size={21} />} action={<Button tone="primary" onClick={() => setSelection({ panel: 'plugins' })}>插件管理</Button>} />
          </Card></div>)}
      </main>
    </div>
    <ToastHost {...{ messages, dismiss }} dismissLabel="关闭提示" />
  </div>
}

createRoot(document.querySelector('[data-toolbox-root]')!).render(<App />)

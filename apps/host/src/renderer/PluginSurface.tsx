import { useEffect, useMemo, useRef, useState } from 'react'
import type { DesktopPluginUI, PluginUIProps, ResolvedTheme } from '@toolbox/sdk'
import { Button, EmptyState, ErrorBoundary } from '@toolbox/ui'
import type { InstalledPlugin } from '../bridge'
import { pluginUI } from './registry'

const host = window.toolboxHost
const windowControls = {
  show: host.show, hide: () => { void host.minimize() }, toggle: host.toggle,
}

type SurfaceProps = {
  plugin: InstalledPlugin
  theme: ResolvedTheme
  toast: PluginUIProps['toast']
  initialBadge: (plugin: InstalledPlugin, value: unknown) => void
  surfaceReady: (revision: string) => void
}

function Surface({ plugin, theme, toast, initialBadge, surfaceReady }: SurfaceProps) {
  const [loaded, setLoaded] = useState<DesktopPluginUI>()
  const [error, setError] = useState<Error>()
  const initialRequests = useRef<Set<Promise<unknown>> | null>(new Set())
  const { id, revision } = plugin
  useEffect(() => {
    let live = true
    const load = async () => {
      const loader = Object.hasOwn(pluginUI, id) ? pluginUI[id] : undefined
      if (!loader) throw new Error('插件未注册界面组件')
      const [module] = await Promise.all([loader(), host.activate(id, revision)])
      if (!live) return
      if (!module.default) throw new Error('插件未导出界面组件')
      setLoaded(module)
      if (module.getBadge) {
        void Promise.resolve().then(module.getBadge).then(value => {
          if (live) initialBadge(plugin, value)
        }).catch(() => {})
      }
    }
    void load().catch(reason => { if (live) setError(reason instanceof Error ? reason : new Error(String(reason))) })
    return () => { live = false }
  }, [id, revision, initialBadge])

  const props = useMemo<PluginUIProps>(() => ({
    pluginId: id, theme, toast,
    invoke: (method, data) => {
      const response = host.invoke(id, revision, method, data)
      initialRequests.current?.add(response)
      return response
    },
    onEvent: (event, handler) => host.subscribeEvents((pluginId, name, data) => { if (pluginId === id && name === event) handler(data) }),
    windowControls,
  }), [id, revision, theme, toast])
  useEffect(() => {
    if (!loaded) return
    let live = true
    // Children have run their mount effects. Wait for initial data RPCs without
    // treating subsequent plugin activity as part of startup.
    const requests = initialRequests.current ?? []
    initialRequests.current = null
    void Promise.allSettled(requests).then(() => { if (live) surfaceReady(revision) })
    return () => { live = false }
  }, [loaded, revision, surfaceReady])
  if (error) throw error
  return loaded ? <div className="h-full min-h-full min-w-0"><loaded.default {...props} /></div>
    : <p role="status" className="m-0 p-4 text-sm text-[var(--tb-muted)]">正在打开插件…</p>
}

function SurfaceFailure({ error, retry, revision, surfaceReady }: {
  error: Error; retry: () => void; revision: string; surfaceReady: SurfaceProps['surfaceReady']
}) {
  useEffect(() => { surfaceReady(revision) }, [surfaceReady, revision])
  return <EmptyState title="插件打开失败" description={error.message} action={<Button onClick={retry}>重试</Button>} />
}

export function PluginSurface(props: SurfaceProps) {
  const [retry, setRetry] = useState(0)
  return <ErrorBoundary key={retry} fallback={error => <SurfaceFailure error={error} revision={props.plugin.revision}
    surfaceReady={props.surfaceReady} retry={() => setRetry(value => value + 1)} />
  }><Surface {...props} /></ErrorBoundary>
}

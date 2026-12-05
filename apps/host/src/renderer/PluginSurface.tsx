import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DesktopPluginUI, PluginUIProps, ResolvedTheme } from '@toolbox/sdk'
import { Button, Card, EmptyState, ErrorBoundary } from '@toolbox/ui'
import type { InstalledPlugin } from '../bridge'
import { registerTailwindProperties, sharedStyles } from './runtime'

const host = window.toolboxHost
const imports = new Map<string, { revision: string; module: Promise<DesktopPluginUI> }>()

function urlFor(plugin: InstalledPlugin, path: string, retry = 0) {
  const url = new URL(path, 'toolbox-plugin://' + plugin.id + '/')
  url.searchParams.set('rev', plugin.revision)
  if (retry) url.searchParams.set('retry', String(retry))
  return url.href
}

export function importUI(plugin: InstalledPlugin, retry = 0) {
  const saved = imports.get(plugin.id)
  const revision = plugin.revision + ':' + retry
  if (saved?.revision === revision) return saved.module
  const module: Promise<DesktopPluginUI> = import(/* @vite-ignore */ urlFor(plugin, plugin.uiEntry, retry))
  imports.set(plugin.id, { revision, module })
  return module
}

function Surface({ plugin, theme, toast, retry }: { plugin: InstalledPlugin; theme: ResolvedTheme; toast: (message: string) => void; retry: number }) {
  const anchor = useRef<HTMLDivElement>(null)
  const [root, setRoot] = useState<ShadowRoot>()
  const [loaded, setLoaded] = useState<{ component: DesktopPluginUI['default'] }>()
  const [error, setError] = useState<Error>()
  const { id, revision, stylePath } = plugin
  useLayoutEffect(() => {
    const element = anchor.current!
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: 'open' })
    shadow.adoptedStyleSheets = [sharedStyles]
    setRoot(shadow)
  }, [])
  useEffect(() => {
    if (!root) return
    let live = true
    const load = async () => {
      await host.activate(id, revision)
      const mod = await importUI(plugin, retry)
      if (!mod.default) throw new Error('插件未导出界面组件')
      if (stylePath) {
        const response = await fetch(urlFor(plugin, stylePath))
        if (!response.ok) throw new Error('无法读取插件样式')
        const sheet = new CSSStyleSheet()
        await sheet.replace(await response.text())
        if (live) {
          registerTailwindProperties(sheet)
          root.adoptedStyleSheets = [sharedStyles, sheet]
        }
      }
      if (live) setLoaded({ component: mod.default })
    }
    void load().catch(reason => { if (live) setError(reason instanceof Error ? reason : new Error(String(reason))) })
    return () => { live = false; host.setBlurLock(false) }
  }, [id, revision, stylePath, root, retry])

  const props = useMemo<PluginUIProps>(() => ({
    pluginId: id, theme, toast,
    invoke: (method, data) => host.invoke(id, revision, method, data),
    onEvent: (event, handler) => host.subscribeEvents((pluginId, name, data) => { if (pluginId === id && name === event) handler(data) }),
    setBlurLock: host.setBlurLock,
    windowControls: { show: host.show, hide: host.hide, toggle: host.toggle, setPinned: host.setPinned },
  }), [id, revision, theme, toast])
  if (error) throw error
  return <>
    <div ref={anchor} className={loaded ? 'min-h-full min-w-0' : 'min-w-0'} />
    {root && loaded ? createPortal(<loaded.component {...props} />, root) : <p role="status" className="m-0 p-4 text-sm text-[var(--tb-muted)]">正在打开插件…</p>}
  </>
}

export function PluginSurface({ plugin, theme, toast }: { plugin: InstalledPlugin; theme: ResolvedTheme; toast: (message: string) => void }) {
  const [retry, setRetry] = useState(0)
  return <ErrorBoundary key={retry} fallback={error => <div className="p-4"><Card>
    <EmptyState title="插件打开失败" description={error.message} action={<Button onClick={() => setRetry(value => value + 1)}>重试</Button>} />
  </Card></div>}><Surface {...{ plugin, theme, toast, retry }} /></ErrorBoundary>
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { DesktopPluginUI, PluginUIProps, ResolvedTheme } from '@toolbox/sdk'
import { Button, Card, EmptyState, ErrorBoundary } from '@toolbox/ui'
import type { InstalledPlugin } from '../bridge'
import { registerTailwindProperties, sharedStyles } from './runtime'

const host = window.toolboxHost
const imports = new Map<string, { revision: string; retry: number; module: Promise<DesktopPluginUI> }>()
const styles = new Map<string, { id: string; revision: string; sheet: Promise<CSSStyleSheet> }>()
const windowControls = {
  show: host.show, hide: () => { void host.minimize() }, toggle: host.toggle, setPinned() {}, setBlurLock: host.setBlurLock,
}

type SurfaceProps = {
  plugin: InstalledPlugin
  theme: ResolvedTheme
  toast: (message: string) => void
  initialBadge: (plugin: InstalledPlugin, value: unknown) => void
}

export function evictPluginSurfaces(revisions: ReadonlyMap<string, string>) {
  for (const [id, entry] of imports) {
    if (revisions.get(id) !== entry.revision) imports.delete(id)
  }
  for (const [key, entry] of styles) {
    if (revisions.get(entry.id) !== entry.revision) styles.delete(key)
  }
}

function urlFor(plugin: InstalledPlugin, path: string, retry = 0) {
  const url = new URL(path, 'toolbox-plugin://' + plugin.id + '/')
  url.searchParams.set('rev', plugin.revision)
  if (retry) url.searchParams.set('retry', String(retry))
  return url.href
}

function importUI(plugin: InstalledPlugin, retry: number) {
  const { id, revision } = plugin
  const saved = imports.get(id)
  if (saved?.revision === revision && saved.retry === retry) return saved.module
  const module: Promise<DesktopPluginUI> = import(/* @vite-ignore */ urlFor(plugin, plugin.uiEntry, retry)).catch(error => {
    if (imports.get(id)?.module === module) imports.delete(id)
    throw error
  })
  imports.set(id, { revision, retry, module })
  return module
}

function loadStyle(plugin: InstalledPlugin, path: string) {
  const { id, version, revision } = plugin
  const key = id + '@' + version
  const saved = styles.get(key)
  if (saved?.revision === revision) return saved.sheet
  const sheet = (async () => {
    const response = await fetch(urlFor(plugin, path))
    if (!response.ok) throw new Error('无法读取插件样式')
    const parsed = new CSSStyleSheet()
    await parsed.replace(await response.text())
    registerTailwindProperties(parsed)
    return parsed
  })().catch(error => {
    if (styles.get(key)?.sheet === sheet) styles.delete(key)
    throw error
  })
  styles.set(key, { id, revision, sheet })
  return sheet
}

function Surface({ plugin, theme, toast, initialBadge, retry }: SurfaceProps & { retry: number }) {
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
      if (!live) return
      const [mod, sheet] = await Promise.all([importUI(plugin, retry), stylePath && loadStyle(plugin, stylePath)])
      if (!live) return
      if (!mod.default) throw new Error('插件未导出界面组件')
      if (sheet) root.adoptedStyleSheets = [sharedStyles, sheet]
      setLoaded({ component: mod.default })
      if (mod.getBadge) {
        void Promise.resolve().then(mod.getBadge).then(value => {
          if (live) initialBadge(plugin, value)
        }).catch(() => {})
      }
    }
    void load().catch(reason => { if (live) setError(reason instanceof Error ? reason : new Error(String(reason))) })
    return () => { live = false }
  }, [id, revision, stylePath, root, retry, initialBadge])

  const props = useMemo<PluginUIProps>(() => ({
    pluginId: id, theme, toast,
    invoke: (method, data) => host.invoke(id, revision, method, data),
    onEvent: (event, handler) => host.subscribeEvents((pluginId, name, data) => { if (pluginId === id && name === event) handler(data) }),
    setBlurLock: host.setBlurLock, windowControls,
  }), [id, revision, theme, toast])
  if (error) throw error
  return <>
    <div ref={anchor} className={loaded ? 'h-full min-h-full min-w-0' : 'min-w-0'} />
    {root && loaded ? createPortal(<loaded.component {...props} />, root) : <p role="status" className="m-0 p-4 text-sm text-[var(--tb-muted)]">正在打开插件…</p>}
  </>
}

export function PluginSurface(props: SurfaceProps) {
  const [retry, setRetry] = useState(0)
  return <ErrorBoundary key={retry} fallback={error => <div className="p-4"><Card>
    <EmptyState title="插件打开失败" description={error.message} action={<Button onClick={() => setRetry(value => value + 1)}>重试</Button>} />
  </Card></div>}><Surface {...props} retry={retry} /></ErrorBoundary>
}

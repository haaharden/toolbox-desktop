import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { InstalledPlugin, Panel, WindowState } from '../bridge'
import { HostIcon } from './icons'
import type { HostIconName } from './icons'

const host = window.toolboxHost
const pluginIcons = new Set<HostIconName>(['box', 'briefcase', 'calendar', 'check-square', 'code', 'file-text', 'puzzle', 'sparkles', 'timer', 'wrench'])

const utilButton = 'relative grid h-[24px] w-[26px] shrink-0 cursor-pointer place-items-center rounded-[6px] border-0 bg-transparent p-0 font-[inherit] text-[var(--tb-muted)] transition-[background-color,color,box-shadow,transform] duration-150 motion-reduce:transition-none hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] active:scale-[0.96] focus-visible:outline-offset-[-2px] aria-pressed:bg-[var(--tb-surface)] aria-pressed:text-[var(--tb-text)] aria-pressed:shadow-[var(--tb-shadow-xs)]'
const scrollButton = 'grid size-[22px] shrink-0 cursor-pointer place-items-center rounded-[5px] border-0 bg-transparent p-0 text-[var(--tb-muted)] transition-colors duration-150 motion-reduce:transition-none enabled:hover:bg-[var(--tb-nav-hover)] enabled:hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-30'

export function ToolboxMark({ size = 18, className }: { size?: number; className?: string }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" className={className ? 'shrink-0 ' + className : 'shrink-0'}>
    <path fill="var(--tb-warm)" d="M5.2,7.4 C4.1,7.7 3.5,8.8 3.8,9.9 L5.7,17.3 C6.0,18.4 7.1,19.0 8.2,18.7 L12.8,17.5 L11.5,16.9 C9.6,16.4 8.5,14.5 9.0,12.6 L10.2,6.2 Z" />
    <path fill="currentColor" fillRule="evenodd" d="M10.4,4.9 L18.0,6.6 C19.3,6.9 20.1,8.2 19.8,9.5 L18.1,17.1 C17.8,18.4 16.5,19.2 15.2,18.9 L7.6,17.2 C6.3,16.9 5.5,15.6 5.8,14.3 L7.5,6.7 C7.8,5.4 9.1,4.6 10.4,4.9 Z M13.4,8.6 Q13.1,11.3 15.6,12.3 Q12.9,12.1 12.1,14.9 Q12.4,12.2 9.9,11.2 Q12.6,11.4 13.4,8.6 Z" />
  </svg>
}

export function PluginIcon({ plugin, size = 16 }: { plugin: Pick<InstalledPlugin, 'icon'>; size?: number }) {
  if (plugin.icon.trimStart().startsWith('<svg')) {
    return <img width={size} height={size} alt="" src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(plugin.icon)} />
  }
  const name = pluginIcons.has(plugin.icon as HostIconName) ? plugin.icon as HostIconName : 'puzzle'
  return <HostIcon name={name} size={size} strokeWidth={1.7} />
}

function CaptionButton({ label, action, children, close, disabled }: {
  label: string; action: () => Promise<void>; children: ReactNode; close?: boolean; disabled?: boolean
}) {
  const hover = close
    ? 'hover:bg-[#C83A3A] hover:text-white'
    : 'enabled:hover:bg-[var(--tb-surface-2)] enabled:hover:text-[var(--tb-text)]'
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={() => void action()}
    className={'grid h-full w-9 place-items-center border-0 bg-transparent text-[var(--tb-muted)] transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-offset-[-3px] disabled:opacity-30 ' + hover}>
    {children}
  </button>
}

export function TopBar({ plugins, pluginId, panel, badges, hasAnyUpdate, state, open, navigate }: {
  plugins: InstalledPlugin[]
  pluginId?: string
  panel?: Panel
  badges: Record<string, string | number | undefined>
  hasAnyUpdate: boolean
  state: WindowState
  open: (id: string) => void
  navigate: (panel: Panel) => void
}) {
  const enabledPlugins = plugins.filter(plugin => plugin.enabled)
  const stripRef = useRef<HTMLDivElement>(null)
  const [scrollState, setScrollState] = useState({ overflow: false, left: false, right: false })

  const measure = useCallback(() => {
    const el = stripRef.current
    if (!el) return
    const overflow = el.scrollWidth > el.clientWidth + 1
    const left = el.scrollLeft > 1
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setScrollState(prev => prev.overflow === overflow && prev.left === left && prev.right === right ? prev : { overflow, left, right })
  }, [])

  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    for (const child of el.children) observer.observe(child)
    return () => observer.disconnect()
  }, [measure, enabledPlugins.length, badges])

  const nudge = (delta: number) => {
    stripRef.current?.scrollBy({ left: delta, behavior: 'smooth' })
  }

  return <header data-toolbox-topbar
    className="flex h-[34px] shrink-0 select-none items-center border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] pl-2.5 text-[var(--tb-text)] [-webkit-app-region:drag]"
    onDoubleClick={() => void host.toggleMaximize()}>
    <ToolboxMark size={18} />
    <nav aria-label="Toolbox 导航" className="flex h-full min-w-0 flex-1 items-center gap-1 pl-2">
      <div className="flex min-w-0 max-w-full items-center gap-0.5 [-webkit-app-region:no-drag]" onDoubleClick={event => event.stopPropagation()}>
        {scrollState.overflow && <button type="button" aria-label="向左滚动插件栏" title="向左滚动" disabled={!scrollState.left}
          className={scrollButton} onClick={() => nudge(-140)}>
          <HostIcon name="chevronLeft" size={13} strokeWidth={1.8} />
        </button>}
        <div ref={stripRef} data-plugin-strip onScroll={measure}
          onWheel={event => {
            const el = stripRef.current
            if (!el || el.scrollWidth <= el.clientWidth + 1) return
            if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) el.scrollLeft += event.deltaY
          }}
          className="flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {enabledPlugins.map(plugin => {
            const badge = badges[plugin.id]
            return <button type="button" key={plugin.id} title={plugin.name}
              aria-label={String(badge || '') ? plugin.name + ' ' + badge : plugin.name}
              aria-pressed={plugin.id === pluginId}
              className="inline-flex h-[24px] max-w-[168px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[6px] border-0 bg-transparent px-2.5 font-[inherit] text-[12px] leading-none text-[var(--tb-muted)] transition-[background-color,color,box-shadow,transform] duration-150 motion-reduce:transition-none hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] active:scale-[0.98] focus-visible:outline-offset-[-2px] aria-pressed:bg-[var(--tb-surface)] aria-pressed:font-semibold aria-pressed:text-[var(--tb-text)] aria-pressed:shadow-[var(--tb-shadow-xs)]"
              onClick={() => open(plugin.id)}>
              <PluginIcon plugin={plugin} size={14} />
              <span className="truncate">{plugin.name}</span>
              {!!badge && <span aria-hidden="true" className="rounded-full bg-[var(--tb-warm-surface)] px-1.5 text-[12px] leading-[16px] font-semibold text-[var(--tb-warm)] tabular-nums">
                {typeof badge === 'number' && badge > 99 ? '99+' : badge}
              </span>}
            </button>
          })}
        </div>
        {scrollState.overflow && <button type="button" aria-label="向右滚动插件栏" title="向右滚动" disabled={!scrollState.right}
          className={scrollButton} onClick={() => nudge(140)}>
          <HostIcon name="chevronRight" size={13} strokeWidth={1.8} />
        </button>}
      </div>
      <div className="h-full min-w-[28px] flex-1 [-webkit-app-region:drag]" />
      <div className="flex shrink-0 items-center gap-0.5 pr-1.5 [-webkit-app-region:no-drag]" onDoubleClick={event => event.stopPropagation()}>
        <button type="button" className={utilButton} aria-label={hasAnyUpdate ? '插件管理（发现新版本）' : '插件管理'} title={hasAnyUpdate ? '插件管理（发现新版本）' : '插件管理'}
          aria-pressed={panel === 'plugins'} onClick={() => navigate('plugins')}>
          <HostIcon name="box" size={14} strokeWidth={1.7} />
          {hasAnyUpdate && <span aria-hidden="true" data-update-dot className="absolute top-0.5 right-0.5 size-[6px] rounded-full bg-[var(--tb-warm)]" />}
        </button>
        <button type="button" className={utilButton} aria-label="全局设置" title="全局设置"
          aria-pressed={panel === 'settings'} onClick={() => navigate('settings')}>
          <HostIcon name="settings" size={14} strokeWidth={1.7} />
        </button>
      </div>
    </nav>
    <span aria-hidden="true" className="h-[14px] w-px shrink-0 bg-[var(--tb-border-strong)]" />
    <div className="flex h-full shrink-0 [-webkit-app-region:no-drag]" onDoubleClick={event => event.stopPropagation()}>
      <CaptionButton label={state.fullscreen ? '退出全屏 (F11)' : '全屏 (F11)'} action={host.toggleFullscreen}>
        <HostIcon name={state.fullscreen ? 'exitFullscreen' : 'fullscreen'} size={13} strokeWidth={1.65} />
      </CaptionButton>
      <CaptionButton label="最小化" action={host.minimize}><HostIcon name="minimize" size={13} strokeWidth={1.65} /></CaptionButton>
      <CaptionButton label={state.maximized ? '还原' : '最大化'} action={host.toggleMaximize} disabled={state.fullscreen}>
        <HostIcon name={state.maximized ? 'restore' : 'maximize'} size={12} strokeWidth={1.65} />
      </CaptionButton>
      <CaptionButton label="关闭并退出" action={host.close} close><HostIcon name="close" size={14} strokeWidth={1.65} /></CaptionButton>
    </div>
  </header>
}

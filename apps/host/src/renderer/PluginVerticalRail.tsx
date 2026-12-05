import type { InstalledPlugin, Panel } from '../bridge'
import { HostIcon } from './icons'
import type { HostIconName } from './icons'

const pluginIcons = new Set<HostIconName>(['box', 'briefcase', 'calendar', 'check-square', 'code', 'file-text', 'puzzle', 'sparkles', 'timer', 'wrench'])

const railButton = 'relative mx-auto grid size-9 shrink-0 cursor-pointer place-items-center rounded-[9px] border-0 bg-transparent p-0 font-[inherit] text-[var(--tb-muted)] transition-[background-color,color,transform] duration-150 motion-reduce:transition-none hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)] active:scale-[0.96] focus-visible:outline-offset-1 aria-pressed:bg-[var(--tb-nav-active)] aria-pressed:text-[var(--tb-text)]'

export function PluginIcon({ plugin, size = 17 }: { plugin: InstalledPlugin; size?: number }) {
  if (plugin.icon.trimStart().startsWith('<svg')) {
    return <img width={size} height={size} alt="" src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(plugin.icon)} />
  }
  const name = pluginIcons.has(plugin.icon as HostIconName) ? plugin.icon as HostIconName : 'puzzle'
  return <HostIcon name={name} size={size} strokeWidth={1.7} />
}

export function PluginVerticalRail({ plugins, pluginId, panel, badges, open, navigate }: {
  plugins: InstalledPlugin[]; pluginId?: string; panel?: Panel; badges: Record<string, string | number | undefined>
  open: (id: string) => void; navigate: (panel: Panel) => void
}) {
  return <nav aria-label="Toolbox 导航" className="flex min-h-0 w-[52px] shrink-0 flex-col gap-1 overflow-hidden border-0 border-r border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] py-2.5">
    <div className="grid min-h-0 content-start gap-1.5 overflow-y-auto pb-1">
      {plugins.filter(plugin => plugin.enabled).map(plugin => {
        const badge = badges[plugin.id]
        return <button type="button" key={plugin.id} title={plugin.name} aria-label={String(badge || '') ? plugin.name + ' ' + badge : plugin.name}
          aria-pressed={plugin.id === pluginId} className={railButton} onClick={() => open(plugin.id)}>
          <PluginIcon plugin={plugin} />
          {!!badge && <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 min-w-[16px] max-w-8 truncate rounded-full bg-[var(--tb-warm)] px-1 text-center text-[12px] leading-[16px] font-semibold text-white tabular-nums">{typeof badge === 'number' && badge > 99 ? '99+' : badge}</span>}
        </button>
      })}
    </div>
    <div className="mt-auto grid gap-1.5 pt-2.5 before:mx-auto before:mb-1 before:w-5 before:border-0 before:border-t before:border-solid before:border-[var(--tb-border-strong)]">
      <button type="button" className={railButton} aria-label="插件管理" title="插件管理" aria-pressed={panel === 'plugins'} onClick={() => navigate('plugins')}>
        <HostIcon name="box" size={17} strokeWidth={1.7} />
      </button>
      <button type="button" className={railButton} aria-label="全局设置" title="全局设置" aria-pressed={panel === 'settings'} onClick={() => navigate('settings')}>
        <HostIcon name="settings" size={17} strokeWidth={1.7} />
      </button>
    </div>
  </nav>
}

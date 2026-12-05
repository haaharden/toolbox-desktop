import { Boxes, BriefcaseBusiness, Calendar, CheckSquare2, Code2, FileText, Puzzle, Settings2, Sparkles, Timer, Wrench } from 'lucide-react'
import type { InstalledPlugin, Panel } from '../bridge'

const icons = new Map([
  ['box', Boxes], ['briefcase', BriefcaseBusiness], ['calendar', Calendar], ['check-square', CheckSquare2],
  ['code', Code2], ['file-text', FileText], ['puzzle', Puzzle], ['sparkles', Sparkles], ['timer', Timer], ['wrench', Wrench],
])
const railButton = 'relative mx-auto grid w-11 shrink-0 cursor-pointer justify-items-center gap-1 rounded-lg border border-solid border-transparent bg-transparent px-0 py-2 font-[inherit] text-[var(--tb-muted)] hover:bg-[var(--tb-surface-2)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--tb-accent)] aria-pressed:bg-[var(--tb-accent-surface)] aria-pressed:text-[var(--tb-accent)]'

export function PluginIcon({ plugin, size = 18 }: { plugin: InstalledPlugin; size?: number }) {
  const Icon = icons.get(plugin.icon) ?? Puzzle
  if (plugin.icon.trimStart().startsWith('<svg')) {
    return <img width={size} height={size} alt="" src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(plugin.icon)} />
  }
  return <Icon size={size} aria-hidden="true" />
}

export function PluginVerticalRail({ plugins, pluginId, panel, badges, open, navigate }: {
  plugins: InstalledPlugin[]; pluginId?: string; panel?: Panel; badges: Record<string, string | number | undefined>
  open: (id: string) => void; navigate: (panel: Panel) => void
}) {
  return <nav aria-label="Toolbox 导航" className="flex min-h-0 w-14 shrink-0 flex-col gap-1 overflow-hidden border-0 border-r border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] py-2">
    <div className="grid min-h-0 content-start gap-1 overflow-y-auto pb-1">
      {plugins.filter(plugin => plugin.enabled).map(plugin => {
        const badge = badges[plugin.id]
        return <button type="button" key={plugin.id} title={plugin.name} aria-label={String(badge || '') ? plugin.name + ' ' + badge : plugin.name}
          aria-pressed={plugin.id === pluginId} className={railButton} onClick={() => open(plugin.id)}>
          <PluginIcon plugin={plugin} />
          <span className="max-w-10 truncate text-[10px] leading-none font-semibold">{plugin.shortLabel}</span>
          {!!badge && <span aria-hidden="true" className="absolute top-0 right-0 max-w-9 truncate rounded-full bg-[var(--tb-accent)] px-1 text-[9px] leading-3 font-semibold text-[var(--tb-accent-fg)]">{typeof badge === 'number' && badge > 99 ? '99+' : badge}</span>}
        </button>
      })}
    </div>
    <div className="mx-1.5 mt-auto grid gap-1 border-0 border-t border-solid border-[var(--tb-border)] pt-2">
      <button type="button" className={railButton + ' py-2.5'} aria-label="插件管理" title="插件管理" aria-pressed={panel === 'plugins'} onClick={() => navigate('plugins')}><Boxes size={19} aria-hidden="true" /></button>
      <button type="button" className={railButton + ' py-2.5'} aria-label="全局设置" title="全局设置" aria-pressed={panel === 'settings'} onClick={() => navigate('settings')}><Settings2 size={19} aria-hidden="true" /></button>
    </div>
  </nav>
}

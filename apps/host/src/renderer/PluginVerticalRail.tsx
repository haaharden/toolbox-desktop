import { Boxes, BriefcaseBusiness, Calendar, CheckSquare2, Code2, FileText, Puzzle, Settings2, Sparkles, Timer, Wrench } from 'lucide-react'
import type { InstalledPlugin, Panel } from '../bridge'

const icons = new Map([
  ['box', Boxes], ['briefcase', BriefcaseBusiness], ['calendar', Calendar], ['check-square', CheckSquare2],
  ['code', Code2], ['file-text', FileText], ['puzzle', Puzzle], ['sparkles', Sparkles], ['timer', Timer], ['wrench', Wrench],
])
const railButton = 'relative mx-auto grid w-11 shrink-0 cursor-pointer justify-items-center gap-1 rounded-[var(--tb-radius)] border-0 bg-transparent px-0 py-2 font-[inherit] text-[var(--tb-muted)] transition-colors motion-reduce:transition-none hover:bg-[var(--tb-surface-2)] focus-visible:outline-offset-1 aria-pressed:bg-[var(--tb-accent-surface)] aria-pressed:text-[var(--tb-accent)] aria-pressed:before:absolute aria-pressed:before:inset-y-2.5 aria-pressed:before:-left-2 aria-pressed:before:w-[3px] aria-pressed:before:rounded-r-full aria-pressed:before:bg-[var(--tb-accent)]'
const railLabel = 'max-w-10 truncate text-[10px] leading-3 font-semibold'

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
  return <nav aria-label="Toolbox 导航" className="flex min-h-0 w-[60px] shrink-0 flex-col gap-1 overflow-hidden border-0 border-r border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] py-2">
    <div className="grid min-h-0 content-start gap-1 overflow-y-auto pb-1">
      {plugins.filter(plugin => plugin.enabled).map(plugin => {
        const badge = badges[plugin.id]
        return <button type="button" key={plugin.id} title={plugin.name} aria-label={String(badge || '') ? plugin.name + ' ' + badge : plugin.name}
          aria-pressed={plugin.id === pluginId} className={railButton} onClick={() => open(plugin.id)}>
          <PluginIcon plugin={plugin} />
          <span className={railLabel}>{plugin.shortLabel}</span>
          {!!badge && <span aria-hidden="true" className="absolute top-0 right-0 max-w-9 truncate rounded-full bg-[var(--tb-accent)] px-1 text-[9px] leading-3 font-semibold text-[var(--tb-accent-fg)]">{typeof badge === 'number' && badge > 99 ? '99+' : badge}</span>}
        </button>
      })}
    </div>
    <div className="mt-auto grid gap-1 pt-2 before:mx-2 before:border-0 before:border-t before:border-solid before:border-[var(--tb-border)]">
      <button type="button" className={railButton} aria-label="插件管理" title="插件管理" aria-pressed={panel === 'plugins'} onClick={() => navigate('plugins')}>
        <Boxes size={18} aria-hidden="true" /><span className={railLabel}>插件</span>
      </button>
      <button type="button" className={railButton} aria-label="全局设置" title="全局设置" aria-pressed={panel === 'settings'} onClick={() => navigate('settings')}>
        <Settings2 size={18} aria-hidden="true" /><span className={railLabel}>设置</span>
      </button>
    </div>
  </nav>
}

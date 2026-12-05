import { useEffect, useId, useState } from 'react'
import { FolderOpen, PackageOpen, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, IconButton, Input, Select } from '@toolbox/ui'
import type { ThemeMode } from '@toolbox/sdk'
import type { InstalledPlugin, Settings } from '../bridge'
import { PluginIcon } from './PluginVerticalRail'

const host = window.toolboxHost
const status = { ready: '已启用', active: '运行中', disabled: '已停用', failed: '启动失败' }
const workbench = 'mx-auto grid max-w-4xl gap-5 px-6 py-7'
const heading = 'm-0 font-[family-name:var(--tb-display)] text-2xl font-semibold tracking-tight'
const settingRow = 'flex min-h-16 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-5'
const divider = 'border-0 border-t border-solid border-[var(--tb-border)]'

type Feedback = (message: string) => void
export function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function Management({ plugins, toast }: { plugins: InstalledPlugin[]; toast: Feedback }) {
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<InstalledPlugin>()
  async function run(task: () => Promise<unknown>, success?: string) {
    setBusy(true)
    try {
      const result = await task()
      if (result !== false && success) toast(success)
    } catch (error) { toast(message(error)) }
    finally { setBusy(false) }
  }
  return <section className={workbench} aria-labelledby="management-heading">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 id="management-heading" className={heading}>插件管理</h1>
        <p className="m-0 mt-1 text-sm tabular-nums text-[var(--tb-muted)]">{plugins.length} 个已安装插件</p>
      </div>
      <Button tone="primary" disabled={busy} onClick={() => void run(host.install, '插件已安装')}>
        <Plus size={15} aria-hidden="true" />安装插件 (.tbdx)
      </Button>
    </div>
    {plugins.length ? <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">{plugins.map(plugin => <Card key={plugin.id} className="min-w-0">
      <div className="flex items-center gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-[var(--tb-radius)] bg-[var(--tb-accent-surface)] text-[var(--tb-accent)]"><PluginIcon plugin={plugin} /></div>
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-sm font-semibold" title={plugin.name}>{plugin.name}</h2>
          <p className="m-0 mt-0.5 truncate text-xs tabular-nums text-[var(--tb-muted)]">v{plugin.version}</p>
        </div>
        <Badge tone={plugin.status === 'failed' ? 'warning' : plugin.status === 'active' ? 'success' : plugin.enabled ? 'accent' : 'muted'}>{status[plugin.status]}</Badge>
      </div>
      {plugin.warning && <p role="status" className="m-0 mt-3 flex items-start gap-2 text-xs leading-relaxed text-[var(--tb-warning)] [overflow-wrap:anywhere]">
        <TriangleAlert className="shrink-0" size={14} aria-hidden="true" />{plugin.warning}</p>}
      <div className={'mt-3 flex items-center justify-between gap-2 pt-2 ' + divider}>
        <Checkbox aria-label={'启用 ' + plugin.name} disabled={busy} checked={plugin.enabled}
          onChange={event => { const enabled = event.currentTarget.checked; void run(() => host.setEnabled(plugin.id, enabled)) }}>启用插件</Checkbox>
        <IconButton disabled={busy} label={'卸载 ' + plugin.name} onClick={() => setPending(plugin)}><Trash2 size={15} /></IconButton>
      </div>
    </Card>)}</div> : <EmptyState title="暂无已安装的插件" description="选择一个 .tbdx 文件。对应的签名清单需要放在同一目录。" icon={<PackageOpen size={21} />} />}
    <ConfirmDialog open={Boolean(pending)} title={'卸载 ' + (pending?.name ?? '插件')} description="将移除已安装的版本。插件数据和凭证会保留。"
      confirmLabel="卸载" cancelLabel="取消" onClose={() => setPending(undefined)}
      onConfirm={() => { if (pending) void run(() => host.uninstall(pending.id), '插件已卸载'); setPending(undefined) }} />
  </section>
}

export function GlobalSettings({ settings, dataDir, toast }: { settings: Settings; dataDir: string; toast: Feedback }) {
  const themeId = useId()
  const shortcutId = useId()
  const [shortcut, setShortcut] = useState(settings.accelerator)
  const [saving, setSaving] = useState(false)
  useEffect(() => { setShortcut(settings.accelerator) }, [settings.accelerator])
  async function update(patch: Partial<Settings>, label?: string) {
    setSaving(true)
    try { await host.updateSettings(patch); if (label) toast(label) }
    catch (error) { toast(message(error)) }
    finally { setSaving(false) }
  }
  return <section className={workbench} aria-labelledby="settings-heading">
    <h1 id="settings-heading" className={heading}>全局设置</h1>
    <Card className="p-0">
      <div className={settingRow}>
        <label htmlFor={themeId} className="text-sm font-semibold">外观主题</label>
        <div className="w-32"><Select id={themeId} value={settings.theme} disabled={saving} onChange={event => void update({ theme: event.currentTarget.value as ThemeMode })}>
          <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
        </Select></div>
      </div>
      <div className={settingRow + ' ' + divider}>
        <span className="text-sm font-semibold">开机自启</span>
        <Checkbox aria-label="开机自启" checked={settings.startOnLogin} disabled={saving}
          onChange={event => void update({ startOnLogin: event.currentTarget.checked })} />
      </div>
      <form className={settingRow + ' ' + divider} onSubmit={event => { event.preventDefault(); void update({ accelerator: shortcut.trim() }, '快捷键已更新') }}>
        <label htmlFor={shortcutId} className="text-sm font-semibold">全局唤起快捷键</label>
        <div className="flex w-56 max-w-full items-center gap-2">
          <Input id={shortcutId} value={shortcut} onChange={event => setShortcut(event.currentTarget.value)} maxLength={80} placeholder="Ctrl+Alt+T" />
          <Button type="submit" disabled={saving || !shortcut.trim() || shortcut.trim() === settings.accelerator}>保存</Button>
        </div>
      </form>
      <div className={settingRow + ' ' + divider}>
        <div className="min-w-0 flex-[1_1_12rem]">
          <div className="text-sm font-semibold">数据目录</div>
          <div className="mt-1 font-[family-name:var(--tb-mono)] text-xs text-[var(--tb-muted)] [overflow-wrap:anywhere]">{dataDir}</div>
        </div>
        <Button onClick={() => void host.openDataDir().catch(error => toast(message(error)))}><FolderOpen size={16} aria-hidden="true" />打开目录</Button>
      </div>
    </Card>
  </section>
}

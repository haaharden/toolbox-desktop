import { useId, useState } from 'react'
import { Download, FolderOpen, PackageOpen, Trash2, TriangleAlert } from 'lucide-react'
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, IconButton, Input, Select } from '@toolbox/ui'
import type { ThemeMode } from '@toolbox/sdk'
import type { InstalledPlugin, Settings } from '../bridge'
import { PluginIcon } from './PluginVerticalRail'

const host = window.toolboxHost
const status = { ready: '已启用', active: '运行中', disabled: '已停用', failed: '启动失败' }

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
  return <div className="grid gap-3 p-4 sm:p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="m-0 text-sm text-[var(--tb-muted)]">{plugins.length} 个已安装插件</p>
      <Button tone="primary" disabled={busy} onClick={() => void run(host.install, '插件已安装')}><Download size={15} /> 安装插件</Button>
    </div>
    {plugins.length ? <div className="grid gap-2.5">{plugins.map(plugin => <Card key={plugin.id}>
      <div className="flex items-center gap-2.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-[var(--tb-accent-surface)] text-[var(--tb-accent)]"><PluginIcon plugin={plugin} /></div>
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-sm font-semibold" title={plugin.name}>{plugin.name}</h2>
          <p className="m-0 truncate text-xs text-[var(--tb-muted)]">v{plugin.version}</p>
        </div>
        <Badge tone={plugin.status === 'failed' ? 'warning' : plugin.enabled ? 'accent' : 'muted'}>{status[plugin.status]}</Badge>
        <Checkbox aria-label={'启用 ' + plugin.name} disabled={busy} checked={plugin.enabled}
          onChange={event => { const enabled = event.currentTarget.checked; void run(() => host.setEnabled(plugin.id, enabled)) }} />
        <IconButton disabled={busy} label={'卸载 ' + plugin.name} onClick={() => setPending(plugin)}><Trash2 size={15} /></IconButton>
      </div>
      {plugin.warning && <p role="status" className="m-0 mt-3 flex items-start gap-2 break-all text-xs leading-relaxed text-[var(--tb-warning)]">
        <TriangleAlert className="shrink-0" size={14} />{plugin.warning}</p>}
    </Card>)}</div> : <Card><EmptyState title="暂无已安装的插件" description="选择一个 .tbdx 文件。对应的签名清单需要放在同一目录。" icon={<PackageOpen size={21} />} /></Card>}
    <ConfirmDialog open={Boolean(pending)} title={'卸载 ' + (pending?.name ?? '插件')} description="将移除已安装的版本。插件数据和凭证会保留。"
      confirmLabel="卸载" cancelLabel="取消" onClose={() => setPending(undefined)} onBlurLock={host.setBlurLock}
      onConfirm={() => { if (pending) void run(() => host.uninstall(pending.id), '插件已卸载'); setPending(undefined) }} />
  </div>
}

export function GlobalSettings({ settings, toast }: { settings: Settings; toast: Feedback }) {
  const themeId = useId()
  const shortcutId = useId()
  const [shortcut, setShortcut] = useState(settings.accelerator)
  const [saving, setSaving] = useState(false)
  async function update(patch: Partial<Settings>, label?: string) {
    setSaving(true)
    try { await host.updateSettings(patch); if (label) toast(label) }
    catch (error) { toast(message(error)) }
    finally { setSaving(false) }
  }
  return <div className="grid gap-3 p-4 sm:p-5">
    <Card className="grid gap-4">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={themeId} className="text-sm font-semibold">外观</label>
        <div className="w-32"><Select id={themeId} value={settings.theme} disabled={saving} onChange={event => void update({ theme: event.currentTarget.value as ThemeMode })}>
          <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">暗色</option>
        </Select></div>
      </div>
      <div className="border-0 border-t border-solid border-[var(--tb-border)] pt-3">
        <Checkbox checked={settings.startOnLogin} disabled={saving} onChange={event => void update({ startOnLogin: event.currentTarget.checked })}>开机自启</Checkbox>
      </div>
    </Card>
    <Card>
      <form className="grid gap-2" onSubmit={event => { event.preventDefault(); void update({ accelerator: shortcut.trim() }, '快捷键已更新') }}>
        <label htmlFor={shortcutId} className="text-sm font-semibold">显示或隐藏主窗口</label>
        <div className="flex gap-2">
          <Input id={shortcutId} value={shortcut} onChange={event => setShortcut(event.currentTarget.value)} maxLength={80} placeholder="Ctrl+Alt+T" />
          <Button type="submit" disabled={saving || !shortcut.trim() || shortcut.trim() === settings.accelerator}>保存</Button>
        </div>
      </form>
    </Card>
    <Button className="justify-self-start" onClick={() => void host.openDataDir().catch(error => toast(message(error)))}><FolderOpen size={16} /> 打开数据目录</Button>
  </div>
}

import { useEffect, useId, useState } from 'react'
import { FolderOpen, PackageOpen, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, IconButton, Input, Select } from '@toolbox/ui'
import type { ThemeMode } from '@toolbox/sdk'
import type { InstalledPlugin, Settings } from '../bridge'
import { PluginIcon } from './PluginVerticalRail'

const host = window.toolboxHost
const status = { ready: '已启用', active: '运行中', disabled: '已停用', failed: '启动失败' }
const workbench = 'mx-auto grid max-w-[740px] gap-6 px-6 py-8 sm:px-9'
const heading = 'm-0 font-[family-name:var(--tb-display)] text-[24px] leading-tight font-semibold tracking-[-0.025em] text-[var(--tb-text)]'
const settingRow = 'flex min-h-[68px] flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4'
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
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 id="management-heading" className={heading}>插件管理</h1>
        <p className="m-0 mt-1.5 text-[13px] tabular-nums text-[var(--tb-muted)]">{plugins.length} 个已安装插件</p>
      </div>
      <Button tone="primary" disabled={busy} onClick={() => void run(host.install, '插件已安装')}>
        <Plus size={14} strokeWidth={1.8} aria-hidden="true" />安装插件 (.tbdx)
      </Button>
    </div>
    {plugins.length ? <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2">{plugins.map(plugin => <Card key={plugin.id} className="min-w-0 !p-4">
      <div className="flex items-center gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-text)]"><PluginIcon plugin={plugin} /></div>
        <div className="min-w-0 flex-1">
          <h2 className="m-0 truncate text-[14px] font-semibold tracking-[-0.01em]" title={plugin.name}>{plugin.name}</h2>
          <p className="m-0 mt-0.5 truncate text-[12px] tabular-nums text-[var(--tb-muted)]">v{plugin.version}</p>
        </div>
        <Badge tone={plugin.status === 'failed' ? 'warning' : plugin.status === 'active' ? 'success' : plugin.enabled ? 'accent' : 'muted'}>{status[plugin.status]}</Badge>
      </div>
      {plugin.warning && <p role="status" className="m-0 mt-3 flex items-start gap-2 rounded-[8px] bg-[var(--tb-warning-surface)] px-3 py-2 text-[12px] leading-relaxed text-[var(--tb-warning)] [overflow-wrap:anywhere]">
        <TriangleAlert className="mt-0.5 shrink-0" size={13} aria-hidden="true" />{plugin.warning}</p>}
      <div className={'mt-4 flex items-center justify-between gap-2 pt-3 ' + divider}>
        <Checkbox aria-label={'启用 ' + plugin.name} disabled={busy} checked={plugin.enabled}
          onChange={event => { const enabled = event.currentTarget.checked; void run(() => host.setEnabled(plugin.id, enabled)) }}>启用插件</Checkbox>
        <IconButton disabled={busy} label={'卸载 ' + plugin.name} onClick={() => setPending(plugin)}><Trash2 size={14} strokeWidth={1.7} /></IconButton>
      </div>
    </Card>)}</div> : <EmptyState title="暂无已安装的插件" description="选择一个 .tbdx 文件。对应的签名清单需要放在同一目录。" icon={<PackageOpen size={19} strokeWidth={1.6} />} />}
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
  return <section className={workbench + ' !max-w-[680px]'} aria-labelledby="settings-heading">
    <div>
      <h1 id="settings-heading" className={heading}>全局设置</h1>
      <p className="m-0 mt-1.5 text-[13px] text-[var(--tb-muted)]">外观主题、系统启动项与全局唤起快捷键</p>
    </div>
    <Card className="overflow-hidden !p-0">
      <div className={settingRow}>
        <div>
          <label htmlFor={themeId} className="block text-[13.5px] font-medium text-[var(--tb-text)]">外观主题</label>
          <p className="m-0 mt-0.5 text-[12px] text-[var(--tb-muted)]">在暖瓷浅色与深墨暗色之间切换</p>
        </div>
        <div className="w-36"><Select id={themeId} value={settings.theme} disabled={saving} onChange={event => void update({ theme: event.currentTarget.value as ThemeMode })}>
          <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
        </Select></div>
      </div>
      <div className={settingRow + ' ' + divider}>
        <div>
          <span className="block text-[13.5px] font-medium text-[var(--tb-text)]">开机自启</span>
          <p className="m-0 mt-0.5 text-[12px] text-[var(--tb-muted)]">登录 Windows 时自动在后台就绪</p>
        </div>
        <Checkbox aria-label="开机自启" checked={settings.startOnLogin} disabled={saving}
          onChange={event => void update({ startOnLogin: event.currentTarget.checked })} />
      </div>
      <form className={settingRow + ' ' + divider} onSubmit={event => { event.preventDefault(); void update({ accelerator: shortcut.trim() }, '快捷键已更新') }}>
        <div>
          <label htmlFor={shortcutId} className="block text-[13.5px] font-medium text-[var(--tb-text)]">全局唤起快捷键</label>
          <p className="m-0 mt-0.5 text-[12px] text-[var(--tb-muted)]">在任意窗口快速呼出 Toolbox</p>
        </div>
        <div className="flex w-56 max-w-full items-center gap-2">
          <Input id={shortcutId} value={shortcut} onChange={event => setShortcut(event.target.value)} maxLength={80} placeholder="Ctrl+Alt+T" />
          <Button tone="primary" type="submit" disabled={saving || !shortcut.trim() || shortcut.trim() === settings.accelerator}>保存</Button>
        </div>
      </form>
      <div className={settingRow + ' ' + divider}>
        <div className="min-w-0 flex-[1_1_12rem]">
          <div className="text-[13.5px] font-medium text-[var(--tb-text)]">数据目录</div>
          <div className="mt-1 font-[family-name:var(--tb-mono)] text-[11.5px] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{dataDir}</div>
        </div>
        <Button onClick={() => void host.openDataDir().catch(error => toast(message(error)))}><FolderOpen size={14} strokeWidth={1.7} aria-hidden="true" />打开目录</Button>
      </div>
    </Card>
  </section>
}

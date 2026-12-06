import { useEffect, useId, useState } from 'react'
import { Badge, Button, Card, Checkbox, EmptyState, Input, Select } from '@toolbox/ui'
import type { ThemeMode } from '@toolbox/sdk'
import type { InstalledPlugin, Settings, UpdateSnapshot } from '../bridge'
import { HostIcon } from './icons'
import { PluginIcon, ToolboxMark } from './TopBar'

const host = window.toolboxHost
const status = { ready: '已启用', active: '运行中', disabled: '已停用', failed: '启动失败' }
const heading = 'm-0 font-[family-name:var(--tb-display)] text-[20px] leading-tight font-semibold text-[var(--tb-text)]'
const settingRow = 'flex min-h-[46px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5'
const divider = 'border-0 border-t border-solid border-[var(--tb-border)]'
const compactControl = '!min-h-7 !px-2.5 !py-1 !text-[12px]'
const compactField = '!py-1.5 !px-2.5 !text-[13px] !leading-4'
const checkedTime = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

type Feedback = (message: string) => void
export function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function Management({ plugins, updates, updateRepo, toast }: { plugins: InstalledPlugin[]; updates: UpdateSnapshot; updateRepo: string; toast: Feedback }) {
  const [busy, setBusy] = useState(false)
  const update = updates.host
  const downloading = update.status === 'downloading'
  const actionDisabled = busy || updates.checking || downloading || update.status === 'ready'
  const checkError = update.status === 'error' && !update.latestVersion ? update.error : undefined

  async function run(task: () => Promise<unknown>, success?: string) {
    setBusy(true)
    try { await task(); if (success) toast(success) }
    catch (error) { toast(message(error)) }
    finally { setBusy(false) }
  }

  return <section className="mx-auto grid max-w-[960px] gap-3.5 px-5 py-4" aria-labelledby="management-heading">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
        <h1 id="management-heading" className={heading}>插件管理</h1>
        <span className="text-[12px] tabular-nums text-[var(--tb-muted)]">{plugins.length} 个内置插件</span>
        {updates.checkedAt && <span className="text-[12px] tabular-nums text-[var(--tb-subtle)]">上次检查 {checkedTime.format(updates.checkedAt)}</span>}
      </div>
      <Button tone="neutral" className={compactControl} disabled={actionDisabled} onClick={() => void run(host.checkUpdates)}>
        <HostIcon name="refresh" size={13} strokeWidth={1.8} className={updates.checking ? 'motion-safe:animate-spin' : undefined} />
        {updates.checking ? '检查中…' : '检查更新'}
      </Button>
    </div>

    {checkError && <p role="status" className="m-0 flex items-center gap-2 rounded-[8px] border border-solid border-[var(--tb-warning)]/25 bg-[var(--tb-warning-surface)] px-3 py-2 text-[12px] text-[var(--tb-warning)] [overflow-wrap:anywhere]">
      <HostIcon name="alert" size={14} /><span>检查更新失败：{checkError}</span>
    </p>}

    <Card data-host-version-bar className="flex min-w-0 items-center justify-between gap-3 !px-4 !py-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <ToolboxMark size={17} className="text-[var(--tb-text)]" />
        <span className="text-[13px] font-semibold text-[var(--tb-text)]">Toolbox 宿主</span>
        <span className="font-[family-name:var(--tb-mono)] text-[12px] tabular-nums text-[var(--tb-muted)]">v{update.currentVersion}</span>
        {update.isNewer ? <Badge tone="warm">发现新版本 v{update.latestVersion}</Badge>
          : checkError ? <Badge tone="muted">检查失败</Badge>
          : updates.checkedAt ? <Badge tone="success">已是最新</Badge> : <Badge tone="muted">未检查更新</Badge>}
        {!checkError && update.error && <span className="text-[12px] text-[var(--tb-danger)]">{update.error}</span>}
      </div>
      {update.isNewer ? <Button tone="primary" className={compactControl} disabled={actionDisabled}
        onClick={() => void run(host.installHostUpdate, update.assetUrl ? '正在启动宿主安装程序' : undefined)}>
        <HostIcon name="download" size={13} strokeWidth={1.8} />{downloading ? '下载中…' : '更新宿主'}
      </Button> : <span className="truncate font-[family-name:var(--tb-mono)] text-[12px] text-[var(--tb-subtle)]" title={updateRepo}>{updateRepo}</span>}
    </Card>

    {plugins.length ? <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 lg:grid-cols-3">{plugins.map(plugin =>
      <Card key={plugin.id} className="min-w-0 !p-3.5">
        <div className="flex items-center gap-2.5">
          <div className="grid size-8 shrink-0 place-items-center rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-text)]">
            <PluginIcon plugin={plugin} size={16} />
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="m-0 truncate text-[14px] font-semibold text-[var(--tb-text)]" title={plugin.name}>{plugin.name}</h2>
            <p className="m-0 mt-0.5 truncate text-[12px] tabular-nums text-[var(--tb-muted)]">v{plugin.version}</p>
          </div>
          <Badge tone={plugin.status === 'failed' ? 'warning' : plugin.status === 'active' ? 'success' : plugin.enabled ? 'accent' : 'muted'}>{status[plugin.status]}</Badge>
        </div>
        <p className="m-0 mt-2.5 text-[12px] leading-relaxed text-[var(--tb-muted)]">{plugin.description}</p>
        {plugin.warning && <p role="status" className="m-0 mt-2.5 flex items-start gap-2 rounded-[7px] bg-[var(--tb-warning-surface)] px-2.5 py-1.5 text-[12px] leading-relaxed text-[var(--tb-warning)] [overflow-wrap:anywhere]">
          <HostIcon name="alert" className="mt-0.5" size={13} />{plugin.warning}</p>}
        <div className={'mt-2.5 flex items-center justify-between gap-2 pt-2.5 ' + divider}>
          <Checkbox aria-label={'启用 ' + plugin.name} className="!text-[13px]" disabled={busy} checked={plugin.enabled}
            onChange={event => { const enabled = event.currentTarget.checked; void run(() => host.setEnabled(plugin.id, enabled)) }}>启用插件</Checkbox>
        </div>
      </Card>
    )}</div> : <EmptyState title="没有内置插件" icon={<HostIcon name="packageOpen" size={19} strokeWidth={1.6} />} />}
  </section>
}

export function GlobalSettings({ settings, dataDir, toast }: { settings: Settings; dataDir: string; toast: Feedback }) {
  const themeId = useId()
  const shortcutId = useId()
  const updateRepoId = useId()
  const [shortcut, setShortcut] = useState(settings.accelerator)
  const [updateRepo, setUpdateRepo] = useState(settings.updateRepo)
  const [saving, setSaving] = useState(false)
  useEffect(() => { setShortcut(settings.accelerator) }, [settings.accelerator])
  useEffect(() => { setUpdateRepo(settings.updateRepo) }, [settings.updateRepo])
  async function update(patch: Partial<Settings>, label?: string) {
    setSaving(true)
    try { await host.updateSettings(patch); if (label) toast(label) }
    catch (error) { toast(message(error)) }
    finally { setSaving(false) }
  }
  const shortcutDirty = Boolean(shortcut.trim()) && shortcut.trim() !== settings.accelerator
  const repoDirty = Boolean(updateRepo.trim()) && updateRepo.trim() !== settings.updateRepo
  return <section className="mx-auto grid max-w-[760px] gap-3.5 px-5 py-4" aria-labelledby="settings-heading">
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <h1 id="settings-heading" className={heading}>全局设置</h1>
      <span className="text-[12px] text-[var(--tb-muted)]">外观、启动项、快捷键与更新源</span>
    </div>
    <Card className="overflow-hidden !p-0">
      <div className={settingRow}>
        <div>
          <label htmlFor={themeId} className="block text-[13px] font-semibold text-[var(--tb-text)]">外观主题</label>
          <p className="m-0 text-[12px] text-[var(--tb-muted)]">在暖瓷浅色与深墨暗色之间切换</p>
        </div>
        <div className="w-32"><Select id={themeId} className={compactField} value={settings.theme} disabled={saving}
          onChange={event => void update({ theme: event.currentTarget.value as ThemeMode })}>
          <option value="system">跟随系统</option><option value="light">浅色</option><option value="dark">深色</option>
        </Select></div>
      </div>
      <div className={settingRow + ' ' + divider}>
        <div>
          <span className="block text-[13px] font-semibold text-[var(--tb-text)]">开机自启</span>
          <p className="m-0 text-[12px] text-[var(--tb-muted)]">登录 Windows 时自动启动 Toolbox</p>
        </div>
        <Checkbox aria-label="开机自启" checked={settings.startOnLogin} disabled={saving}
          onChange={event => void update({ startOnLogin: event.currentTarget.checked })} />
      </div>
      <form className={settingRow + ' ' + divider} onSubmit={event => { event.preventDefault(); void update({ accelerator: shortcut.trim() }, '快捷键已更新') }}>
        <div>
          <label htmlFor={shortcutId} className="block text-[13px] font-semibold text-[var(--tb-text)]">全局唤起快捷键</label>
          <p className="m-0 text-[12px] text-[var(--tb-muted)]">在任意窗口快速呼出 Toolbox</p>
        </div>
        <div className="flex w-[268px] max-w-full items-center gap-1.5">
          <Input id={shortcutId} className={compactField} value={shortcut} onChange={event => setShortcut(event.target.value)} maxLength={80} placeholder="Ctrl+Alt+T" />
          <Button tone={shortcutDirty ? 'primary' : 'neutral'} className={compactControl} type="submit" disabled={saving || !shortcutDirty}>保存</Button>
        </div>
      </form>
      <form className={settingRow + ' ' + divider} onSubmit={event => { event.preventDefault(); void update({ updateRepo: updateRepo.trim() }, '更新源已保存') }}>
        <div>
          <label htmlFor={updateRepoId} className="block text-[13px] font-semibold text-[var(--tb-text)]">更新源</label>
          <p className="m-0 text-[12px] text-[var(--tb-muted)]">GitHub Release 宿主更新仓库（owner/repo）</p>
        </div>
        <div className="flex w-[268px] max-w-full items-center gap-1.5">
          <Input id={updateRepoId} className={compactField + ' font-[family-name:var(--tb-mono)]'} value={updateRepo} onChange={event => setUpdateRepo(event.target.value)} maxLength={120} placeholder="haaharden/toolbox-desktop" />
          <Button tone={repoDirty ? 'primary' : 'neutral'} className={compactControl} type="submit" disabled={saving || !repoDirty}>保存</Button>
        </div>
      </form>
      <div className={settingRow + ' ' + divider}>
        <div className="min-w-0 flex-[1_1_12rem]">
          <div className="text-[13px] font-semibold text-[var(--tb-text)]">数据目录</div>
          <div className="mt-0.5 font-[family-name:var(--tb-mono)] text-[12px] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{dataDir}</div>
        </div>
        <Button className={compactControl} onClick={() => void host.openDataDir().catch(error => toast(message(error)))}><HostIcon name="folder" size={13} strokeWidth={1.7} />打开目录</Button>
      </div>
    </Card>
  </section>
}

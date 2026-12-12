import { useEffect, useId, useState } from 'react'
import { Badge, Button, Card, Checkbox, EmptyState, Input } from '@toolbox/ui'
import type { ThemeMode } from '@toolbox/sdk'
import type { InstalledPlugin, Settings, UpdateSnapshot } from '../bridge'
import { CloudSettings } from './CloudSettings'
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
const themeOptions: readonly { value: ThemeMode; label: string }[] = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

type Feedback = (message: string) => void
export function message(error: unknown) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export function Management({ plugins, updates, updateRepo, toast }: { plugins: InstalledPlugin[]; updates: UpdateSnapshot; updateRepo: string; toast: Feedback }) {
  const [busy, setBusy] = useState(false)
  const update = updates.host
  const downloading = update.status === 'downloading'
  const ready = update.status === 'ready'
  const actionDisabled = busy || updates.checking || downloading || ready
  const checkError = update.status === 'error' && !update.latestVersion ? update.error : undefined
  const inlineError = !checkError && update.error ? update.error : undefined
  const updateLabel = downloading ? '下载中…' : ready ? '准备安装…' : '更新宿主'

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

    {checkError && <p role="alert" className="m-0 flex items-center gap-2 rounded-[8px] border border-solid border-[var(--tb-warning)]/25 bg-[var(--tb-warning-surface)] px-3 py-2 text-[12px] text-[var(--tb-warning)] [overflow-wrap:anywhere]">
      <HostIcon name="alert" size={14} /><span>检查更新失败：{checkError}</span>
    </p>}

    <Card data-host-version-bar className="grid min-w-0 gap-2.5 !px-4 !py-2.5">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <ToolboxMark size={17} className="text-[var(--tb-text)]" />
          <span className="text-[13px] font-semibold text-[var(--tb-text)]">Toolbox 宿主</span>
          <span className="font-[family-name:var(--tb-mono)] text-[12px] tabular-nums text-[var(--tb-muted)]">v{update.currentVersion}</span>
          {update.isNewer ? <Badge tone="warm">发现新版本 v{update.latestVersion}</Badge>
            : checkError ? <Badge tone="muted">检查失败</Badge>
            : updates.checkedAt ? <Badge tone="success">已是最新</Badge> : <Badge tone="muted">未检查更新</Badge>}
        </div>
        {update.isNewer ? <Button tone="primary" className={compactControl} disabled={actionDisabled}
          onClick={() => void run(host.installHostUpdate, update.assetUrl ? '正在启动宿主安装程序' : undefined)}>
          <HostIcon name="download" size={13} strokeWidth={1.8} />{updateLabel}
        </Button> : <span className="truncate font-[family-name:var(--tb-mono)] text-[12px] text-[var(--tb-subtle)]" title={updateRepo}>{updateRepo}</span>}
      </div>
      {inlineError && <p role="alert" className="m-0 flex items-center gap-2 rounded-[8px] border border-solid border-[var(--tb-danger)]/25 bg-[var(--tb-danger-surface)] px-3 py-2 text-[12px] text-[var(--tb-danger)] [overflow-wrap:anywhere]">
        <HostIcon name="alert" size={14} /><span>{inlineError}</span>
      </p>}
    </Card>

    {plugins.length ? <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">{plugins.map(plugin =>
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

export function GlobalSettings({ settings, cloud, dataDir, toast }: { cloud?: import('../bridge').CloudState; settings: Settings; dataDir: string; toast: Feedback }) {
  const themeId = useId()
  const autoStartId = useId()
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
  async function copyPath() {
    try {
      await navigator.clipboard.writeText(dataDir)
      toast('已复制数据目录路径')
    } catch (error) {
      toast('复制失败：' + message(error))
    }
  }
  const shortcutDirty = Boolean(shortcut.trim()) && shortcut.trim() !== settings.accelerator
  const repoDirty = Boolean(updateRepo.trim()) && updateRepo.trim() !== settings.updateRepo
  return <section className="mx-auto grid max-w-[760px] gap-3.5 px-5 py-4" aria-labelledby="settings-heading">
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
      <h1 id="settings-heading" className={heading}>全局设置</h1>
      <span className="text-[12px] text-[var(--tb-muted)]">外观、启动项、快捷键与更新源</span>
    </div>
    {cloud && <CloudSettings state={cloud} />}
    <Card className="!p-0">
      <div className={settingRow}>
        <div>
          <span id={themeId} className="block text-[13px] font-semibold text-[var(--tb-text)]">外观主题</span>
          <p className="m-0 text-[12px] text-[var(--tb-muted)]">在暖瓷浅色与深墨暗色之间切换</p>
        </div>
        <div role="radiogroup" aria-labelledby={themeId}
          className="inline-flex shrink-0 gap-0.5 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[3px]">
          {themeOptions.map((option, index) => {
            const active = settings.theme === option.value
            return <button key={option.value} type="button" role="radio" aria-checked={active} disabled={saving}
              tabIndex={active ? 0 : -1}
              onClick={() => { if (!active) void update({ theme: option.value }) }}
              onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                event.preventDefault()
                const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? themeOptions.length - 1
                  : (index + (event.key === 'ArrowRight' ? 1 : -1) + themeOptions.length) % themeOptions.length
                const next = themeOptions[nextIndex]
                if (!next) return
                void update({ theme: next.value })
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]?.focus()
              }}
              className={'min-h-[26px] cursor-pointer rounded-[6px] border-0 px-2.5 py-0.5 font-[inherit] text-[12px] transition-[background-color,color,box-shadow,transform] duration-150 motion-reduce:transition-none active:scale-[0.98] disabled:cursor-default disabled:opacity-55 ' +
                (active
                  ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
                  : 'bg-transparent font-normal text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
              {option.label}
            </button>
          })}
        </div>
      </div>
      <div className={settingRow + ' ' + divider}>
        <label htmlFor={autoStartId} className="min-w-0 flex-1 cursor-pointer select-none py-0.5">
          <span className="block text-[13px] font-semibold text-[var(--tb-text)]">开机自启</span>
          <span className="block text-[12px] text-[var(--tb-muted)]">登录 Windows 时自动启动 Toolbox</span>
        </label>
        <Checkbox id={autoStartId} aria-label="开机自启" checked={settings.startOnLogin} disabled={saving}
          onChange={event => void update({ startOnLogin: event.currentTarget.checked })} />
      </div>
      <form className={settingRow + ' ' + divider} onSubmit={event => { event.preventDefault(); void update({ accelerator: shortcut.trim() }, '快捷键已更新') }}>
        <div>
          <label htmlFor={shortcutId} className="block text-[13px] font-semibold text-[var(--tb-text)]">全局唤起快捷键</label>
          <p className="m-0 text-[12px] text-[var(--tb-muted)]">在任意窗口快速呼出 Toolbox</p>
        </div>
        <div className="flex w-full items-center gap-1.5 sm:w-[268px]">
          <Input id={shortcutId} className={compactField} value={shortcut} onChange={event => setShortcut(event.target.value)} maxLength={80} placeholder="Ctrl+Alt+T" />
          <Button tone={shortcutDirty ? 'primary' : 'neutral'} className={compactControl} type="submit" disabled={saving || !shortcutDirty}>保存</Button>
        </div>
      </form>
      <form className={settingRow + ' ' + divider} onSubmit={event => { event.preventDefault(); void update({ updateRepo: updateRepo.trim() }, '更新源已保存') }}>
        <div>
          <label htmlFor={updateRepoId} className="block text-[13px] font-semibold text-[var(--tb-text)]">更新源</label>
          <p className="m-0 text-[12px] text-[var(--tb-muted)]">GitHub Release 宿主更新仓库（owner/repo）</p>
        </div>
        <div className="flex w-full items-center gap-1.5 sm:w-[268px]">
          <Input id={updateRepoId} className={compactField + ' font-[family-name:var(--tb-mono)]'} value={updateRepo} onChange={event => setUpdateRepo(event.target.value)} maxLength={120} placeholder="haaharden/toolbox-desktop" />
          <Button tone={repoDirty ? 'primary' : 'neutral'} className={compactControl} type="submit" disabled={saving || !repoDirty}>保存</Button>
        </div>
      </form>
      <div className={settingRow + ' ' + divider}>
        <div className="min-w-0 flex-[1_1_12rem]">
          <div className="text-[13px] font-semibold text-[var(--tb-text)]">数据目录</div>
          <div className="mt-0.5 font-[family-name:var(--tb-mono)] text-[12px] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{dataDir}</div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button className={compactControl} onClick={() => void copyPath()}><HostIcon name="copy" size={13} strokeWidth={1.7} />复制路径</Button>
          <Button className={compactControl} onClick={() => void host.openDataDir().catch(error => toast(message(error)))}><HostIcon name="folder" size={13} strokeWidth={1.7} />打开目录</Button>
        </div>
      </div>
    </Card>
  </section>
}

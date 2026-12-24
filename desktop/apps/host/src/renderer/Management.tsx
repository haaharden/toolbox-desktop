import { useEffect, useId, useState } from 'react'
import { Badge, Button, Card, Checkbox, EmptyState, Input, SegmentTrack } from '@toolbox/ui'
import type { ThemeMode } from '@toolbox/sdk'
import type { InstalledPlugin, Settings, UpdateSnapshot } from '../bridge'
import { SettingSwitch } from './SettingSwitch'
import { CloudSettings } from './CloudSettings'
import { HostIcon, ThemeGlyph } from './icons'
import { PluginIcon, ToolboxMark } from './TopBar'

const host = window.toolboxHost
const status = { ready: '已启用', active: '运行中', disabled: '已停用', failed: '启动失败' }
const heading = 'm-0 font-[family-name:var(--tb-display)] text-[20px] leading-tight font-semibold text-[var(--tb-text)]'
const settingRow = 'flex min-h-[52px] min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3'
const divider = 'border-0 border-t border-solid border-[var(--tb-border)]'
const compactControl = '!min-h-7 !px-2.5 !py-1 !text-[12px]'
const compactField = 'min-w-0 !py-1.5 !px-2.5 !text-[13px] !leading-5'
const groupTitle = 'm-0 flex items-center gap-2 text-[15px] font-semibold'
const caption = 'm-0 text-[12px] leading-relaxed text-[var(--tb-muted)]'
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
  const updateLabel = downloading ? '下载与备份中…' : ready ? '准备安装…' : '更新应用'

  async function run(task: () => Promise<unknown>, success?: string) {
    setBusy(true)
    try { await task(); if (success) toast(success) }
    catch (error) { toast(message(error)) }
    finally { setBusy(false) }
  }

  return <section className="mx-auto grid max-w-[880px] gap-5 px-5 py-6 sm:px-8 sm:py-8" aria-labelledby="management-heading">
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
          <span className="text-[13px] font-semibold text-[var(--tb-text)]">Toolbox Next</span>
          <span className="font-[family-name:var(--tb-mono)] text-[12px] tabular-nums text-[var(--tb-muted)]">v{update.currentVersion}</span>
          {update.isNewer ? <Badge tone="warm">发现新版本 v{update.latestVersion}</Badge>
            : checkError ? <Badge tone="muted">检查失败</Badge>
            : updates.checkedAt ? <Badge tone="success">已是最新</Badge> : <Badge tone="muted">未检查更新</Badge>}
        </div>
        {update.isNewer ? <Button tone="primary" className={compactControl} disabled={actionDisabled}
          onClick={() => void run(host.installHostUpdate, update.assetUrl ? '正在启动安装程序' : undefined)}>
          <HostIcon name="download" size={13} strokeWidth={1.8} />{updateLabel}
        </Button> : <span className="truncate font-[family-name:var(--tb-mono)] text-[12px] text-[var(--tb-subtle)]" title={updateRepo}>{updateRepo}</span>}
      </div>
      {inlineError && <p role="alert" className="m-0 flex items-center gap-2 rounded-[8px] border border-solid border-[var(--tb-danger)]/25 bg-[var(--tb-danger-surface)] px-3 py-2 text-[12px] text-[var(--tb-danger)] [overflow-wrap:anywhere]">
        <HostIcon name="alert" size={14} /><span>{inlineError}</span>
      </p>}
    </Card>

    {plugins.length ? <div className="grid grid-cols-1 items-start gap-3 has-[>:nth-child(2)]:md:grid-cols-2">{plugins.map(plugin =>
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

export function GlobalSettings({ settings, cloud, dataDir, toast, back, dark }: { dark: boolean; back?: () => void; cloud?: import('../bridge').CloudState; settings: Settings; dataDir: string; toast: Feedback }) {
  const [restart, setRestart] = useState<'enter' | 'resumeSync'>()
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
  return <section className="mx-auto max-w-[1020px] px-4 py-5 text-[13px] text-[var(--tb-text)] sm:px-8 sm:py-8" aria-labelledby="settings-heading">
    <div className="mb-6 flex items-center gap-2">
      {back && <Button tone="quiet" data-settings-back aria-label="返回工作区" title="返回工作区" onClick={back} className="!-ml-2 !size-8 !p-0">
        <HostIcon name="chevronLeft" size={19} /></Button>}
      <h1 id="settings-heading" className={heading}>全局设置</h1>
    </div>
    <div className={'grid min-w-0 grid-cols-1 items-start gap-y-7 ' + (cloud ? 'min-[916px]:grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)] min-[916px]:gap-x-10' : '')}>
      {cloud?.recoveryPaused ? <section>
        <h2 className={groupTitle}>恢复后已暂停云同步和通知推送</h2>
        <p className="my-2 leading-relaxed">先核对本机内容。继续后将按原有分组合并云端数据，其他设备的较新记录可能再次出现，待处理的餐食和文章也可能重新通知外部服务。</p>
        <Button onClick={() => setRestart('resumeSync')}>继续同步…</Button>
      </section> : cloud && <CloudSettings state={cloud} />}
      <div className="grid min-w-0 gap-6">
      <section>
        <h2 className={groupTitle}>外观与启动</h2>
        <div className={settingRow}>
        <span id={themeId} className="inline-flex items-center gap-1.5">主题<ThemeGlyph dark={dark} /></span>
        <SegmentTrack value={settings.theme} role="radiogroup" aria-labelledby={themeId}
          className="inline-flex max-w-full gap-0.5 rounded-[10px] bg-[var(--tb-segment-track)] p-[3px]">
          {themeOptions.map((option, index) => {
            const active = settings.theme === option.value
            return <button key={option.value} type="button" role="radio" aria-checked={active} aria-disabled={saving}
              tabIndex={active ? 0 : -1}
              onClick={() => { if (!active && !saving) void update({ theme: option.value }) }}
              onKeyDown={event => {
                if (saving || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                event.preventDefault()
                const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? themeOptions.length - 1
                  : (index + (event.key === 'ArrowRight' ? 1 : -1) + themeOptions.length) % themeOptions.length
                const next = themeOptions[nextIndex]
                if (!next) return
                void update({ theme: next.value })
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[nextIndex]?.focus()
              }}
              className={'inline-flex min-h-7 items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer rounded-[7px] border-0 px-2.5 py-0.5 font-[inherit] text-[12px] transition-[background-color,color,box-shadow,transform] duration-150 motion-reduce:transition-none active:scale-[0.98] disabled:cursor-default disabled:opacity-55 ' +
                (active
                  ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
                  : 'bg-transparent font-normal text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
              <HostIcon name={option.value === 'dark' ? 'moon' : option.value === 'light' ? 'sun' : 'display'} size={14} />{option.label}
            </button>
          })}
        </SegmentTrack>
      </div>
      <div className={settingRow + ' ' + divider}>
        <label htmlFor={autoStartId} className="min-w-0 flex-1 cursor-pointer select-none py-0.5">开机自启</label>
        <SettingSwitch id={autoStartId} aria-label="开机自启" checked={settings.startOnLogin} disabled={saving}
          onChange={event => void update({ startOnLogin: event.currentTarget.checked })} />
      </div>
      <form className={settingRow + ' ' + divider} onSubmit={event => {
        event.preventDefault()
        if (shortcutDirty && !saving) void update({ accelerator: shortcut.trim() }, '快捷键已更新')
      }}>
        <label htmlFor={shortcutId}>全局唤起快捷键</label>
        <div className="flex min-w-0 max-w-full items-center gap-1.5">
          <Input id={shortcutId} className={compactField + ' !w-[152px] text-center'} value={shortcut}
            onKeyDown={e => { if (e.key === 'Escape') setShortcut(settings.accelerator) }}
            onChange={event => setShortcut(event.target.value)} maxLength={80} placeholder="Ctrl+Alt+T" />
          {shortcut !== settings.accelerator && <Button tone="primary" className={compactControl} type="submit" disabled={saving || !shortcutDirty}>保存</Button>}
        </div>
      </form>
      </section>
      <section className="min-w-0">
        <h2 className={groupTitle}>本机数据与更新</h2>
        <div className={settingRow}>
          <div><div>本机备份与恢复</div><p className={caption}>重启到安全模式，创建、核验或恢复本机数据。</p></div>
          <Button className={compactControl} onClick={() => setRestart('enter')}>恢复中心…</Button>
        </div>
        {restart && <div role="alert" className="grid gap-2 bg-[var(--tb-surface-subtle)] p-3">
          {restart === 'enter' ? '请先保存编辑并暂停外部写入。重启进入恢复中心后，将暂停业务和同步。' : '确认数据无误后，重启并恢复原有同步与推送。'}
          <div className="flex gap-2"><Button onClick={() => setRestart(undefined)}>取消</Button>
            <Button tone="primary" onClick={() => {
              setRestart(undefined)
              void host.restartForRecovery(restart).catch(error => toast(message(error)))
            }}>{restart === 'enter' ? '重启进入恢复中心' : '重启并继续同步'}</Button></div>
        </div>}
        <div className={settingRow}>
          <div className="min-w-0">
            <div>数据目录</div>
            <p className={caption + ' mt-1 select-text [overflow-wrap:anywhere]'}>{dataDir}</p>
          </div>
          <div className="flex items-center gap-1.5">
            <Button className={compactControl} onClick={() => void host.openDataDir().catch(error => toast(message(error)))}><HostIcon name="folder" size={14} />打开目录</Button>
            <Button tone="quiet" className={compactControl} onClick={() => void copyPath()}><HostIcon name="copy" size={14} />复制路径</Button>
          </div>
        </div>
        <form className={settingRow + ' ' + divider} onSubmit={event => {
          event.preventDefault()
          if (repoDirty && !saving) void update({ updateRepo: updateRepo.trim() }, '更新源已保存')
        }}>
          <label htmlFor={updateRepoId}>GitHub 更新源</label>
          <div className="flex w-[252px] min-w-0 max-w-full items-center gap-1.5">
            <Input id={updateRepoId} className={compactField} value={updateRepo}
              onKeyDown={e => { if (e.key === 'Escape') setUpdateRepo(settings.updateRepo) }}
              onChange={event => setUpdateRepo(event.target.value)} maxLength={120} placeholder="owner/repo" />
            {updateRepo !== settings.updateRepo && <Button tone="primary" className={compactControl} type="submit" disabled={saving || !repoDirty}>保存</Button>}
          </div>
        </form>
      </section>
      </div>
    </div>
  </section>
}

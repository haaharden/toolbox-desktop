import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@toolbox/ui'
import type { CloudRow, CloudState, ToolboxHost } from '../bridge'
import { HostIcon, SyncGlyph, type HostIconName } from './icons'
import { SettingSwitch } from './SettingSwitch'

const time = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const when = (date: number) => {
  const d = new Date(date)
  return (d.toDateString() === new Date().toDateString() ? '今天' : d.toLocaleDateString('zh-CN')) + ' ' + time.format(d)
}
const quiet = 'm-0 text-[12px] leading-relaxed text-[var(--tb-muted)]'
const row = 'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2'
const compact = '!min-h-7 !px-2.5 !py-1 !text-[12px]'
const separator = 'border-0 border-t border-solid border-[var(--tb-border)]'
const hint: Record<string, string> = {
  focus: '计时、回执、汇总与复盘',
  todo: '任务、规划、思考与积分流水',
  habits: '习惯打卡、反思内容与提醒时间',
  meals: '餐次、原图和饮食分析',
  diet: '菜谱、食材、调料、雷区与注意事项',
  articles: '收藏正文、译文、配图、阅读进度与指令',
  symptoms: '仅同步私有数据，不导出明细',
}
const icons: Record<string, HostIconName> = {
  todo: 'check-square',
  habits: 'calendar',
  meals: 'utensils',
}

function History({ groups, disabled, restore }: {
  groups: CloudRow[]; disabled: boolean; restore: (id: string, digest: string) => void
}) {
  const [preview, setPreview] = useState<string>()
  const versions = groups.filter(g => g.success).flatMap(group =>
    group.history.map(item => ({ group, item, key: group.id + '-' + item.time + '-' + item.digest })))
    .sort((a, b) => b.item.time - a.item.time)
  return <details className={separator + ' group/history'} onToggle={e => { if (!e.currentTarget.open) setPreview(undefined) }}>
    <summary className="flex cursor-pointer list-none items-center gap-2 py-3 text-[13px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
      <HostIcon name="history" />历史与恢复
      <HostIcon name="chevronDown" size={15} className="ml-auto group-open/history:rotate-180" />
    </summary>
    <p className={quiet + ' pb-2'}>每组在本机最多保留 20 份备份。{!versions.length && '暂无可恢复的版本。'}</p>
    <div className="max-h-80 overflow-y-auto">
      {versions.map(({ group, item, key }) => <div key={key} className={row + ' ' + separator + ' py-2 text-[12px]'}>
        <span className="flex flex-wrap gap-x-2">{group.title}<time className={quiet}>{when(item.time)}</time></span>
        <Button className={compact} disabled={disabled} onClick={() => setPreview(key)}>预览恢复</Button>
        {preview === key && <div className="w-full rounded-lg bg-[var(--tb-surface-subtle)] p-3">
          <p className="m-0 mb-2 leading-relaxed [overflow-wrap:anywhere]">{item.detail && item.detail + '。'}恢复前会再次备份，并将这个版本同步到已连接设备。</p>
          <Button className={compact} onClick={() => setPreview(undefined)}>取消</Button>{' '}
          <Button className={compact} disabled={disabled} onClick={() => { restore(group.id, item.digest); setPreview(undefined) }}>确认恢复</Button>
        </div>}
      </div>)}
    </div>
  </details>
}

// An idle service or a resolved RPC alone does not prove that data synced.
// Remember only the last successful timestamps before a visible run. A
// restricted view never receives per-group results and cannot show a tick.
function useSyncReceipt(state: CloudState, failed: boolean) {
  const baseline = useRef<Map<string, number> | null>(null)
  const wasRunning = useRef(false)
  const [receipt, setReceipt] = useState<string>()
  const enabled = state.rows.filter(row => row.enabled)
  const stamp = JSON.stringify([state.accountTag, enabled.map(row => [row.id, row.success])])
  const invalid = state.restricted || !state.connected || state.needsLogin || state.error || failed || !enabled.length
  const incomplete = state.pending || enabled.some(row => !row.success || row.error || row.detailError)
  const exporting = enabled.some(row => row.detailPending)
  useLayoutEffect(() => {
    const starting = state.running && !wasRunning.current
    wasRunning.current = !!state.running
    const reset = () => {
      baseline.current = null
      setReceipt(undefined)
    }
    if (invalid) {
      reset()
    } else if (starting) {
      baseline.current = new Map(enabled.map(row => [row.id, row.success ?? 0]))
      setReceipt(undefined)
    } else if (!state.running) {
      if (incomplete || receipt && (exporting || receipt !== stamp)) {
        reset()
      } else if (baseline.current && !exporting) {
        const before = baseline.current
        baseline.current = null
        const advanced = enabled.length === before.size && enabled.every(row => before.has(row.id))
          && enabled.some(row => row.success! > before.get(row.id)!)
        setReceipt(advanced ? stamp : undefined)
      }
    }
  }, [state, failed, receipt])
  return receipt === stamp && !invalid && !state.running && !incomplete && !exporting
}

export function CloudSettings({ state }: { state: CloudState }) {
  const { connected, authorizing, needsLogin, running, pending, error, accountEmail, accountTag } = state
  const [chosen, setChosen] = useState<string[]>([])
  const [review, setReview] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [disconnect, setDisconnect] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const synced = useSyncReceipt(state, failed)
  const syncIcon = <SyncGlyph running={!!running} success={synced} />
  const command = async (...args: Parameters<ToolboxHost['cloud']>) => {
    const action = args[0]
    setFailed(false)
    if (action !== 'cancel') setSaving(true)
    try { await window.toolboxHost.cloud(...args) }
    catch { setFailed(true) }
    finally { if (action !== 'cancel') setSaving(false) }
  }
  const ready = state.rows.filter(r => r.enabled)
  const enabledIds = ready.map(r => r.id)
  const selectionKey = enabledIds.join(',')
  useEffect(() => {
    setAccountOpen(false)
    setDisconnect(false)
    setReview(!!state.consent && !needsLogin)
    setChosen(!state.switching && selectionKey ? selectionKey.split(',') : [])
  }, [accountTag, state.consent, state.switching, needsLogin, selectionKey])
  if (state.restricted) return <section className="flex items-center gap-3 p-4 text-sm">
    <span>切换至全部后可管理同步分组与备份</span>
    {connected && <Button disabled={saving || !!running} onClick={() => command('sync')}>{syncIcon}{running ? '同步中' : '立即同步'}</Button>}
    {(error || failed) && <span role="alert">{error || '操作未完成，请重试'}</span>}
  </section>
  const busy = saving || authorizing || !!running
  const unlocked = connected && !needsLogin && !authorizing
  const failures = ready.filter(r => r.error)
  const status = error ? '同步暂停' : failures.length ? failures.map(r => r.title).join('、') + '同步失败' :
    pending ? '有更改待同步' : ready.some(r => r.detailPending) ? '数据已同步，云端明细待更新' :
    ready.some(r => !r.success) ? '等待首次同步' : ready.length ? '已同步' : '已连接，尚未开启同步'
  const changeAccount = () => { setAccountOpen(false); setDisconnect(false); void command('login') }
  const account = accountEmail || 'Google 账号'
  return <section data-cloud-settings aria-label="Google Drive 云同步" className="min-w-0 rounded-2xl bg-[var(--tb-surface)] px-5 pt-5 pb-1 text-[13px] shadow-[inset_0_0_0_1px_var(--tb-border)]">
    <div className={row}>
      <div className="flex items-center gap-2">
        <HostIcon name="cloud" size={21} />
        <h2 className="m-0 text-[16px] font-semibold">Google Drive</h2>
      </div>
      {authorizing ? <Button className={compact} onClick={() => command('cancel')}>取消登录</Button> :
        !connected || needsLogin ? <Button className={compact} disabled={saving} tone="primary" onClick={changeAccount}>{needsLogin ? '重新连接' : '连接 Google Drive'}</Button> :
        !review && <Button className={compact} disabled={busy || !state.rows.length} onClick={() => {
          if (ready.length) void command('sync')
          else { setChosen([]); setReview(true) }
        }}>
          {!!ready.length && syncIcon}
          {!ready.length ? '选择同步内容' : running ? '同步中' : error || failures.length ? '重试' : '立即同步'}
        </Button>}
    </div>

    <div className="py-4">
      {unlocked && <>
        <button type="button" data-account-menu aria-expanded={accountOpen} onClick={() => { setAccountOpen(!accountOpen); setDisconnect(false) }}
          className="flex max-w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 text-left font-[inherit] font-medium text-[var(--tb-text)] hover:underline">
          <span className="min-w-0 [overflow-wrap:anywhere]">{accountEmail || '邮箱暂不可用'}</span>
          <HostIcon name="chevronDown" size={14} className={'text-[var(--tb-muted)] ' + (accountOpen ? 'rotate-180' : '')} />
        </button>
        {accountOpen && <div className="my-2 grid gap-2 rounded-lg bg-[var(--tb-surface-subtle)] p-3">
          <p className={quiet}>跨端核对码　<strong className="text-[var(--tb-text)]">{accountTag ?? '联网后核对'}</strong></p>
          {disconnect ? <>
            <p className={quiet}>断开后将停止自动同步。本机和云端的数据都会保留。</p>
            <div className="flex gap-2"><Button className={compact} onClick={() => setDisconnect(false)}>取消</Button>
              <Button tone="danger" disabled={busy} className={compact} onClick={() => command('disconnect')}>确认断开</Button></div>
          </> : <div className={row}>
            <Button className={compact} disabled={busy} onClick={changeAccount}>重新登录或换号</Button>
            {!accountEmail && !ready.length && <Button className={compact} disabled={busy} onClick={() => command('sync')}>刷新账号</Button>}
            <Button tone="quiet" className={compact} disabled={busy} onClick={() => setDisconnect(true)}>断开连接</Button>
          </div>}
        </div>}
      </>}
      <div role="status" className={quiet + ' mt-1 flex items-center gap-2'}>
        {unlocked && <span className={'size-1.5 shrink-0 rounded-full ' + (error || failures.length ? 'bg-[var(--tb-warning)]' : running || pending ? 'bg-[var(--tb-warm)]' : ready.length ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-subtle)]')} />}
        {authorizing ? '请在浏览器中完成登录' : needsLogin ? '需要重新验证账号' : connected ? running ? '正在同步 · ' + running : status :
          '未连接 Google Drive。'}
      </div>
      {(error || failed) && <p role="alert" className="m-0 mt-2 text-[12px] text-[var(--tb-warning)]">{error || '操作未完成，请重试'}</p>}
    </div>
    {unlocked && <>
      {review && <div className="mb-3 rounded-lg bg-[var(--tb-surface-subtle)] p-3">
        {state.switching && <p className="m-0 mb-1 text-[var(--tb-warning)]">当前账号已改变。请核对邮箱，避免将之前的数据同步到其他账号。</p>}
        <p className={quiet + ' [overflow-wrap:anywhere]'}>确认后先本机备份，再与 {account} 合并并自动同步。文件未端到端加密。</p>
      </div>}
      {!state.rows.length && <p className={quiet + ' pb-4'}>请在插件管理中启用待办。</p>}
      {state.rows.map(group => <div key={group.id} className={separator + ' py-3'}>
        <div className="flex min-w-0 items-center gap-3">
          <HostIcon name={icons[group.id] ?? 'folder'} size={17} className="text-[var(--tb-muted)]" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">{group.title}</div>
            <div className={quiet + ' mt-0.5 tabular-nums'}>{review || !group.enabled ? hint[group.id] : !group.success && group.error ? '首次合并未完成，已保留原数据' : group.detailPending ? '数据已同步，明细待更新' : group.success ? '上次成功 ' + when(group.success) : '等待首次同步'}</div>
          </div>
          {!review && group.enabled && (group.error || group.detailError) &&
            <Button className={compact} disabled={busy} onClick={() => command('sync', [group.id])}>{group.error ? '重试' : '重试明细'}</Button>}
          <SettingSwitch disabled={busy} aria-label={group.title} checked={review ? chosen.includes(group.id) : group.enabled}
            onChange={event => {
              const on = event.currentTarget.checked
              if (review) setChosen(on ? [...chosen, group.id] : chosen.filter(x => x !== group.id))
              else if (on) { setChosen([...enabledIds, group.id]); setReview(true) }
              else void command('disable', [group.id])
            }} />
        </div>
        {!review && group.enabled && (group.error || group.detailError) && <div role="alert" className="mt-2 text-[12px] text-[var(--tb-warning)]">{group.title} · {group.error || group.detailError}</div>}
      </div>)}
      {review ? <div className={separator + ' flex flex-wrap justify-end gap-2 py-3'}>
        <Button tone="quiet" className={compact} disabled={busy} onClick={() => setReview(false)}>暂不开启</Button>
        <Button className={compact} tone="primary" disabled={!chosen.length || busy} onClick={() => { setReview(false); void command('enable', chosen) }}>同意并同步</Button>
      </div> : <History key={accountTag} groups={ready} disabled={busy} restore={(id, digest) => { void command('restore', [id], digest) }} />}
    </>}
  </section>
}

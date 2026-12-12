import { useEffect, useState } from 'react'
import { Button, Card, Checkbox } from '@toolbox/ui'
import type { CloudRow, CloudState, ToolboxHost } from '../bridge'

const date = (time: number) => new Date(time).toLocaleString('zh-CN', { hour12: false })
const quiet = 'text-[12px] leading-relaxed text-[var(--tb-muted)]'
const row = 'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2'
const compact = '!min-h-7 !px-2.5 !py-1 !text-[12px]'
const line = 'border-0 border-t border-solid border-[var(--tb-border)]'
const hint: Record<string, string> = { todo: '分类、规划、备忘、想法与积分流水', habits: '打卡、日记、主题与提醒时间', meals: '餐次、照片与分析，可在电脑和手机间同步', reader: '书架和阅读位置，打开时下载正文' }
export function CloudSettings({ state }: { state: CloudState }) {
  const [chosen, setChosen] = useState<string[]>([])
  const [review, setReview] = useState(false)
  const [preview, setPreview] = useState<{ group: CloudRow; item: CloudRow['history'][number] }>()
  const [tasksOpen, setTasksOpen] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => { setPreview(undefined) }, [state.accountTag])
  const command = (...args: Parameters<ToolboxHost['cloud']>) => {
    setFailed(false)
    void window.toolboxHost.cloud(...args).catch(() => setFailed(true))
  }
  const begin = () => { setChosen(state.switching ? [] : state.rows.filter(r => r.enabled).map(r => r.id)); setReview(true) }
  useEffect(() => {
    if (state.consent) begin()
    else setReview(false)
  }, [state.consent, state.accountTag])
  const { connected, authorizing, running, pending, error } = state
  const busy = authorizing || !!running
  const tasks = state.rows.filter(r => ['todo', 'habits'].includes(r.id))
  const count = tasks.filter(r => review ? chosen.includes(r.id) : r.enabled).length
  const ready = state.rows.filter(r => r.enabled)
  const failures = ready.filter(r => r.error)
  const taskFailures = failures.filter(r => tasks.includes(r))
  const status = error ? '同步暂停' : failures.length ? failures.map(r => r.title).join('、') + '同步失败' :
    pending ? '有更改待同步' : ready.some(r => r.detailPending) ? '数据已同步，云端明细待更新' :
    ready.some(r => !r.success) ? '等待首次同步' : ready.length ? '已同步，自动同步已开启' : '已连接，尚未开启同步'
  return <Card className="!px-4 !py-2 text-[13px] text-[var(--tb-text)]">
    <div className={row}>
      <div>
        <h2 className="m-0 text-[15px] font-semibold">云同步 <span className="ml-1 font-normal text-[var(--tb-muted)]">Google Drive</span></h2>
        {connected && <div className={quiet}>账号标识 <strong className="font-mono text-[var(--tb-text)]">{state.accountTag ?? '联网后核对'}</strong></div>}
        <div role="status" className={quiet}>{authorizing ? '请在浏览器中完成登录' : connected ?
          running ? `正在同步 · ${running}` : status : '在电脑和手机间同步待办、习惯、饮食照片与阅读。在私人云盘中创建 Toolbox 目录。'}</div>
      </div>
      {authorizing ? <Button className={compact} onClick={() => command('cancel')}>取消登录</Button> : !connected ?
        <Button className={compact} tone="primary" onClick={() => command('login')}>连接 Google Drive</Button> :
        !review && <Button className={compact} tone="primary" disabled={busy} onClick={() => ready.length ? command('sync') : begin()}>{!ready.length ? '选择同步内容' : error || failures.length ? '重试' : '立即同步'}</Button>}
    </div>
    {(error || failed) && <p role="alert" className="text-[var(--tb-warning)]">{error || '操作未完成，请重试'}</p>}
    {connected && <>
      {!review && ready.filter(r => r.detailPending && r.detailError && !r.error).map(r =>
        <div key={r.id} role="status" className={quiet}>{r.title} · 明细待更新 · {r.detailError}</div>)}
      {review && <p className={quiet}>{state.switching && '当前账号已改变。本机可能有上个账号的数据，请谨慎选择。'}同意后会先备份本机内容，再与账号 {state.accountTag} 合并并自动上传所选数据。普通私人目录可被其他已授权应用读取，无端到端加密。备份需留出与原件相当的可用空间。</p>}
      {tasks.length > 0 && <button type="button" className={row + ' w-full text-left font-semibold'} aria-expanded={tasksOpen} onClick={() => setTasksOpen(!tasksOpen)}>
        待办　{!review && taskFailures.length ? '需要重试' : !count ? '未开启' : count === tasks.length ? '已开启' : '部分开启'}<span className={quiet}>{tasksOpen ? '收起' : '管理范围'}</span>
      </button>}
      {!review && !tasksOpen && taskFailures.map(r => <div key={r.id} role="alert" className="pb-2 text-[12px] text-[var(--tb-warning)]">{r.title} · {r.error}</div>)}
      {state.rows.filter(group => tasksOpen || !tasks.includes(group)).map(group => <div key={group.id} className={line}>
        <div className={row}>
          <div className="min-w-36 flex-1 break-words"><strong>{group.title}</strong>
            <div className={quiet}>{review || !group.enabled ? hint[group.id] : !group.success && group.error ? '首次合并未完成，已保留原数据' : group.inboxPending ? '阅读收件暂不可用，书架已同步' : group.detailPending ? '数据已同步，明细待更新' : group.success ? '上次成功 ' + date(group.success) : '待首次同步'}</div>
          </div>
          {!review && group.enabled && group.error && <Button className={compact} disabled={busy} onClick={() => command('sync', [group.id])}>重试</Button>}
          <Checkbox disabled={busy} aria-label={group.title} checked={review ? chosen.includes(group.id) : group.enabled}
            onChange={event => {
              const on = event.currentTarget.checked
              if (review) setChosen(on ? [...chosen, group.id] : chosen.filter(x => x !== group.id))
              else if (on) { setChosen([...ready.map(r => r.id), group.id]); setReview(true) }
              else command('disable', [group.id])
            }} />
        </div>
        {!review && group.enabled && group.error && <div role="alert" className="pb-2 text-[12px] text-[var(--tb-warning)]">{group.error}</div>}
      </div>)}
      <div className={line + ' ' + row}>
        <span className={quiet}>关闭同步会保留本机与云端数据</span>
        {review ? <div className="flex gap-2">
          <Button className={compact} onClick={() => { setReview(false) }}>暂不开启</Button>
          <Button className={compact} tone="primary" disabled={!chosen.length || busy} onClick={() => { setReview(false); command('enable', chosen) }}>同意并同步</Button>
        </div> : <div className="flex gap-2">
          <Button className={compact} disabled={authorizing} onClick={() => command('login')}>重新登录或换号</Button>
          <Button className={compact} onClick={() => command('disconnect')}>断开连接</Button>
        </div>}
      </div>
      {!review && <details className="py-1">
        <summary className="cursor-pointer font-semibold">历史与恢复</summary>
        <p className={quiet}>本机每项保留最近 20 份备份。开启该项后才能恢复。</p>
        {ready.filter(group => group.success).flatMap(group => group.history.map(item => <div key={group.id + item.time} className={row + ' ' + line}>
          <span>{group.title}　{date(item.time)}</span>
          <Button className={compact} disabled={busy} onClick={() => setPreview({ group, item })}>预览恢复</Button>
          {preview?.group.id === group.id && preview.item.digest === item.digest && <div className="w-full bg-[var(--tb-surface-subtle)] p-2">
            <p>{item.detail}。恢复前会再次备份。此操作将更新已连接设备上这一项的内容。</p>
            <Button className={compact} onClick={() => setPreview(undefined)}>取消</Button>{' '}
            <Button className={compact} disabled={busy} onClick={() => { command('restore', [group.id], item.digest); setPreview(undefined) }}>确认恢复</Button>
          </div>}
        </div>))}
      </details>}
    </>}
  </Card>
}

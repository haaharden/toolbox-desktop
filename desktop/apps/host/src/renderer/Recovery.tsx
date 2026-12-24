import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from '@toolbox/ui'
import type { RecoveryAction, RecoveryDiff, RecoveryPoint } from '../bridge'

const title = { manual: '手动备份', upgrade: '升级前', 'before-restore': '恢复前' }
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'medium', hour12: false })
const feedback = {
  create: '已备份并核验本机数据。', verify: '核验通过。', remove: '恢复点已删除。',
  restore: '已恢复到本机。请重启后核对记录，确认无误再到全局设置继续同步。', list: '', leave: '',
}

function Recovery() {
  const [points, setPoints] = useState<RecoveryPoint[]>([])
  const [inaccessible, setInaccessible] = useState(0)
  const [paused, setPaused] = useState(false)
  const [busy, setBusy] = useState(true)
  const [notice, setNotice] = useState('')
  const [failed, setFailed] = useState(false)
  const [verified, setVerified] = useState('')
  const [diff, setDiff] = useState<RecoveryDiff>()
  const [pending, setPending] = useState<{ id: string; action: 'restore' | 'remove' }>()
  async function run(action: RecoveryAction, id?: string) {
    setBusy(true)
    setPending(undefined)
    setVerified('')
    setFailed(false)
    setNotice(action === 'leave' ? '正在重启…' : '正在检查文件，请勿关闭应用…')
    try {
      const result = await window.recovery!.execute(action, id)
      setPoints(result.points)
      setInaccessible(result.inaccessible)
      setDiff(result.diff)
      setPaused(result.paused)
      if (action === 'verify' && id) setVerified(id)
      setNotice(feedback[action])
    } catch {
      setFailed(true)
      setNotice(action === 'verify' ? '核验未通过，请选择其他恢复点。' :
        '操作未完成。请检查磁盘空间、数据完整性和文件占用后重试。恢复中断时请先刷新，勿手动移动目录。')
    } finally { setBusy(false) }
  }
  useEffect(() => { document.title = '本机恢复中心 · Toolbox'; void run('list') }, [])
  return <main className="mx-auto h-full max-w-[820px] overflow-y-auto px-6 py-5 text-[13px] leading-relaxed">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="m-0 text-[21px] font-semibold">本机恢复中心</h1>
      <Button disabled={busy} onClick={() => void run('leave')}>重启回到工作区</Button>
    </header>
    <p className="my-3 text-[var(--tb-muted)]">安全模式中，应用和云同步已暂停。请同时暂停外部脚本。恢复点包含待办插件的全部本机数据和附件，不含登录凭据、全局设置或云端历史。恢复会替换本机内容，不是合并。</p>
    {paused && <p className="text-[var(--tb-warning)]">重启后云同步和外部推送仍会暂停，可在全局设置中继续。</p>}
    <div className="my-3 flex flex-wrap items-center gap-2">
      <Button tone="primary" disabled={busy} onClick={() => void run('create')}>立即备份</Button>
      <Button tone="quiet" disabled={busy} onClick={() => void run('list')}>刷新</Button>
      <span role="status" className={failed ? 'text-[var(--tb-danger)]' : ''}>{notice}</span>
    </div>
    {inaccessible > 0 && <p role="alert" className="text-[var(--tb-warning)]">有 {inaccessible} 个恢复点无法读取，已跳过，未删除。</p>}
    {!points.length && !inaccessible && !busy && !failed && <p>还没有恢复点。可先备份，之后在这里核验或恢复。</p>}
    {points.map(p => <section key={p.id} data-recovery-point={p.kind}
      className="border-0 border-t border-solid border-[var(--tb-border)] py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><strong>{date.format(p.createdAt)}　{title[p.kind]}</strong>
          <div className="text-[12px] tabular-nums text-[var(--tb-muted)]">v{p.version} · {p.files} 个文件 · {(p.bytes / 1048576).toFixed(2)} MB</div>
        </div>
        <div className="flex gap-1">
          <Button disabled={busy} onClick={() => void run('verify', p.id)}>{verified === p.id ? '已核验' : '核验'}</Button>
          <Button disabled={busy || verified !== p.id} onClick={() => setPending({ action: 'restore', id: p.id })}>恢复…</Button>
          <Button tone="quiet" disabled={busy} onClick={() => setPending({ action: 'remove', id: p.id })}>删除…</Button>
        </div>
      </div>
      {verified === p.id && diff && <div className="mt-2 text-[var(--tb-muted)]">恢复后文件变化：新增 {diff.added}，替换 {diff.changed}，移出 {diff.removed}。按文件计，不是记录条数。</div>}
      {verified === p.id && diff?.sqlite && <div className="mt-1 text-[var(--tb-muted)]">
        {diff.sqlite.records === null ? '症状记录的 SQLite 试验未完成，不影响原文件恢复。' :
          `症状记录：${diff.sqlite.records} 条（含删除标记）通过 SQLite 读写比对。仅在内存试验，未迁移。`}
      </div>}
      {pending?.id === p.id && <div role="alert" className="mt-2 bg-[var(--tb-surface-subtle)] p-3">
        {pending.action === 'restore' ? '恢复到上方时间？当前本机目录会先独立保存，新改动不会合并。请预留足够空间。' : '永久删除这个恢复点？当前正在使用的数据不受影响。'}
        <div className="mt-2 flex gap-2">
          <Button onClick={() => setPending(undefined)}>取消</Button>
          <Button onClick={() => void run(pending.action, p.id)}>{pending.action === 'restore' ? '确认恢复到本机' : '永久删除'}</Button>
        </div>
      </div>}
    </section>)}
    <p className="text-[12px] text-[var(--tb-muted)]">仅保存在本机。所有恢复点（含每次升级前备份）均会保留，需自行删除以释放空间。</p>
  </main>
}

createRoot(document.querySelector('[data-toolbox-root]')!).render(<Recovery />)

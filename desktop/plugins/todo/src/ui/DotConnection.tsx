import { useMemo, useRef, useState } from 'react'
import { Button } from '@toolbox/ui'
import preferences from '../../../../skills/toolbox-dot/assets/preferences.txt?raw'
import { Icon } from './icons'
import { activeIdeas, live, readingVersion } from '../model'
import type { Plan, ReadingRevision, Snapshot, Thought } from '../model'
import { readingSource } from './reading'
import { dividers, listCard, localDateTime, muted, type ViewProps } from './shared'

const instructions = preferences.trim()
const disclosure = 'cursor-pointer py-1 text-[13px] text-[var(--tb-muted)] hover:text-[var(--tb-text)]'

type Props = Omit<ViewProps, 'open'> & { openPlan: (id: string) => void; openThought: (id: string) => void }
type Update = { kind: 'thought' | 'plan'; row: Thought | Plan; current: ReadingRevision }

export function recentUpdates(state: Snapshot) {
  const result: Update[] = []
  if (state.settings.tasksFolded || state.settings.lifeOnly) return result
  for (const kind of ['thought', 'plan'] as const) {
    const rows = kind === 'thought' ? state.docs.thoughts.thoughts : state.docs.todos.plans
    for (const row of rows) {
      const current = row.readings?.[0]
      if (live(row) && current) result.push({ kind, row, current })
    }
  }
  return result.sort((a, b) => b.current.at - a.current.at)
}

function originalText(row: Plan | Thought): string {
  if (typeof row.note === 'string') return row.note || row.title
  const thought = row as Thought
  return [thought.content, ...activeIdeas(thought).map(idea => idea.content)].filter(Boolean).join('\n\n') || row.title
}

function RevisionText({ row, revision }: { row: Plan | Thought; revision?: ReadingRevision }) {
  if (!revision || revision.restoreOf === '@original') return <p className="m-0">{originalText(row)}</p>
  return <>
    <p className="m-0 font-medium">{revision.summary}</p>
    {!!revision.detail && <p className="m-0">{revision.detail}</p>}
    {!!revision.next && <p className="m-0 text-[var(--tb-warm)]">{revision.next}</p>}
  </>
}

function RecentUpdates({ state, call, toast, openPlan, openThought }: Props) {
  const updates = useMemo(() => recentUpdates(state), [state])
  const [expanded, setExpanded] = useState('')
  const [limit, setLimit] = useState(8)
  const [saving, setSaving] = useState(false)
  async function restore({ kind, row }: Update, revision: string) {
    if (saving) return
    setSaving(true)
    try {
      await call('restoreReading', { kind, id: row.id, expected: readingVersion(row), revision })
      setExpanded('')
      toast?.(revision === '@original' ? '已恢复原文显示' : '已恢复上一版')
    } catch { /* call displays the error */ }
    finally { setSaving(false) }
  }

  return <section data-dot-updates className="grid min-w-0 gap-3">
    <h2 className="m-0 text-[16px] font-semibold">最近更新</h2>
    {!updates.length ? <p className={muted}>和 Dot 聊完，把规划或思考整理进 Toolbox。同步后可以在这里对照新旧内容。</p> :
      <div className={listCard + ' ' + dividers}>
        {updates.slice(0, limit).map(update => {
          const { row, kind, current } = update
          const previous = row.readings?.[1]
          const revision = !previous || previous.restoreOf === '@original' ? '@original' : previous.id
          const page = kind === 'plan' ? '规划' : '思考'
          const key = [kind, row.id, current.id].join(':')
          const open = key === expanded
          return <div key={key} data-dot-update={row.id}>
            <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? '' : key)}
              className="flex w-full min-w-0 cursor-pointer items-center gap-3 border-0 bg-transparent px-4 py-3 text-left font-[inherit] text-[var(--tb-text)] hover:bg-[var(--tb-row-hover)] focus-visible:-outline-offset-2">
              <div className="grid min-w-0 flex-1 gap-1">
                <span className="flex flex-wrap gap-x-2 text-[12px] text-[var(--tb-muted)]">
                  <span className="text-[var(--tb-warm)]">{page}</span>
                  <span>{readingSource(current)}</span>
                  <time className="ml-auto tabular-nums">{localDateTime.format(current.at)}</time>
                </span>
                <span className="truncate text-[15px] font-medium">{row.title}</span>
                {!open && current.summary && <span className="line-clamp-2 text-[13px] leading-relaxed text-[var(--tb-muted)] [overflow-wrap:anywhere]">{current.summary}</span>}
              </div>
              <Icon name="chevron" className={'size-3.5 text-[var(--tb-subtle)] ' + (open ? 'rotate-90' : '')} />
            </button>
            {open && <div className="grid min-w-0 gap-3 px-4 pb-4">
              <div className="grid min-w-0 gap-3 whitespace-pre-wrap text-[14px] leading-[1.75] [overflow-wrap:anywhere] @min-[620px]/workspace:grid-cols-2">
                <div className="grid min-w-0 content-start gap-2">
                  <span className="text-[12px] font-medium text-[var(--tb-warm)]">当前</span>
                  <RevisionText row={row} revision={current} />
                </div>
                <div className="grid min-w-0 content-start gap-2 text-[var(--tb-muted)]">
                  <span className="text-[12px] font-medium">{revision === '@original' ? '原文' : '上一版'}</span>
                  <RevisionText row={row} revision={previous} />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => (kind === 'plan' ? openPlan : openThought)(row.id)}>查看{page}</Button>
                <Button data-dot-restore tone="quiet" disabled={saving} onClick={() => restore(update, revision)}>
                  <Icon name="undo" className="size-3.5" />{revision === '@original' ? '恢复原文显示' : '恢复上一版'}
                </Button>
              </div>
            </div>}
          </div>
        })}
      </div>}
    {limit < updates.length && <Button tone="quiet" onClick={() => setLimit(limit + 8)}>查看更早的更新</Button>}
  </section>
}

export function DotConnection(props: Props) {
  const { state, call, toast } = props
  const [busy, setBusy] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const text = useRef<HTMLTextAreaElement>(null)
  const preview = useRef<HTMLDetailsElement>(null)
  const fullView = !state.settings.tasksFolded && !state.settings.lifeOnly
  const inbox = state.settings.dotDriveEnabled === true
  const local = state.settings.dotEnabled === true
  const status = !inbox ? '云端收件箱已关闭' : fullView ? '云端收件箱已开启' : '云端收件箱已暂停'
  const localStatus = !local ? '本机接口已关闭' : state.dotConnected ? '本机接口可用' : '本机接口未启动'

  async function toggle(key: 'dotDriveEnabled' | 'dotEnabled') {
    if (busy || syncing) return
    setBusy(true)
    try { await call('configure', { [key]: !state.settings[key] }) }
    catch { /* call displays the error */ }
    finally { setBusy(false) }
  }

  async function sync() {
    if (busy || syncing) return
    setSyncing(true)
    try {
      await call('sync')
      toast?.('已请求同步，详情见云同步设置')
    } catch { /* call displays the error */ }
    finally { setSyncing(false) }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(instructions)
      toast?.('已复制，可粘贴到 Dot 对话中')
    } catch {
      if (preview.current) preview.current.open = true
      text.current?.focus()
      text.current?.select()
      toast?.('已选中指令，请按 Ctrl+C 复制')
    }
  }

  return <div data-dot-connection className="mx-auto grid min-w-0 max-w-[820px] gap-6 py-2 text-[var(--tb-text)]">
    <header className="flex flex-wrap items-center gap-2">
      <Icon name="spark" className="size-5 text-[var(--tb-warm)]" />
      <h1 className="m-0 text-[22px] font-semibold">Dot</h1>
      <span role="status" className="ml-auto text-[13px] text-[var(--tb-muted)]">{status}</span>
    </header>
    {fullView && <RecentUpdates {...props} />}
    <div className={listCard + ' grid gap-3 px-4 py-4'}>
      <h2 className="m-0 text-[15px] font-semibold">云端收件箱</h2>
      {fullView ? <>
        <p className={muted}>在云同步中连接 Dot 使用的 Google 账号，无需授权访问电脑。待办、规划和思考选「待办与规划」，回顾选「习惯与回顾」。</p>
        <p className={muted}>开启收件箱并同步「饮食与照片」后，Dot 可将晚餐分析写回原餐次。自动分析需单独请 Dot 安排。</p>
        <p className={muted}>在这台设备开启后，首次同步会创建 Google 文档「Toolbox/Dot/Toolbox Dot 收件箱」。请保持文档私密。</p>
        <div className="flex flex-wrap items-center gap-2">
          {inbox && <Button tone="primary" data-dot-sync disabled={busy || syncing} onClick={sync}>{syncing ? '同步中…' : '立即同步'}</Button>}
          <Button tone={inbox ? 'neutral' : 'primary'} data-dot-drive-toggle disabled={busy || syncing}
            onClick={() => toggle('dotDriveEnabled')}>{inbox ? '关闭收件箱' : '开启收件箱'}</Button>
          <Button onClick={() => void call('openCloud')}>云同步设置</Button>
          <Button onClick={copy}>复制给 Dot 的指令</Button>
        </div>
        <p className={muted}>在云同步时处理指令。收到成功回执后，其他设备仍需同步才能看到更新。</p>
        <details ref={preview}>
          <summary className={disclosure}>查看指令</summary>
          <textarea ref={text} readOnly value={instructions} aria-label="给 Dot 的指令" rows={5}
            className="box-border w-full min-w-0 resize-y rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3 font-[inherit] text-[13px] leading-relaxed text-[var(--tb-text)]" />
        </details>
      </> : <p className={muted}>隐私遮挡期间暂停处理云端指令。选择「显示全部」后可查看更新和管理收件箱。</p>}
    </div>
    <details data-dot-local>
      <summary className={disclosure}><span role="status">{localStatus}</span></summary>
      <div className="mt-1 grid justify-items-start gap-2">
        <p className={muted}>本机接口独立于云端收件箱，仅供有电脑访问权限的本机工具读写当前可见的数据。关闭后本机队列暂停。</p>
        {local && !state.dotConnected && <p role="alert" className={muted}>请关闭再开启本机接口，或重启 Toolbox。</p>}
        <Button data-dot-toggle disabled={busy || syncing} onClick={() => toggle('dotEnabled')}>{local ? '关闭本机接口' : '开启本机接口'}</Button>
      </div>
    </details>
  </div>
}

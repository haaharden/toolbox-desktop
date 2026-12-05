import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Snapshot } from '../model'
import { Plans, Points, Thinking } from './domains'
import { Edit } from './editors'
import { Icon } from './icons'
import { errorText, localDateTime } from './shared'
import type { Call, Editor, Open } from './shared'
import { Tasks } from './tasks'

const domains = [
  { id: 'tasks', title: '待办' }, { id: 'plans', title: '规划' },
  { id: 'thinking', title: '思考' }, { id: 'points', title: '积分' },
] as const
type Domain = typeof domains[number]['id']
const createActions = {
  tasks: { type: 'todo', label: '新建待办' }, plans: { type: 'plan', label: '新建规划' },
  thought: { type: 'thought', label: '新建主题' }, journal: { type: 'journal', label: '新建日记' },
  points: { type: 'rule', label: '新建规则' },
} as const

// The host can remount the same UI module while the service keeps its quick-add counter.
let handledHotkey = 0

function WorkspaceNav({ state, domain, choose, action, call, open }: {
  state?: Snapshot; domain: Domain; choose: (id: Domain) => void; action: typeof createActions[keyof typeof createActions]; call: Call; open: Open
}) {
  const docs = state?.docs
  const counts = useMemo(() => docs ? {
    tasks: docs.todos.todos.filter(item => live(item) && !item.done).length,
    plans: docs.todos.plans.filter(item => live(item) && !planDone(item)).length,
    thinking: docs.thoughts.thoughts.filter(live).length + docs.journals.entries.filter(live).length,
    points: docs.rewards.rules.filter(live).length + docs.rewards.rewards.filter(live).length,
  } : undefined, [docs])
  const warnings = Object.values(state?.sync.warnings ?? {}).map(errorText)
  const running = state?.sync.running ?? false
  const enabled = state?.settings.githubSyncEnabled ?? false
  const lastSync = state?.settings.lastSyncAt
  const syncStatus = running ? '正在同步' : warnings.length ? '同步有警告' : !enabled ? '未启用同步'
    : lastSync != null ? `上次同步 ${localDateTime.format(lastSync)}` : '等待首次同步'
  const statusColor = running ? 'bg-[var(--tb-warm)]' : warnings.length ? 'bg-[var(--tb-danger)]'
    : enabled && lastSync != null ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-subtle)]'
  const utility = 'max-w-full !min-h-[30px] !gap-2 !px-2 !text-[13px] !font-normal min-[840px]:w-full min-[840px]:!justify-start min-[840px]:!px-2.5'
  return <aside data-todo-sidebar className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 border-0 border-b border-solid border-[var(--tb-border)] bg-[var(--tb-rail)] px-3 pt-2.5 pb-2 min-[840px]:flex min-[840px]:w-[208px] min-[840px]:flex-col min-[840px]:items-stretch min-[840px]:gap-0 min-[840px]:border-r min-[840px]:border-b-0 min-[840px]:px-3 min-[840px]:py-4">
    <div className="mb-3.5 hidden min-w-0 items-center gap-2 px-2 py-1 min-[840px]:flex">
      <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--tb-warm)]" />
      <span className="truncate font-[family-name:var(--tb-display)] text-[14px] font-semibold text-[var(--tb-text)]">DeskTodo</span>
    </div>
    <Button tone="primary" className="min-w-0 justify-self-start !min-h-[34px] !rounded-[8px] !gap-2 !px-2.5 !text-[13px] min-[840px]:mb-4 min-[840px]:w-full min-[840px]:!justify-start min-[840px]:!px-3" disabled={!state}
      onClick={() => open({ type: action.type })}><Icon name="plus" />{action.label}</Button>
    <nav aria-label="待办主导航" className="order-last col-span-2 grid min-w-0 grid-cols-4 gap-1 min-[840px]:order-none min-[840px]:grid-cols-1 min-[840px]:gap-0.5">
      {domains.map(({ id, title }) => {
        const active = id === domain
        return <button key={id} data-domain={id} aria-label={title} aria-current={active ? 'page' : undefined} type="button"
          className={'flex min-h-8 min-w-0 cursor-pointer items-center justify-center gap-1 rounded-[8px] border-0 px-1 font-[inherit] text-[12px] transition-[background-color,color,transform] duration-150 motion-reduce:transition-none active:scale-[0.985] min-[840px]:min-h-[34px] min-[840px]:justify-start min-[840px]:gap-2.5 min-[840px]:px-2.5 min-[840px]:text-[13px] ' +
            (active
              ? 'bg-[var(--tb-nav-active)] font-semibold text-[var(--tb-text)]'
              : 'bg-transparent font-normal text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}
          onClick={() => choose(id)}>
          <Icon name={id} className={'max-[399px]:hidden ' + (active ? 'text-[var(--tb-text)]' : 'text-[var(--tb-muted)]')} />
          <span className="shrink-0">{title}</span>
          {counts && <span className={'ml-0.5 min-w-0 truncate text-[12px] tabular-nums min-[840px]:ml-auto ' + (active ? 'font-semibold text-[var(--tb-text)]/80' : 'text-[var(--tb-subtle)]')} aria-hidden="true">{counts[id]}</span>}
        </button>
      })}
    </nav>
    <div className="flex items-center gap-0.5 min-[840px]:mt-auto min-[840px]:flex-col min-[840px]:items-stretch min-[840px]:gap-0.5 min-[840px]:border-0 min-[840px]:border-t min-[840px]:border-solid min-[840px]:border-[var(--tb-border)] min-[840px]:pt-3">
      {state?.canUndo && <Button className={utility} tone="quiet" aria-label="撤销" title="撤销完成待办" onClick={() => { void call('undoTodo') }}>
        <Icon name="undo" /><span className="hidden min-[840px]:inline">撤销</span>
      </Button>}
      <Button className={utility} tone="quiet" aria-label="同步" title={warnings.join('\n') || syncStatus} disabled={!state || running}
        onClick={() => { if (!enabled || warnings.length) open({ type: 'settings' }); else void call('sync') }}>
        <Icon name={warnings.length && !running ? 'alert' : 'sync'} className={running ? 'motion-safe:animate-spin' : ''} />
        <span className="hidden min-[840px]:inline">同步</span><span aria-hidden="true" className={'size-1.5 rounded-full min-[840px]:ml-auto ' + statusColor} />
      </Button>
      <span role="status" className="sr-only min-[840px]:not-sr-only min-[840px]:m-0 min-[840px]:-mt-0.5 min-[840px]:px-2.5 min-[840px]:pb-1.5 min-[840px]:text-[12px] min-[840px]:tabular-nums min-[840px]:text-[var(--tb-subtle)]">{syncStatus}</span>
      <Button className={utility} tone="quiet" aria-label="待办设置" title="待办设置" disabled={!state} onClick={() => open({ type: 'settings' })}>
        <Icon name="settings" /><span className="hidden min-[840px]:inline">设置</span>
      </Button>
    </div>
  </aside>
}

export default function DeskTodo({ invoke, onEvent, toast }: PluginUIProps) {
  const [state, setState] = useState<Snapshot>()
  const [domain, setDomain] = useState<Domain>('tasks')
  const [thinking, setThinking] = useState('thought')
  const [editor, setEditor] = useState<Editor>()
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const workspace = useRef<HTMLElement>(null)
  const close = useCallback(() => setEditor(undefined), [])

  const receive = useCallback((value: unknown) => {
    const next = value as Snapshot
    setState(previous => !previous || next.revision > previous.revision ? next : previous)
    setError('')
  }, [])
  useEffect(() => {
    let mounted = true
    const unsubscribe = onEvent('state', receive)
    void invoke('state').then(value => { if (mounted) receive(value) }, reason => { if (mounted) setError(errorText(reason)) })
    return () => { mounted = false; unsubscribe() }
  }, [invoke, onEvent, receive])

  const choose = useCallback((next: Domain) => {
    setDomain(next)
    workspace.current?.scrollTo({ top: 0, behavior: 'instant' })
  }, [])
  const quickAdd = state?.quickAdd
  useEffect(() => {
    if (quickAdd === undefined) return
    if (quickAdd < handledHotkey) handledHotkey = 0
    if (quickAdd === handledHotkey) return
    if (editor) close()
    if (domain !== 'tasks') choose('tasks')
    else if (input.current && !editor) {
      handledHotkey = quickAdd
      input.current.focus()
      input.current.scrollIntoView({ block: 'nearest' })
    }
  }, [quickAdd, domain, editor, close, choose])

  const call = useCallback<Call>((method, payload) => {
    const request = invoke(method, payload)
    void request.catch(reason => toast(errorText(reason)))
    return request
  }, [invoke, toast])
  const action = createActions[domain === 'thinking' ? thinking === 'journal' ? 'journal' : 'thought' : domain]

  return <div className="flex h-full min-h-full min-w-0 flex-col overflow-hidden bg-[var(--tb-bg)] font-[family-name:var(--tb-font)] min-[840px]:flex-row" data-desk-todo>
    <WorkspaceNav {...{ state, domain, action, choose, call }} open={setEditor} />
    <section ref={workspace} data-todo-workspace={domain} className="min-h-0 min-w-0 flex-1 overflow-y-auto scroll-smooth bg-[var(--tb-bg)] px-4 py-4 [scrollbar-gutter:stable] motion-reduce:scroll-auto min-[840px]:px-8 min-[840px]:py-7 min-[1200px]:px-10">
      {error && <p role="alert" className="text-sm text-[var(--tb-danger)] [overflow-wrap:anywhere]">{error}</p>}
      {!error && !state && <p role="status" className="text-sm text-[var(--tb-muted)]">正在读取待办…</p>}
      {state && domain === 'tasks' && <Tasks {...{ state, call, input }} open={setEditor} />}
      {state && domain === 'plans' && <Plans {...{ state, call }} open={setEditor} />}
      {state && domain === 'thinking' && <Thinking {...{ state, call }} open={setEditor} mode={thinking} onMode={setThinking} />}
      {state && domain === 'points' && <Points {...{ state, call }} open={setEditor} />}
    </section>
    {editor && state && <Edit key={[editor.type, editor.id, editor.parent, editor.template].join(':')}
      {...{ editor, state, call, close }} open={setEditor} />}
  </div>
}

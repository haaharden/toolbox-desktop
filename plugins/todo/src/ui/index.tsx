import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginUIProps } from '@toolbox/sdk'
import { Button, IconButton, PluginTopBar } from '@toolbox/ui'
import type { Snapshot } from '../model'
import { Plans, Points, Thinking } from './domains'
import { Edit } from './editors'
import type { Call, Editor } from './shared'
import { Tasks } from './tasks'

const domains = [
  { id: 'todo', title: '待办' }, { id: 'plan', title: '规划' },
  { id: 'thinking', title: '思考' }, { id: 'points', title: '积分' },
] as const
type Domain = typeof domains[number]['id']
let handledHotkey = 0

export default function DeskTodo({ invoke, onEvent, toast, setBlurLock }: PluginUIProps) {
  const [state, setState] = useState<Snapshot>()
  const [domain, setDomain] = useState<Domain>('todo')
  const [thinking, setThinking] = useState('thought')
  const [editor, setEditor] = useState<Editor>()
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setEditor(undefined), [])

  const receive = useCallback((value: unknown) => {
    const next = value as Snapshot
    setState(previous => !previous || next.revision >= previous.revision ? next : previous)
  }, [])
  useEffect(() => {
    let mounted = true
    const unsubscribe = onEvent('state', receive)
    void invoke('state').then(value => { if (mounted) receive(value) }, error => { if (mounted) setError(String(error)) })
    return () => { mounted = false; unsubscribe() }
  }, [invoke, onEvent, receive])
  useEffect(() => {
    const count = state?.quickAdd ?? 0
    if (count <= handledHotkey) return
    if (editor) close()
    if (domain !== 'todo') setDomain('todo')
    else if (input.current && !editor) {
      handledHotkey = count
      input.current.focus()
      input.current.scrollIntoView({ block: 'nearest' })
    }
  }, [state?.quickAdd, domain, editor, close])

  const call = useCallback<Call>((method, payload) => {
    const request = invoke(method, payload)
    void request.catch(reason => toast(reason instanceof Error ? reason.message : String(reason)))
    return request
  }, [invoke, toast])

  function create() {
    setEditor({ type: domain === 'thinking' ? thinking === 'journal' ? 'journal' : 'thought' : domain === 'points' ? 'rule' : domain })
  }
  function switchDomain(next: Domain) {
    setDomain(next)
    content.current?.scrollIntoView({ block: 'start' })
  }
  const title = domains.find(item => item.id === domain)?.title
  const warnings = Object.values(state?.sync.warnings ?? {})
  const syncLabel = state?.sync.running ? '正在同步' : warnings.length ? '同步有警告' : '立即同步'
  const actions = <>
    {state?.canUndo && domain === 'todo' && <Button tone="quiet" onClick={() => { void call('undoTodo') }}>撤销</Button>}
    <IconButton label={syncLabel} title={warnings.length ? warnings.join('\n') : syncLabel} tone={warnings.length ? 'danger' : 'quiet'} disabled={!state || state.sync.running} onClick={() => {
      if (!state?.settings.githubSyncEnabled || warnings.length) setEditor({ type: 'settings' })
      else void call('sync')
    }}><span aria-hidden="true" className={state?.sync.running ? 'motion-safe:animate-spin' : ''}>{warnings.length ? '!' : '↻'}</span></IconButton>
    <IconButton label="待办设置" disabled={!state} onClick={() => setEditor({ type: 'settings' })}><span aria-hidden="true">⚙</span></IconButton>
  </>
  return <div className="flex min-h-[calc(100dvh-3rem)] min-w-0 flex-col" data-desk-todo>
    <div ref={content} />
    <div className="sticky top-0 z-10 bg-[var(--tb-bg)]"><PluginTopBar title={title} actions={actions} /></div>
    <div className="mx-auto w-full max-w-3xl box-border min-w-0 flex-1 p-3 sm:p-4" data-domain={domain}>
      {error && <p role="alert" className="text-sm text-[var(--tb-danger)] [overflow-wrap:anywhere]">{error}</p>}
      {!error && !state && <p role="status" className="text-sm text-[var(--tb-muted)]">正在读取待办…</p>}
      {state && domain === 'todo' && <Tasks {...{ state, call, input }} open={setEditor} />}
      {state && domain === 'plan' && <Plans {...{ state, call }} open={setEditor} />}
      {state && domain === 'thinking' && <Thinking {...{ state, call }} open={setEditor} mode={thinking} onMode={setThinking} />}
      {state && domain === 'points' && <Points {...{ state, call }} open={setEditor} />}
    </div>
    <div className="pointer-events-none sticky bottom-0 z-10 flex min-w-0 justify-center gap-2 px-2 pt-1 pb-3">
      <nav aria-label="待办主导航" className="pointer-events-auto flex min-w-0 items-center gap-0.5 rounded-full border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-1 shadow-sm">
        {domains.map(item => <Button key={item.id} tone={item.id === domain ? 'primary' : 'quiet'} className="rounded-full px-2.5"
          aria-current={item.id === domain ? 'page' : undefined} onClick={() => switchDomain(item.id)}>{item.title}</Button>)}
      </nav>
      <IconButton tone="primary" label="快速新建" disabled={!state} className="pointer-events-auto size-10 self-center rounded-full text-lg shadow-sm" onClick={create}>+</IconButton>
    </div>
    {editor && state && <Edit key={[editor.type, editor.id, editor.parent, editor.template].join(':')}
      {...{ editor, state, call, close }} lock={setBlurLock} />}
  </div>
}

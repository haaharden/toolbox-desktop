import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button, ConfirmDialog, IconButton, Textarea } from '@toolbox/ui'
import type { Thought, ThoughtIdea, Todo } from '../model'
import { draftIsCurrent, ideaSource, ideaTask, matchesIdea } from '../domain/thoughtHistory'
import { Icon } from './icons'
import { dividers, localDateTime, muted, quiet, reveal } from './shared'
import type { Call, Open } from './shared'

// Keep unfinished captures per topic for this workspace session, never in the synced draft.
export function useIdeaDrafts() {
  const [drafts, setDrafts] = useState(new Map<string, { text: string; pending: boolean }>())
  function update(id: string, text: string, pending = false) {
    setDrafts(current => {
      const next = new Map(current)
      if (text) next.set(id, { text, pending })
      else next.delete(id)
      return next
    })
  }
  return { drafts, update }
}

function submitShortcut(e: KeyboardEvent<HTMLTextAreaElement>, submit: () => void) {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.nativeEvent.isComposing) return
  e.preventDefault()
  e.stopPropagation()
  submit()
}

export function IdeaComposer({ thoughtId, call, session, onSaved }: {
  thoughtId: string; call: Call; session: ReturnType<typeof useIdeaDrafts>; onSaved: () => void
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const { text = '', pending = false } = session.drafts.get(thoughtId) ?? {}
  async function save() {
    if (!text.trim() || pending) return
    session.update(thoughtId, text, true)
    try {
      await call('saveThoughtIdea', { thoughtId, content: text })
      session.update(thoughtId, '')
      if (input.current) {
        onSaved()
        input.current.focus({ preventScroll: true })
      }
    } catch { session.update(thoughtId, text) }
  }
  return <div className="mt-2 grid min-w-0 gap-1 rounded-[12px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/30 px-3.5 pt-3 pb-2.5 transition-shadow focus-within:ring-2 focus-within:ring-[var(--tb-warm)]/15">
    <Textarea ref={input} data-idea-input aria-label="记想法" rows={2} autoGrow maxHeight={280} value={text} readOnly={pending}
      placeholder="关于这个主题，你有什么新想法？"
      className="block w-full min-w-0 !border-0 !bg-transparent !p-0 !text-[15px] !leading-[1.7] !shadow-none !ring-0"
      onChange={e => session.update(thoughtId, e.currentTarget.value)} onKeyDown={e => submitShortcut(e, save)} />
    <div className="flex items-center justify-between gap-2">
      <span className="text-[11.5px] text-[var(--tb-muted)]">Ctrl + Enter 记下</span>
      <Button data-idea-submit tone="primary" disabled={pending || !text.trim()} onClick={save} className="!min-h-8 !px-4 !text-[13px]">{pending ? '正在记录…' : '记下'}</Button>
    </div>
  </div>
}

type IdeaActions = { call: Call; open: Open; todos: Map<string, Todo> }

function IdeaRow({ idea, thoughtId, call, open, todos, current }: IdeaActions & {
  idea: ThoughtIdea; thoughtId: string; current: boolean
}) {
  const link = ideaTask(thoughtId, idea.id)
  const linked = todos.get(link.id)
  const [edit, setEdit] = useState<string | null>(null)
  const original = useRef(idea)
  const [deleting, setDeleting] = useState(false)
  const [pending, setPending] = useState(false)
  async function toTodo() {
    if (pending) return
    setPending(true)
    try { await call('thoughtIdeaToTodo', { thoughtId, id: idea.id, expected: idea }) }
    catch { /* RPC wrapper shows the error. */ }
    finally { setPending(false) }
  }
  async function commit() {
    if (pending || (!deleting && !edit?.trim())) return
    setPending(true)
    try {
      const payload = { thoughtId, id: idea.id, expected: original.current }
      if (deleting) await call('deleteThoughtIdea', payload)
      else await call('saveThoughtIdea', { ...payload, content: edit })
      setEdit(null)
    } catch { /* Keep the edit and let the RPC wrapper show the error. */ }
    finally { setDeleting(false); setPending(false) }
  }
  return <div data-thought-idea={idea.id} className="group/row grid min-w-0 grid-cols-1 gap-1 py-3">
    <div className="flex min-h-6 items-center justify-between gap-2 text-[12px] text-[var(--tb-muted)]">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
        {current && <strong className="text-[var(--tb-warm)]">当前认识</strong>}
        <span>{ideaSource(idea.id)}</span>{localDateTime.format(idea.createdAt)}
        {idea.updatedAt > idea.createdAt && <span title={localDateTime.format(idea.updatedAt)}>已编辑</span>}
      </span>
      {edit === null && <div className={'flex gap-1 ' + reveal}>
        <IconButton label="编辑想法" className={quiet} onClick={() => { original.current = idea; setEdit(idea.content) }}><Icon name="edit" /></IconButton>
        <IconButton label="删除想法" className={quiet} onClick={() => { original.current = idea; setDeleting(true) }}><Icon name="trash" /></IconButton>
      </div>}
    </div>
    {edit !== null ? <>
      <Textarea autoFocus autoGrow rows={2} aria-label="修改想法" value={edit} readOnly={pending} className="w-full"
        onChange={e => setEdit(e.currentTarget.value)} onKeyDown={e => {
          if (e.key === 'Escape' && !e.nativeEvent.isComposing && !pending) setEdit(null)
          submitShortcut(e, commit)
        }} />
      <div className="flex justify-end gap-1">
        <Button tone="quiet" disabled={pending} onClick={() => setEdit(null)}>取消</Button>
        <Button tone="primary" disabled={pending || !edit.trim()} onClick={commit}>保存</Button>
      </div>
    </> : <>
      <p className={'m-0 leading-[1.75] whitespace-pre-wrap [overflow-wrap:anywhere] ' + (current ? 'text-[16px] font-medium' : 'text-[15px]')}>{idea.content}</p>
      {linked?.deletedAt != null || (!linked && link.external)
        ? <span className={muted}>{linked ? '关联待办已删除' : '关联待办尚未同步或已删除'}</span>
        : linked
          ? <Button data-idea-task="open" tone="quiet" className="min-w-0 max-w-full justify-self-start !min-h-7 !px-1 !text-[13px]" onClick={() => open({ type: 'todo', id: linked.id })}>
            <span className="truncate">{linked.done ? '已完成' : '待办'} · {linked.text}</span><Icon name="chevron" className="size-3 shrink-0" />
          </Button>
          : <Button data-idea-task="create" tone="quiet" disabled={pending} className="justify-self-start !min-h-7 !px-1 !text-[13px]" onClick={toTodo}>
            <Icon name="plus" className="size-3" />转为今日待办
          </Button>}
    </>}
    {deleting && <ConfirmDialog open title="删除这条想法？" description="整理稿、其他想法和关联待办都会保留。" confirmLabel="删除" cancelLabel="取消" onClose={() => setDeleting(false)} onConfirm={commit} />}
  </div>
}

export function IdeaFeed({ ideas, topic, query, onDraft, ...actions }: IdeaActions & {
  ideas: ThoughtIdea[]; topic: Thought; query: string; onDraft: () => void
}) {
  const [limit, setLimit] = useState(12)
  const draft = draftIsCurrent(topic, ideas[0])
  const matching = query ? ideas.filter(idea => matchesIdea(idea, query)) : []
  const rows = matching.length ? matching : ideas
  const hit = query ? topic.content.toLowerCase().indexOf(query) : -1
  const showDraft = draft || hit >= 0
  const preview = hit > 28 ? '…' + topic.content.slice(hit - 28).trimStart() : topic.content.trim()
  return <div className="min-w-0 px-5 pb-2 @min-[700px]/workspace:px-6">
    {showDraft && <div className="grid min-w-0 gap-1 border-0 border-b border-solid border-[var(--tb-border-subtle)] py-3">
      <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--tb-muted)]">
        {draft && <strong className="text-[var(--tb-warm)]">当前认识</strong>}
        整理稿 · {localDateTime.format(topic.contentAt ?? topic.updatedAt)}
        <Button tone="quiet" className="ml-auto !min-h-7 !px-1 !text-[13px]" onClick={onDraft}>查看整理稿</Button>
      </div>
      <p className="m-0 line-clamp-3 text-[16px] leading-[1.75] [overflow-wrap:anywhere]">{preview}</p>
    </div>}
    {ideas.length === 0 && !showDraft && <p className={muted + ' py-5'}>可以在这里手写想法，也可以让 Dot 把聊出的结论记到这个主题。</p>}
    {matching.length > 0 && <p className={muted + ' pt-3'}>找到 {matching.length} 条想法</p>}
    <div className={dividers}>{rows.slice(0, limit).map(idea => <IdeaRow key={idea.id} idea={idea} thoughtId={topic.id}
      current={!draft && idea === ideas[0]} {...actions} />)}</div>
    {rows.length > limit && <Button tone="quiet" onClick={() => setLimit(limit + 12)}>显示更早的想法</Button>}
  </div>
}

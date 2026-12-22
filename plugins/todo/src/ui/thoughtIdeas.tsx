import { useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Button, ConfirmDialog, IconButton, Textarea } from '@toolbox/ui'
import type { ThoughtIdea } from '../model'
import { Icon } from './icons'
import { dividers, localDateTime, muted, quiet, reveal } from './shared'
import type { Call } from './shared'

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

function IdeaRow({ idea, thoughtId, call }: { idea: ThoughtIdea; thoughtId: string; call: Call }) {
  const [edit, setEdit] = useState<string | null>(null)
  const original = useRef(idea)
  const [deleting, setDeleting] = useState(false)
  const [pending, setPending] = useState(false)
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
  return <div data-thought-idea={idea.id} className="group/row grid min-w-0 gap-1 py-3">
    <div className="flex min-h-6 items-center justify-between gap-2 text-[12px] text-[var(--tb-muted)]">
      <span className="flex items-center gap-2 tabular-nums"><span aria-hidden className="size-1.5 rounded-full bg-[var(--tb-warm)]" />{localDateTime.format(idea.createdAt)}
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
    </> : <p className="m-0 text-[15px] leading-[1.75] whitespace-pre-wrap [overflow-wrap:anywhere]">{idea.content}</p>}
    {deleting && <ConfirmDialog open title="删除这条想法？" description="整理稿和其他想法不会受到影响。" confirmLabel="删除" cancelLabel="取消" onClose={() => setDeleting(false)} onConfirm={commit} />}
  </div>
}

export function IdeaFeed({ ideas, thoughtId, call }: { ideas: ThoughtIdea[]; thoughtId: string; call: Call }) {
  const [limit, setLimit] = useState(12)
  return <div className="min-w-0 px-5 pb-2 @min-[700px]/workspace:px-6">
    {ideas.length === 0 && <p className={muted + ' py-5'}>还没有想法。在上面写下第一条，哪怕只有一句话。</p>}
    <div className={dividers}>{ideas.slice(0, limit).map(idea => <IdeaRow key={idea.id} {...{ idea, thoughtId, call }} />)}</div>
    {ideas.length > limit && <Button tone="quiet" onClick={() => setLimit(limit + 12)}>显示更早的想法</Button>}
  </div>
}

import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, IconButton, Input, Textarea } from '@toolbox/ui'
import { activeIdeas, live, thoughtActivity } from '../model'
import type { Thought, Todo } from '../model'
import { matchesIdea, matchesReading, thoughtEntries } from '../domain/thoughtHistory'
import type { Memo } from '../domain/thoughtHistory'
import { Icon } from './icons'
import { EditorDialog, formText, listCard, localDateTime, muted, quiet, TextField } from './shared'
import type { Call, ViewProps } from './shared'
import { IdeaComposer, IdeaFeed } from './thoughtIdeas'
import type { useIdeaDrafts } from './thoughtIdeas'
import { useWritingDraft, WritingStatus } from './writing'
import { MarkdownPreview, ReadingControls, readingSource } from './reading'

type Drafts = ReturnType<typeof useIdeaDrafts>
type Detail = Pick<ViewProps, 'call' | 'open' | 'toast'>
const headline = 'm-0 font-[family-name:var(--tb-display)] text-[23px] leading-[1.4] font-semibold tracking-[-0.015em] [overflow-wrap:anywhere] @min-[880px]/workspace:text-[26px]'
const subheading = 'm-0 mb-1.5 text-[14px] font-semibold text-[var(--tb-muted)]'
const paper = listCard + ' px-5 py-5 @min-[880px]/workspace:px-10 @min-[880px]/workspace:py-8'
const column = 'mx-auto grid min-w-0 max-w-[720px] grid-cols-1 gap-6'
const monthDay = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' })

function Sources({ label, expanded, children }: { label: string; expanded: boolean; children: ReactNode }) {
  return <details open={expanded} className="group/sources min-w-0 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-3">
    <summary data-reading-sources className="flex w-full cursor-pointer list-none items-center gap-2 py-1.5 text-[13px] font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]">
      <Icon name="chevron" className="size-3.5 transition-transform group-open/sources:rotate-90" />{label}
    </summary>
    <div className="mt-3 grid min-w-0 grid-cols-1 gap-4">{children}</div>
  </details>
}

function ThoughtDetail({ item, call, open, ideaDrafts, query, todos }: Detail & {
  item: Thought; ideaDrafts: Drafts; query: string; todos: Map<string, Todo>
}) {
  const fields = (row: Thought) => ({ title: row.title, content: row.content })
  const writing = useWritingDraft('thought:' + item.id, { value: fields(item), stamp: item.updatedAt }, async patch => {
    const saved = await call('saveThought', { id: item.id, ...patch }, 'inline') as Thought
    return { value: fields(saved), stamp: saved.updatedAt }
  }, next => next.title.trim() ? '' : '标题不能为空')
  const [editing, setEditing] = useState(!!writing.error)
  const [composing, setComposing] = useState(() => ideaDrafts.drafts.has(item.id))
  const [showNotes, setShowNotes] = useState(false)
  const ideas = activeIdeas(item)
  const reading = item.readings?.[0]
  const current = reading?.summary ? reading : undefined
  const content = writing.value.content
  const hasText = !!content.trim()
  const updates = current && ((hasText && (item.contentAt ?? item.updatedAt) > current.at)
    || ideas.some(row => Math.max(row.createdAt, row.updatedAt) > current.at))
  const fromSearch = !!query && ((!!current && content.toLowerCase().includes(query)) || ideas.some(row => matchesIdea(row, query)))
  const olderMatch = query && item.readings?.slice(1).some(row => matchesReading(row, query))
  const latest = !current && !hasText ? ideas[0] : undefined
  const previous = latest ? ideas.slice(1) : ideas
  const ideaProps = { call, open, todos, thoughtId: item.id, query }
  const linked = current?.links.map(id => todos.get(id)).filter((task): task is Todo => !!task && live(task)) ?? []
  const review = <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-2">
    <Button data-thought-edit tone="quiet" className={quiet} onClick={() => setEditing(true)}>
      <Icon name="edit" className="size-3.5" />{hasText ? '编辑原文' : '写原文'}
    </Button>
    <IconButton label="标题、置顶与删除" className={quiet} onClick={() => open({ type: 'thought', id: item.id })}>
      <Icon name="more" />
    </IconButton>
  </div>
  return <article data-thought-detail={item.id} className={paper}>
    <div className={column}>
      {editing ? <div {...writing.composition} className="grid min-w-0 grid-cols-1 gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <Input aria-label="思考标题" value={writing.value.title} className="min-w-0 flex-1 !text-[18px] !font-semibold"
            onChange={e => writing.change({ title: e.currentTarget.value })} onBlur={() => { void writing.flush() }} />
          <Button data-thought-done tone="quiet" onClick={async () => { if (await writing.flush()) setEditing(false) }}>
            <Icon name="check" />完成
          </Button>
        </div>
        <Textarea aria-label="思考正文" autoFocus rows={12} autoGrow maxHeight={680} value={content}
          className="block w-full min-w-0 !text-[15.5px] !leading-[1.85]" placeholder="写下你的想法…"
          onChange={e => writing.change({ content: e.currentTarget.value })} onBlur={() => { void writing.flush() }} />
      </div> : <>
        <header className="grid min-w-0 grid-cols-1 gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            {item.pinned && <Icon name="pin" className="size-3.5 text-[var(--tb-warm)]" />}
            <span className={muted}>{reading ? readingSource(reading) + ' · ' : ''}{localDateTime.format(reading?.at ?? thoughtActivity(item))}</span>
            <div className="ml-auto flex items-center">
              <ReadingControls item={item} kind="thought" call={call} query={query} />
            </div>
          </div>
          <h1 className={headline}>{writing.value.title}</h1>
          {olderMatch && <p className={muted}>历史版本中也有匹配内容</p>}
        </header>
        {current ? <>
          <section data-thought-summary className="border-0 border-l-[3px] border-solid border-[var(--tb-warm)] pl-4">
            <h2 className="m-0 mb-1 text-[13px] font-semibold text-[var(--tb-warm)]">目前的结论</h2>
            <p className="m-0 text-[18px] leading-[1.7] font-medium whitespace-pre-wrap [overflow-wrap:anywhere] @min-[880px]/workspace:text-[20px]">{current.summary}</p>
          </section>
          {current.detail && <section><h2 className={subheading}>理由</h2><MarkdownPreview content={current.detail} /></section>}
          {current.next && <section><h2 className={subheading}>还没想定的事</h2><MarkdownPreview content={current.next} /></section>}
          {!!linked.length && <section>
            <h2 className={subheading}>关联待办</h2>
            {linked.map(task => <Button key={task.id} tone="quiet" className="!flex !w-full !justify-start !px-0"
              onClick={() => open({ type: 'todo', id: task.id })}>
              <Icon name={task.done ? 'check' : 'arrowUpRight'} />
              <span className={'truncate ' + (task.done ? 'line-through' : '')}>{task.text}</span>
            </Button>)}
          </section>}
        </> : hasText ? <div data-thought-preview><MarkdownPreview content={content} /></div>
          : latest ? <IdeaFeed ideas={[latest]} {...ideaProps} latest title={writing.value.title} />
          : <p className={muted}>还没有正文。可以先记下一点想法，或让 Dot 整理讨论结论。</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button data-idea-toggle tone="quiet" aria-expanded={composing} className={quiet} onClick={() => setComposing(!composing)}>
            <Icon name={composing ? 'close' : 'plus'} className="size-3.5" />
            {composing ? '收起' : ideaDrafts.drafts.has(item.id) ? '继续写想法' : '补充想法'}
          </Button>
          {review}
        </div>
        {composing && <IdeaComposer thoughtId={item.id} call={call} session={ideaDrafts} onSaved={() => { setComposing(false); setShowNotes(true) }} />}
        {((current && hasText) || previous.length > 0) && <Sources expanded={fromSearch || showNotes || (!current && !!ideas[0] && ideas[0].createdAt > (item.contentAt ?? item.updatedAt))}
          label={(current && hasText ? '原文' + (previous.length ? '与想法' : '') : '想法记录')
            + (previous.length ? ' · ' + previous.length : '') + (updates ? ' · 有新补充' : '')}>
          {current && hasText && <div data-thought-preview><MarkdownPreview content={content} /></div>}
          {!!previous.length && <IdeaFeed ideas={previous} {...ideaProps} />}
        </Sources>}
      </>}
      {writing.error && <div className="sticky bottom-2 rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-elevated)] px-3 py-1 shadow-[var(--tb-shadow-sm)]">
        <WritingStatus draft={writing} />
      </div>}
    </div>
  </article>
}

function MemoDetail({ memo, call, select, toast }: {
  memo: Memo; call: Call; select: (key: string) => void; toast: ViewProps['toast']
}) {
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<Memo>()
  async function convert() {
    if (busy || memo.archived) return
    setBusy(true)
    try {
      // Reuse the atomic, revision-checked conversion. It keeps the exact source
      // in the archive and uses a stable idea ID for task linking on both ends.
      const thought = await call('triageMemo', { id: memo.id, expected: memo, target: 'thought', payload: {} }) as Thought
      select(thought.id)
      toast?.('已展开为思考，随记原文已归档')
    } catch { /* RPC wrapper shows the error. */ }
    finally { setBusy(false) }
  }
  async function archive() {
    if (busy) return
    setBusy(true)
    try {
      await call('archiveMemo', { id: memo.id, archived: !memo.archived })
      toast?.(memo.archived ? '随记已恢复' : '随记已归档')
    } catch { /* RPC wrapper shows the error. */ }
    finally { setBusy(false) }
  }
  return <article data-memo-detail={memo.id} className={paper}>
    <div className={column}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className={muted}>{memo.archived ? '已归档的随记' : '随记'} · {localDateTime.format(memo.contentAt ?? memo.updatedAt)}</h1>
        <Button data-memo-edit tone="quiet" className={quiet} disabled={busy} onClick={() => setEditing(memo)}><Icon name="edit" />编辑</Button>
      </header>
      <MarkdownPreview content={memo.content} />
      <footer className="flex flex-wrap items-center gap-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-4">
        {!memo.archived && <Button data-memo-expand tone="quiet" disabled={busy} onClick={convert}>
          <Icon name="arrowUpRight" />展开为思考
        </Button>}
        <Button data-memo-archive tone="quiet" className="ml-auto" disabled={busy} onClick={archive}>
          <Icon name={memo.archived ? 'undo' : 'archive'} />{memo.archived ? '恢复' : '归档'}
        </Button>
      </footer>
    </div>
    {editing && <EditorDialog title="编辑随记" close={() => setEditing(undefined)}
      save={form => call('saveMemo', { id: memo.id, expected: editing, content: formText(form, 'content') }, 'inline')}
      remove={() => call('deleteMemo', { id: memo.id, expected: editing }, 'inline')}>
      <TextField label="内容" name="content" area autoFocus required autoGrow value={editing.content} />
    </EditorDialog>}
  </article>
}

export function Thinking({ state, call, open, toast, selected, onSelect, ideaDrafts }: ViewProps & {
  selected: string; onSelect: (id: string) => void; ideaDrafts: Drafts
}) {
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [listing, setListing] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const query = search.trim().toLowerCase()
  const { memos, todos } = state.docs.todos
  const { thoughts } = state.docs.thoughts
  const rows = useMemo(() => thoughtEntries(thoughts, memos, query, showArchived), [thoughts, memos, query, showArchived])
  const entry = rows.find(row => row.key === selected) ?? rows[0]
  const tasks = useMemo(() => new Map(todos.map(row => [row.id, row])), [todos])
  // A new selection can arrive before the RPC's state snapshot. Anchor the
  // first visible row, but never replace a selection still waiting to arrive.
  const lastVisible = useRef('')
  useEffect(() => {
    if (entry?.key === selected) lastVisible.current = selected
    else if (entry && !query && (!selected || lastVisible.current === selected)) onSelect(entry.key)
  }, [entry?.key, selected, onSelect, query])
  function select(key: string) {
    onSelect(key)
    setListing(false)
    document.querySelector('[data-todo-workspace="thinking"]')?.scrollTo({ top: 0, behavior: 'instant' })
  }
  function selectNew(key: string) {
    setSearch('')
    select(key)
  }
  const listVisible = listing || !entry
  return <div data-thinking-view className="grid min-w-0 grid-cols-1 items-start gap-5 @min-[740px]/workspace:grid-cols-[clamp(218px,24cqw,280px)_minmax(0,1fr)]">
    <aside className={(listVisible ? 'grid' : 'hidden') + ' min-w-0 grid-cols-1 gap-3 @min-[740px]/workspace:sticky @min-[740px]/workspace:top-0 @min-[740px]/workspace:grid'}>
      <header className="flex min-w-0 flex-wrap items-center gap-1">
        <h1 className="m-0 mr-auto font-[family-name:var(--tb-display)] text-[21px] font-semibold">思考</h1>
        <Button data-memo-create className={quiet} tone="quiet" onClick={() => setCapturing(true)}><Icon name="edit" />随记</Button>
        <Button className="!min-h-8 !px-2.5 !text-[13px]" onClick={() => { setSearch(''); setListing(false); open({ type: 'thought' }) }}>
          <Icon name="plus" />新建
        </Button>
      </header>
      <div className="flex min-w-0 items-center gap-1">
        <Input type="search" aria-label="搜索思考" placeholder="搜索思考与随记" className="w-full min-w-0 flex-1 !text-[13px]"
          value={search} onChange={e => setSearch(e.currentTarget.value)} />
        {memos.some(memo => live(memo) && memo.archived) && !query && <IconButton label="包含已归档随记"
          aria-pressed={showArchived} className={showArchived ? '!bg-[var(--tb-warm-surface)] !text-[var(--tb-warm)]' : ''}
          onClick={() => setShowArchived(!showArchived)}><Icon name="archive" /></IconButton>}
      </div>
      <nav aria-label="思考目录" className="grid min-w-0 grid-cols-1 gap-1 @min-[740px]/workspace:max-h-[calc(100dvh-200px)] @min-[740px]/workspace:overflow-y-auto">
        {rows.map(row => {
          const active = row.key === entry?.key
          return <button key={row.key} type="button" data-thought-row={row.kind} data-entry-id={row.item.id}
            aria-current={active ? 'true' : undefined} onClick={() => select(row.key)}
            className={'grid min-w-0 cursor-pointer grid-cols-1 gap-1 rounded-[11px] border border-solid px-3 py-3 text-left font-[inherit] transition-colors ' +
              (active ? 'border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]' : 'border-transparent bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
            <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-[var(--tb-muted)]">
              {row.pinned && <Icon name="pin" className="size-3 text-[var(--tb-warm)]" />}
              {row.kind === 'memo' && <span>{row.item.archived ? '已归档' : '随记'}</span>}
              {row.kind === 'thought' && row.item.readings?.[0] && <span>{readingSource(row.item.readings[0])}</span>}
              <time className="ml-auto tabular-nums" title={localDateTime.format(row.at)}>{monthDay.format(row.at)}</time>
            </span>
            <span className="line-clamp-2 min-w-0 text-[15px] leading-[1.55] font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere]">{row.title}</span>
            {row.preview && <span className="line-clamp-2 min-w-0 text-[13px] leading-[1.6] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{row.preview}</span>}
          </button>
        })}
      </nav>
    </aside>
    {entry ? <div className={(listing ? 'hidden' : 'grid') + ' min-w-0 grid-cols-1 gap-3 @min-[740px]/workspace:grid'}>
      <Button data-thought-directory className="justify-self-start @min-[740px]/workspace:!hidden" tone="quiet" onClick={() => setListing(true)}>
        <Icon name="back" />全部思考
      </Button>
      {entry.kind === 'thought'
        ? <ThoughtDetail key={entry.key} item={entry.item} todos={tasks} {...{ call, open, ideaDrafts, query }} />
        : <MemoDetail key={entry.key} memo={entry.item} select={selectNew} {...{ call, toast }} />}
    </div> : <section className={paper}>
      <h2 className={headline}>{query ? '没有找到匹配的记录' : '还没有思考记录'}</h2>
      {query ? <Button className="mt-3" tone="quiet" onClick={() => setSearch('')}>清空搜索</Button>
        : <p className={muted + ' mt-3'}>可以先写一条随记，或让 Dot 把聊出的结论记在这里。</p>}
    </section>}
    {capturing && <EditorDialog title="写随记" close={() => setCapturing(false)} submitLabel="记下" save={async form => {
      const saved = await call('saveMemo', { content: formText(form, 'content') }, 'inline') as Memo
      selectNew('memo:' + saved.id)
    }}>
      <TextField label="内容" name="content" area autoFocus required autoGrow placeholder="写下此刻的想法…" />
    </EditorDialog>}
  </div>
}

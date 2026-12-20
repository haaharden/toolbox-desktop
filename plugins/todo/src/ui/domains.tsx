import { Fragment, useEffect, useRef, useState } from 'react'
import type { MutableRefObject, ReactNode } from 'react'
import { Button, Card, Checkbox, IconButton, Input, pressFeedback, SegmentTrack, Textarea } from '@toolbox/ui'
import { live } from '../model'
import type { PointsRules, Thought } from '../model'
import { manualPointRules, rewardBalance } from '../points'
import { AutoPointsRows } from './autoPoints'
import { Balance } from './Balance'
import { Icon } from './icons'
import { dividers, localDateTime, muted, PointBadge, quiet, reveal, Section, signedPoints } from './shared'
import type { Call, ViewProps } from './shared'
import { useWritingDraft, WritingStatus } from './writing'

function renderInlineMarkdown(line: string): ReactNode[] {
  const parts: ReactNode[] = []
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0
  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) parts.push(line.slice(lastIndex, match.index))
    const token = match[0]
    if (token.startsWith('**')) {
      parts.push(<strong key={key++} className="font-semibold text-[var(--tb-text)]">{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('`')) {
      parts.push(<code key={key++} className="rounded-[5px] bg-[var(--tb-surface-2)] px-1.5 py-0.5 font-[family-name:var(--tb-mono)] text-[12.5px] text-[var(--tb-text)]">{token.slice(1, -1)}</code>)
    }
    lastIndex = match.index + token.length
  }
  if (lastIndex < line.length) parts.push(line.slice(lastIndex))
  return parts
}

function MarkdownPreview({ content }: { content: string }) {
  const lines = content.split(/\r?\n/)
  if (!content.trim()) return <p className={muted + ' px-5 py-4 @min-[700px]/workspace:px-6 @min-[700px]/workspace:py-5'}>暂无正文</p>
  return <div data-thought-preview className="grid min-w-0 gap-2.5 px-5 py-4 text-[15px] leading-[1.8] text-[var(--tb-text)] [overflow-wrap:anywhere] @min-[700px]/workspace:px-6 @min-[700px]/workspace:py-5">
    {lines.map((line, index) => {
      const trimmed = line.trim()
      if (!trimmed) return <div key={index} className="h-2" />
      if (trimmed.startsWith('### ')) return <h3 key={index} className="m-0 pt-2 first:pt-0 font-[family-name:var(--tb-display)] text-[16px] font-semibold text-[var(--tb-text)]">{renderInlineMarkdown(trimmed.slice(4))}</h3>
      if (trimmed.startsWith('## ')) return <h2 key={index} className="m-0 pt-3 first:pt-0 font-[family-name:var(--tb-display)] text-[18px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">{renderInlineMarkdown(trimmed.slice(3))}</h2>
      if (trimmed.startsWith('# ')) return <h1 key={index} className="m-0 pt-3 first:pt-0 font-[family-name:var(--tb-display)] text-[21px] font-semibold tracking-[-0.015em] text-[var(--tb-text)]">{renderInlineMarkdown(trimmed.slice(2))}</h1>
      if (trimmed.startsWith('> ')) return <blockquote key={index} className="m-0 border-0 border-l-2 border-solid border-[var(--tb-warm)]/50 pl-3.5 text-[var(--tb-muted)]">{renderInlineMarkdown(trimmed.slice(2))}</blockquote>
      if (/^[-*]\s+/.test(trimmed)) return <div key={index} className="flex min-w-0 items-start gap-2.5 pl-1"><span aria-hidden="true" className="mt-[10px] size-1.5 shrink-0 rounded-full bg-[var(--tb-warm)]/80" /><span className="min-w-0 flex-1">{renderInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''))}</span></div>
      return <p key={index} className="m-0">{renderInlineMarkdown(line)}</p>
    })}
  </div>
}

interface ThoughtBlock {
  level: 2 | 3
  title: string
  body: string
}

interface ParsedThought {
  intro: string
  blocks: ThoughtBlock[]
}

function parseThoughtBlocks(content: string): ParsedThought {
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  const introLines: string[] = []
  const blocks: { level: 2 | 3; title: string; lines: string[] }[] = []
  let current: { level: 2 | 3; title: string; lines: string[] } | null = null
  for (const line of lines) {
    const match = /^(#{2,3})\s+(.+?)\s*$/.exec(line)
    if (match) {
      current = { level: match[1]!.length === 2 ? 2 : 3, title: match[2]!, lines: [] }
      blocks.push(current)
    } else if (current) {
      current.lines.push(line)
    } else {
      introLines.push(line)
    }
  }
  // Remove only the single blank separator line inserted before the next heading,
  // preserving intentional trailing blank lines inside each block.
  const stripTrailingSeparator = (arr: string[], hasNextHeading: boolean) => {
    const copy = [...arr]
    if (hasNextHeading && copy.length > 0 && copy[copy.length - 1] === '') copy.pop()
    return copy.join('\n')
  }
  return {
    intro: stripTrailingSeparator(introLines, blocks.length > 0),
    blocks: blocks.map((b, idx) => ({
      level: b.level,
      title: b.title,
      body: stripTrailingSeparator(b.lines, idx < blocks.length - 1),
    })),
  }
}

function serializeThoughtBlocks(parsed: ParsedThought): string {
  const chunks: string[] = []
  if (parsed.intro.trim()) chunks.push(parsed.intro)
  for (const block of parsed.blocks) {
    const prefix = block.level === 2 ? '##' : '###'
    const title = block.title.trim() || '未命名子主题'
    chunks.push(block.body.length > 0 ? `${prefix} ${title}\n${block.body}` : `${prefix} ${title}`)
  }
  return chunks.join('\n\n')
}

function ThoughtDetail({ item, call, open, activeBlockIndex, appendSubRef }: {
  item: Thought
  call: Call
  open: ViewProps['open']
  activeBlockIndex: number | null
  appendSubRef: MutableRefObject<((title: string) => Promise<number>) | null>
}) {
  const [mode, setMode] = useState<'edit' | 'raw' | 'preview'>('edit')
  const fields = (row: Thought) => ({ title: row.title, content: row.content })
  const writing = useWritingDraft('thought:' + item.id, { value: fields(item), stamp: item.updatedAt }, async patch => {
    const saved = await call('saveThought', { id: item.id, ...patch }, 'inline') as Thought
    return { value: fields(saved), stamp: saved.updatedAt }
  }, next => next.title.trim() ? '' : '标题不能为空')
  const [structured, setStructured] = useState<ParsedThought>(() => parseThoughtBlocks(item.content))
  const [syncedContent, setSyncedContent] = useState(item.content)
  if (mode !== 'edit' && writing.value.content !== syncedContent) {
    setSyncedContent(writing.value.content)
    setStructured(parseThoughtBlocks(writing.value.content))
  } else if (mode === 'edit' && writing.value.content !== syncedContent) {
    // External sync or sub-topic added from sidebar while in edit mode
    setSyncedContent(writing.value.content)
    setStructured(parseThoughtBlocks(writing.value.content))
  }
  const charCount = writing.value.content.replace(/\s+/g, '').length
  const parsed = structured
  const hasBlocks = parsed.blocks.length > 0

  const commitStructured = (next: ParsedThought) => {
    const serialized = serializeThoughtBlocks(next)
    setStructured(next)
    setSyncedContent(serialized)
    writing.change({ content: serialized })
  }

  appendSubRef.current = async (title: string) => {
    const currentParsed = mode === 'edit' ? parsed : parseThoughtBlocks(writing.value.content)
    const nextBlocks: ThoughtBlock[] = [...currentParsed.blocks, { level: 2, title, body: '' }]
    const nextIndex = currentParsed.blocks.length
    commitStructured({ intro: currentParsed.intro, blocks: nextBlocks })
    if (!await writing.flush()) throw Error('请先保存思考草稿')
    return nextIndex
  }

  const updateBlock = (index: number, patch: Partial<ThoughtBlock>) => {
    const nextBlocks = parsed.blocks.map((b, i) => (i === index ? { ...b, ...patch } : b))
    commitStructured({ intro: parsed.intro, blocks: nextBlocks })
  }

  const moveBlockUp = (index: number) => {
    if (index <= 0) return
    const nextBlocks = [...parsed.blocks]
    const [moved] = nextBlocks.splice(index, 1)
    nextBlocks.splice(index - 1, 0, moved!)
    commitStructured({ intro: parsed.intro, blocks: nextBlocks })
  }

  const removeBlock = (index: number) => {
    const nextBlocks = parsed.blocks.filter((_, i) => i !== index)
    commitStructured({ intro: parsed.intro, blocks: nextBlocks })
  }

  return <article {...writing.composition} data-thought-detail className="min-w-0 overflow-clip rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
    <header className="grid min-w-0 gap-1.5 border-0 border-b border-solid border-[var(--tb-border-subtle)] px-5 pt-4 pb-3.5 @min-[700px]/workspace:px-6 @min-[700px]/workspace:pt-5 @min-[700px]/workspace:pb-3.5">
      <div className="flex min-w-0 items-center gap-2">
        <Input aria-label="思考标题" value={writing.value.title}
          className="w-full min-w-0 flex-1 !border-transparent !bg-transparent !px-0 !py-0.5 !font-[family-name:var(--tb-display)] !text-[20px] !leading-[1.3] !font-semibold !tracking-[-0.02em] !shadow-none !ring-0"
          onChange={event => writing.change({ title: event.currentTarget.value })} onBlur={() => { void writing.flush() }} />
        <SegmentTrack value={mode} className="inline-flex shrink-0 items-center gap-0.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[2px]">
          {([['edit', '编辑'], ['raw', '原文'], ['preview', '预览']] as const).map(([key, label]) => <button key={key}
            type="button" aria-pressed={mode === key} onClick={() => setMode(key)}
            className={'min-h-6 cursor-pointer rounded-[6px] border-0 px-2.5 py-0.5 font-[inherit] text-[12px] transition-[background-color,color,box-shadow] ' +
              (mode === key ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            {label}
          </button>)}
        </SegmentTrack>
        <IconButton label="编辑主题设置" className={quiet} onClick={() => open({ type: 'thought', id: item.id })}><Icon name="edit" /></IconButton>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--tb-subtle)]">
        {item.pinned && <span className="inline-flex items-center gap-1 font-medium text-[var(--tb-warm)]"><Icon name="pin" className="size-3" />已置顶</span>}
        {hasBlocks && <span className="tabular-nums text-[var(--tb-muted)]">{parsed.blocks.length} 个子主题</span>}
        <span className="tabular-nums">{charCount} 字</span>
        {item.updatedAt > 0 && <span className="tabular-nums">更新于 {localDateTime.format(item.updatedAt)}</span>}
      </div>
    </header>

    {mode === 'preview' ? <MarkdownPreview content={writing.value.content} />
      : mode === 'raw' ? <Textarea aria-label="思考正文" value={writing.value.content} autoGrow rows={16} maxHeight={760} placeholder="把一件事慢慢想清楚…"
        className="block w-full min-w-0 !rounded-none !border-0 !bg-transparent !px-5 !py-4 !text-[15px] !leading-[1.8] !shadow-none !ring-0 focus:!border-transparent focus:!bg-transparent @min-[700px]/workspace:!px-6 @min-[700px]/workspace:!py-5"
        onChange={event => writing.change({ content: event.currentTarget.value })}
        onBlur={() => { void writing.flush() }} />
      : hasBlocks ? <div className="grid min-w-0 gap-3.5 px-5 py-4 @min-[700px]/workspace:px-6 @min-[700px]/workspace:py-5">
        {parsed.intro.trim() && <div className="grid gap-1.5 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
          <span className="text-[12px] font-semibold text-[var(--tb-muted)]">总述</span>
          <Textarea aria-label="总述内容" value={parsed.intro} autoGrow rows={2} maxHeight={260}
            className="w-full min-w-0 !border-0 !bg-transparent !p-0 !text-[14.5px] !leading-[1.75] !shadow-none !ring-0"
            onChange={e => commitStructured({ intro: e.currentTarget.value, blocks: parsed.blocks })}
            onBlur={() => { void writing.flush() }} />
        </div>}

        {parsed.blocks.map((block, index) => {
          const highlighted = activeBlockIndex === index
          return <div key={index} id={`thought-sub-${item.id}-${index}`} data-thought-subtopic={index}
            className={'grid min-w-0 gap-2.5 rounded-[12px] border border-solid bg-[var(--tb-surface-subtle)] p-4 transition-colors ' +
              (highlighted ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/25' : 'border-[var(--tb-border)]')}>
            <div className="flex min-w-0 items-center gap-2">
              <input aria-label={`子主题 ${index + 1} 标题`} value={block.title}
                onChange={e => updateBlock(index, { title: e.currentTarget.value })}
                onBlur={() => { void writing.flush() }}
                className="min-w-0 flex-1 border-0 bg-transparent p-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)] outline-none" />
              <div className="flex shrink-0 items-center gap-0.5">
                {index > 0 && <IconButton label="上移子主题" className="!size-6 !min-h-6 !p-0 text-[var(--tb-muted)]"
                  onClick={() => moveBlockUp(index)}><Icon name="chevron" className="size-3 -rotate-90" /></IconButton>}
                <IconButton label="删除子主题" className="!size-6 !min-h-6 !p-0 text-[var(--tb-muted)] hover:text-[var(--tb-danger)]"
                  onClick={() => removeBlock(index)}><Icon name="close" className="size-3" /></IconButton>
              </div>
            </div>
            <Textarea aria-label={block.title + ' 正文'} value={block.body} autoGrow rows={3} maxHeight={520}
              placeholder={`写下关于「${block.title}」的内容…`}
              className="w-full min-w-0 !rounded-[9px] !border-[var(--tb-border)] !bg-[var(--tb-surface)] !px-3.5 !py-2.5 !text-[14.5px] !leading-[1.8]"
              onChange={e => updateBlock(index, { body: e.currentTarget.value })}
              onBlur={() => { void writing.flush() }} />
          </div>
        })}
      </div>
      : <Textarea aria-label="思考正文" value={writing.value.content} autoGrow rows={16} maxHeight={760} placeholder="记录思考…"
        className="block w-full min-w-0 !rounded-none !border-0 !bg-transparent !px-5 !py-4 !text-[15px] !leading-[1.8] !shadow-none !ring-0 focus:!border-transparent focus:!bg-transparent @min-[700px]/workspace:!px-6 @min-[700px]/workspace:!py-5"
        onChange={event => writing.change({ content: event.currentTarget.value })}
        onBlur={() => { void writing.flush() }} />}
    {writing.error && <div className="sticky bottom-2 mx-3 mb-2 rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-elevated)] px-3 py-1 shadow-[var(--tb-shadow-sm)]">
      <WritingStatus draft={writing} />
    </div>}
  </article>
}

export function Thinking({ state, call, open, toast, selected, onSelect }: ViewProps & { selected: string; onSelect: (id: string) => void }) {
  const entries = [...state.docs.thoughts.thoughts.filter(live)].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
  const item = entries.find(row => row.id === selected) ?? entries[0]
  // Keep the initially visible editor selected if a sync reorders the sidebar.
  useEffect(() => {
    if (item && item.id !== selected) onSelect(item.id)
  }, [item?.id, selected, onSelect])
  const [addingSub, setAddingSub] = useState(false)
  const [subTitleDraft, setSubTitleDraft] = useState('')
  const [activeBlockIndex, setActiveBlockIndex] = useState<number | null>(null)
  const [questionDraft, setQuestionDraft] = useState('')
  const [addingQuestion, setAddingQuestion] = useState(false)
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null)
  const [editingQuestionDraft, setEditingQuestionDraft] = useState('')
  const skipQuestionBlurRef = useRef(false)
  const questionDrafts = useRef(new Map<string, string>())
  const [failedQuestions, setFailedQuestions] = useState<string[]>([])
  const appendSubRef = useRef<((title: string) => Promise<number>) | null>(null)

  const liveQuestions = state.docs.todos.memos.filter(live)
  const openQuestions = liveQuestions.filter(m => !m.archived).sort((a, b) => b.createdAt - a.createdAt)
  const archivedQuestions = liveQuestions.filter(m => m.archived).sort((a, b) => (b.archivedAt ?? b.updatedAt) - (a.archivedAt ?? a.updatedAt))

  async function createQuestion() {
    const content = questionDraft.trim()
    if (!content || addingQuestion) return
    setAddingQuestion(true)
    try {
      await call('saveMemo', { content })
      setQuestionDraft('')
    } catch { /* RPC wrapper shows error */ }
    finally { setAddingQuestion(false) }
  }

  function startEditQuestion(q: { id: string; content: string }) {
    skipQuestionBlurRef.current = false
    setEditingQuestionId(q.id)
    setFailedQuestions(ids => ids.filter(id => id !== q.id))
    setEditingQuestionDraft(questionDrafts.current.get(q.id) ?? q.content)
  }

  function cancelEditQuestion(id: string) {
    skipQuestionBlurRef.current = true
    questionDrafts.current.delete(id)
    setEditingQuestionId(curr => (curr === id ? null : curr))
    setEditingQuestionDraft('')
  }

  function commitEditQuestion(q: { id: string; content: string }) {
    if (skipQuestionBlurRef.current) {
      skipQuestionBlurRef.current = false
      return
    }
    skipQuestionBlurRef.current = true
    const trimmed = editingQuestionDraft.trim()
    setEditingQuestionId(curr => (curr === q.id ? null : curr))
    setEditingQuestionDraft('')
    if (!trimmed || trimmed === q.content.trim()) {
      questionDrafts.current.delete(q.id)
      return
    }
    questionDrafts.current.set(q.id, trimmed)
    void call('saveMemo', { id: q.id, content: trimmed }).then(() => {
      if (questionDrafts.current.get(q.id) === trimmed) questionDrafts.current.delete(q.id)
    }, () => {
      if (questionDrafts.current.get(q.id) === trimmed) setFailedQuestions(ids => [...ids, q.id])
    })
  }

  async function createSubTopic() {
    const clean = subTitleDraft.trim()
    if (!clean || !item) return
    try {
      let nextIndex = 0
      if (appendSubRef.current) {
        nextIndex = await appendSubRef.current(clean)
      } else {
        const parsed = parseThoughtBlocks(item.content)
        const nextContent = serializeThoughtBlocks({
          intro: parsed.intro,
          blocks: [...parsed.blocks, { level: 2, title: clean, body: '' }],
        })
        nextIndex = parsed.blocks.length
        await call('saveThought', { id: item.id, title: item.title, content: nextContent })
      }
      setSubTitleDraft('')
      setAddingSub(false)
      setActiveBlockIndex(nextIndex)
      requestAnimationFrame(() => {
        document.getElementById(`thought-sub-${item.id}-${nextIndex}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      })
    } catch { /* RPC wrapper shows error; keep draft */ }
  }

  return <div data-thinking-view className="grid min-w-0 gap-5">
    <div className="grid min-w-0 items-start gap-5 @min-[680px]/workspace:grid-cols-[232px_minmax(0,1fr)]">
    <aside className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center justify-between gap-1.5 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">思考主题</h2>
          <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[10.5px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{entries.length}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {item && <Button tone="quiet" className="!min-h-6 !px-1.5 !py-0 !text-[11.5px]" onClick={() => setAddingSub(v => !v)}>
            <Icon name="plus" className="size-3" />子主题
          </Button>}
          <Button tone="quiet" className="!min-h-6 !px-1.5 !py-0 !text-[11.5px]" onClick={() => open({ type: 'thought' })}>
            <Icon name="plus" className="size-3" />主题
          </Button>
        </div>
      </div>

      {addingSub && item && <form onSubmit={e => { e.preventDefault(); void createSubTopic() }}
        className="flex items-center gap-1.5 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-warm-surface)]/30 px-2.5 py-2">
        <Input autoFocus aria-label="输入新子主题名称" placeholder="子主题名，Enter 确认…" value={subTitleDraft}
          onChange={e => setSubTitleDraft(e.currentTarget.value)}
          onKeyDown={e => { if (e.key === 'Escape') { setAddingSub(false); setSubTitleDraft('') } }}
          className="min-w-0 flex-1 !py-1 !text-[12.5px]" />
        <Button type="submit" tone="primary" disabled={!subTitleDraft.trim()} className="!min-h-7 !px-2 !py-0 !text-[11.5px]">加</Button>
      </form>}

      <div className="p-2">
        {entries.length === 0 ? <p className={muted + ' px-2 py-1.5 text-[12.5px]'}>还没有思考主题。</p>
          : <div className="grid min-w-0 gap-1">
            {entries.map(row => {
              const active = row.id === item?.id
              const subBlocks = active ? parseThoughtBlocks(row.content).blocks : []
              return <div key={row.id} className="grid min-w-0 gap-0.5">
                <button type="button" aria-pressed={active} onClick={() => { onSelect(row.id); setActiveBlockIndex(null) }}
                  className={'flex min-w-0 cursor-pointer items-center gap-1.5 rounded-[9px] border border-solid px-2.5 py-2 text-left font-[inherit] transition-[background-color,border-color,box-shadow] duration-150 ' +
                    (active
                      ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] shadow-[var(--tb-segment-shadow)]'
                      : 'border-transparent bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
                  {row.pinned && <Icon name="pin" className="size-3 shrink-0 text-[var(--tb-warm)]" />}
                  <span className={'min-w-0 flex-1 truncate text-[13.5px] ' + (active ? 'font-semibold text-[var(--tb-text)]' : 'font-medium text-[var(--tb-text)]/90')}>{row.title}</span>
                </button>
                {active && subBlocks.length > 0 && <div className="ml-3 grid gap-0.5 border-0 border-l border-solid border-[var(--tb-border)] pl-2 py-0.5">
                  {subBlocks.map((sb, idx) => <button key={idx} type="button"
                    onClick={() => {
                      setActiveBlockIndex(idx)
                      document.getElementById(`thought-sub-${row.id}-${idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
                    }}
                    className={'truncate cursor-pointer rounded-[6px] border-0 px-2 py-1 text-left font-[inherit] text-[12px] transition-colors ' +
                      (activeBlockIndex === idx
                        ? 'bg-[var(--tb-warm-surface)] font-medium text-[var(--tb-warm)]'
                        : 'bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
                    {sb.title}
                  </button>)}
                </div>}
              </div>
            })}
          </div>}
      </div>
    </aside>
    {item ? <ThoughtDetail key={item.id} activeBlockIndex={activeBlockIndex} appendSubRef={appendSubRef} {...{ item, open, call }} /> : <div className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]">
          <Icon name="thinking" className="size-4.5" />
        </div>
        <div className="grid gap-0.5">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">暂无思考主题</h2>
        </div>
      </div>
      <Button tone="primary" onClick={() => open({ type: 'thought' })}><Icon name="plus" />新建主题</Button>
    </div>}
    </div>

    {/* Bottom: Pending Questions to Think About (一条条分开，勾选即归档) */}
    <section data-pending-questions className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[14px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">待思考的问题</h2>
          <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{openQuestions.length}</span>
        </div>
        <span className="text-[11.5px] text-[var(--tb-subtle)]">勾选即归档</span>
      </div>

      <form onSubmit={e => { e.preventDefault(); void createQuestion() }}
        className="flex min-w-0 items-center gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] px-4 py-2.5">
        <Input value={questionDraft} onChange={e => setQuestionDraft(e.currentTarget.value)} disabled={addingQuestion}
          aria-label="添加待思考的问题" placeholder="记下一个还没想清楚的问题，Enter 添加…"
          className="min-w-0 flex-1 !py-1.5 !text-[13.5px]" />
        <Button type="submit" tone="primary" disabled={addingQuestion || !questionDraft.trim()} className="!min-h-8 !px-3 !text-[12.5px]">
          <Icon name="plus" className="size-3.5" />添加
        </Button>
      </form>

      {openQuestions.length === 0 ? (
        <p className={muted + ' m-0 px-4 py-4 text-[13px]'}>暂无待思考问题</p>
      ) : (
        <div className="divide-y divide-[var(--tb-border-subtle)]">
          {openQuestions.map(q => {
            const isEditing = editingQuestionId === q.id
            return (
              <div key={q.id} data-question-id={q.id}
                className="group/row flex min-w-0 items-start gap-2.5 px-4 py-2.5 transition-colors hover:bg-[var(--tb-row-hover)]">
                <span className="mt-[2px] flex shrink-0 items-center">
                  <Checkbox aria-label={'归档问题 ' + q.content} checked={false}
                    onChange={() => {
                      void call('archiveMemo', { id: q.id, archived: true }).then(() => toast?.('已归档'), () => {})
                    }} />
                </span>
                {isEditing ? (
                  <Textarea data-question-edit aria-label="编辑待思考的问题" autoGrow rows={1} maxHeight={260} autoFocus
                    value={editingQuestionDraft}
                    className="min-w-0 flex-1 !px-2.5 !py-1 !text-[14px] !leading-[1.55]"
                    onFocus={e => {
                      const len = e.currentTarget.value.length
                      e.currentTarget.setSelectionRange(len, len)
                    }}
                    onChange={e => setEditingQuestionDraft(e.currentTarget.value)}
                    onBlur={() => commitEditQuestion(q)}
                    onKeyDown={e => {
                      if (e.key === 'Escape') {
                        e.preventDefault()
                        e.stopPropagation()
                        cancelEditQuestion(q.id)
                      } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        commitEditQuestion(q)
                      }
                    }} />
                ) : (
                  <button type="button" onClick={() => startEditQuestion(q)}
                    className="min-w-0 flex-1 cursor-text border-0 bg-transparent p-0 text-left font-[inherit] text-[14px] leading-[1.55] text-[var(--tb-text)] whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {failedQuestions.includes(q.id) ? <><span className="text-[var(--tb-danger)]">未保存，点击重试　</span>{questionDrafts.current.get(q.id)}</> : q.content}
                  </button>
                )}
                {!isEditing && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton label={'编辑问题 ' + q.content}
                      className={'!size-6 !min-h-6 !p-0 text-[var(--tb-muted)] hover:text-[var(--tb-text)] ' + reveal}
                      onClick={() => startEditQuestion(q)}>
                      <Icon name="edit" className="size-3.5" />
                    </IconButton>
                    <IconButton label={'删除问题 ' + q.content}
                      className={'!size-6 !min-h-6 !p-0 text-[var(--tb-muted)] hover:text-[var(--tb-danger)] ' + reveal}
                      onClick={() => { void call('deleteMemo', { id: q.id }).catch(() => {}) }}>
                      <Icon name="trash" className="size-3.5" />
                    </IconButton>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {archivedQuestions.length > 0 && (
        <details className="group/arch border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/45">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2 text-[12px] font-medium text-[var(--tb-muted)] select-none hover:text-[var(--tb-text)]">
            <Icon name="chevron" className="size-3 text-[var(--tb-subtle)] transition-transform duration-150 group-open/arch:rotate-90" />
            <span>已归档问题</span>
            <span className="rounded-full bg-[var(--tb-surface-2)] px-1.5 py-0.5 text-[10.5px] leading-none tabular-nums">{archivedQuestions.length}</span>
          </summary>
          <div className="divide-y divide-[var(--tb-border-subtle)] border-0 border-t border-solid border-[var(--tb-border-subtle)]">
            {archivedQuestions.map(q => {
              const isEditing = editingQuestionId === q.id
              return (
                <div key={q.id} data-question-id={q.id}
                  className="group/row flex min-w-0 items-start gap-2.5 px-4 py-2 opacity-75 focus-within:opacity-100 hover:opacity-100">
                  <span className="mt-[2px] flex shrink-0 items-center">
                    <Checkbox tone="success" aria-label={'取消归档 ' + q.content} checked={true}
                      onChange={() => {
                        void call('archiveMemo', { id: q.id, archived: false }).then(() => toast?.('已恢复到待思考'), () => {})
                      }} />
                  </span>
                  {isEditing ? (
                    <Textarea data-question-edit aria-label="编辑已归档的问题" autoGrow rows={1} maxHeight={260} autoFocus
                      value={editingQuestionDraft}
                      className="min-w-0 flex-1 !px-2.5 !py-1 !text-[13.5px] !leading-[1.5]"
                      onFocus={e => {
                        const len = e.currentTarget.value.length
                        e.currentTarget.setSelectionRange(len, len)
                      }}
                      onChange={e => setEditingQuestionDraft(e.currentTarget.value)}
                      onBlur={() => commitEditQuestion(q)}
                      onKeyDown={e => {
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          e.stopPropagation()
                          cancelEditQuestion(q.id)
                        } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault()
                          commitEditQuestion(q)
                        }
                      }} />
                  ) : (
                    <button type="button" onClick={() => startEditQuestion(q)}
                      className="min-w-0 flex-1 cursor-text border-0 bg-transparent p-0 text-left font-[inherit] text-[13.5px] leading-[1.5] text-[var(--tb-muted)] line-through whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {q.content}
                    </button>
                  )}
                  {!isEditing && (
                    <div className="flex shrink-0 items-center gap-0.5">
                      <IconButton label={'编辑问题 ' + q.content}
                        className={'!size-6 !min-h-6 !p-0 text-[var(--tb-muted)] hover:text-[var(--tb-text)] ' + reveal}
                        onClick={() => startEditQuestion(q)}>
                        <Icon name="edit" className="size-3.5" />
                      </IconButton>
                      <IconButton label={'删除问题 ' + q.content}
                        className={'!size-6 !min-h-6 !p-0 text-[var(--tb-muted)] hover:text-[var(--tb-danger)] ' + reveal}
                        onClick={() => { void call('deleteMemo', { id: q.id }).catch(() => {}) }}>
                        <Icon name="trash" className="size-3.5" />
                      </IconButton>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </details>
      )}
    </section>
  </div>
}

export function Points({ state, call, open, toast }: ViewProps) {
  const { rules, rewards, ledger } = state.docs.rewards
  const actions = manualPointRules(rules)
  const catalog = rewards.filter(row => live(row) && row.enabled)
  const [pending, setPending] = useState<string[]>([])
  const [hiddenRevocations, setHiddenRevocations] = useState<string[]>([])
  const [customOpen, setCustomOpen] = useState(false)
  const [customContent, setCustomContent] = useState('')
  const [customCost, setCustomCost] = useState('')
  const [customGlobalUnlock, setCustomGlobalUnlock] = useState(false)
  const [customDuration, setCustomDuration] = useState('30')
  const [customBusy, setCustomBusy] = useState(false)
  const [customError, setCustomError] = useState('')
  const redemptionIds = useRef(new Map<string, string>())
  const customRedemptionId = useRef<string | null>(null)
  const activeLedger = ledger.filter(row => row.revokedAt === null && !hiddenRevocations.includes(row.id))
  const balance = rewardBalance({ ledger: activeLedger })
  const todayLedger = activeLedger.filter(row => row.dayKey === state.today)
  const todayEarned = todayLedger.filter(row => row.pointsDelta > 0).reduce((sum, row) => sum + row.pointsDelta, 0)
  const todaySpent = todayLedger.filter(row => row.pointsDelta < 0).reduce((sum, row) => sum + row.pointsDelta, 0)
  const tracker = state.settings.focusTracker
  const pendingFocusPoints = tracker.runningStartedAt !== null ? Math.floor(tracker.todaySeconds / 60) * tracker.pointsPerMinute : 0
  const pointRuleMeta: Array<{ key: Exclude<keyof PointsRules, 'sedentaryRecovery' | 'updatedAt'>; label: string; kind: string; hasLimit: boolean }> = [
    { key: 'reflection', label: '每日反思', kind: '反思', hasLimit: false },
    { key: 'dailyThought', label: '今日思考推进', kind: '思考栏', hasLimit: false },
    { key: 'procrastinationStart5m', label: '拖延任务启动 5 分钟', kind: '自动', hasLimit: true },
    { key: 'tomorrowPlan', label: '做出明天计划', kind: '反思', hasLimit: true },
    { key: 'activeStopScrolling', label: '主动结束刷屏', kind: '专注中', hasLimit: true },
    { key: 'focusReturn', label: '分心后回到任务', kind: '专注中', hasLimit: true },
  ]
  const configuredPointRules = state.docs.rewards.pointsRules
  const [rulesOpen, setRulesOpen] = useState(true)
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, { enabled: boolean; points: string; dailyLimit: string }>>({})
  const [savingRules, setSavingRules] = useState(false)
  useEffect(() => {
    if (!rewards.some(row => row.id === 'reward_short_video') || !state.docs.rewards.rules.some(row => row.id === 'rule_manual_stop_sedentary')) {
      void call('ensureRewardCatalog').catch(() => {})
    }
    if (!configuredPointRules) void call('ensurePointsRules').catch(() => {})
  }, [call, configuredPointRules, rewards, state.docs.rewards.rules])

  useEffect(() => {
    if (!configuredPointRules) return
    const next: Record<string, { enabled: boolean; points: string; dailyLimit: string }> = {}
    for (const { key, hasLimit } of pointRuleMeta) {
      const rule = configuredPointRules[key]
      next[key] = {
        enabled: rule.enabled,
        points: String(rule.points),
        dailyLimit: hasLimit && 'dailyLimit' in rule ? String(rule.dailyLimit) : '',
      }
    }
    setRuleDrafts(next)
  }, [configuredPointRules])

  const rulesDirty = Boolean(configuredPointRules && pointRuleMeta.some(({ key, hasLimit }) => {
    const draft = ruleDrafts[key]
    if (!draft) return false
    const rule = configuredPointRules[key]
    const pts = Number.parseInt(draft.points, 10)
    const lim = hasLimit ? Number.parseInt(draft.dailyLimit, 10) : null
    return draft.enabled !== rule.enabled
      || (Number.isFinite(pts) ? pts : 0) !== rule.points
      || (hasLimit && 'dailyLimit' in rule && (Number.isFinite(lim ?? NaN) ? (lim ?? 0) : 0) !== rule.dailyLimit)
  }))

  const saveAllPointRules = async () => {
    if (!configuredPointRules || savingRules) return
    const payload: Record<string, unknown> = {}
    for (const { key, hasLimit } of pointRuleMeta) {
      const draft = ruleDrafts[key]
      if (!draft) continue
      const pts = Math.max(0, Math.min(10000, Number.parseInt(draft.points, 10) || 0))
      payload[key] = hasLimit
        ? { enabled: draft.enabled, points: pts, dailyLimit: Math.max(0, Math.min(1000, Number.parseInt(draft.dailyLimit, 10) || 0)) }
        : { enabled: draft.enabled, points: pts }
    }
    setSavingRules(true)
    try {
      await call('savePointsRules', payload)
      toast?.('行为积分规则已保存')
    } finally {
      setSavingRules(false)
    }
  }

  const revoke = (id: string) => {
    setHiddenRevocations(ids => [...ids, id])
    void call('revoke', { id }).then(() => toast?.('已撤销'), () => setHiddenRevocations(ids => ids.filter(key => key !== id)))
  }
  const run = (method: string, id: string, message: string) => {
    setPending(ids => [...ids, id])
    void call(method, { id }).then(() => toast?.(message), () => {}).finally(() => setPending(ids => ids.filter(key => key !== id)))
  }

  const newRedemptionId = () => {
    const cryptoApi = globalThis.crypto as Crypto & { randomUUID?: () => string } | undefined
    return cryptoApi?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  }
  const redeemCatalog = (itemId: string) => {
    const redemptionId = redemptionIds.current.get(itemId) ?? newRedemptionId()
    redemptionIds.current.set(itemId, redemptionId)
    setPending(ids => ids.includes(itemId) ? ids : [...ids, itemId])
    void call('redeem', { id: itemId, redemptionId }).then(() => {
      redemptionIds.current.delete(itemId)
      toast?.('已兑换')
    }, () => {}).finally(() => setPending(ids => ids.filter(key => key !== itemId)))
  }

  const redeemOneOff = async () => {
    const content = customContent.trim()
    const cost = Number(customCost)
    const durationMinutes = Number(customDuration || 0)
    if (!content) { setCustomError('请填写奖励内容'); return }
    if (!Number.isSafeInteger(cost) || cost <= 0) { setCustomError('消耗积分需为正整数'); return }
    if (!Number.isSafeInteger(durationMinutes) || durationMinutes < 0) { setCustomError('时长需为非负整数'); return }
    setCustomBusy(true)
    setCustomError('')
    const redemptionId = customRedemptionId.current ?? newRedemptionId()
    customRedemptionId.current = redemptionId
    try {
      await call('redeemCustom', { content, cost, globalUnlock: customGlobalUnlock, durationMinutes, redemptionId })
      toast?.('已兑换一次性奖励')
      customRedemptionId.current = null
      setCustomContent('')
      setCustomCost('')
      setCustomGlobalUnlock(false)
      setCustomDuration('30')
      setCustomOpen(false)
    } catch (error) {
      setCustomError(error instanceof Error ? error.message : '兑换失败')
    } finally {
      setCustomBusy(false)
    }
  }

  return <div data-points-view className="grid min-w-0 items-start gap-5 @min-[820px]/workspace:grid-cols-[minmax(0,1fr)_344px]">
    <div className="grid min-w-0 gap-4">
      <Card className="relative min-w-0 overflow-hidden !bg-[linear-gradient(125deg,var(--tb-gold-surface)_0%,var(--tb-surface)_46%)] !px-5 !py-4">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="text-[12.5px] font-semibold text-[var(--tb-muted)]">积分余额</span>
            <p data-point-balance className="m-0 font-[family-name:var(--tb-display)] text-[34px] leading-none font-semibold tracking-[-0.03em] text-[var(--tb-text)] tabular-nums">
              <Balance value={balance} />
            </p>
            <span className="text-[12.5px] font-medium text-[var(--tb-muted)]">分</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {todayEarned > 0 && <span className="inline-flex items-center rounded-full border border-solid border-[var(--tb-gold-border)] bg-[var(--tb-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-[var(--tb-gold)]">
              今日 +{todayEarned}
            </span>}
            {todaySpent < 0 && <span className="inline-flex items-center rounded-full border border-solid border-[var(--tb-danger-border)] bg-[var(--tb-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-[var(--tb-danger)]">
              今日 {todaySpent}
            </span>}
            {pendingFocusPoints > 0 && <span className="inline-flex items-center gap-1 rounded-full border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface)] px-2.5 py-0.5 text-[11.5px] font-medium tabular-nums text-[var(--tb-warm)]">
              <Icon name="clock" className="size-3" />
              专注进行中预计 +{pendingFocusPoints} 分
            </span>}
          </div>
        </div>
      </Card>

      <Card className="min-w-0 !p-4" data-points-rules data-auto-points-card>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setRulesOpen(v => !v)}
            className="flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left font-[inherit]"
          >
            <h2 className="m-0 font-[family-name:var(--tb-display)] text-[14px] font-semibold text-[var(--tb-text)]">自动与行为积分</h2>
            <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-[1px] text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">
              {configuredPointRules
                ? `已开 ${pointRuleMeta.filter(({ key }) => (ruleDrafts[key]?.enabled ?? configuredPointRules[key].enabled)).length + (state.docs.rewards.mealReward?.enabled ? 1 : 0) + 1}/${pointRuleMeta.length + 2}`
                : '配置'}
            </span>
            <span className="text-[11.5px] text-[var(--tb-subtle)]">{rulesOpen ? '收起' : '展开'}</span>
          </button>
          {rulesDirty && <Button tone="primary" disabled={savingRules} className="!min-h-7 !px-3 !text-[12px]" onClick={() => void saveAllPointRules()}>保存规则</Button>}
        </div>
        {rulesOpen && <div className="mt-2.5 divide-y divide-[var(--tb-border-subtle)] border-0 border-t border-solid border-[var(--tb-border-subtle)]">
          <AutoPointsRows
            mealReward={state.docs.rewards.mealReward}
            fitnessGoal={state.docs.rewards.fitnessGoal}
            call={call}
            toast={toast}
          />
          {configuredPointRules && pointRuleMeta.map(({ key, label, kind, hasLimit }) => {
            const draft = ruleDrafts[key] ?? {
              enabled: configuredPointRules[key].enabled,
              points: String(configuredPointRules[key].points),
              dailyLimit: hasLimit && 'dailyLimit' in configuredPointRules[key] ? String(configuredPointRules[key].dailyLimit) : '',
            }
            const patchDraft = (patch: Partial<typeof draft>) => setRuleDrafts(prev => ({ ...prev, [key]: { ...draft, ...patch } }))
            return <div key={key} className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <Checkbox checked={draft.enabled} onChange={event => patchDraft({ enabled: event.currentTarget.checked })}>{label}</Checkbox>
                <span className="rounded bg-[var(--tb-surface-2)] px-1.5 py-[1px] text-[10.5px] text-[var(--tb-subtle)]">{kind}</span>
              </div>
              <div className="flex shrink-0 items-center gap-3 text-[12px] text-[var(--tb-muted)] tabular-nums">
                <label className="flex items-center gap-1">
                  <span>每次</span>
                  <Input
                    aria-label={label + '分值'}
                    type="number"
                    min={0}
                    max={10000}
                    value={draft.points}
                    disabled={!draft.enabled}
                    onChange={event => patchDraft({ points: event.currentTarget.value })}
                    onKeyDown={event => { if (event.key === 'Enter' && rulesDirty) void saveAllPointRules() }}
                    className="!w-[56px] !px-2 !py-0.5 text-center !text-[12.5px] tabular-nums"
                  />
                  <span>分</span>
                </label>
                {hasLimit ? <label className="flex items-center gap-1">
                  <span>上限</span>
                  <Input
                    aria-label={label + '每日上限'}
                    type="number"
                    min={0}
                    max={1000}
                    value={draft.dailyLimit}
                    disabled={!draft.enabled}
                    onChange={event => patchDraft({ dailyLimit: event.currentTarget.value })}
                    onKeyDown={event => { if (event.key === 'Enter' && rulesDirty) void saveAllPointRules() }}
                    className="!w-[48px] !px-1.5 !py-0.5 text-center !text-[12.5px] tabular-nums"
                  />
                  <span>次/日</span>
                </label> : <span className="w-[104px] text-right text-[11.5px] text-[var(--tb-subtle)]">每天 1 次</span>}
              </div>
            </div>
          })}
        </div>}
      </Card>

      <Card className="min-w-0">
        <Section title="快捷扣分与手动记分" count={actions.length} actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'rule' })}><Icon name="plus" />新增扣分/加分项</Button>}>
          {!actions.length && <p className={muted}>没有手动记分项。</p>}
          <div className="grid min-w-0 gap-2.5 @min-[520px]/workspace:grid-cols-2">
            {actions.map(rule => {
              const penalty = rule.points < 0
              return <div key={rule.id} data-point-rule={rule.id}
                className={'group/row flex min-w-0 items-center gap-1.5 rounded-[11px] border border-solid px-3.5 py-3 transition-[border-color,background-color] duration-150 ' +
                  (penalty
                    ? 'border-[var(--tb-danger-border)]/70 bg-[var(--tb-danger-surface)]/45 hover:border-[var(--tb-danger-border)]'
                    : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] hover:border-[var(--tb-border-strong)]')}>
                <div className="min-w-0 flex-1 pr-1">
                  <div className="text-[14px] font-medium text-[var(--tb-text)] [overflow-wrap:anywhere]">{rule.name}</div>
                </div>
                <IconButton className={quiet + ' ' + reveal} label={'编辑 ' + rule.name} onClick={() => open({ type: 'rule', id: rule.id })}><Icon name="edit" /></IconButton>
                <Button tone={penalty ? 'danger' : 'neutral'} disabled={pending.includes(rule.id)}
                  className={'!min-h-8 !px-3 !text-[12.5px] !font-semibold tabular-nums ' +
                    (penalty ? '' : '!border-[var(--tb-gold-border)] !bg-[var(--tb-gold-surface)] !text-[var(--tb-gold)] hover:!bg-[var(--tb-gold-surface)]/80')}
                  onClick={event => {
                    if (event.detail > 1) return
                    pressFeedback(event.currentTarget)
                    run('earn', rule.id, penalty ? '已扣分' : '已记分')
                  }}>
                  {penalty ? '扣 ' + Math.abs(rule.points) + ' 分' : '+' + rule.points + ' 分'}
                </Button>
              </div>
            })}
          </div>
        </Section>
      </Card>

      <Card className="min-w-0">
        <Section title="奖励兑换" count={catalog.length} actions={<div className="flex flex-wrap items-center gap-1.5">
          <Button tone="quiet" className={quiet} onClick={() => setCustomOpen(value => !value)}><Icon name="spark" />一次性自定义</Button>
          <Button tone="quiet" className={quiet} onClick={() => open({ type: 'reward' })}><Icon name="plus" />新建奖励</Button>
        </div>}>
          {customOpen && <div data-custom-reward-form className="mb-3 grid min-w-0 gap-2.5 rounded-[11px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/45 p-3.5">
            <div className="text-[13px] font-semibold text-[var(--tb-text)]">一次性自定义奖励</div>
            <Textarea data-custom-reward-content aria-label="一次性奖励内容" value={customContent} rows={2} autoGrow placeholder="填写这次想兑换的内容…" onChange={event => setCustomContent(event.currentTarget.value)} />
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]"><span>消耗</span><Input data-custom-reward-cost aria-label="一次性奖励消耗积分" type="number" min={1} step={1} value={customCost} onChange={event => setCustomCost(event.currentTarget.value)} className="!w-20" /><span>分</span></label>
              <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]"><span>解除时长</span><Input data-custom-reward-duration aria-label="一次性奖励解除时长" type="number" min={0} step={1} value={customDuration} onChange={event => setCustomDuration(event.currentTarget.value)} className="!w-20" /><span>分钟</span></label>
            </div>
            <Checkbox data-custom-reward-global checked={customGlobalUnlock} onChange={event => setCustomGlobalUnlock(event.currentTarget.checked)}>全局解除防沉迷</Checkbox>
            {customError && <p role="alert" data-custom-reward-error className="m-0 text-[12px] text-[var(--tb-danger)]">{customError}</p>}
            <div className="flex flex-wrap justify-end gap-2"><Button tone="quiet" disabled={customBusy} onClick={() => setCustomOpen(false)}>取消</Button><Button tone="primary" data-custom-reward-submit disabled={customBusy} onClick={() => void redeemOneOff()}>兑换一次</Button></div>
          </div>}
          {!catalog.length && <p className={muted}>暂无奖励</p>}
          <div className="grid min-w-0 gap-3 @min-[540px]/workspace:grid-cols-2">
            {catalog.map(item => {
              const affordable = balance >= item.cost
              const ratio = Math.min(100, Math.round((balance / Math.max(1, item.cost)) * 100))
              const missingPoints = Math.max(0, item.cost - balance)
              return <div key={item.id}
                className={'group/row flex min-w-0 flex-col justify-between gap-3.5 rounded-[12px] border border-solid p-4 transition-[border-color,box-shadow] duration-150 ' +
                  (affordable
                    ? 'border-[var(--tb-gold-border)] bg-[var(--tb-surface-subtle)]'
                    : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/65')}>
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className={'grid size-8 shrink-0 place-items-center rounded-[9px] ' +
                    (affordable ? 'bg-[var(--tb-gold-surface)] text-[var(--tb-gold)]' : 'bg-[var(--tb-surface-2)] text-[var(--tb-muted)]')}>
                    <Icon name="gift" className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <div className="text-[14px] font-semibold text-[var(--tb-text)]">{item.name}</div>
                    {item.note && <p className="m-0 mt-0.5 text-[12px] leading-[1.5] text-[var(--tb-muted)]">{item.note}</p>}
                  </div>
                  <IconButton className={quiet + ' ' + reveal} label={'编辑奖励 ' + item.name} onClick={() => open({ type: 'reward', id: item.id })}><Icon name="edit" /></IconButton>
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-2 text-[12px] tabular-nums">
                    <span className="font-semibold text-[var(--tb-gold)]">{item.cost} 分</span>
                    <span className={affordable ? 'font-medium text-[var(--tb-success)]' : 'text-[var(--tb-subtle)]'}>
                      {affordable ? '可立即兑换' : `还差 ${missingPoints} 分`}
                    </span>
                  </div>
                  <div aria-hidden="true" className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
                    <div className={'h-full rounded-full transition-[width] duration-200 ' + (affordable ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-gold)]')}
                      style={{ width: `${ratio}%` }} />
                  </div>
                  <div className="flex justify-end pt-0.5">
                    <Button tone={affordable ? 'primary' : 'neutral'} className="!min-h-8 !px-3.5 !text-[12.5px]"
                      disabled={!affordable || pending.includes(item.id)} onClick={() => redeemCatalog(item.id)}>
                      兑换
                    </Button>
                  </div>
                </div>
              </div>
            })}
          </div>
        </Section>
      </Card>
    </div>

    <Card className="min-w-0">
      <Section title="积分明细" actions={<span data-ledger-count className="rounded-full bg-[var(--tb-surface-2)] px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-[var(--tb-muted)]">{activeLedger.length} 条</span>}>
        {!activeLedger.length && <p className={muted + ' py-3'}>还没有积分记录。</p>}
        <div data-points-ledger className={'min-w-0 max-h-[68vh] overflow-y-auto overflow-x-hidden pr-0.5 ' + dividers}>
          {activeLedger.map(row => <Fragment key={row.id}>
            <div data-ledger-id={row.id} className="group/row grid min-w-0 gap-1 py-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-[min(6rem,100%)] flex-1 text-[13.5px] font-medium text-[var(--tb-text)] [overflow-wrap:anywhere]">{row.title}</span>
                <PointBadge points={row.pointsDelta} />
                <Button tone="quiet" className={quiet + ' opacity-65 transition-opacity group-hover/row:opacity-100 !text-[var(--tb-muted)] hover:!text-[var(--tb-danger)]'} onClick={() => revoke(row.id)}>撤销</Button>
              </div>
              <time dateTime={row.dayKey} className="text-[11.5px] tabular-nums text-[var(--tb-subtle)]">{localDateTime.format(row.createdAt)}<span className="sr-only"> {signedPoints(row.pointsDelta)}</span></time>
              {row.detail && <p className="m-0 text-[12px] leading-[1.5] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{row.detail}</p>}
            </div>
          </Fragment>)}
        </div>
      </Section>
    </Card>
  </div>
}

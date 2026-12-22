import { Fragment, useEffect, useRef, useState } from 'react'
import type { MutableRefObject, ReactNode } from 'react'
import { Button, Card, Checkbox, formatElapsedTime, IconButton, Input, pressFeedback, SegmentTrack, Select, Textarea } from '@toolbox/ui'
import { ENTERTAINMENT_MIN_MINUTES, entertainmentQuotaState, entertainmentRedeemCost } from '../contracts/focus'
import { dayKey } from '../dates'
import { activeIdeas, DEFAULT_ZONE, live, thoughtActivity } from '../model'
import type { Thought } from '../model'
import { manualPointRules, rewardBalance } from '../points'
import { UnifiedPointsRulesCard } from './autoPoints'
import { Balance } from './Balance'
import { formatLedgerDetail } from '../domain/ledgerDisplay'
import { Icon } from './icons'
import { dividers, localDateTime, muted, PointBadge, quiet, reveal, Section, signedPoints } from './shared'
import type { Call, ViewProps } from './shared'
import { IdeaComposer, IdeaFeed } from './thoughtIdeas'
import type { useIdeaDrafts } from './thoughtIdeas'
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

function ThoughtDetail({ item, call, open, activeBlockIndex, appendSubRef, showDraft, onDraftChange, ideaDrafts }: {
  showDraft: boolean
  onDraftChange: (show: boolean) => void
  ideaDrafts: ReturnType<typeof useIdeaDrafts>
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
  if (writing.value.content !== syncedContent) {
    setSyncedContent(writing.value.content)
    setStructured(parseThoughtBlocks(writing.value.content))
  }
  const ideas = activeIdeas(item)
  useEffect(() => {
    if (activeBlockIndex !== null) setMode('edit')
  }, [activeBlockIndex])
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
        {item.pinned && <Icon name="pin" className="size-4 shrink-0 text-[var(--tb-warm)]" />}
        <IconButton label="编辑主题设置" className={quiet} onClick={() => open({ type: 'thought', id: item.id })}><Icon name="edit" /></IconButton>
      </div>
      <IdeaComposer thoughtId={item.id} call={call} session={ideaDrafts} onSaved={() => onDraftChange(false)} />
      <div className="-mb-3.5 mt-1 flex min-w-0 flex-wrap items-center justify-between gap-x-4">
        <div className="flex items-center gap-5" role="group" aria-label="主题内容">
          {([['ideas', '想法记录', ideas.length], ['draft', '整理稿', charCount ? charCount + ' 字' : '']] as const).map(([key, label, count]) => {
            const chosen = showDraft === (key === 'draft')
            return <button type="button" data-thought-tab={key} key={key} aria-pressed={chosen} onClick={() => onDraftChange(key === 'draft')}
              className={'flex cursor-pointer items-baseline gap-1.5 border-0 border-b-2 border-solid bg-transparent px-0 py-3 font-[inherit] text-[14px] transition-colors ' +
                (chosen ? 'border-[var(--tb-warm)] font-semibold text-[var(--tb-text)]' : 'border-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
              {label}<span className="text-[12px] font-normal text-[var(--tb-muted)] tabular-nums">{count}</span>
            </button>
          })}
        </div>
        {showDraft && <div className="py-1.5">
        <SegmentTrack value={mode} className="inline-flex shrink-0 items-center gap-0.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[2px]">
          {([['edit', '编辑'], ['raw', '原文'], ['preview', '预览']] as const).map(([key, label]) => <button key={key}
            type="button" aria-pressed={mode === key} onClick={() => setMode(key)}
            className={'min-h-6 cursor-pointer rounded-[6px] border-0 px-2.5 py-0.5 font-[inherit] text-[12px] transition-[background-color,color,box-shadow] ' +
              (mode === key ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            {label}
          </button>)}
        </SegmentTrack>
        </div>}
      </div>
    </header>

    {!showDraft ? <IdeaFeed ideas={ideas} thoughtId={item.id} call={call} />
      : mode === 'preview' ? <MarkdownPreview content={writing.value.content} />
      : mode === 'raw' ? <Textarea aria-label="思考正文" value={writing.value.content} autoGrow rows={16} maxHeight={760} placeholder="把一件事慢慢想清楚…"
        className="block w-full min-w-0 !rounded-none !border-0 !bg-transparent !px-5 !py-4 !text-[15px] !leading-[1.8] !shadow-none !ring-0 focus:!border-transparent focus:!bg-transparent @min-[700px]/workspace:!px-6 @min-[700px]/workspace:!py-5"
        onChange={event => writing.change({ content: event.currentTarget.value })}
        onBlur={() => { void writing.flush() }} />
      : hasBlocks ? <div className="grid min-w-0 gap-3.5 px-5 py-4 @min-[700px]/workspace:px-6 @min-[700px]/workspace:py-5">
        <div className="grid gap-1.5 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5">
          <span className="text-[12px] font-semibold text-[var(--tb-muted)]">总述</span>
          <Textarea aria-label="总述内容" value={parsed.intro} autoGrow rows={2} maxHeight={260}
            className="w-full min-w-0 !border-0 !bg-transparent !p-0 !text-[14.5px] !leading-[1.75] !shadow-none !ring-0"
            onChange={e => commitStructured({ intro: e.currentTarget.value, blocks: parsed.blocks })}
            onBlur={() => { void writing.flush() }} />
        </div>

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
      : <Textarea aria-label="思考正文" value={writing.value.content} autoGrow rows={16} maxHeight={760} placeholder="在这里整理观点和结论，或添加子主题…"
        className="block w-full min-w-0 !rounded-none !border-0 !bg-transparent !px-5 !py-4 !text-[15px] !leading-[1.8] !shadow-none !ring-0 focus:!border-transparent focus:!bg-transparent @min-[700px]/workspace:!px-6 @min-[700px]/workspace:!py-5"
        onChange={event => writing.change({ content: event.currentTarget.value })}
        onBlur={() => { void writing.flush() }} />}
    {writing.error && <div className="sticky bottom-2 mx-3 mb-2 rounded-lg border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-elevated)] px-3 py-1 shadow-[var(--tb-shadow-sm)]">
      <WritingStatus draft={writing} />
    </div>}
  </article>
}

export function Thinking({ state, call, open, toast, selected, onSelect, ideaDrafts }: ViewProps & {
  selected: string; onSelect: (id: string) => void; ideaDrafts: ReturnType<typeof useIdeaDrafts>
}) {
  const entries = [...state.docs.thoughts.thoughts.filter(live)].sort((a, b) => Number(b.pinned) - Number(a.pinned) || thoughtActivity(b) - thoughtActivity(a) || b.createdAt - a.createdAt)
  const item = entries.find(row => row.id === selected) ?? entries[0]
  const topicOptions = entries.map(row => ({ value: row.id, label: row.title }))
  // Keep the initially visible editor selected if a sync reorders the sidebar.
  useEffect(() => {
    if (item && item.id !== selected) onSelect(item.id)
  }, [item?.id, selected, onSelect])
  const [draftFor, setDraftFor] = useState('')
  const showDraft = !!item && draftFor === item.id
  function onDraftChange(show: boolean) {
    setDraftFor(show && item ? item.id : '')
    setActiveBlockIndex(null)
    setAddingSub(false)
    setSubTitleDraft('')
  }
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

  const [moving, setMoving] = useState('')
  async function transfer(id: string, thoughtId?: string) {
    const question = openQuestions.find(row => row.id === id)
    if (!question || moving || questionDrafts.current.has(id)) return
    setMoving(id)
    try {
      const topic = await call('triageMemo', { id, expected: question, target: 'thought', payload: thoughtId ? { thoughtId } : {} }) as Thought
      onSelect(topic.id)
      onDraftChange(false)
      toast?.('已记入「' + topic.title + '」，原问题已归档')
      requestAnimationFrame(() => document.querySelector('[data-thought-detail]')?.scrollIntoView({ block: 'start' }))
    } catch { /* RPC wrapper shows error */ }
    finally { setMoving('') }
  }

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
          {showDraft && <Button tone="quiet" className="!min-h-6 !px-1.5 !py-0 !text-[11.5px]" onClick={() => setAddingSub(v => !v)}>
            <Icon name="plus" className="size-3" />子主题
          </Button>}
          <Button tone="quiet" className="!min-h-6 !px-1.5 !py-0 !text-[11.5px]" onClick={() => open({ type: 'thought' })}>
            <Icon name="plus" className="size-3" />{showDraft ? '主题' : '新建主题'}
          </Button>
        </div>
      </div>

      {addingSub && item && showDraft && <form onSubmit={e => { e.preventDefault(); void createSubTopic() }}
        className="flex items-center gap-1.5 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-warm-surface)]/30 px-2.5 py-2">
        <Input autoFocus aria-label="输入新子主题名称" placeholder="子主题名，Enter 确认…" value={subTitleDraft}
          onChange={e => setSubTitleDraft(e.currentTarget.value)}
          onKeyDown={e => { if (e.key === 'Escape') { setAddingSub(false); setSubTitleDraft('') } }}
          className="min-w-0 flex-1 !py-1 !text-[12.5px]" />
        <Button type="submit" tone="primary" disabled={!subTitleDraft.trim()} className="!min-h-7 !px-2 !py-0 !text-[11.5px]">加</Button>
      </form>}

      {item && <div className="p-2 @min-[680px]/workspace:hidden">
        <Select aria-label="切换思考主题" value={item.id} options={topicOptions}
          onValueChange={id => { onSelect(id); onDraftChange(false) }} />
      </div>}
      <div className="hidden max-h-[66vh] overflow-y-auto p-2 @min-[680px]/workspace:block">
        {entries.length === 0 ? <p className={muted + ' px-2 py-1.5 text-[12.5px]'}>还没有思考主题。</p>
          : <div className="grid min-w-0 gap-1">
            {entries.map(row => {
              const active = row.id === item?.id
              const subBlocks = active && showDraft ? parseThoughtBlocks(row.content).blocks : []
              const count = row.ideas.filter(live).length
              return <div key={row.id} className="grid min-w-0 gap-0.5">
                <button type="button" aria-pressed={active} onClick={() => { onSelect(row.id); onDraftChange(false) }}
                  className={'flex min-w-0 cursor-pointer items-center gap-1.5 rounded-[9px] border border-solid px-2.5 py-2 text-left font-[inherit] transition-[background-color,border-color,box-shadow] duration-150 ' +
                    (active
                      ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] shadow-[var(--tb-segment-shadow)]'
                      : 'border-transparent bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
                  {row.pinned && <Icon name="pin" className="size-3 shrink-0 text-[var(--tb-warm)]" />}
                  <span className={'min-w-0 flex-1 truncate text-[13.5px] ' + (active ? 'font-semibold text-[var(--tb-text)]' : 'font-medium text-[var(--tb-text)]/90')}>{row.title}</span>
                  {count > 0 && <span className="shrink-0 text-[11.5px] text-[var(--tb-muted)] tabular-nums">{count}</span>}
                </button>
                {active && subBlocks.length > 0 && <div className="ml-3 grid gap-0.5 border-0 border-l border-solid border-[var(--tb-border)] pl-2 py-0.5">
                  {subBlocks.map((sb, idx) => <button key={idx} type="button"
                    onClick={() => {
                      setActiveBlockIndex(idx)
                      requestAnimationFrame(() => document.getElementById(`thought-sub-${row.id}-${idx}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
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
    {item ? <ThoughtDetail key={item.id} activeBlockIndex={activeBlockIndex} appendSubRef={appendSubRef} {...{ item, open, call, showDraft, onDraftChange, ideaDrafts }} /> : <div className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)]">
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
                className="group/row flex min-w-0 flex-wrap items-start gap-2.5 px-4 py-2.5 transition-colors hover:bg-[var(--tb-row-hover)]">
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
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-0.5 @max-[490px]/workspace:basis-full">
                    <Button tone="quiet" disabled={!!moving || failedQuestions.includes(q.id)} className="!min-h-6 !px-1.5 !text-[12px]"
                      onClick={() => void transfer(q.id)}>转为主题</Button>
                    {entries.length > 0 && <Select value="" aria-label={'归入已有主题 ' + q.content} placeholder="归入主题"
                      className="!min-h-6 !w-[128px] !px-2 !py-0.5 !text-[12px]" disabled={!!moving || failedQuestions.includes(q.id)}
                      options={topicOptions}
                      onValueChange={id => void transfer(q.id, id)} />}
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
  const { rules, ledger } = state.docs.rewards
  const actions = manualPointRules(rules)
  const [pending, setPending] = useState<string[]>([])
  const [hiddenRevocations, setHiddenRevocations] = useState<string[]>([])
  const [redeemMinutesText, setRedeemMinutesText] = useState('10')
  const [redeemError, setRedeemError] = useState('')
  const activeLedger = ledger.filter(row => row.revokedAt === null && !hiddenRevocations.includes(row.id))
  const balance = rewardBalance({ ledger: activeLedger })
  const todayLedger = activeLedger.filter(row => row.dayKey === state.today)
  const todayEarned = todayLedger.filter(row => row.pointsDelta > 0).reduce((sum, row) => sum + row.pointsDelta, 0)
  const todaySpent = todayLedger.filter(row => row.pointsDelta < 0).reduce((sum, row) => sum + row.pointsDelta, 0)
  const tracker = state.settings.focusTracker
  const pendingFocusPoints = tracker.runningStartedAt !== null ? Math.floor(tracker.todaySeconds / 60) * tracker.pointsPerMinute : 0
  const configuredPointRules = state.docs.rewards.pointsRules
  const now = Date.now()
  const quota = entertainmentQuotaState(state.docs.focus.settings, now, dayKey(now, DEFAULT_ZONE))
  const dailySec = Math.max(0, Math.ceil(quota.dailyRemainingMs / 1000))
  const bankSec = Math.max(0, Math.ceil(quota.bankMs / 1000))
  const remainingSec = Math.max(0, Math.ceil(quota.remainingMs / 1000))
  const parsedMinutes = /^\d{1,4}$/.test(redeemMinutesText.trim()) ? Number(redeemMinutesText.trim()) : NaN
  const validRedeem = Number.isSafeInteger(parsedMinutes) && parsedMinutes >= ENTERTAINMENT_MIN_MINUTES && parsedMinutes <= 1440
  const redeemCost = validRedeem ? entertainmentRedeemCost(parsedMinutes, quota.unitMinutes, quota.pricePoints) : 0
  useEffect(() => {
    if (!configuredPointRules) void call('ensurePointsRules').catch(() => {})
  }, [call, configuredPointRules])

  const revoke = (id: string) => {
    setHiddenRevocations(ids => [...ids, id])
    void call('revoke', { id }).then(() => toast?.('已撤销'), () => setHiddenRevocations(ids => ids.filter(key => key !== id)))
  }
  const run = (method: string, id: string, message: string) => {
    setPending(ids => [...ids, id])
    void call(method, { id }).then(() => toast?.(message), () => {}).finally(() => setPending(ids => ids.filter(key => key !== id)))
  }

  const redeemEntertainment = (minutes = parsedMinutes) => {
    if (pending.includes('entertainment')) return
    if (!Number.isSafeInteger(minutes) || minutes < ENTERTAINMENT_MIN_MINUTES || minutes > 1440) {
      setRedeemError('最低兑换 10 分钟（整数 10–1440）')
      return
    }
    const cost = entertainmentRedeemCost(minutes, quota.unitMinutes, quota.pricePoints)
    if (balance < cost) {
      setRedeemError(`积分不足，需要 ${cost} 分`)
      return
    }
    setRedeemError('')
    setPending(ids => [...ids, 'entertainment'])
    void call('focusRound', { action: 'redeemPeace', minutes })
      .then(() => {
        toast?.(quota.active ? `已兑换 ${minutes} 分钟并延长当前娱乐时间` : `已兑换 ${minutes} 分钟，永久有效`)
      }, err => setRedeemError(err instanceof Error ? err.message : '兑换失败'))
      .finally(() => setPending(ids => ids.filter(key => key !== 'entertainment')))
  }

  const toggleEntertainment = () => {
    if (pending.includes('entertainment-mode')) return
    setPending(ids => [...ids, 'entertainment-mode'])
    void call('focusRound', { action: quota.active ? 'exitEntertainment' : 'enterEntertainment' })
      .then(() => toast?.(quota.active ? '已回到正常模式，剩余额度已保留' : '已进入娱乐模式'), () => {})
      .finally(() => setPending(ids => ids.filter(key => key !== 'entertainment-mode')))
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

      <Card className="min-w-0" data-entertainment-redeem-card>
        <Section
          title="娱乐时间兑换"
          actions={<span className="rounded-full bg-[var(--tb-gold-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-[var(--tb-gold)]">
            {quota.unitMinutes} 分钟 = {quota.pricePoints} 积分 · 最低 10 分钟
          </span>}
        >
          <div className="grid gap-3">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-3.5 py-3 text-[13px] tabular-nums">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>今日免费 <strong className="font-semibold text-[var(--tb-text)]">{formatElapsedTime(dailySec)}</strong> <span className="text-[11.5px] text-[var(--tb-subtle)]">当天有效</span></span>
                <span>兑换余额 <strong className="font-semibold text-[var(--tb-success)]">{formatElapsedTime(bankSec)}</strong> <span className="text-[11.5px] text-[var(--tb-subtle)]">永久有效</span></span>
              </div>
              <Button
                tone={quota.active ? 'neutral' : 'primary'}
                disabled={pending.includes('entertainment-mode') || (!quota.active && remainingSec <= 0)}
                onClick={toggleEntertainment}
                className="!min-h-8 !px-3 !text-[12.5px] tabular-nums"
              >
                {quota.active ? `退出娱乐（剩 ${formatElapsedTime(remainingSec)}）` : remainingSec > 0 ? '进入娱乐模式' : '额度已用完'}
              </Button>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {([10, 20, 30, 60] as const).map(minutes => {
                const cost = entertainmentRedeemCost(minutes, quota.unitMinutes, quota.pricePoints)
                const selected = parsedMinutes === minutes
                return <Button
                  key={minutes}
                  tone={selected ? 'warm' : 'neutral'}
                  className="!min-h-8 !px-3 !text-[12.5px] tabular-nums"
                  onClick={() => { setRedeemMinutesText(String(minutes)); setRedeemError('') }}
                >
                  {minutes} 分 · {cost} 积分
                </Button>
              })}
            </div>

            <form className="flex min-w-0 flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); redeemEntertainment() }}>
              <label className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
                <span>自定义时长</span>
                <Input
                  data-reward-redeem-minutes
                  aria-label="兑换娱乐分钟数"
                  type="number"
                  min={ENTERTAINMENT_MIN_MINUTES}
                  max={1440}
                  value={redeemMinutesText}
                  onChange={event => { setRedeemMinutesText(event.currentTarget.value); setRedeemError('') }}
                  className="!w-24 text-center tabular-nums"
                />
                <span>分钟</span>
              </label>
              <span className="text-[12.5px] font-medium tabular-nums text-[var(--tb-gold)]">
                {validRedeem ? `需 ${redeemCost} 积分` : '最低 10 分钟'}
              </span>
              <Button
                type="submit"
                tone="primary"
                data-reward-redeem-submit
                disabled={pending.includes('entertainment') || !validRedeem || balance < redeemCost}
                className="ml-auto !min-h-8 !px-4 !text-[12.5px]"
              >
                {validRedeem && balance < redeemCost ? `还差 ${redeemCost - balance} 分` : '兑换娱乐时间'}
              </Button>
            </form>
            {redeemError && <p role="alert" className="m-0 text-[12px] text-[var(--tb-danger)]">{redeemError}</p>}
            <p className={muted + ' text-[12px]'}>兑换价格可在下方「自动与行为积分」中调整；使用娱乐模式时优先消耗今日免费额度。</p>
          </div>
        </Section>
      </Card>

      <UnifiedPointsRulesCard
        mealReward={state.docs.rewards.mealReward}
        fitnessGoal={state.docs.rewards.fitnessGoal}
        pointsRules={configuredPointRules}
        rules={state.docs.rewards.rules}
        focusUnlockGoal={state.docs.focus.settings.enabled && state.docs.focus.settings.unlockGoal !== null}
        entertainmentUnitMinutes={quota.unitMinutes}
        entertainmentPricePoints={quota.pricePoints}
        call={call}
        toast={toast}
      />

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
          {(() => {
            const extraRules = state.docs.rewards.rules.filter(rule =>
              live(rule) && (
                (rule.triggerKind === 'phone_usage' && rule.usageMetric === 'both_under') ||
                (rule.triggerKind === 'manual_action' && !rule.enabled)
              ))
            if (!extraRules.length) return null
            return <details className="mt-3 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-3 py-2">
              <summary className="cursor-pointer text-[12px] font-medium text-[var(--tb-muted)]">
                其他规则与已停用规则 · {extraRules.length}
              </summary>
              <div className="mt-2 grid gap-1.5">
                {extraRules.map(rule => <div key={rule.id} className="flex min-w-0 items-center gap-2 rounded-[8px] px-1 py-1 text-[12.5px]">
                  <span className="min-w-0 flex-1 truncate text-[var(--tb-text)]">{rule.name}</span>
                  <span className="text-[11.5px] tabular-nums text-[var(--tb-subtle)]">
                    {rule.triggerKind === 'phone_usage' ? '手机使用' : '已停用'} · {signedPoints(rule.points)} 分
                  </span>
                  <Button tone="quiet" className={quiet} onClick={() => open({ type: 'rule', id: rule.id })}>编辑</Button>
                </div>)}
              </div>
            </details>
          })()}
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
              {(() => {
                const text = formatLedgerDetail(row.detail)
                return text ? <p className="m-0 text-[12px] leading-[1.5] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{text}</p> : null
              })()}
            </div>
          </Fragment>)}
        </div>
      </Section>
    </Card>
  </div>
}

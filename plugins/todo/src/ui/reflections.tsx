import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button, IconButton, motionEnabled, Textarea, TimePicker } from '@toolbox/ui'
import {
  effectiveReflectionReminderTime,
  isDailyReflectionCompleted,
} from '../contracts/dailyCheckins'
import { DAILY_THOUGHT_DEFAULT_TITLE, todayThoughtProgress } from '../contracts/dailyThought'
import { live } from '../model'
import type { Journal, ReflectionTopic, Snapshot } from '../model'
import { DailyCheckinCard } from './dailyCheckin'
import type { DailyCheckinController } from './dailyCheckin'
import { DragGrip, DropLine, useSortableList } from './dnd'
import { FocusSummary } from './focusSummary'
import { Icon } from './icons'
import { appendGroup, formatWeekday, muted, quiet, reveal, Section } from './shared'
import type { Call, ViewProps } from './shared'
import { useWritingDraft, WritingStatus } from './writing'

export const activeTopics = (state: Snapshot) => state.docs.journals.reflectionTopics.filter(topic => live(topic) && !topic.archived)
function parsePromptCue(prompt: string) {
  const lines = [...new Set(prompt.split(/\r?\n/).map(line => line.trim()).filter(Boolean))]
  const isSubTopics = lines.length >= 2 || (lines.length === 1 && lines[0]!.length <= 16 && !/[？?。！!]/.test(lines[0]!))
  return { lines, subTopics: isSubTopics ? lines : [], inline: lines.join(' · ') }
}

function parseStructuredContent(content: string, subTopics: string[]) {
  const sections: Record<string, string> = {}
  const extraOrder: string[] = []
  const freeLines: string[] = []
  let current: string | null = null
  const buf: Record<string, string[]> = {}
  const order: string[] = []
  for (const rawLine of content.replace(/\r\n?/g, '\n').split('\n')) {
    const match = /^###\s+(.+?)\s*$/.exec(rawLine)
    if (match) {
      current = match[1]!
      if (!buf[current]) {
        buf[current] = []
        order.push(current)
        if (!subTopics.includes(current)) extraOrder.push(current)
      }
    } else if (current !== null) {
      buf[current]!.push(rawLine)
    } else {
      freeLines.push(rawLine)
    }
  }
  const stripSep = (arr: string[], hasNext: boolean) => {
    const copy = [...arr]
    if (hasNext && copy.length > 0 && copy[copy.length - 1] === '') copy.pop()
    return copy.join('\n')
  }
  order.forEach((k, idx) => {
    sections[k] = stripSep(buf[k]!, idx < order.length - 1)
  })
  return { sections, extraOrder, freeText: stripSep(freeLines, order.length > 0) }
}

function serializeStructuredContent(subTopics: string[], extraOrder: string[], sections: Record<string, string>, freeText: string) {
  const blocks: string[] = []
  if (freeText.trim()) blocks.push(freeText)
  const seen = new Set<string>()
  for (const heading of [...subTopics, ...extraOrder]) {
    if (seen.has(heading)) continue
    seen.add(heading)
    const body = sections[heading] ?? ''
    if (body.trim()) blocks.push(`### ${heading}\n${body}`)
  }
  return blocks.join('\n\n')
}

export interface ReflectionFieldHandle {
  flush: () => Promise<boolean>
}

export function ReflectionField({ state, call, topic, date, compact, onEditTopic, registerHandle }: {
  state: Snapshot
  call: Call
  topic: ReflectionTopic
  date: string
  compact?: boolean
  onEditTopic?: () => void
  registerHandle?: (topicId: string, handle: ReflectionFieldHandle | null) => void
}) {
  const entry = state.docs.journals.entries.find(row => live(row) && row.topicId === topic.id && row.dateKey === date)
  const writing = useWritingDraft('reflection:' + date + ':' + topic.id, { value: { content: entry?.content ?? '' }, stamp: entry?.updatedAt ?? 0 }, async patch => {
    const saved = await call('saveReflectionEntry', { dateKey: date, topicId: topic.id, content: patch.content ?? '' }, 'inline') as Journal
    return { value: { content: saved.content }, stamp: saved.updatedAt }
  })
  const flushRef = useRef(writing.flush)
  flushRef.current = writing.flush
  const changeDraft = (nextContent: string, debounce = true) => {
    writing.change({ content: nextContent }, debounce)
  }
  useEffect(() => {
    if (!registerHandle) return
    registerHandle(topic.id, { flush: () => flushRef.current() })
    return () => registerHandle(topic.id, null)
  }, [registerHandle, topic.id])
  const filled = Boolean(writing.value.content.trim())
  const settled = state.docs.rewards.ledger.find(row => row.revokedAt === null &&
    (row.sourceKey === 'reflection:' + date || row.sourceKey === 'reflection:' + topic.id + ':' + date + ':custom'))
  const prompt = parsePromptCue(topic.prompt.trim())
  const hasSubTopics = prompt.subTopics.length > 0
  const [structured, setStructured] = useState(() => parseStructuredContent(writing.value.content, prompt.subTopics))
  const [syncedContent, setSyncedContent] = useState(writing.value.content)
  if (hasSubTopics && writing.value.content !== syncedContent) {
    setSyncedContent(writing.value.content)
    setStructured(parseStructuredContent(writing.value.content, prompt.subTopics))
  }
  const parsed = hasSubTopics ? structured : null
  const filledSubCount = parsed ? prompt.subTopics.filter(sub => Boolean(parsed.sections[sub]?.trim())).length : 0

  const updateSubSection = (heading: string, nextVal: string) => {
    if (!parsed) return
    const nextSections = { ...parsed.sections, [heading]: nextVal }
    const nextParsed = { ...parsed, sections: nextSections }
    const nextContent = serializeStructuredContent(prompt.subTopics, parsed.extraOrder, nextSections, parsed.freeText)
    setStructured(nextParsed)
    setSyncedContent(nextContent)
    changeDraft(nextContent)
  }
  const updateFreeText = (nextVal: string) => {
    if (!parsed) return
    const nextParsed = { ...parsed, freeText: nextVal }
    const nextContent = serializeStructuredContent(prompt.subTopics, parsed.extraOrder, parsed.sections, nextVal)
    setStructured(nextParsed)
    setSyncedContent(nextContent)
    changeDraft(nextContent)
  }

  if (compact) {
    return <article {...writing.composition} data-reflection-topic={topic.id}
      className={'grid min-w-0 gap-2 rounded-[10px] border border-solid p-2.5 transition-[border-color,background-color] duration-150 ' +
        (filled
          ? 'border-[var(--tb-success-border)] bg-[var(--tb-success-surface)]/40'
          : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]')}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <h4 className="m-0 min-w-0 flex-1 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere]">{topic.name}</h4>
        {hasSubTopics && <span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{filledSubCount}/{prompt.subTopics.length}</span>}
        {filled ? <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tb-success-surface)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--tb-success)]">
          <Icon name="check" className="size-3" />
          {settled ? '已计分' : '已记录'}
        </span> : <IconButton label={'标记已完成 ' + topic.name} title="标记已完成" className="!size-6 !min-h-6 !p-0" onClick={() => {
          changeDraft(hasSubTopics ? `### ${prompt.subTopics[0]}\n今日已复盘` : '今日已复盘', false)
          void writing.flush()
        }}><span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border-[1.5px] border-solid border-[var(--tb-checkbox-border)] transition-colors hover:border-[var(--tb-success)]" /></IconButton>}
      </div>
      {hasSubTopics && parsed ? <div className="grid min-w-0 gap-1.5">
        {prompt.subTopics.map(sub => {
          const val = parsed.sections[sub] ?? ''
          return <div key={sub} className="grid min-w-0 gap-1 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-2">
            <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--tb-text)]">
              <span aria-hidden="true" className={'size-1.5 rounded-full ' + (val.trim() ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-border-strong)]')} />
              <span>{sub}</span>
            </div>
            <Textarea aria-label={`${topic.name} · ${sub}`} autoGrow rows={1} maxHeight={180}
              className="w-full min-w-0 !border-0 !bg-transparent !p-0 !text-[12.5px] !leading-[1.5] !shadow-none !ring-0"
              placeholder={`记录「${sub}」…`} value={val}
              onChange={e => updateSubSection(sub, e.currentTarget.value)} onBlur={() => { void writing.flush() }} />
          </div>
        })}
        {parsed.freeText && <div className="grid min-w-0 gap-1 rounded-[8px] border border-dashed border-[var(--tb-border)] bg-[var(--tb-surface)] p-2">
          <span className="text-[11px] font-medium text-[var(--tb-muted)]">原有记录</span>
          <Textarea aria-label={`${topic.name} 原有记录`} autoGrow rows={1} maxHeight={180}
            className="w-full min-w-0 !border-0 !bg-transparent !p-0 !text-[12.5px] !leading-[1.5] !shadow-none !ring-0"
            value={parsed.freeText} onChange={e => updateFreeText(e.currentTarget.value)} onBlur={() => { void writing.flush() }} />
        </div>}
      </div> : <>
        {prompt.inline && <p className="m-0 text-[11.5px] leading-[1.45] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{prompt.inline}</p>}
        <Textarea aria-label={topic.name + ' 反思正文'} autoGrow rows={2} maxHeight={260}
          className="w-full min-w-0 !border-[var(--tb-border)] !bg-[var(--tb-surface)] !px-2.5 !py-1.5 !text-[13px] !leading-[1.55]"
          placeholder="写下今天的记录…" value={writing.value.content}
          onChange={e => changeDraft(e.currentTarget.value)} onBlur={() => { void writing.flush() }} />
      </>}
      <WritingStatus draft={writing} />
    </article>
  }

  return <article {...writing.composition} data-reflection-topic={topic.id} className="grid min-w-0 gap-3 px-5 py-4">
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span aria-hidden="true" className={'size-2 shrink-0 rounded-full ' + (filled ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-border-strong)]')} />
        <h3 className="m-0 font-[family-name:var(--tb-display)] text-[15px] leading-[1.35] font-semibold tracking-[-0.01em] text-[var(--tb-text)] [overflow-wrap:anywhere]">{topic.name}</h3>
        {hasSubTopics && <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-[2px] text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">
          子主题 {filledSubCount}/{prompt.subTopics.length}
        </span>}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <span className={'inline-flex min-w-[68px] items-center justify-center gap-1 rounded-full px-2 py-[3px] text-[11.5px] leading-none font-medium ' +
          (settled
            ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
            : filled
              ? 'bg-[var(--tb-surface-2)] text-[var(--tb-text)]'
              : 'bg-[var(--tb-surface-subtle)] text-[var(--tb-subtle)]')}>
          {filled && <Icon name="check" className="size-3" />}
          {settled ? '已计分' : filled ? '已记录' : '选填'}
        </span>
        {onEditTopic && <IconButton label={'管理子主题 ' + topic.name} title="管理子主题" className="!size-6.5 !min-h-6.5 !p-0 text-[var(--tb-muted)]" onClick={onEditTopic}>
          <Icon name="edit" className="size-3.5" />
        </IconButton>}
        {!filled && <IconButton label={'标记已完成 ' + topic.name} title="标记已完成" className="!size-6.5 !min-h-6.5 !p-0" onClick={() => {
          changeDraft(hasSubTopics ? `### ${prompt.subTopics[0]}\n今日已复盘` : '今日已复盘', false)
          void writing.flush()
        }}><span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border-[1.5px] border-solid border-[var(--tb-checkbox-border)] transition-colors hover:border-[var(--tb-success)]" /></IconButton>}
      </div>
    </div>

    {hasSubTopics && parsed ? <div className="grid min-w-0 grid-cols-1 gap-2.5 @min-[540px]/workspace:grid-cols-2">
      {[...prompt.subTopics, ...parsed.extraOrder].map(sub => {
        const val = parsed.sections[sub] ?? ''
        const subFilled = Boolean(val.trim())
        const isArchivedSub = !prompt.subTopics.includes(sub)
        return <div key={sub} data-reflection-subtopic={sub}
          className={'grid min-w-0 gap-1.5 rounded-[11px] border border-solid p-3 transition-[border-color,background-color] duration-150 ' +
            (subFilled
              ? 'border-[var(--tb-border-strong)] bg-[var(--tb-surface)]'
              : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/75 hover:border-[var(--tb-border-strong)]')}>
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--tb-text)]">
              <span aria-hidden="true" className={'size-1.5 rounded-full ' + (subFilled ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-border-strong)]')} />
              {sub}
              {isArchivedSub && <span className="text-[10.5px] font-normal text-[var(--tb-subtle)]">历史分栏</span>}
            </span>
          </div>
          <Textarea aria-label={`${topic.name} · ${sub}`} autoGrow rows={2} maxHeight={260}
            className="w-full min-w-0 !rounded-[8px] !border-0 !bg-transparent !p-0 !text-[13.5px] !leading-[1.6] !shadow-none !ring-0"
            placeholder={`记录「${sub}」的观察与复盘…`} value={val}
            onChange={e => updateSubSection(sub, e.currentTarget.value)} onBlur={() => { void writing.flush() }} />
        </div>
      })}
      {parsed.freeText && <div className="grid min-w-0 gap-1.5 rounded-[11px] border border-dashed border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/60 p-3 @min-[540px]/workspace:col-span-2">
        <span className="text-[12px] font-medium text-[var(--tb-muted)]">原有记录（未分栏）</span>
        <Textarea aria-label={`${topic.name} 原有记录`} autoGrow rows={2} maxHeight={260}
          className="w-full min-w-0 !border-0 !bg-transparent !p-0 !text-[13.5px] !leading-[1.6] !shadow-none !ring-0"
          value={parsed.freeText} onChange={e => updateFreeText(e.currentTarget.value)} onBlur={() => { void writing.flush() }} />
      </div>}
    </div> : <>
      {prompt.inline && <p className="m-0 pl-3.5 text-[12.5px] leading-[1.5] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{prompt.inline}</p>}
      <Textarea aria-label={topic.name + ' 反思正文'} autoGrow rows={2} maxHeight={420}
        className="w-full min-w-0 !rounded-[10px] !border-[var(--tb-border)] !bg-[var(--tb-surface-subtle)]/80 !px-3.5 !py-2.5 !text-[14px] !leading-[1.68] hover:!border-[var(--tb-border-strong)] focus:!bg-[var(--tb-surface)]"
        placeholder="写下今天的想法、观察或一件值得记住的事…" value={writing.value.content}
        onChange={e => changeDraft(e.currentTarget.value)} onBlur={() => { void writing.flush() }} />
    </>}
    <WritingStatus draft={writing} />
  </article>
}

const REFLECTION_QUICK_TIMES = ['20:30', '21:00', '21:30', '22:00', '22:30', '23:00'] as const

function ReminderBell({ active, className, ring }: { active: boolean; className: string; ring: boolean }) {
  const bell = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => {
    if (!active || !ring || !motionEnabled()) return
    const swing = bell.current!.animate([0, -18, 12, -6, 0].map(angle => ({ transform: 'rotate(' + angle + 'deg)' })),
      { duration: 314, easing: 'ease-in-out' })
    return () => swing.cancel()
  }, [active])
  return <svg ref={bell} aria-hidden="true" viewBox="0 0 24 24" data-motion="bell" data-on={active}
    className={className} stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 2V4M5 17Q6.5 15 6.5 10A5.5 6 0 0 1 17.5 10Q17.5 15 19 17ZM10 20Q12 23 14 20" />
    <path className="tb-mute" d="M4 4 20 20" pathLength="1" />
  </svg>
}

function ReflectionReminderControl({ journals, call, variant = 'compact' }: {
  journals: Snapshot['docs']['journals']; call: Call; variant?: 'compact' | 'header'
}) {
  const time = effectiveReflectionReminderTime(journals)
  const [busy, setBusy] = useState(false)
  const ring = useRef(false)
  useLayoutEffect(() => { ring.current = false }, [time])
  const commit = (next: string) => {
    ring.current = Boolean(!time && next)
    const normalized = next || null
    if (normalized === journals.reflectionReminderTime) return
    setBusy(true)
    void call('configure', { reflectionReminderTime: normalized }).catch(() => { ring.current = false }).finally(() => setBusy(false))
  }
  const titleText = time
    ? `每日 ${time} 反思提醒，点击修改或关闭`
    : '反思提醒已关闭，点击设置'
  return <TimePicker name="reflectionReminderTime" value={time ?? ''} clearable disabled={busy}
    quickTimes={REFLECTION_QUICK_TIMES} suggestedTime="21:00" onChange={commit}
    aria-label={titleText}
    renderTrigger={({ open, toggle, ref, triggerAttrs }) => {
      if (variant === 'header') {
        return <button ref={ref} type="button" disabled={busy} {...triggerAttrs}
          data-reflection-reminder={time ?? 'off'}
          title={titleText}
          onClick={toggle}
          className={'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-solid px-2.5 font-[inherit] text-[12px] leading-none font-medium tabular-nums transition-[background-color,border-color,color] duration-150 disabled:cursor-default disabled:opacity-55 ' +
            (open
              ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
              : time
                ? 'border-[var(--tb-warm-border)]/75 bg-[var(--tb-warm-surface)]/55 text-[var(--tb-text)] hover:border-[var(--tb-warm-border)] hover:bg-[var(--tb-warm-surface)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]')}>
          <ReminderBell active={!!time} ring={ring.current} className={'size-3.5 ' + (time || open ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-muted)]')} />
          <span>{time ? `每日 ${time}` : '提醒已关闭'}</span>
        </button>
      }
      if (!time) {
        return <button ref={ref} type="button" disabled={busy} {...triggerAttrs}
          data-reflection-reminder="off"
          title={titleText}
          onClick={toggle}
          className={'grid size-6 shrink-0 cursor-pointer place-items-center rounded-[7px] border-0 p-0 transition-[background-color,color] duration-150 disabled:cursor-default disabled:opacity-55 ' +
            (open
              ? 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
              : 'bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
          <ReminderBell active={false} ring={false} className="size-3.5" />
        </button>
      }
      return <button ref={ref} type="button" disabled={busy} {...triggerAttrs}
        data-reflection-reminder={time}
        title={titleText}
        onClick={toggle}
        className={'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-solid px-2 font-[inherit] text-[11px] leading-none font-medium tabular-nums transition-[background-color,border-color,color] duration-150 disabled:cursor-default disabled:opacity-55 ' +
          (open
            ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
            : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]')}>
        <ReminderBell active ring={ring.current} className={'size-3 ' + (open ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-warm)]/85')} />
        <span>{time}</span>
      </button>
    }} />
}

function formatDate(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  return year + '年' + month + '月' + day + '日'
}

export function Reflections({ state, call, open, toast, focusTodayTick = 0, openThinking }: ViewProps & { focusTodayTick?: number; openThinking?: () => void }) {
  const [selection, setSelection] = useState<string>()
  const [footerBusy, setFooterBusy] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [savingNote, setSavingNote] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const fieldHandles = useRef(new Map<string, ReflectionFieldHandle>())
  const checkinRef = useRef<DailyCheckinController | null>(null)
  useEffect(() => {
    if (focusTodayTick > 0) setSelection(state.today)
  }, [focusTodayTick, state.today])
  const registerHandle = useCallback((topicId: string, handle: ReflectionFieldHandle | null) => {
    if (handle) fieldHandles.current.set(topicId, handle)
    else fieldHandles.current.delete(topicId)
  }, [])
  const allTopics = state.docs.journals.reflectionTopics.filter(live)
  const topics = activeTopics(state)
  const topicSortable = useSortableList('topic:all', allTopics.map(t => t.id), nextIds => {
    void call('reorder', { kind: 'topic', ids: nextIds }).catch(() => {})
  })
  const byDay = new Map<string, Journal[]>([[state.today, []]])
  for (const row of state.docs.journals.entries) {
    if (live(row) && !row.id.startsWith('daily-thought:')) appendGroup(byDay, row.dateKey, row)
  }
  for (const checkin of state.docs.journals.dailyCheckins) {
    if (live(checkin) && !byDay.has(checkin.dateKey)) byDay.set(checkin.dateKey, [])
  }
  for (const review of state.docs.focus.reviews) {
    const day = review.id.split(':')[1]!
    if (!byDay.has(day)) byDay.set(day, [])
  }
  const selected = selection && byDay.has(selection) ? selection : state.today
  const months = new Map<string, string[]>()
  for (const date of [...byDay.keys()].filter(day => day !== state.today).sort().reverse()) appendGroup(months, date.slice(0, 7), date)
  const selectedEntries = byDay.get(selected) ?? []
  const shownTopics = selected === state.today ? topics : [...topics, ...allTopics.filter(topic => topic.archived && selectedEntries.some(row => row.topicId === topic.id))]
  const entries = selectedEntries.filter(row => row.content.trim() || row.title.trim() || row.tomorrowOneThing.trim() || row.mood || row.energyLevel !== null)
  const note = notes[selected] ?? ''
  const saveNote = async () => {
    if (savingNote || !note.trim()) return
    setSavingNote(true)
    try {
      await call('saveJournal', { dateKey: selected, content: note.trim() })
      setNotes(current => ({ ...current, [selected]: '' }))
      toast?.('随记已保存')
    } catch { /* RPC wrapper displays toast. Leave the draft intact. */ }
    finally { setSavingNote(false) }
  }
  const selectedIsToday = selected === state.today
  const todayCompleted = isDailyReflectionCompleted(state.docs.journals, state.today)
  const dailyThought = state.docs.journals.entries.find(row => live(row) && row.id === 'daily-thought:' + selected)
  const thoughtProgress = todayThoughtProgress(state.docs, selected)
  const thoughtConfirmed = dailyThought?.content === 'yes' || thoughtProgress.progressed
  const thoughtSummary = thoughtProgress.progressed
    ? thoughtProgress.summary
    : (dailyThought?.title && dailyThought.content === 'yes' ? dailyThought.title : DAILY_THOUGHT_DEFAULT_TITLE)
  const tomorrowJournal = selectedEntries.find(row => row.topicId === null && !row.id.startsWith('dot:') && row.tomorrowOneThing.trim())
  const [tomorrowPlanDraft, setTomorrowPlanDraft] = useState(tomorrowJournal?.tomorrowOneThing ?? '')
  useEffect(() => setTomorrowPlanDraft(tomorrowJournal?.tomorrowOneThing ?? ''), [selected, tomorrowJournal?.updatedAt])
  const saveTomorrowPlan = () => {
    const content = tomorrowPlanDraft.trim()
    if (!content) return
    void call('saveJournal', { dateKey: selected, id: tomorrowJournal?.id, tomorrowOneThing: content })
  }

  const handleCompleteToday = async () => {
    if (footerBusy) return
    setFooterBusy(true)
    try {
      const checkin = checkinRef.current
      const results = await Promise.all([...fieldHandles.current.values()].map(handle => handle.flush()))
      if (!checkin || results.includes(false) || !await checkin.saveDraft()) return
      await call('saveDailyCheckin', { dateKey: state.today, complete: true })
      toast?.(todayCompleted ? '已保存今日反思修改' : '已完成今日反思')
    } catch { /* RPC wrapper displays toast */ }
    finally { setFooterBusy(false) }
  }

  const handleSnoozeToday = () => {
    if (footerBusy) return
    setFooterBusy(true)
    void call('snoozeReflection', { minutes: 30 })
      .then(() => toast?.('已延后 30 分钟提醒（仅限今日）'), () => {})
      .finally(() => setFooterBusy(false))
  }

  const dateButton = (date: string) => {
    const count = byDay.get(date)?.length ?? 0
    const active = selected === date
    return <button type="button" key={date} data-reflection-date={date} aria-pressed={active}
      className={'flex min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-solid px-2.5 py-1.5 text-left font-[inherit] text-[13px] transition-[background-color,border-color,box-shadow] duration-150 ' +
        (active
          ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
          : 'border-transparent bg-transparent text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)]')}
      onClick={() => setSelection(date)}>
      <span>{date === state.today ? '今天' : date.slice(5)}</span>
      {count > 0 && <span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{count} 条</span>}
    </button>
  }

  return <div data-reflections-view className="grid min-w-0 items-start gap-5 @min-[700px]/workspace:grid-cols-[252px_minmax(0,1fr)]">
    <aside className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
      <div className="px-3.5 py-3.5">
        <Section title="历史日期">
          <div className="grid min-w-0 gap-0.5">
            {dateButton(state.today)}
            <div className="grid max-h-[56vh] min-w-0 gap-2 overflow-auto pr-0.5">
              {[...months].map(([month, dates]) => <div className="grid min-w-0 gap-0.5" key={month}>
                <div className="px-2.5 pt-1.5 pb-0.5 text-[11px] font-medium tabular-nums text-[var(--tb-subtle)]">{month}</div>
                {dates.map(dateButton)}
              </div>)}
            </div>
          </div>
        </Section>
      </div>
    </aside>

    <section className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-5 py-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h1 className="m-0 font-[family-name:var(--tb-display)] text-[17px] leading-[1.3] font-semibold tracking-[-0.015em] text-[var(--tb-text)] [overflow-wrap:anywhere]">
            {formatDate(selected)}
          </h1>
          <span className="text-[12.5px] font-medium text-[var(--tb-muted)]">
            {formatWeekday(selected)} · {selected === state.today ? '今日反思' : '历史反思'}
          </span>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ReflectionReminderControl journals={state.docs.journals} call={call} variant="header" />
        </div>
      </header>

      <div className="grid gap-2 px-5 py-4">
        <Textarea aria-label="写随记" placeholder="有什么想记下来的？" rows={2} autoGrow value={note}
          disabled={savingNote} onChange={event => {
            const value = event.currentTarget.value
            setNotes(current => ({ ...current, [selected]: value }))
          }} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] text-[var(--tb-muted)]">随记和 Dot 整理的内容都会保存在这里。</span>
          <Button tone="primary" data-save-note disabled={savingNote || !note.trim()} onClick={() => void saveNote()}>保存随记</Button>
        </div>
      </div>
      {entries.filter(entry => !expanded || !shownTopics.some(topic => topic.id === entry.topicId)).map(entry => {
        const fromDot = entry.id.startsWith('dot:')
        const label = fromDot ? 'Dot 整理' : entry.topicId ? '主题记录' : '随记'
        return <article key={entry.id} data-journal-entry={entry.id} data-author={fromDot ? 'dot' : 'self'}
          className="grid min-w-0 gap-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] px-5 py-4">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className={fromDot ? 'text-[12px] font-semibold text-[var(--tb-warm)]' : 'text-[12px] text-[var(--tb-muted)]'}>{label}</span>
            {entry.title && <h3 className="m-0 text-[14px] font-semibold [overflow-wrap:anywhere]">{entry.title}</h3>}
          </div>
          {entry.content && <p className="m-0 select-text whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--tb-text)] [overflow-wrap:anywhere]">{entry.content}</p>}
          {entry.tomorrowOneThing && <p className={muted + ' whitespace-pre-wrap [overflow-wrap:anywhere]'}>明天计划 · {entry.tomorrowOneThing}</p>}
          {entry.mood && <span className={muted}>心情 · {({ fulfilled: '充实', calm: '平静', happy: '开心', tired: '疲惫', lost: '迷茫' })[entry.mood]}</span>}
          {entry.energyLevel !== null && <span className={muted}>精力 · {entry.energyLevel}/5</span>}
        </article>
      })}
      <details onToggle={event => setExpanded(event.currentTarget.open)} className="border-0 border-t border-solid border-[var(--tb-border-subtle)]">
        <summary data-reflection-options className="cursor-pointer px-5 py-3 text-[13px] font-medium text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)]">
          主题、打卡与明天计划
        </summary>
        <div className="flex min-w-0 items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-3.5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="m-0 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">反思主题</h2>
            <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{allTopics.length}</span>
          </div>
          <Button tone="quiet" className={quiet} onClick={() => open({ type: 'topic' })}><Icon name="plus" />新建</Button>
        </div>

        <div className="p-2.5">
          {allTopics.length === 0 ? <p className={muted + ' px-1.5 py-1 text-[12.5px]'}>还没有主题</p>
            : <div className="grid min-w-0 gap-0.5">
              {allTopics.map(topic => {
                const dragging = topicSortable.isDragging(topic.id)
                return <div key={topic.id} data-topic-id={topic.id} {...topicSortable.itemProps(topic.id)}
                  className={'group/row relative flex min-w-0 items-center gap-1.5 rounded-[8px] py-1.5 pr-1.5 pl-2.5 text-[13px] transition-[background-color,opacity] duration-100 hover:bg-[var(--tb-nav-hover)] ' +
                    (dragging ? 'opacity-40' : '')}>
                  <DropLine position={topicSortable.dropPosition(topic.id)} />
                  {allTopics.length > 1 && <DragGrip className="!left-[1px]" />}
                  <span className={'min-w-0 flex-1 [overflow-wrap:anywhere] ' + (topic.archived ? 'text-[var(--tb-muted)]' : 'font-medium text-[var(--tb-text)]')}>
                    {topic.name}{topic.archived && <small className="ml-1.5 text-[11px] text-[var(--tb-subtle)]">已归档</small>}
                  </span>
                  <IconButton label={'编辑主题 ' + topic.name} className={'!size-6 !min-h-6 !p-0 ' + reveal} onClick={() => open({ type: 'topic', id: topic.id })}><Icon name="edit" className="size-3.5" /></IconButton>
                </div>
              })}
            </div>}
        </div>

        <div className="border-0 border-b border-solid border-[var(--tb-border-subtle)] px-5 py-3">
          <FocusSummary state={state} date={selected} />
        </div>
        <div data-daily-thought className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] px-5 py-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px]">
            <span className="font-semibold text-[var(--tb-text)]">思考栏推进</span>
            {thoughtConfirmed ? (
              <>
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tb-success-surface)] px-2 py-[2px] text-[11.5px] font-semibold text-[var(--tb-success)]">
                  <Icon name="check" className="size-3" />已推进
                </span>
                <span className="truncate text-[12.5px] text-[var(--tb-muted)]">{thoughtSummary}</span>
              </>
            ) : (
              <span className="text-[12.5px] text-[var(--tb-muted)]">今日暂未在思考栏更新内容</span>
            )}
          </div>
          {selectedIsToday && (
            <div className="flex shrink-0 items-center gap-1.5">
              {openThinking && (
                <Button tone="quiet" className={quiet + ' !min-h-7 !px-2.5 !text-[12px]'} onClick={openThinking}>
                  去思考栏
                </Button>
              )}
              {thoughtConfirmed ? (
                !thoughtProgress.progressed && (
                  <Button tone="quiet" className={quiet + ' !min-h-7 !px-2 !text-[12px]'}
                    onClick={() => void call('saveDailyThought', { dateKey: selected, question: thoughtSummary, answer: 'no' })}>
                    撤销
                  </Button>
                )
              ) : (
                <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]"
                  onClick={() => void call('saveDailyThought', { dateKey: selected, question: DAILY_THOUGHT_DEFAULT_TITLE, answer: 'yes' })}>
                  已推进
                </Button>
              )}
            </div>
          )}
        </div>
        <div data-tomorrow-plan className="grid gap-1.5 border-0 border-b border-solid border-[var(--tb-border-subtle)] px-5 py-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[var(--tb-text)]">明天计划</span>
          </div>
          {selectedIsToday ? <Textarea aria-label="明天最重要的一件事" rows={1} autoGrow value={tomorrowPlanDraft}
            placeholder="写下明天最重要的一件事…" onChange={event => setTomorrowPlanDraft(event.currentTarget.value)} onBlur={saveTomorrowPlan} />
            : <p className="m-0 whitespace-pre-wrap text-[13px] text-[var(--tb-text)]">{tomorrowJournal?.tomorrowOneThing || '未填写'}</p>}
        </div>
        <div className="border-0 border-b border-solid border-[var(--tb-border-subtle)]">
          <DailyCheckinCard key={selected} state={state} call={call} date={selected} toast={toast} controllerRef={checkinRef} hideFooter />
        </div>
        <div className="min-w-0 [&>*+*]:border-0 [&>*+*]:border-t [&>*+*]:border-solid [&>*+*]:border-[var(--tb-border-subtle)]">
          {shownTopics.map(topic => (
            <ReflectionField
              key={selected + topic.id}
              {...{ state, call, topic }}
              date={selected}
              registerHandle={selectedIsToday ? registerHandle : undefined}
              onEditTopic={() => open({ type: 'topic', id: topic.id })}
            />
          ))}
        </div>

        {selectedIsToday && (
          <footer
            data-today-reflection-footer
            className="grid min-w-0 gap-2.5 border-0 border-t border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/75 px-5 py-3.5"
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span
                  data-reflection-status={todayCompleted ? 'completed' : 'pending'}
                  className={'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold ' +
                    (todayCompleted
                      ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
                      : 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]')}
                >
                  <Icon name={todayCompleted ? 'check' : 'clock'} className="size-3.5" />
                  {todayCompleted ? '已完成' : '按需记录'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!todayCompleted && effectiveReflectionReminderTime(state.docs.journals) && (
                  <Button
                    tone="neutral"
                    data-snooze-reflection
                    disabled={footerBusy}
                    className="!min-h-8 !rounded-[8px] !px-3 !text-[12.5px]"
                    onClick={handleSnoozeToday}
                  >
                    稍后提醒
                  </Button>
                )}
                <Button
                  tone={todayCompleted ? 'neutral' : 'primary'}
                  data-complete-reflection
                  disabled={footerBusy}
                  className="!min-h-8 !rounded-[8px] !px-3.5 !text-[12.5px]"
                  onClick={() => void handleCompleteToday()}
                >
                  {todayCompleted ? '保存修改' : '完成今日反思'}
                </Button>
              </div>
            </div>
          </footer>
        )}
      </details>
    </section>
  </div>
}

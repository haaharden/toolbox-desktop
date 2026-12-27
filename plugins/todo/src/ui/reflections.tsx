import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Input, Textarea, TimePicker } from '@toolbox/ui'
import { activeCheckinForDate, BREATH_SEVERITY_OPTIONS, effectiveReflectionReminderTime } from '../contracts/dailyCheckins'
import { addDays } from '../dates'
import { live, type Journal, type ReflectionTopic } from '../model'
import { DailyCheckinCard, type DailyCheckinController } from './dailyCheckin'
import { FocusSummary } from './focusSummary'
import { Icon } from './icons'
import { reviewActivity } from './reviewActivity'
import { appendGroup, formatWeekday, muted, quiet } from './shared'
import type { Call, ViewProps } from './shared'
import { useWritingDraft, WritingStatus } from './writing'

const heading = 'm-0 text-[15px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]'
const body = 'm-0 select-text whitespace-pre-wrap text-[15px] leading-[1.85] text-[var(--tb-text)] [overflow-wrap:anywhere]'
const divider = 'border-0 border-t border-solid border-[var(--tb-border-subtle)]'
const summary = 'cursor-pointer py-3.5 text-[13px] font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]'
type Flush = () => Promise<boolean>

// Keep the original text, including old ### headings, intact. Editing doesn't
// parse, reorder or discard historical sections when the topic prompt changes.
function TopicEditor({ entry, call, topic, date, register }: {
  entry?: Journal
  call: Call
  topic: ReflectionTopic
  date: string
  register: (id: string, flush?: Flush) => void
}) {
  const writing = useWritingDraft('reflection:' + date + ':' + topic.id,
    { value: { content: entry?.content ?? '' }, stamp: entry?.updatedAt ?? 0 }, async patch => {
      const saved = await call('saveReflectionEntry', { dateKey: date, topicId: topic.id, content: patch.content ?? '' }, 'inline') as Journal
      return { value: { content: saved.content }, stamp: saved.updatedAt }
    })
  useEffect(() => {
    register(topic.id, writing.flush)
    return () => register(topic.id)
  }, [register, topic.id, writing])
  return <article {...writing.composition} data-reflection-topic={topic.id} className="grid min-w-0 gap-1.5">
    <span className={heading}>{topic.name}</span>
    <Textarea aria-label={topic.name + ' 正文'} autoGrow rows={2} maxHeight={280}
      value={writing.value.content} onChange={e => writing.change({ content: e.currentTarget.value })}
      onBlur={() => void writing.flush()} />
    <WritingStatus draft={writing} />
  </article>
}

type Edit = { source: Journal; title: string; content: string; tomorrowOneThing: string }

function Entry({ entry, topic, draft, change, call }: {
  entry: Journal
  topic?: ReflectionTopic
  draft?: Edit
  change: (draft?: Edit) => void
  call: Call
}) {
  const fromDot = entry.id.startsWith('dot:')
  const label = fromDot ? 'Dot 整理' : topic?.name ?? (entry.topicId ? '历史记录' : '随记')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!draft || busy) return
    setBusy(true)
    const { source, title, content, tomorrowOneThing } = draft
    try {
      await call('saveJournal', { id: source.id, title, content, tomorrowOneThing,
        expected: { updatedAt: source.updatedAt, content: source.content } })
      change()
    } catch { /* The caller displays the conflict. Keep local changes. */ }
    finally { setBusy(false) }
  }
  return <article data-journal-entry={entry.id} data-author={fromDot ? 'dot' : 'self'}
    className={'grid min-w-0 gap-2 ' + (fromDot ? 'border-0 border-l-2 border-solid border-[var(--tb-warm)] pl-4' : '')}>
    <div className="flex min-w-0 items-center justify-between gap-2">
      <span className={fromDot ? 'text-[13px] font-semibold text-[var(--tb-warm)]' : muted}>{label}</span>
      {!draft && !topic && <Button tone="quiet" data-edit-note className={quiet}
        onClick={() => change({ ...entry, source: entry })}>编辑</Button>}
    </div>
    {draft ? <>
      <Input aria-label="随记标题" placeholder="标题" value={draft.title} disabled={busy}
        onChange={e => change({ ...draft, title: e.currentTarget.value })} />
      <Textarea aria-label="随记正文" rows={3} autoGrow value={draft.content} disabled={busy}
        onChange={e => change({ ...draft, content: e.currentTarget.value })} />
      {draft.source.tomorrowOneThing && <Textarea aria-label="明天计划" value={draft.tomorrowOneThing} disabled={busy}
        onChange={e => change({ ...draft, tomorrowOneThing: e.currentTarget.value })} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Button tone="quiet" disabled={busy} onClick={() => change()}>取消</Button>
        <Button tone="primary" data-update-note disabled={busy} onClick={() => void save()}>保存修改</Button>
      </div>
    </> : <>
      {entry.title && entry.title !== label && <h3 className={heading + ' [overflow-wrap:anywhere]'}>{entry.title}</h3>}
      {entry.content && <p className={body}>{entry.content.replace(/^###\s+(.+)$/gm, '$1')}</p>}
      {entry.tomorrowOneThing && <p className={body}>明天计划　{entry.tomorrowOneThing}</p>}
    </>}
    {entry.mood && <span className={muted}>心情　{({ fulfilled: '充实', calm: '平静', happy: '开心', tired: '疲惫', lost: '迷茫' })[entry.mood]}</span>}
    {entry.energyLevel !== null && <span className={muted}>当时的精力　{entry.energyLevel}/5</span>}
  </article>
}

function Lines({ title, lines, open }: { title: string; lines?: string[]; open?: () => void }) {
  const [all, setAll] = useState(false)
  if (!lines?.length) return null
  return <section className="grid min-w-0 gap-2" data-review-section={title}>
    <div className="flex items-center justify-between gap-2">
      <h2 className={heading}>{title}</h2>
      {open && <Button tone="quiet" className={quiet} onClick={open}>打开思考</Button>}
    </div>
    <ul className="m-0 grid list-disc gap-1 pl-5 marker:text-[var(--tb-warm)]">
      {(all ? lines : lines.slice(0, 4)).map((line, i) => <li key={i} className={body}>{line}</li>)}
    </ul>
    {lines.length > 4 && <Button tone="quiet" className={quiet + ' justify-self-start'} onClick={() => setAll(!all)}>
      {all ? '收起' : '查看全部 ' + lines.length + ' 项'}
    </Button>}
  </section>
}

export function Reflections({ state, call, toast, focusTodayTick = 0, openThinking, openPoints, requestedDay }: ViewProps & {
  focusTodayTick?: number; openThinking?: () => void; openPoints?: () => void; requestedDay?: string
}) {
  const [selection, setSelection] = useState<string>()
  const [footerBusy, setFooterBusy] = useState(false)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<Record<string, Edit | undefined>>({})
  const [savingNote, setSavingNote] = useState(false)
  const [writingNote, setWritingNote] = useState(false)
  const [topicsOpen, setTopicsOpen] = useState(false)
  const fields = useRef(new Map<string, Flush>())
  const checkinRef = useRef<DailyCheckinController | null>(null)
  const reading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focusTodayTick > 0 || requestedDay) {
      setSelection(requestedDay)
      reading.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [focusTodayTick, requestedDay])
  const register = useCallback((id: string, flush?: Flush) => {
    if (flush) fields.current.set(id, flush)
    else fields.current.delete(id)
  }, [])

  const [settingTime, setSettingTime] = useState(false)
  const { today, docs } = state
  const { journals, todos, thoughts } = docs
  const time = effectiveReflectionReminderTime(journals)
  const activity = useMemo(() => reviewActivity({ todos, thoughts }), [todos, thoughts])
  const byDay = useMemo(() => {
    const days = new Map<string, Journal[]>([[today, []]])
    const ensure = (day: string) => { if (!days.has(day)) days.set(day, []) }
    for (const row of journals.entries) {
      if (live(row) && !row.id.startsWith('daily-thought:') &&
        (row.content.trim() || row.title.trim() || row.tomorrowOneThing.trim() || row.mood || row.energyLevel !== null)) {
        appendGroup(days, row.dateKey, row)
      }
    }
    for (const checkin of journals.dailyCheckins) if (live(checkin)) ensure(checkin.dateKey)
    for (const day of activity.keys()) ensure(day)
    for (const review of docs.focus.reviews) ensure(review.id.split(':')[1]!)
    return days
  }, [journals, activity, docs.focus.reviews, today])
  const selected = selection && byDay.has(selection) ? selection : today
  const days = [...byDay.keys()].sort().reverse()
  const active = activity.get(selected)
  const entries = [...byDay.get(selected)!].sort((a, b) =>
    Number(b.id.startsWith('dot:')) - Number(a.id.startsWith('dot:')) || b.createdAt - a.createdAt)
  const topics = journals.reflectionTopics.filter(t => live(t) && (!t.archived || entries.some(e => e.topicId === t.id)))
  // While typing, only the source editor owns this text. Echoing an autosave
  // into a second copy above it shifts the editor and its scroll position.
  const visible = topicsOpen ? entries.filter(e => !topics.some(t => t.id === e.topicId)) : entries
  const health = activeCheckinForDate(journals.dailyCheckins, selected)
  const healthLine = [
    health?.aerobicMinutes != null && '有氧 ' + health.aerobicMinutes + ' 分钟',
    health?.anaerobicMinutes != null ? '无氧 ' + health.anaerobicMinutes + ' 分钟' : health?.strengthDone ? '力量训练' : null,
    health?.exerciseItems,
    health?.breathSeverity != null && '口气' + (health.breathSeverity === 0 ? '无异常' : ' ' + BREATH_SEVERITY_OPTIONS[health.breathSeverity]?.label),
  ].filter(Boolean).join('，')
  const note = notes[selected] ?? ''
  const saveNote = async () => {
    if (savingNote || !note.trim()) return
    setSavingNote(true)
    try {
      await call('saveJournal', { dateKey: selected, content: note.trim() })
      setNotes(current => ({ ...current, [selected]: '' }))
      setWritingNote(false)
      toast?.('随记已保存')
    } catch { /* RPC wrapper displays toast. Leave the draft intact. */ }
    finally { setSavingNote(false) }
  }
  const saveEdits = async () => {
    if (footerBusy) return
    setFooterBusy(true)
    try {
      const results = await Promise.all([...fields.current.values()].map(flush => flush()))
      if (!results.includes(false) && await checkinRef.current?.saveDraft()) toast?.('修改已保存')
    } finally { setFooterBusy(false) }
  }
  const [year, month, day] = selected.split('-').map(Number)
  const previous = days.find(date => date < selected)
  return <div data-reflections-view className="mx-auto grid w-full min-w-0 max-w-[1050px] items-start gap-4 @min-[700px]/workspace:grid-cols-[180px_minmax(0,1fr)]">
    <aside className="min-w-0 @min-[700px]/workspace:sticky @min-[700px]/workspace:top-2">
      <div className="flex min-w-0 items-center justify-between gap-1 px-1 pb-2">
        <span className="text-[13px] font-semibold">按日期查看</span>
        {openPoints && <Button tone="quiet" data-points-history className={quiet} onClick={openPoints}>积分历史</Button>}
      </div>
      <div className="flex max-h-[70vh] min-w-0 gap-1 overflow-auto pb-1 @min-[700px]/workspace:flex-col">
        {days.map((date, index) => {
          const activeDay = date === selected
          return <div key={date} className="shrink-0">
            {date !== today && date.slice(0, 7) !== days[index - 1]?.slice(0, 7) &&
              <div className="hidden px-3 pt-3 pb-1 text-[11px] text-[var(--tb-subtle)] @min-[700px]/workspace:block">{date.slice(0, 7)}</div>}
            <button type="button" data-reflection-date={date} aria-pressed={activeDay} aria-label={date}
              className={'flex w-full cursor-pointer items-center justify-between gap-2 rounded-[8px] border-0 px-3 py-2 text-left font-[inherit] text-[13px] tabular-nums ' +
                (activeDay ? 'bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                  : 'bg-transparent text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)]')}
              onClick={() => { setSelection(date); setWritingNote(false); reading.current?.scrollIntoView({ block: 'nearest' }) }}>
              <span>{date === today ? '今天' : date === addDays(today, -1) ? '昨天' : date.slice(5)}</span>
              <span className="text-[12px] text-[var(--tb-muted)]">{formatWeekday(date)}</span>
            </button>
          </div>
        })}
      </div>
    </aside>
    <section className="min-w-0 rounded-[var(--tb-radius)] bg-[var(--tb-surface)] px-5 py-5 @min-[820px]/workspace:px-9 @min-[820px]/workspace:py-7">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 ref={reading} className="m-0 font-[family-name:var(--tb-display)] text-[23px] font-semibold tracking-[-0.02em]">{month}月{day}日</h1>
          <span className={muted}>{year}年　{formatWeekday(selected)}</span>
        </div>
        <Button tone="quiet" className={quiet} data-new-note aria-expanded={writingNote} onClick={() => setWritingNote(!writingNote)}>
          <Icon name="edit" />{writingNote ? '收起' : note ? '继续写随记' : '写随记'}
        </Button>
      </header>
      {writingNote && <div className="grid gap-2 pt-4">
        <Textarea aria-label="写随记" placeholder="记下今天发生的事…" rows={3} autoGrow autoFocus value={note}
          disabled={savingNote} onChange={event => {
            const value = event.currentTarget.value
            setNotes(current => ({ ...current, [selected]: value }))
          }} />
        <Button tone="primary" data-save-note className="justify-self-end" disabled={savingNote || !note.trim()} onClick={() => void saveNote()}>保存随记</Button>
      </div>}
      <div className="mx-auto grid min-w-0 gap-6 py-6">
        {visible.map(entry => <Entry key={entry.id} entry={entry} topic={topics.find(t => t.id === entry.topicId)}
          call={call} draft={editing[entry.id]} change={draft => setEditing(current => ({ ...current, [entry.id]: draft }))} />)}
        <Lines key={'done:' + selected} title="完成的事" lines={active?.completed} />
        <Lines key={'plan:' + selected} title="规划进展" lines={active?.plans} />
        <Lines key={'thought:' + selected} title="想法" lines={active?.thoughts} open={openThinking} />
        {healthLine && <section className="grid gap-2"><h2 className={heading}>健康与运动</h2><p className={body}>{healthLine}</p></section>}
        {!entries.length && !active && !healthLine && <div className="grid justify-items-start gap-2">
          <p className={muted}>这天还没有随记或进展。完成的待办和 Dot 整理的随记会显示在这里。</p>
          {previous && <Button tone="quiet" className={quiet} onClick={() => setSelection(previous)}>查看上一次记录　{previous}</Button>}
        </div>}
      </div>
      <FocusSummary state={state} date={selected} />
      <details className={'mt-4 ' + divider}>
        <summary data-reflection-options className={summary}>记录健康与运动</summary>
        <DailyCheckinCard key={selected} state={state} call={call} date={selected} toast={toast} controllerRef={checkinRef} compact />
        <Button tone="neutral" data-save-health disabled={footerBusy} className="mt-3" onClick={() => void saveEdits()}>保存健康记录</Button>
      </details>
      {!!topics.length && <details className={divider} onToggle={event => setTopicsOpen(event.currentTarget.open)}>
        <summary data-legacy-options className={summary}>编辑原有主题记录</summary>
        <div className="grid min-w-0 gap-4">
          {topics.map(topic => <TopicEditor key={selected + ':' + topic.id} topic={topic} date={selected}
            entry={entries.find(e => e.topicId === topic.id)} call={call} register={register} />)}
          <Button tone="neutral" data-save-legacy className="justify-self-start" disabled={footerBusy} onClick={() => void saveEdits()}>保存修改</Button>
        </div>
      </details>}
      <div className={'flex flex-wrap items-center justify-between gap-2 pt-3 ' + divider} data-reflection-reminder={time ?? 'off'}>
        <span className={muted}>每日回顾提醒</span>
        <TimePicker name="reflectionReminderTime" aria-label="每日回顾提醒" value={time ?? ''} clearable
          quickTimes={['20:30', '21:00', '21:30', '22:00', '22:30', '23:00']} suggestedTime="21:00"
          disabled={settingTime} onChange={value => {
            setSettingTime(true)
            void call('configure', { reflectionReminderTime: value || null }).catch(() => {}).finally(() => setSettingTime(false))
          }}
          renderTrigger={({ toggle, ref, triggerAttrs }) => <button type="button" ref={ref} {...triggerAttrs}
            onClick={toggle} disabled={settingTime} className="cursor-pointer rounded-lg border-0 bg-[var(--tb-surface-2)] px-3 py-1.5 text-[13px] text-[var(--tb-text)]">
            {time || '已关闭'}
          </button>} />
      </div>
    </section>
  </div>
}

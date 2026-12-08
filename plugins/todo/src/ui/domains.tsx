import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Button, Card, ConfirmDialog, IconButton, Input, Select, Tabs, Textarea } from '@toolbox/ui'
import { addDays } from '../dates'
import { live, moods, moodLabels } from '../model'
import type { Habit, Journal, LedgerEntry, Thought } from '../model'
import { Icon } from './icons'
import { PageTitle, Section, appendGroup, contentText, dividers, errorText, localDate, muted, triggerLabels } from './shared'
import type { Call, Open, ViewProps } from './shared'

const quiet = '!min-h-7 !gap-1 !px-2 !text-[12px]'
const ghost = '!border-transparent !bg-transparent !shadow-none hover:!bg-[var(--tb-surface-subtle)]'
const number = 'shrink-0 text-[13px] font-semibold text-[var(--tb-text)] tabular-nums'
const signed = (points: number) => (points > 0 ? '+' : '') + String(points)
const preview = (body: string) => body.slice(0, 160).trim().replace(/\s+/g, ' ')

type Reflection = Pick<Journal, 'mood' | 'energyLevel' | 'tomorrowOneThing'>
type Writing = Reflection & Pick<Thought, 'title' | 'content' | 'pinned'>
type ReadingEntry = Writing & { id: string; kind: 'thought' | 'journal'; date: string; dateTime: string; updatedAt: number }
const noReflection: Reflection = { mood: null, energyLevel: null, tomorrowOneThing: '' }
const reflectionOf = (item: Journal): Reflection => ({ mood: item.mood, energyLevel: item.energyLevel, tomorrowOneThing: item.tomorrowOneThing })
const thoughtWriting = (item: Thought): Writing => ({ title: item.title, content: item.content, pinned: item.pinned, ...noReflection })
const journalWriting = (item: Journal): Writing => ({ title: item.title, content: item.content, pinned: false, ...reflectionOf(item) })
const moodOptions = [{ value: '', label: '心情未设' }, ...moods.map(value => ({ value, label: moodLabels[value] }))]
const energyOptions = [{ value: '', label: '精力未设' }, ...[1, 2, 3, 4, 5].map(n => ({ value: String(n), label: `精力 ${n}/5` }))]

function thoughtEntry(item: Thought): ReadingEntry {
  const timestamp = new Date(item.updatedAt)
  const validDate = Number.isFinite(timestamp.getTime())
  return { ...thoughtWriting(item), id: item.id, kind: 'thought', updatedAt: item.updatedAt,
    date: validDate ? localDate.format(timestamp) : '', dateTime: validDate ? timestamp.toISOString() : '' }
}
const journalEntry = (item: Journal): ReadingEntry => ({ ...journalWriting(item), id: item.id, kind: 'journal',
  updatedAt: item.updatedAt, date: item.dateKey, dateTime: item.dateKey })

type SavePhase = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'
type Revision<T> = { value: T; stamp: number }

// Only send changed fields, so the writer and quick reflection can update the same journal independently.
function useWritingDraft<T extends object>(source: Revision<T>, save: (patch: Partial<T>) => Promise<Revision<T> | undefined>, validate?: (value: T) => string) {
  const [value, setValue] = useState(source.value)
  const [phase, setPhase] = useState<SavePhase>('idle')
  const [error, setError] = useState('')
  const sourceRef = useRef(source)
  const dirty = useRef<Partial<T>>({})
  const inflight = useRef<Partial<T> | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const mounted = useRef(false)
  const saver = useRef(save)
  saver.current = save
  const validator = useRef(validate)
  validator.current = validate
  const updateValue = useCallback(() => {
    if (mounted.current) setValue({ ...sourceRef.current.value, ...inflight.current, ...dirty.current })
  }, [])

  const flush = useCallback(async function flush() {
    clearTimeout(timer.current)
    timer.current = undefined
    if (inflight.current || Object.keys(dirty.current).length === 0) return
    const patch = dirty.current
    if ((Object.keys(patch) as (keyof T)[]).every(key => patch[key] === sourceRef.current.value[key])) {
      dirty.current = {}
      if (mounted.current) { setPhase('idle'); setError(''); updateValue() }
      return
    }
    const validation = validator.current?.({ ...sourceRef.current.value, ...patch })
    if (validation) {
      if (mounted.current) { setError(validation); setPhase('dirty') }
      return
    }
    dirty.current = {}
    inflight.current = patch
    if (mounted.current) { setPhase('saving'); setError('') }
    try {
      const saved = await saver.current(patch)
      if (saved && saved.stamp >= sourceRef.current.stamp) sourceRef.current = saved
    } catch (reason) {
      dirty.current = { ...patch, ...dirty.current }
      inflight.current = null
      if (mounted.current) { setError(errorText(reason)); setPhase('error') }
      return
    }
    inflight.current = null
    updateValue()
    if (Object.keys(dirty.current).length) {
      if (!timer.current) void flush()
    } else if (mounted.current) setPhase('saved')
  }, [updateValue])

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; void flush() }
  }, [flush])
  useEffect(() => {
    if (source.stamp <= sourceRef.current.stamp) return
    sourceRef.current = source
    updateValue()
  }, [source, updateValue])

  function change(patch: Partial<T>, debounce = true) {
    dirty.current = { ...dirty.current, ...patch }
    updateValue()
    setPhase('dirty')
    setError('')
    if (debounce) {
      clearTimeout(timer.current)
      timer.current = setTimeout(() => { void flush() }, 400)
    }
  }
  return { value, phase, error, change, flush }
}

function WritingStatus({ phase, error, flush }: { phase: SavePhase; error: string; flush: () => Promise<void> }) {
  return <div className="flex min-w-0 flex-wrap items-center gap-1.5">
    <span role="status" className={'text-[11px] ' + (error ? 'text-[var(--tb-danger)]' : 'text-[var(--tb-muted)]')}>
      {error || (phase === 'dirty' ? '编辑中' : phase === 'saving' ? '保存中…' : phase === 'saved' ? '已保存' : '自动保存')}
    </span>
    {phase === 'error' && <Button tone="quiet" className={quiet} onClick={() => { void flush() }}>重试</Button>}
  </div>
}

function JournalTemplates({ open }: { open: Open }) {
  return <div aria-label="日记模板" className="flex min-w-0 flex-wrap gap-1.5">
    <Button tone="quiet" className={quiet} onClick={() => open({ type: 'journal', template: 'review' })}>复盘</Button>
    <Button tone="quiet" className={quiet} onClick={() => open({ type: 'journal', template: 'weekly' })}>周报</Button>
    <Button tone="quiet" className={quiet} onClick={() => open({ type: 'journal' })}>自由记录</Button>
  </div>
}

function useEveningReflection({ state, call }: Pick<ViewProps, 'state' | 'call'>) {
  const entry = state.docs.journals.entries.find(e => live(e) && e.dateKey === state.today)
  const entryRef = useRef(entry)
  if (entry && (!entryRef.current || entry.updatedAt >= entryRef.current.updatedAt)) entryRef.current = entry
  return useWritingDraft({ value: entry ? reflectionOf(entry) : noReflection, stamp: entry?.updatedAt ?? -1 }, async patch => {
    const current = entryRef.current
    const next = { ...(current ? reflectionOf(current) : noReflection), ...patch }
    const hasReflection = Boolean(next.mood || next.energyLevel !== null || next.tomorrowOneThing.trim())
    if (!current && !hasReflection) return undefined
    // Name real quick reflections, including an existing metadata-only entry whose last field is being cleared.
    const needsTitle = !current || (!current.title.trim() && !current.content.trim() && !hasReflection)
    const saved = await call('saveJournal', { upsertByDate: true, dateKey: state.today,
      ...(current ? { id: current.id } : {}), ...(needsTitle ? { title: `${state.today} 日复盘` } : {}), ...patch }) as Journal
    entryRef.current = saved
    return { value: reflectionOf(saved), stamp: saved.updatedAt }
  })
}

function EveningReflectionBar({ writing }: { writing: ReturnType<typeof useEveningReflection> }) {
  const { mood, energyLevel, tomorrowOneThing } = writing.value
  const chip = '!min-h-6 !px-1.5 !py-0 !text-[11px] '
  const selected = '!bg-[var(--tb-nav-active)] !font-semibold !text-[var(--tb-text)]'
  return <section data-evening-reflection-bar className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2">
    <h3 className="m-0 text-[12px] font-semibold text-[var(--tb-text)]">30 秒晚间复盘</h3>
    <div role="group" aria-label="心情" className="flex min-w-0 flex-wrap items-center gap-0.5">
      {moods.map(m => <Button key={m} tone="quiet" aria-pressed={mood === m} className={chip + (mood === m ? selected : '')}
        onClick={() => { writing.change({ mood: mood === m ? null : m }, false); void writing.flush() }}>{moodLabels[m]}</Button>)}
    </div>
    <div role="group" aria-label="精力" className="flex items-center gap-0.5">
      <span className="mr-1 text-[11px] text-[var(--tb-muted)]">精力</span>
      {[1, 2, 3, 4, 5].map(n => <Button key={n} tone="quiet" aria-pressed={energyLevel === n} aria-label={`${n} 级精力`}
        className={chip + 'tabular-nums ' + (energyLevel === n ? selected : '')}
        onClick={() => { writing.change({ energyLevel: energyLevel === n ? null : n }, false); void writing.flush() }}>{n}</Button>)}
    </div>
    <Input aria-label="明天最重要的一件事" value={tomorrowOneThing} placeholder="明天最重要的一件事…"
      className={ghost + ' min-w-[min(160px,100%)] flex-1 !py-1 !text-[12px]'}
      onChange={e => writing.change({ tomorrowOneThing: e.target.value }, false)} onBlur={() => { void writing.flush() }}
      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }} />
    {writing.phase !== 'idle' && <WritingStatus {...writing} />}
  </section>
}

function WritingDetail({ item, call, open }: { item: ReadingEntry; call: Call; open: Open }) {
  const { id, kind } = item
  const isThought = kind === 'thought'
  const writing = useWritingDraft<Writing>({ value: item, stamp: item.updatedAt }, async patch => {
    if (isThought) {
      const saved = await call('saveThought', { id, ...patch }) as Thought
      return { value: thoughtWriting(saved), stamp: saved.updatedAt }
    }
    const saved = await call('saveJournal', { id, ...patch }) as Journal
    return { value: journalWriting(saved), stamp: saved.updatedAt }
  }, value => isThought ? value.title.trim() ? '' : '请填写主题标题'
    : value.title.trim() || value.content.trim() || value.mood || value.energyLevel != null || value.tomorrowOneThing.trim() ? '' : '请保留至少一项日记内容')
  const { value, change, flush } = writing
  const flushOnBlur = () => { void flush() }
  return <div data-thinking-reader className="grid min-w-0 grid-cols-1 gap-2.5 border-0 border-t border-solid border-[var(--tb-border)] pt-2 @min-[760px]/workspace:border-0 @min-[760px]/workspace:border-l @min-[760px]/workspace:pt-0 @min-[760px]/workspace:pl-4">
    <article className="grid max-w-[72ch] min-w-0 grid-cols-1 gap-2.5">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        {item.date && <time dateTime={item.dateTime} className="text-[12px] text-[var(--tb-muted)] tabular-nums">{item.date}</time>}
        <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1.5">
          <WritingStatus {...writing} />
          {isThought && <IconButton label={value.pinned ? '取消星标' : '星标'} aria-pressed={value.pinned}
            onClick={() => change({ pinned: !value.pinned })}>
            <Icon name="star" filled={value.pinned} />
          </IconButton>}
          <IconButton label="记录选项" title="记录选项（日期或删除）" onClick={() => { void flush().then(() => open({ type: kind, id })) }}><Icon name="settings" /></IconButton>
        </div>
      </div>
      <Input aria-label={isThought ? '主题标题' : '日记标题'} value={value.title} placeholder={isThought ? '主题标题' : '无标题日记'}
        onChange={e => change({ title: e.target.value })} onBlur={flushOnBlur}
        className={ghost + ' !px-1 !py-1 !font-[family-name:var(--tb-display)] !text-[22px] !leading-snug !font-semibold'} />
      {!isThought && <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <Select aria-label="心情" className="!w-auto rounded-full !px-2 !py-1 !text-[12px]" options={moodOptions} value={value.mood ?? ''}
          onValueChange={next => change({ mood: (next || null) as Journal['mood'] })} />
        <Select aria-label="精力" className="!w-auto rounded-full !px-2 !py-1 !text-[12px]" options={energyOptions} value={value.energyLevel == null ? '' : String(value.energyLevel)}
          onValueChange={next => change({ energyLevel: next ? Number(next) : null })} />
        <Input aria-label="明天最重要的一件事" value={value.tomorrowOneThing} placeholder="明天最重要的一件事…"
          className={ghost + ' min-w-[min(160px,100%)] flex-1 !py-1 !text-[12px]'}
          onChange={e => change({ tomorrowOneThing: e.target.value })} onBlur={flushOnBlur} />
      </div>}
      <Textarea aria-label="正文（Markdown）" rows={5} autoGrow maxHeight={720} value={value.content} placeholder="写下你的想法… 支持 Markdown。"
        className={ghost + ' !px-1 !py-2 !text-[14px] !leading-[1.75]'} onChange={e => change({ content: e.target.value })} onBlur={flushOnBlur} />
    </article>
  </div>
}

export function Thinking(props: ViewProps & {
  mode: string
  onMode: (mode: string) => void
  selectedIds: { thought: string; journal: string }
  onSelectId: (kind: 'thought' | 'journal', id: string) => void
}) {
  return <ThinkingWorkspace key={props.state.today} {...props} />
}

function ThinkingWorkspace({ state, call, open, mode, onMode, selectedIds, onSelectId }: Parameters<typeof Thinking>[0]) {
  const thoughts = useMemo(() => state.docs.thoughts.thoughts.filter(live)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt).map(thoughtEntry), [state.docs.thoughts.thoughts])
  const journals = useMemo(() => state.docs.journals.entries.filter(live)
    .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt - a.createdAt).map(journalEntry), [state.docs.journals.entries])
  const journalGroups = useMemo(() => {
    const groups = new Map<string, ReadingEntry[]>()
    for (const entry of journals) appendGroup(groups, entry.date.slice(0, 7), entry)
    return groups
  }, [journals])
  const kind = mode === 'journal' ? 'journal' : 'thought'
  const journalMode = kind === 'journal'
  const reflection = useEveningReflection({ state, call })
  const flushReflection = reflection.flush
  useEffect(() => { if (!journalMode) void flushReflection() }, [journalMode, flushReflection])
  const records = journalMode ? journals : thoughts
  const current = records.find(item => item.id === selectedIds[kind]) ?? records[0]
  const currentId = current?.id
  useEffect(() => {
    if (currentId && selectedIds[kind] !== currentId) onSelectId(kind, currentId)
  }, [currentId, kind, onSelectId, selectedIds])

  function indexRow(item: ReadingEntry) {
    const active = currentId === item.id
    const snippet = preview(item.content || item.tomorrowOneThing)
    return <button key={item.id} type="button" aria-pressed={active} onClick={() => onSelectId(kind, item.id)}
      className={'grid w-full min-w-0 cursor-pointer grid-cols-1 gap-0.5 rounded-[7px] border-0 px-2 py-1.5 text-left font-[inherit] text-[var(--tb-text)] '
        + (active ? 'bg-[var(--tb-nav-active)]' : 'bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
      <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold">
        {item.pinned && <Icon name="star" filled className="size-3 shrink-0 text-[var(--tb-muted)]" />}
        <span className="truncate">{item.title || '无标题日记'}</span>
      </span>
      {snippet && <span className="truncate text-[12px] text-[var(--tb-muted)]">{snippet}</span>}
      {item.date && <time dateTime={item.dateTime} className="text-[11px] text-[var(--tb-subtle)] tabular-nums">{item.date}</time>}
    </button>
  }
  const pane = <div className="grid min-w-0 grid-cols-1 gap-3">
    {journalMode && <>
      <JournalTemplates open={open} />
      <EveningReflectionBar writing={reflection} />
    </>}
    <div className={'grid min-w-0 grid-cols-1 items-start gap-3.5 ' + (current ? '@min-[760px]/workspace:grid-cols-[248px_minmax(0,1fr)]' : '')}>
      <aside data-thinking-index className="grid min-w-0 grid-cols-1 content-start gap-1.5">
        <div className="flex min-w-0 items-center justify-between gap-2 px-2">
          <h3 className="m-0 text-[12px] font-semibold text-[var(--tb-muted)]">{journalMode ? '日记' : '主题'}</h3>
          <IconButton label={journalMode ? '新建日记' : '新建主题'} onClick={() => open({ type: kind })}><Icon name="plus" /></IconButton>
        </div>
        <div className="grid max-h-40 min-w-0 grid-cols-1 content-start gap-0.5 overflow-y-auto overscroll-contain @min-[760px]/workspace:max-h-[min(68dvh,42rem)]">
          {!records.length ? <p className={muted + ' px-2 py-1'}>{journalMode ? '从一个模板开始，或写下今天的心情。' : '新建一个主题，记下值得思考的事。'}</p>
            : !journalMode ? thoughts.map(indexRow) : [...journalGroups].map(([month, entries]) => <section key={month} className="grid min-w-0 grid-cols-1 gap-0.5">
              <h4 className="m-0 px-2 py-0.5 text-[11px] font-semibold text-[var(--tb-subtle)] tabular-nums">{month}</h4>
              {entries.map(indexRow)}
            </section>)}
        </div>
      </aside>
      {current && <WritingDetail key={kind + ':' + current.id} item={current} {...{ call, open }} />}
    </div>
  </div>
  return <div className="@container/workspace min-w-0">
    <div className="grid min-w-0 grid-cols-1 items-center gap-3 @min-[760px]/workspace:grid-cols-[minmax(0,1fr)_auto] [&>[role=tabpanel]]:col-span-full [&>[role=tabpanel]]:min-w-0">
      <PageTitle>思考与复盘</PageTitle>
      <Tabs label="思考和日记" value={kind} onChange={onMode} items={[
        { id: 'thought', label: '主题思考', content: pane }, { id: 'journal', label: '每日复盘', content: pane },
      ]} />
    </div>
  </div>
}

const weekdayOf = (day: string) => new Date(day + 'T00:00:00Z').getUTCDay()
function habitRun(item: Habit, today: string) {
  const dates = new Set(item.completedDates)
  if (item.frequencyKind === 'weeklyCount') {
    const monday = addDays(today, -((weekdayOf(today) + 6) % 7))
    const count = (start: string) => Array.from({ length: 7 }, (_, i) => dates.has(addDays(start, i))).filter(Boolean).length
    const thisWeek = count(monday)
    const target = Math.max(1, item.weeklyTarget)
    let streak = 0
    for (let week = thisWeek >= target ? monday : addDays(monday, -7); count(week) >= target; week = addDays(week, -7)) streak++
    return `本周 ${thisWeek}/${target} 次 · 连续 ${streak} 周`
  }
  const due = (day: string) => item.frequencyKind === 'daily' || item.weekdays.includes(weekdayOf(day))
  if (item.frequencyKind === 'weekdays' && !item.weekdays.length) return '连续 0 次'
  let day = today
  if (due(day) && !dates.has(day)) day = addDays(day, -1)
  let streak = 0
  for (;; day = addDays(day, -1)) {
    if (!due(day)) continue
    if (!dates.has(day)) break
    streak++
  }
  return `连续 ${streak} ${item.frequencyKind === 'daily' ? '天' : '次'}`
}

function Habits({ state, call, open, toast }: ViewProps) {
  const [showArchived, setShowArchived] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const habits = state.docs.todos.habits.filter(live)
  const shown = habits.filter(habit => habit.archived === showArchived)
  async function mutate(id: string, method: string, patch: object, message: string) {
    if (busy) return
    setBusy(id)
    try { await call(method, { id, ...patch }); toast?.(message) }
    catch { /* RPC wrapper shows the error */ }
    finally { setBusy(null) }
  }
  return <Card className="min-w-0 !p-3.5">
    <Section title="每日习惯打卡" actions={<div className="flex min-w-0 flex-wrap items-center gap-1">
      {habits.some(h => h.archived) && <Button tone="quiet" className={quiet} aria-pressed={showArchived} onClick={() => setShowArchived(v => !v)}>
        {showArchived ? '返回打卡' : '已归档'}
      </Button>}
      <Button tone="quiet" className={quiet} onClick={() => open({ type: 'habit' })}><Icon name="plus" />新建习惯</Button>
    </div>}>
      {shown.length > 0 ? <div className={dividers}>{shown.map(habit => {
        const checked = habit.completedDates.includes(state.today)
        return <div key={habit.id} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 py-2">
          <div className={contentText}>
            <div className="text-[14px] font-semibold text-[var(--tb-text)]">{habit.name}</div>
            <div className="text-[12px] text-[var(--tb-muted)] tabular-nums">{habitRun(habit, state.today)}</div>
          </div>
          {!habit.archived && <Button disabled={busy !== null} tone={checked ? 'quiet' : 'neutral'} aria-pressed={checked} className={quiet}
            onClick={() => { void mutate(habit.id, 'checkHabit', { day: state.today }, checked ? '已取消今日打卡' : '已完成今日打卡') }}>
            {checked && <Icon name="check" />}{checked ? '已打卡' : '打卡'}
          </Button>}
          <Button disabled={busy !== null} tone="quiet" className={quiet} onClick={() => {
            void mutate(habit.id, 'saveHabit', { archived: !habit.archived }, habit.archived ? '已恢复习惯' : '已归档习惯')
            if (habit.archived && shown.length === 1) setShowArchived(false)
          }}>{habit.archived ? '恢复' : '归档'}</Button>
          <IconButton label={'编辑 ' + habit.name} onClick={() => open({ type: 'habit', id: habit.id })}><Icon name="edit" /></IconButton>
        </div>
      })}</div> : <p className={muted}>{showArchived ? '暂无已归档习惯' : '还没有习惯，添加一个每天想坚持的小行动。'}</p>}
    </Section>
  </Card>
}

export function Points({ state, call, open, toast }: ViewProps) {
  const data = state.docs.rewards
  const [revoking, setRevoking] = useState<LedgerEntry | null>(null)
  const [revokeBusy, setRevokeBusy] = useState(false)
  const { rules, rewards, balance } = useMemo(() => ({ rules: data.rules.filter(live), rewards: data.rewards.filter(live),
    balance: Math.max(0, data.ledger.reduce((sum, row) => sum + (row.revokedAt === null ? row.pointsDelta : 0), 0)),
  }), [data])
  async function revoke() {
    if (!revoking || revokeBusy) return
    setRevokeBusy(true)
    try { await call('revoke', { id: revoking.id }); setRevoking(null); toast?.('已撤销这笔积分') }
    catch { /* RPC wrapper shows the error */ }
    finally { setRevokeBusy(false) }
  }
  return <div className="@container/workspace min-w-0">
    <div className="grid min-w-0 grid-cols-1 gap-3.5">
      <PageTitle>积分与习惯</PageTitle>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 @min-[860px]/workspace:grid-cols-[minmax(0,1fr)_320px]">
        <div data-points-summary className="grid min-w-0 grid-cols-1 gap-3">
          <Card className="flex min-w-0 flex-wrap items-center justify-between gap-3 !px-4 !py-2.5">
            <div className="flex min-w-0 items-baseline gap-2.5">
              <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-muted)]">积分余额</h3>
              <span className="font-[family-name:var(--tb-display)] text-[26px] leading-none font-semibold text-[var(--tb-text)] tabular-nums [overflow-wrap:anywhere]">{balance}</span>
              <span className="text-[12px] font-semibold text-[var(--tb-warm)]">分</span>
            </div>
            {state.canSeed && <Button className={quiet} onClick={() => { void call('seed') }}>载入默认规则与奖励</Button>}
          </Card>
          <Habits {...{ state, call, open, toast }} />
          <Card className="min-w-0 !p-3.5">
            <Section title="积分规则" actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'rule' })}><Icon name="plus" />新建规则</Button>}>
              {rules.length ? <div className={dividers}>{rules.map(rule => <div key={rule.id} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 py-2">
                <div className={contentText + ' min-w-20'}>
                  <div className="text-[14px] font-semibold text-[var(--tb-text)]">{rule.name}</div>
                  <div className="mt-0.5 text-[12px] text-[var(--tb-muted)]">{triggerLabels[rule.triggerKind]}{rule.dailyLimit ? `，每日 ${rule.dailyLimit} 次` : ''}</div>
                </div>
                <div className="flex max-w-full flex-wrap items-center gap-1.5">
                  <span className={number}>{signed(rule.points)}</span>
                  {rule.triggerKind === 'manual_action' && <Button tone="neutral" className={quiet} disabled={!rule.enabled} onClick={() => { void call('earn', { id: rule.id }) }}>打卡</Button>}
                  <Button tone="quiet" className={quiet} aria-pressed={rule.enabled} aria-label={`${rule.enabled ? '停用' : '启用'} ${rule.name}`}
                    onClick={() => { void call('saveRule', { id: rule.id, enabled: !rule.enabled }) }}>{rule.enabled ? '已启用' : '已停用'}</Button>
                  <IconButton label={'编辑 ' + rule.name} onClick={() => open({ type: 'rule', id: rule.id })}><Icon name="edit" /></IconButton>
                </div>
              </div>)}</div> : <p className={muted}>暂无积分规则</p>}
            </Section>
          </Card>
          <Card className="min-w-0 !p-3.5">
            <Section title="奖励兑换" actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'reward' })}><Icon name="plus" />新建奖励</Button>}>
              {rewards.length ? <div className={dividers}>{rewards.map(item => <div key={item.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
                <div className={contentText}>
                  <div className="text-[14px] font-semibold text-[var(--tb-text)]">{item.name}</div>
                  {item.note && <p className={muted + ' mt-0.5 whitespace-pre-wrap'}>{item.note}</p>}
                </div>
                <span className={number}>{signed(-item.cost)}</span>
                <Button tone="neutral" className={quiet} disabled={!item.enabled || balance < item.cost} onClick={() => { void call('redeem', { id: item.id }) }}>兑换</Button>
                <IconButton label={'编辑 ' + item.name} onClick={() => open({ type: 'reward', id: item.id })}><Icon name="edit" /></IconButton>
              </div>)}</div> : <p className={muted}>暂无奖励</p>}
            </Section>
          </Card>
        </div>
        <Card data-points-ledger className="min-w-0 !p-3.5">
          <Section title="积分明细">
            {data.ledger.length ? <div className={'max-h-[min(68dvh,42rem)] overflow-y-auto overscroll-contain pr-1 ' + dividers}>{data.ledger.map(item => <div key={item.id} className="flex min-w-0 items-start gap-2 py-2">
              <div className={contentText}>
                <div className="whitespace-pre-wrap text-[13px] font-semibold text-[var(--tb-text)]">{item.title}</div>
                <time dateTime={item.dayKey} className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{item.dayKey}</time>
                {item.detail && <div className="mt-0.5 whitespace-pre-wrap text-[12px] text-[var(--tb-muted)]">{item.detail}</div>}
              </div>
              <span className={'pt-0.5 text-right text-[13px] font-semibold tabular-nums ' + (item.revokedAt !== null ? 'text-[var(--tb-subtle)] line-through' : 'text-[var(--tb-text)]')}>{signed(item.pointsDelta)}</span>
              <div className="flex w-[62px] shrink-0 justify-end">
                {item.revokedAt === null ? <Button tone="quiet" className={quiet} aria-label={'撤销 ' + item.title} onClick={() => setRevoking(item)}>撤销</Button>
                  : <span className="pt-0.5 text-[12px] whitespace-nowrap text-[var(--tb-muted)]">{item.sourceKey && item.revokedAt === item.createdAt ? '重复' : '已撤销'}</span>}
              </div>
            </div>)}</div> : <p className={muted}>暂无积分明细</p>}
          </Section>
        </Card>
      </div>
    </div>
    {revoking && <ConfirmDialog open size="sm" title="撤销这笔积分？" description={`${revoking.title}（${signed(revoking.pointsDelta)} 分）将不再计入余额。`}
      confirmLabel={revokeBusy ? '撤销中…' : '确认撤销'} cancelLabel="取消"
      onClose={() => { if (!revokeBusy) setRevoking(null) }} onConfirm={() => { void revoke() }} />}
  </div>
}

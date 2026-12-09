import { useEffect, useRef, useState } from 'react'
import { Button, IconButton, Textarea, TimePicker } from '@toolbox/ui'
import { addDays } from '../dates'
import { live } from '../model'
import type { Journal, ReflectionTopic, Snapshot } from '../model'
import { DragGrip, DropLine, useSortableList } from './dnd'
import { Icon } from './icons'
import { appendGroup, formatWeekday, muted, PointBadge, quiet, reveal, Section, signedPoints } from './shared'
import type { Call, ViewProps } from './shared'
import { useWritingDraft, WritingStatus } from './writing'

export const activeTopics = (state: Snapshot) => state.docs.journals.reflectionTopics.filter(topic => live(topic) && !topic.archived)
const reflectionEntries = (state: Snapshot) => state.docs.journals.entries.filter(row => live(row) && row.topicId !== null)

function formatPromptCue(prompt: string) {
  return prompt.split(/\r?\n/).map(line => line.trim()).filter(Boolean).join(' · ')
}

export function ReflectionField({ state, call, topic, date, compact }: {
  state: Snapshot; call: Call; topic: ReflectionTopic; date: string; compact?: boolean
}) {
  const entry = reflectionEntries(state).find(row => row.topicId === topic.id && row.dateKey === date)
  const writing = useWritingDraft({ value: { content: entry?.content ?? '' }, stamp: entry?.updatedAt ?? 0 }, async patch => {
    const saved = await call('saveReflectionEntry', { dateKey: date, topicId: topic.id, content: patch.content ?? '' }) as Journal
    return { value: { content: saved.content }, stamp: saved.updatedAt }
  })
  const filled = Boolean(writing.value.content.trim())
  const settled = state.docs.rewards.ledger.find(row => row.revokedAt === null && row.sourceKey === 'reflection:' + topic.id + ':' + date + ':custom')
  const promptCue = topic.prompt.trim()

  if (compact) {
    return <article data-reflection-topic={topic.id}
      className={'grid min-w-0 gap-1.5 rounded-[10px] border border-solid p-2.5 transition-[border-color,background-color] duration-150 ' +
        (filled
          ? 'border-[var(--tb-success-border)] bg-[var(--tb-success-surface)]/40'
          : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]')}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <h4 className="m-0 min-w-0 flex-1 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere]">{topic.name}</h4>
        <PointBadge points={settled?.pointsDelta ?? topic.points} />
        {filled ? <span className="inline-flex items-center gap-1 rounded-full bg-[var(--tb-success-surface)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--tb-success)]">
          <Icon name="check" className="size-3" />
          {settled ? '已计分' : '已记录'}
        </span> : <IconButton label={'标记已完成 ' + topic.name} title="标记已完成" className="!size-6 !min-h-6 !p-0" onClick={() => {
          writing.change({ content: '今日已复盘' }, false)
          void writing.flush()
        }}><span aria-hidden="true" className="size-3.5 shrink-0 rounded-full border-[1.5px] border-solid border-[var(--tb-checkbox-border)] transition-colors hover:border-[var(--tb-success)]" /></IconButton>}
      </div>
      {promptCue && <p className="m-0 text-[11.5px] leading-[1.45] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{formatPromptCue(promptCue)}</p>}
      <Textarea aria-label={topic.name + ' 反思正文'} autoGrow rows={2} maxHeight={260}
        className="w-full min-w-0 !border-[var(--tb-border)] !bg-[var(--tb-surface)] !px-2.5 !py-1.5 !text-[13px] !leading-[1.55]"
        placeholder="写下今天的记录…" value={writing.value.content}
        onChange={e => writing.change({ content: e.currentTarget.value })} onBlur={() => { void writing.flush() }} />
      {writing.phase === 'error' && <WritingStatus {...writing} />}
    </article>
  }

  return <article data-reflection-topic={topic.id}
    className={'grid min-w-0 gap-2.5 rounded-[12px] border border-solid p-4 shadow-[var(--tb-shadow-sm)] transition-[border-color] duration-150 ' +
      (filled ? 'border-[var(--tb-success-border)] bg-[var(--tb-surface)]' : 'border-[var(--tb-border)] bg-[var(--tb-surface)]')}>
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
      <h3 className="m-0 min-w-0 flex-1 font-[family-name:var(--tb-display)] text-[15.5px] font-semibold tracking-[-0.01em] text-[var(--tb-text)] [overflow-wrap:anywhere]">{topic.name}</h3>
      <PointBadge points={settled?.pointsDelta ?? topic.points} size="md" />
      <span className={'inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] leading-tight font-semibold ' +
        (settled
          ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
          : filled
            ? 'bg-[var(--tb-surface-2)] text-[var(--tb-text)]'
            : 'bg-[var(--tb-surface-subtle)] text-[var(--tb-subtle)]')}>
        {filled && <Icon name="check" className="size-3" />}
        {settled ? '已计分' : filled ? '已填写' : '未填写'}
      </span>
      {!filled && <IconButton label={'标记已完成 ' + topic.name} title="标记已完成" className="!size-7 !min-h-7 !p-0" onClick={() => {
        writing.change({ content: '今日已复盘' }, false)
        void writing.flush()
      }}><span aria-hidden="true" className="size-4 shrink-0 rounded-full border-[1.5px] border-solid border-[var(--tb-checkbox-border)] transition-colors hover:border-[var(--tb-success)]" /></IconButton>}
    </div>
    {promptCue && <p className="m-0 border-0 border-l-2 border-solid border-[var(--tb-warm)]/45 pl-2.5 text-[12.5px] leading-[1.55] whitespace-pre-wrap text-[var(--tb-muted)] [overflow-wrap:anywhere]">{promptCue}</p>}
    <Textarea aria-label={topic.name + ' 反思正文'} autoGrow rows={3} maxHeight={440}
      className="w-full min-w-0 !border-[var(--tb-border)] !bg-[var(--tb-surface-subtle)] !px-3 !py-2.5 !text-[14px] !leading-[1.7] focus:!bg-[var(--tb-surface)]"
      placeholder="写下今天的想法、观察或一件值得记住的事…" value={writing.value.content}
      onChange={e => writing.change({ content: e.currentTarget.value })} onBlur={() => { void writing.flush() }} />
    {(writing.phase === 'error' || writing.phase === 'saving' || writing.phase === 'saved') && <WritingStatus {...writing} />}
  </article>
}

const REFLECTION_QUICK_TIMES = ['20:30', '21:00', '21:30', '22:00', '22:30', '23:00'] as const

function ReflectionReminderControl({ time, call, variant = 'compact' }: {
  time: string | null; call: Call; variant?: 'compact' | 'header'
}) {
  const [busy, setBusy] = useState(false)
  const commit = (next: string) => {
    const normalized = next || null
    if (normalized === time) return
    setBusy(true)
    void call('configure', { reflectionReminderTime: normalized }).catch(() => {}).finally(() => setBusy(false))
  }
  return <TimePicker name="reflectionReminderTime" value={time ?? ''} clearable disabled={busy}
    quickTimes={REFLECTION_QUICK_TIMES} suggestedTime="21:30" onChange={commit}
    aria-label={time ? `每日反思提醒 ${time}，点击修改或清除` : '设置每日反思提醒'}
    renderTrigger={({ open, toggle, ref, triggerAttrs }) => {
      if (variant === 'header') {
        return <button ref={ref} type="button" disabled={busy} {...triggerAttrs}
          data-reflection-reminder={time ?? 'unset'}
          title={time ? `每日 ${time} 反思提醒，点击修改或清除` : '设置每日反思提醒'}
          onClick={toggle}
          className={'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-solid px-2.5 font-[inherit] text-[12px] leading-none font-medium tabular-nums transition-[background-color,border-color,color] duration-150 disabled:cursor-default disabled:opacity-55 ' +
            (open
              ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
              : time
                ? 'border-[var(--tb-warm-border)]/75 bg-[var(--tb-warm-surface)]/55 text-[var(--tb-text)] hover:border-[var(--tb-warm-border)] hover:bg-[var(--tb-warm-surface)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]')}>
          <Icon name={time ? 'clock' : 'bell'} className={'size-3.5 ' + (time || open ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-muted)]')} />
          <span>{time ? `每日 ${time}` : '每日提醒'}</span>
        </button>
      }
      if (!time) {
        return <button ref={ref} type="button" disabled={busy} {...triggerAttrs}
          data-reflection-reminder="unset"
          title="设置每日反思提醒"
          onClick={toggle}
          className={'grid size-6 shrink-0 cursor-pointer place-items-center rounded-[7px] border-0 p-0 transition-[background-color,color] duration-150 disabled:cursor-default disabled:opacity-55 ' +
            (open
              ? 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
              : 'bg-transparent text-[var(--tb-muted)] hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]')}>
          <Icon name="bell" className="size-3.5" />
        </button>
      }
      return <button ref={ref} type="button" disabled={busy} {...triggerAttrs}
        data-reflection-reminder={time}
        title={`每日 ${time} 反思提醒，点击修改或清除`}
        onClick={toggle}
        className={'inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-solid px-2 font-[inherit] text-[11px] leading-none font-medium tabular-nums transition-[background-color,border-color,color] duration-150 disabled:cursor-default disabled:opacity-55 ' +
          (open
            ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]'
            : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]')}>
        <Icon name="clock" className={'size-3 ' + (open ? 'text-[var(--tb-warm)]' : 'text-[var(--tb-warm)]/85')} />
        <span>{time}</span>
      </button>
    }} />
}

export function TodayReflections({ state, call, open, manage, focusRequest = 0 }: ViewProps & { manage: () => void; focusRequest?: number }) {
  const topics = activeTopics(state)
  const containerRef = useRef<HTMLDivElement>(null)
  const handledFocus = useRef(0)

  useEffect(() => {
    if (focusRequest <= handledFocus.current) return
    handledFocus.current = focusRequest
    const frame = requestAnimationFrame(() => {
      const root = containerRef.current
      if (!root) return
      root.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      const textareas = [...root.querySelectorAll<HTMLTextAreaElement>('textarea')]
      const target = textareas.find(el => !el.value.trim()) ?? textareas[0] ?? root.querySelector<HTMLElement>('button')
      target?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [focusRequest])

  return <div ref={containerRef} data-today-reflections className="min-w-0">
    <Section title="今晚反思" actions={<div className="flex shrink-0 items-center gap-1">
      <ReflectionReminderControl time={state.settings.reflectionReminderTime} call={call} variant="compact" />
      {topics.length > 0 && <Button tone="quiet" className={quiet} onClick={manage}>管理 →</Button>}
    </div>}>
      {topics.length ? <div className="grid min-w-0 gap-2.5">
        {topics.map(topic => <ReflectionField key={state.today + topic.id} {...{ topic, state, call }} date={state.today} compact />)}
      </div> : <Button tone="quiet" className={quiet + ' justify-self-start'} onClick={() => open({ type: 'topic' })}><Icon name="plus" />添加反思主题</Button>}
    </Section>
  </div>
}

function formatDate(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  return year + '年' + month + '月' + day + '日'
}

export function Reflections({ state, call, open, focusRequest = 0 }: ViewProps & { focusRequest?: number }) {
  const [selection, setSelection] = useState<string>()
  const sectionRef = useRef<HTMLElement>(null)
  const handledFocus = useRef(0)

  useEffect(() => {
    if (focusRequest <= handledFocus.current) return
    handledFocus.current = focusRequest
    setSelection(state.today)
    const frame = requestAnimationFrame(() => {
      const root = sectionRef.current
      if (!root) return
      const textareas = [...root.querySelectorAll<HTMLTextAreaElement>('textarea')]
      const target = textareas.find(el => !el.value.trim()) ?? textareas[0]
      target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      target?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [focusRequest, state.today])
  const allTopics = state.docs.journals.reflectionTopics.filter(live)
  const topics = activeTopics(state)
  const topicSortable = useSortableList('topic:all', allTopics.map(t => t.id), nextIds => {
    void call('reorder', { kind: 'topic', ids: nextIds }).catch(() => {})
  })
  const byDay = new Map<string, Journal[]>([[state.today, []]])
  for (const row of reflectionEntries(state)) appendGroup(byDay, row.dateKey, row)
  const selected = selection && byDay.has(selection) ? selection : state.today
  const months = new Map<string, string[]>()
  for (const date of [...byDay.keys()].filter(day => day !== state.today).sort().reverse()) appendGroup(months, date.slice(0, 7), date)
  const earned = state.docs.rewards.ledger.filter(row => row.revokedAt === null && row.dayKey === selected && row.sourceKey?.startsWith('reflection:'))
    .reduce((sum, row) => sum + row.pointsDelta, 0)
  const selectedEntries = byDay.get(selected) ?? []
  const shownTopics = selected === state.today ? topics : [...topics, ...allTopics.filter(topic => topic.archived && selectedEntries.some(row => row.topicId === topic.id))]
  const missing = selectedEntries.filter(row => !allTopics.some(topic => topic.id === row.topicId) && row.content.trim())

  const filledCountFor = (date: string) => new Set(
    byDay.get(date)?.filter(row => row.content.trim() && topics.some(topic => topic.id === row.topicId)).map(row => row.topicId)
  ).size

  const recent14 = Array.from({ length: 14 }, (_, i) => addDays(state.today, -(13 - i)))

  const dateButton = (date: string) => {
    const filled = filledCountFor(date)
    const complete = topics.length > 0 && filled >= topics.length
    const active = selected === date
    return <button type="button" key={date} data-reflection-date={date} aria-pressed={active}
      className={'flex min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[8px] border border-solid px-2.5 py-1.5 text-left font-[inherit] text-[13px] transition-[background-color,border-color,box-shadow] duration-150 ' +
        (active
          ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
          : 'border-transparent bg-transparent text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)]')}
      onClick={() => setSelection(date)}>
      <span className="flex min-w-0 items-center gap-2">
        <span aria-hidden="true" className={'size-1.5 shrink-0 rounded-full ' + (complete ? 'bg-[var(--tb-success)]' : filled > 0 ? 'bg-[var(--tb-warm)]' : 'bg-[var(--tb-border-strong)]')} />
        <span className="truncate">{date === state.today ? '今天' : date.slice(5)}</span>
      </span>
      <span className={'text-[11px] font-medium tabular-nums ' + (complete ? 'text-[var(--tb-success)]' : 'text-[var(--tb-muted)]')}>
        {filled}/{topics.length}
      </span>
    </button>
  }

  return <div data-reflections-view className="grid min-w-0 items-start gap-5 @min-[700px]/workspace:grid-cols-[248px_minmax(0,1fr)]">
    <aside className="grid min-w-0 gap-3.5">
      <div className="rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5 shadow-[var(--tb-shadow-sm)]">
        <Section title="反思主题" count={allTopics.length} actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'topic' })}><Icon name="plus" />新建</Button>}>
          {allTopics.length === 0 && <p className={muted + ' text-[12.5px]'}>还没有主题</p>}
          <div className="grid min-w-0 gap-0.5">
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
                <PointBadge points={topic.points} />
                <IconButton label={'编辑主题 ' + topic.name} className={'!size-6 !min-h-6 !p-0 ' + reveal} onClick={() => open({ type: 'topic', id: topic.id })}><Icon name="edit" className="size-3.5" /></IconButton>
              </div>
            })}
          </div>
        </Section>
      </div>

      <div className="grid min-w-0 gap-3 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-3.5 shadow-[var(--tb-shadow-sm)]">
        <Section title="近 14 天节奏">
          <div className="grid grid-cols-7 gap-1" role="group" aria-label="近 14 天反思完成分布">
            {recent14.map(day => {
              const filled = filledCountFor(day)
              const hasEntries = byDay.has(day)
              const complete = topics.length > 0 && filled >= topics.length
              const active = day === selected
              return <button key={day} type="button" title={`${day} · ${filled}/${topics.length}`}
                disabled={!hasEntries}
                onClick={() => { if (hasEntries) setSelection(day) }}
                className={'grid h-6.5 w-full place-items-center rounded-[6px] border border-solid font-[inherit] text-[11px] tabular-nums transition-colors ' +
                  (hasEntries ? 'cursor-pointer ' : 'cursor-default opacity-50 ') +
                  (active ? 'border-[var(--tb-warm)] ring-2 ring-[var(--tb-warm-surface)] ' : 'border-transparent ') +
                  (complete
                    ? 'bg-[var(--tb-success-surface)] font-semibold text-[var(--tb-success)]'
                    : filled > 0
                      ? 'bg-[var(--tb-warm-surface)] font-medium text-[var(--tb-warm)]'
                      : 'bg-[var(--tb-surface-subtle)] text-[var(--tb-subtle)]')}>
                {Number(day.slice(8))}
              </button>
            })}
          </div>
        </Section>

        <div className="border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-3">
          <Section title="历史日期">
            <div className="grid min-w-0 gap-0.5">
              {dateButton(state.today)}
              <div className="grid max-h-[34vh] min-w-0 gap-2.5 overflow-auto pr-0.5">
                {[...months].map(([month, dates]) => <div className="grid min-w-0 gap-0.5" key={month}>
                  <div className="px-2.5 pt-1.5 pb-0.5 text-[11px] font-medium tabular-nums text-[var(--tb-subtle)]">{month}</div>
                  {dates.map(dateButton)}
                </div>)}
              </div>
            </div>
          </Section>
        </div>
      </div>
    </aside>

    <section ref={sectionRef} className="grid min-w-0 gap-3.5">
      <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-baseline gap-2.5">
          <h1 className="m-0 font-[family-name:var(--tb-display)] text-[20px] leading-[1.25] font-semibold tracking-[-0.02em] text-[var(--tb-text)] [overflow-wrap:anywhere]">
            {formatDate(selected)}
          </h1>
          <span className="text-[13px] font-medium text-[var(--tb-muted)]">
            {formatWeekday(selected)} · {selected === state.today ? '今日反思' : '历史反思'}
          </span>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ReflectionReminderControl time={state.settings.reflectionReminderTime} call={call} variant="header" />
          <span data-reflection-total
            className={'inline-flex items-center rounded-full border border-solid px-2.5 py-1 text-[12.5px] leading-none font-semibold tabular-nums ' +
              (earned > 0
                ? 'border-[var(--tb-gold-border)] bg-[var(--tb-gold-surface)] text-[var(--tb-gold)]'
                : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)]')}>
            {earned ? signedPoints(earned) : '0 分'}
          </span>
        </div>
      </header>

      <div className="grid min-w-0 gap-3.5">
        {shownTopics.map(topic => <ReflectionField key={selected + topic.id} {...{ state, call, topic }} date={selected} />)}
        {missing.map(entry => <article key={entry.id} className="grid min-w-0 gap-2 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-4 shadow-[var(--tb-shadow-sm)]">
          <h3 className="m-0 text-[14.5px] font-semibold [overflow-wrap:anywhere]">{entry.title}</h3>
          <p className={muted + ' whitespace-pre-wrap [overflow-wrap:anywhere]'}>{entry.content}</p>
        </article>)}
        {!shownTopics.length && !missing.length && <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[12px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)]">
          <div className="grid gap-0.5">
            <h3 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">开始每日反思</h3>
            <p className={muted + ' !text-[12.5px]'}>新建一个反思主题（如饮食、运动、工作流），每天花几分钟沉淀经验。</p>
          </div>
          <Button tone="primary" onClick={() => open({ type: 'topic' })}><Icon name="plus" />新建主题</Button>
        </div>}
      </div>
    </section>
  </div>
}

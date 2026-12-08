import { useState } from 'react'
import { Button, IconButton, Textarea } from '@toolbox/ui'
import { live } from '../model'
import type { Journal, ReflectionTopic, Snapshot } from '../model'
import { Icon } from './icons'
import { appendGroup, muted, PointBadge, quiet, Section, signedPoints } from './shared'
import type { Call, ViewProps } from './shared'
import { useWritingDraft, WritingStatus } from './writing'

export const activeTopics = (state: Snapshot) => state.docs.journals.reflectionTopics.filter(topic => live(topic) && !topic.archived)
const reflectionEntries = (state: Snapshot) => state.docs.journals.entries.filter(row => live(row) && row.topicId !== null)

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
  return <article data-reflection-topic={topic.id} className={'grid min-w-0 gap-2 ' + (compact ? 'py-2' : 'rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] p-4')}>
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <h3 className="m-0 min-w-0 flex-1 text-[14px] font-semibold [overflow-wrap:anywhere]">{topic.name}</h3>
      <PointBadge points={settled?.pointsDelta ?? topic.points} />
      {compact && filled && <Icon name="check" className="size-3.5 text-[var(--tb-muted)]" />}
      {!compact && <span className="text-[11px] text-[var(--tb-muted)]">{settled ? '已计分' : filled ? '已填写' : '未填写'}</span>}
      {!filled && <IconButton label={'标记已完成 ' + topic.name} title="标记已完成" className={quiet + ' !px-1'} onClick={() => {
        writing.change({ content: '今日已复盘' }, false)
        void writing.flush()
      }}><span aria-hidden="true" className="size-3.5 rounded-full border border-solid border-[var(--tb-checkbox-border)]" /></IconButton>}
    </div>
    {!compact && topic.prompt && <p className={muted + ' whitespace-pre-wrap [overflow-wrap:anywhere]'}>{topic.prompt}</p>}
    <Textarea aria-label={topic.name + ' 反思正文'} autoGrow rows={compact ? 2 : 4} maxHeight={420}
      className={'w-full min-w-0 !text-[13px] ' + (compact ? '!bg-[var(--tb-bg)]' : '!bg-transparent')}
      placeholder={compact && topic.prompt ? topic.prompt : '写下今天的想法…'} value={writing.value.content}
      onChange={e => writing.change({ content: e.currentTarget.value })} onBlur={() => { void writing.flush() }} />
    {writing.phase === 'error' && <WritingStatus {...writing} />}
  </article>
}

export function TodayReflections({ state, call, open, manage }: ViewProps & { manage: () => void }) {
  const topics = activeTopics(state)
  return <Section title="今晚反思" actions={topics.length > 0 && <Button tone="quiet" className={quiet} onClick={manage}>去管理主题 →</Button>}>
    {topics.length ? <div className="grid min-w-0 divide-y divide-[var(--tb-border)]">
      {topics.map(topic => <ReflectionField key={state.today + topic.id} {...{ topic, state, call }} date={state.today} compact />)}
    </div> : <Button tone="quiet" className={quiet + ' justify-self-start'} onClick={() => open({ type: 'topic' })}><Icon name="plus" />添加反思主题</Button>}
  </Section>
}

function formatDate(date: string) {
  const [year, month, day] = date.split('-').map(Number)
  return year + '年' + month + '月' + day + '日'
}

export function Reflections({ state, call, open }: ViewProps) {
  const [selection, setSelection] = useState<string>()
  const allTopics = state.docs.journals.reflectionTopics.filter(live)
  const topics = activeTopics(state)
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
  const dateButton = (date: string) => {
    const filled = new Set(byDay.get(date)?.filter(row => row.content.trim() && topics.some(topic => topic.id === row.topicId)).map(row => row.topicId)).size
    return <button type="button" key={date} data-reflection-date={date} aria-pressed={selected === date}
      className={'flex min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border-0 px-2 py-1.5 text-left text-[13px] text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)] ' + (selected === date ? 'bg-[var(--tb-nav-active)]' : 'bg-transparent')}
      onClick={() => setSelection(date)}>{date === state.today ? '今天' : date.slice(5)}<span className="text-[11px] tabular-nums text-[var(--tb-muted)]">{filled}/{topics.length}</span></button>
  }
  return <div data-reflections-view className="grid min-w-0 items-start gap-x-7 gap-y-6 @min-[680px]/workspace:grid-cols-[236px_minmax(0,1fr)]">
    <aside className="grid min-w-0 gap-5 @min-[680px]/workspace:border-0 @min-[680px]/workspace:border-r @min-[680px]/workspace:border-solid @min-[680px]/workspace:border-[var(--tb-border)] @min-[680px]/workspace:pr-4">
      <Section title="反思主题" actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'topic' })}><Icon name="plus" />新建主题</Button>}>
        {allTopics.length === 0 && <p className={muted}>还没有主题</p>}
        {allTopics.map(topic => <div key={topic.id} className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-[13px]">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{topic.name}{topic.archived && <small className="ml-1 text-[var(--tb-muted)]">已归档</small>}</span>
          <PointBadge points={topic.points} />
          <IconButton label={'编辑主题 ' + topic.name} className={quiet} onClick={() => open({ type: 'topic', id: topic.id })}><Icon name="edit" /></IconButton>
        </div>)}
      </Section>
      <Section title="历史日期">
        {dateButton(state.today)}
        <div className="grid max-h-[38vh] min-w-0 gap-3 overflow-auto">
          {[...months].map(([month, dates]) => <div className="grid min-w-0 gap-0.5" key={month}>
            <div className="px-2 py-1 text-[11px] tabular-nums text-[var(--tb-muted)]">{month}</div>{dates.map(dateButton)}
          </div>)}
        </div>
      </Section>
    </aside>
    <section className="grid min-w-0 gap-3">
      <header className="mb-1 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="m-0 text-lg font-semibold [overflow-wrap:anywhere]">{formatDate(selected)} · {selected === state.today ? '今日反思' : '反思'}</h2>
        <span data-reflection-total className={muted}>{earned ? signedPoints(earned) : '0 分'}</span>
      </header>
      {shownTopics.map(topic => <ReflectionField key={selected + topic.id} {...{ state, call, topic }} date={selected} />)}
      {missing.map(entry => <article key={entry.id} className="grid min-w-0 gap-2 rounded-[10px] border border-solid border-[var(--tb-border)] p-4">
        <h3 className="m-0 text-sm font-semibold [overflow-wrap:anywhere]">{entry.title}</h3><p className={muted + ' whitespace-pre-wrap [overflow-wrap:anywhere]'}>{entry.content}</p>
      </article>)}
      {!shownTopics.length && !missing.length && <p className={muted}>新建一个主题，就能开始每日记录。</p>}
    </section>
  </div>
}

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Badge, Button, Card, Checkbox, IconButton, Input, Tabs } from '@toolbox/ui'
import { live, moods, moodLabels } from '../model'
import type { Journal, Thought } from '../model'
import { Icon } from './icons'
import { PageTitle, Section, appendGroup, contentText, dividers, localDate, muted, triggerLabels } from './shared'
import type { Call, Open, ViewProps } from './shared'

type ReadingEntry = {
  id: string; kind: 'thought' | 'journal'; title: string; content: string; preview: string; date: string; dateTime: string
  pinned?: boolean; mood?: Journal['mood']; energyLevel?: number | null; tomorrowOneThing?: string
}

const preview = (body: string) => body.slice(0, 160).trim().replace(/\s+/g, ' ')
function thoughtEntry(item: Thought): ReadingEntry {
  const timestamp = new Date(item.updatedAt)
  const validDate = Number.isFinite(timestamp.getTime())
  return { id: item.id, kind: 'thought', title: item.title, content: item.content, preview: preview(item.content), pinned: item.pinned,
    date: validDate ? localDate.format(timestamp) : '', dateTime: validDate ? timestamp.toISOString() : '' }
}
const journalEntry = (item: Journal): ReadingEntry => ({
  id: item.id, kind: 'journal', title: item.title || '无标题日记', content: item.content,
  preview: preview(item.content), date: item.dateKey, dateTime: item.dateKey,
  mood: item.mood, energyLevel: item.energyLevel, tomorrowOneThing: item.tomorrowOneThing,
})

const readerQuery = '(min-width: 900px)'
function subscribeReader(listener: () => void) {
  const query = matchMedia(readerQuery)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}
const isWideReader = () => matchMedia(readerQuery).matches

function Star({ item, call }: { item: ReadingEntry; call: Call }) {
  return <IconButton label={item.pinned ? '取消星标' : '星标'} aria-pressed={item.pinned}
    className={item.pinned ? '!text-[var(--tb-warm)]' : '!text-[var(--tb-subtle)] hover:!text-[var(--tb-text)]'} onClick={() => { void call('saveThought', { id: item.id, pinned: !item.pinned }) }}>
    <Icon name="star" filled={item.pinned} />
  </IconButton>
}

function JournalTemplates({ open }: { open: Open }) {
  return <div aria-label="日记模板" className="flex min-w-0 flex-wrap gap-1.5">
    <Button onClick={() => open({ type: 'journal', template: 'review' })}>复盘</Button>
    <Button onClick={() => open({ type: 'journal', template: 'weekly' })}>周报</Button>
    <Button onClick={() => open({ type: 'journal' })}><Icon name="plus" />自由记录</Button>
  </div>
}

function EveningReflectionBar({ state, call, toast }: { state: ViewProps['state']; call: Call; toast?: (text: string) => void }) {
  const todayEntry = useMemo(
    () => state.docs.journals.entries.find(e => live(e) && e.dateKey === state.today),
    [state.docs.journals.entries, state.today],
  )
  const [mood, setMood] = useState<Journal['mood']>(todayEntry?.mood ?? null)
  const [energy, setEnergy] = useState<number | null>(todayEntry?.energyLevel ?? null)
  const [tomorrow, setTomorrow] = useState(todayEntry?.tomorrowOneThing ?? '')

  const draftRef = useRef({ mood, energy, tomorrow })
  draftRef.current = { mood, energy, tomorrow }
  const entryRef = useRef(todayEntry)
  entryRef.current = todayEntry
  const dirtyRef = useRef({ mood: false, energy: false, tomorrow: false })
  const chainRef = useRef(Promise.resolve())

  useEffect(() => {
    if (!dirtyRef.current.mood) setMood(todayEntry?.mood ?? null)
    if (!dirtyRef.current.energy) setEnergy(todayEntry?.energyLevel ?? null)
    if (!dirtyRef.current.tomorrow) setTomorrow(todayEntry?.tomorrowOneThing ?? '')
  }, [todayEntry?.id, todayEntry?.mood, todayEntry?.energyLevel, todayEntry?.tomorrowOneThing])

  function enqueueSave(showToast: boolean) {
    const snap = { ...draftRef.current }
    chainRef.current = chainRef.current.then(async () => {
      try {
        const current = entryRef.current
        const title = current?.title?.trim() || `${state.today} 日复盘`
        const content = current?.content?.trim() || (snap.tomorrow.trim() ? `明日最重要的一件事：${snap.tomorrow.trim()}` : `${state.today} 每日复盘`)
        const saved = await call('saveJournal', {
          ...(current ? { id: current.id } : {}),
          dateKey: state.today,
          title,
          content,
          mood: snap.mood,
          energyLevel: snap.energy,
          tomorrowOneThing: snap.tomorrow,
        }) as Journal | undefined
        if (saved && saved.id) entryRef.current = saved
        if (draftRef.current.mood === snap.mood) dirtyRef.current.mood = false
        if (draftRef.current.energy === snap.energy) dirtyRef.current.energy = false
        if (draftRef.current.tomorrow === snap.tomorrow) dirtyRef.current.tomorrow = false
        if (showToast) toast?.('晚间复盘已保存')
      } catch { /* RPC wrapper shows toast */ }
    })
  }

  return <div data-evening-reflection-bar className="flex flex-wrap items-center gap-2 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-3 py-2">
    <span className="text-[12px] font-semibold text-[var(--tb-warm)]">30 秒晚间复盘</span>
    <div className="flex flex-wrap gap-1">
      {moods.map(m => <button key={m} type="button" aria-pressed={mood === m}
        onClick={() => {
          const next = mood === m ? null : m
          dirtyRef.current.mood = true
          draftRef.current.mood = next
          setMood(next)
          enqueueSave(false)
        }}
        className={'cursor-pointer rounded-[6px] border border-solid px-1.5 py-0.5 font-[inherit] text-[11px] transition-colors ' +
          (mood === m ? 'border-[var(--tb-warm)]/45 bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]' : 'border-[var(--tb-border)] bg-[var(--tb-surface)] text-[var(--tb-muted)]')}>
        {moodLabels[m]}
      </button>)}
    </div>
    <div className="flex items-center gap-1">
      <span className="text-[11px] text-[var(--tb-muted)]">精力</span>
      {[1, 2, 3, 4, 5].map(n => <button key={n} type="button" aria-pressed={energy === n}
        onClick={() => {
          dirtyRef.current.energy = true
          draftRef.current.energy = n
          setEnergy(n)
          enqueueSave(false)
        }}
        className={'grid size-5 cursor-pointer place-items-center rounded-full border border-solid font-[family-name:var(--tb-mono)] text-[10px] ' +
          (energy !== null && n <= energy ? 'border-[var(--tb-warm)] bg-[var(--tb-warm)] text-[var(--tb-accent-fg)]' : 'border-[var(--tb-border-strong)] bg-[var(--tb-surface)] text-[var(--tb-muted)]')}>
        {n}
      </button>)}
    </div>
    <Input aria-label="明日最重要的一件事" value={tomorrow} onChange={e => {
      dirtyRef.current.tomorrow = true
      draftRef.current.tomorrow = e.target.value
      setTomorrow(e.target.value)
    }}
      placeholder="明天最重要的一件事…" className="min-w-[160px] flex-1 !py-1 !text-[12px]"
      onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); enqueueSave(true) } }} />
    <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => enqueueSave(true)}>保存</Button>
  </div>
}

function ReadingDetail({ item, call, open }: { item: ReadingEntry; call: Call; open: Open }) {
  return <article className="max-w-[64ch] min-w-0 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12px] text-[var(--tb-muted)] tabular-nums">
        {item.date && <time dateTime={item.dateTime}>{item.date}</time>}
        {item.mood && <Badge tone="warm">{moodLabels[item.mood]}</Badge>}
        {item.energyLevel != null && <Badge>精力 {item.energyLevel}/5</Badge>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {item.kind === 'thought' && <Star {...{ item, call }} />}
        <Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[13px]" onClick={() => open({ type: item.kind, id: item.id })}><Icon name="edit" />编辑</Button>
      </div>
    </div>
    <h3 className="m-0 mt-2 border-0 border-b border-solid border-[var(--tb-border)] pb-3 font-[family-name:var(--tb-display)] text-[20px] leading-snug font-semibold text-[var(--tb-text)] min-[900px]:text-[22px]">{item.title}</h3>
    {item.tomorrowOneThing && <div className="mt-3 rounded-[8px] border border-solid border-[var(--tb-focus-border)] bg-[var(--tb-focus-surface)] px-3 py-2 text-[13px]">
      <span className="font-semibold text-[var(--tb-warm)]">明日最重要的一件事：</span>
      <span className="text-[var(--tb-text)]">{item.tomorrowOneThing}</span>
    </div>}
    <p className="m-0 mt-3.5 whitespace-pre-wrap text-[14px] leading-[1.75] text-[var(--tb-text)]/90">{item.content || '还没有正文'}</p>
  </article>
}

export function Thinking({ state, call, open, toast, mode, onMode, selectedIds, onSelectId }: ViewProps & {
  mode: string
  onMode: (mode: string) => void
  selectedIds: { thought: string; journal: string }
  onSelectId: (kind: 'thought' | 'journal', id: string) => void
}) {
  const thoughts = useMemo(() => state.docs.thoughts.thoughts.filter(live)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt).map(thoughtEntry), [state.docs.thoughts.thoughts])
  const journals = useMemo(() => {
    const rows = state.docs.journals.entries.filter(live).sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt - a.createdAt)
    const journalsByMonth = new Map<string, ReadingEntry[]>()
    const entriesById = new Map<string, ReadingEntry>()
    for (const item of rows) {
      const entry = journalEntry(item)
      entriesById.set(item.id, entry)
      appendGroup(journalsByMonth, item.dateKey.slice(0, 7), entry)
    }
    return { journalsByMonth, entriesById }
  }, [state.docs.journals.entries])
  const thoughtsById = useMemo(() => new Map(thoughts.map(item => [item.id, item])), [thoughts])
  const kind = mode === 'journal' ? 'journal' : 'thought'
  const journalMode = kind === 'journal'
  const wide = useSyncExternalStore(subscribeReader, isWideReader)
  const records = journalMode ? journals.entriesById : thoughtsById
  const current = records.get(selectedIds[kind])

  function indexRow(item: ReadingEntry) {
    const active = current?.id === item.id
    return <div key={item.id} className="min-w-0 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] min-[900px]:rounded-none min-[900px]:border-0 min-[900px]:bg-transparent">
      <div className={'flex min-w-0 items-start gap-1 rounded-[8px] p-1 transition-[background-color,transform] duration-150 motion-reduce:transition-none active:scale-[0.99] ' + (active ? 'bg-[var(--tb-nav-active)]' : 'hover:bg-[var(--tb-nav-hover)]')}>
        <button type="button" aria-pressed={wide ? active : undefined} aria-expanded={!wide ? active : undefined}
          onClick={() => onSelectId(kind, !wide && active ? '' : item.id)}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-1.5 rounded-[7px] border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] text-[var(--tb-text)]">
          {!wide && <Icon name="chevron" className={'mt-0.5 ' + (active ? 'rotate-90' : '')} />}
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate text-[14px] font-semibold text-[var(--tb-text)]">{item.title}</span>
            {item.preview && <span className="truncate text-[12px] text-[var(--tb-muted)]">{item.preview}</span>}
            {item.date && <time dateTime={item.dateTime} className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{item.date}</time>}
          </span>
        </button>
        {item.kind === 'thought' && <Star {...{ item, call }} />}
      </div>
      {!wide && active && <div className="min-w-0 border-0 border-t border-solid border-[var(--tb-border)] p-3.5"><ReadingDetail {...{ item, call, open }} /></div>}
    </div>
  }
  const pane = <div className="grid min-w-0 gap-3">
    {journalMode && <EveningReflectionBar state={state} call={call} toast={toast} />}
    <div className="grid min-w-0 items-start gap-3.5 min-[900px]:grid-cols-[264px_minmax(0,1fr)]">
      {!wide && journalMode && <JournalTemplates open={open} />}
      <div data-thinking-index className="grid min-w-0 content-start gap-2 min-[900px]:min-h-[440px] min-[900px]:max-h-[min(70dvh,44rem)] min-[900px]:overflow-y-auto min-[900px]:overscroll-contain min-[900px]:rounded-[var(--tb-radius)] min-[900px]:border min-[900px]:border-solid min-[900px]:border-[var(--tb-border)] min-[900px]:bg-[var(--tb-surface)] min-[900px]:p-1.5 min-[900px]:shadow-[var(--tb-shadow-sm)]">
        {records.size === 0 ? <p className={muted + ' p-2.5'}>{journalMode ? '还没有每日复盘' : '还没有思考主题'}</p> : journalMode
          ? [...journals.journalsByMonth].map(([month, entries]) => <section className="grid min-w-0 gap-1.5 min-[900px]:gap-0.5" key={month}>
            <h3 className="m-0 px-2 pt-1.5 pb-0.5 text-[12px] font-semibold text-[var(--tb-subtle)] tabular-nums">{month}</h3>
            <div className="grid min-w-0 gap-1.5 min-[900px]:gap-0.5">{entries.map(indexRow)}</div>
          </section>) : <div className="grid min-w-0 gap-1.5 min-[900px]:gap-0.5">{thoughts.map(indexRow)}</div>}
      </div>
      {wide && <Card data-thinking-reader className="grid min-h-[440px] min-w-0 content-start gap-4 !p-5">
        {journalMode && <JournalTemplates open={open} />}
        {current ? <ReadingDetail item={current} {...{ call, open }} /> : <div className="flex min-h-56 max-w-[60ch] flex-col items-start justify-center gap-2.5">
          <span className="grid size-9 place-items-center rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]"><Icon name={journalMode ? 'journal' : 'thinking'} /></span>
          <p className={muted}>{records.size ? journalMode ? '选择一篇复盘开始阅读' : '选择一个主题开始阅读' : journalMode ? '可以从模板开始写复盘，或使用上方 30 秒极简复盘' : '新建一个主题，记下值得思考的事'}</p>
        </div>}
      </Card>}
    </div>
  </div>
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 min-[900px]:grid-cols-[minmax(0,1fr)_auto_auto] [&>[role=tabpanel]]:col-span-full [&>[role=tabpanel]]:min-w-0 [&>[role=tablist]]:row-start-2 min-[900px]:[&>[role=tablist]]:row-start-1 min-[900px]:[&>[role=tablist]]:col-start-2">
    <PageTitle>思考与复盘</PageTitle>
    <Button className="col-start-2 justify-self-end min-[900px]:col-start-3" onClick={() => open({ type: kind })}><Icon name="plus" />新建</Button>
    <Tabs label="思考和日记" value={mode} onChange={onMode} items={[
      { id: 'thought', label: '主题思考', content: pane }, { id: 'journal', label: '每日复盘', content: pane },
    ]} />
  </div>
}

const signed = (points: number) => (points > 0 ? '+' : '') + String(points)

export function Points({ state, call, open }: ViewProps) {
  const data = state.docs.rewards
  const { rules, rewards, balance } = useMemo(() => ({ rules: data.rules.filter(live), rewards: data.rewards.filter(live),
    balance: Math.max(0, data.ledger.reduce((sum, row) => sum + (row.revokedAt === null ? row.pointsDelta : 0), 0)),
  }), [data])
  return <div className="grid min-w-0 gap-3.5">
    <PageTitle>积分与习惯</PageTitle>
    <div className="grid min-w-0 items-start gap-4 min-[1020px]:grid-cols-[minmax(0,1fr)_320px]">
      <div data-points-summary className="grid min-w-0 gap-3">
        <Card className="flex min-w-0 flex-wrap items-center justify-between gap-3 !px-4 !py-2.5">
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h3 className="m-0 text-[13px] font-semibold text-[var(--tb-muted)]">积分余额</h3>
            <span className="font-[family-name:var(--tb-display)] text-[26px] leading-none font-semibold text-[var(--tb-text)] tabular-nums [overflow-wrap:anywhere]">{balance}</span>
            <span className="text-[12px] font-semibold text-[var(--tb-warm)]">分</span>
          </div>
          {state.canSeed && <Button className="!min-h-7 !px-2.5 !py-1 !text-[12px]" onClick={() => { void call('seed') }}>载入默认规则与奖励</Button>}
        </Card>
        <Card className="min-w-0 !p-3.5">
          <Section title="积分规则" actions={<span className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{rules.length} 条</span>}>
            {rules.length ? <div className={dividers}>{rules.map(rule => <div key={rule.id} className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 py-2">
              <div className={contentText + ' min-w-20'}>
                <div className="text-[14px] font-semibold text-[var(--tb-text)]">{rule.name}</div>
                <div className="mt-0.5 text-[12px] text-[var(--tb-muted)]">{triggerLabels[rule.triggerKind]}{rule.dailyLimit ? '，每日 ' + rule.dailyLimit + ' 次' : ''}</div>
              </div>
              <div className="flex max-w-full shrink-0 items-center gap-2">
                <Badge tone={rule.points < 0 ? 'danger' : 'success'}>{signed(rule.points)}</Badge>
                {rule.triggerKind === 'manual_action' && <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" disabled={!rule.enabled} onClick={() => { void call('earn', { id: rule.id }) }}>打卡</Button>}
                <Checkbox aria-label={'启用 ' + rule.name} className="shrink-0" checked={rule.enabled}
                  onChange={event => { void call('saveRule', { id: rule.id, enabled: event.target.checked }) }} />
                <IconButton label={'编辑 ' + rule.name} onClick={() => open({ type: 'rule', id: rule.id })}><Icon name="edit" /></IconButton>
              </div>
            </div>)}</div> : <p className={muted}>暂无积分规则</p>}
          </Section>
        </Card>
        <Card className="min-w-0 !p-3.5">
          <Section title="奖励兑换" actions={<Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[12px]" onClick={() => open({ type: 'reward' })}><Icon name="plus" />新建奖励</Button>}>
            {rewards.length ? <div className={dividers}>{rewards.map(item => <div key={item.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
              <div className={contentText}>
                <div className="text-[14px] font-semibold text-[var(--tb-text)]">{item.name}</div>
                {item.note && <p className={muted + ' mt-0.5 whitespace-pre-wrap'}>{item.note}</p>}
              </div>
              <Badge tone="warm">{item.cost} 分</Badge>
              <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" disabled={!item.enabled || balance < item.cost} onClick={() => { void call('redeem', { id: item.id }) }}>兑换</Button>
              <IconButton label={'编辑 ' + item.name} onClick={() => open({ type: 'reward', id: item.id })}><Icon name="edit" /></IconButton>
            </div>)}</div> : <p className={muted}>暂无奖励</p>}
          </Section>
        </Card>
      </div>
      <Card data-points-ledger className="min-w-0 !p-3.5">
        <Section title="积分明细">
          {data.ledger.length ? <div className={dividers}>{data.ledger.map(item => <div key={item.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_54px] items-start gap-x-2 py-2">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <div className="whitespace-pre-wrap text-[14px] font-semibold text-[var(--tb-text)]">{item.title}</div>
              <time dateTime={item.dayKey} className="text-[12px] text-[var(--tb-subtle)] tabular-nums">{item.dayKey}</time>
              {item.detail && <div className="mt-0.5 whitespace-pre-wrap text-[12px] text-[var(--tb-muted)]">{item.detail}</div>}
            </div>
            <span className={'pt-0.5 text-right text-[14px] font-semibold tabular-nums ' + (item.revokedAt !== null ? 'text-[var(--tb-subtle)] line-through'
              : item.pointsDelta < 0 ? 'text-[var(--tb-danger)]' : 'text-[var(--tb-success)]')}>{signed(item.pointsDelta)}</span>
            <div className="flex justify-end">
              {item.revokedAt === null ? <IconButton label={'撤销 ' + item.title} onClick={() => { void call('revoke', { id: item.id }) }}><Icon name="undo" /></IconButton>
                : <Badge>{item.sourceKey && item.revokedAt === item.createdAt ? '重复' : '已撤销'}</Badge>}
            </div>
          </div>)}</div> : <p className={muted}>暂无积分明细</p>}
        </Section>
      </Card>
    </div>
  </div>
}

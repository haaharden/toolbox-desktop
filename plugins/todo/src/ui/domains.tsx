import { useMemo, useState, useSyncExternalStore } from 'react'
import { Badge, Button, Card, Checkbox, EmptyState, IconButton, Tabs } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Journal, Plan, Snapshot, Thought } from '../model'
import { Icon } from './icons'
import { PageTitle, Section, appendGroup, contentText, dividers, horizonLabels, localDate, moodLabels, muted, statusLabels, triggerLabels } from './shared'
import type { Call, Open, ViewProps } from './shared'

function indexPlans(data: Snapshot['docs']['todos']) {
  const plans = data.plans.filter(live).sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(planDone(a)) - Number(planDone(b)) || b.createdAt - a.createdAt)
  const ids = new Set(plans.map(item => item.id))
  const roots: Plan[] = []
  const subplansByParentId = new Map<string, Plan[]>()
  for (const plan of plans) {
    if (plan.parentId && plan.parentId !== plan.id && ids.has(plan.parentId)) appendGroup(subplansByParentId, plan.parentId, plan)
    else roots.push(plan)
  }
  const linkedTasks = new Map<string, { done: number; total: number }>()
  for (const task of data.todos) {
    if (!live(task) || task.parentId || !task.planId) continue
    const progress = linkedTasks.get(task.planId) ?? { done: 0, total: 0 }
    progress.total++
    if (task.done) progress.done++
    linkedTasks.set(task.planId, progress)
  }
  const progressById = new Map<string, number>()
  for (const plan of plans) {
    const tasks = linkedTasks.get(plan.id)
    const subplans = subplansByParentId.get(plan.id) ?? []
    const total = (tasks?.total ?? 0) + subplans.length + plan.milestones.length
    const complete = (tasks?.done ?? 0) + subplans.filter(planDone).length + plan.milestones.filter(item => item.done).length
    progressById.set(plan.id, planDone(plan) ? 100 : total ? Math.floor(complete * 100 / total) : Math.min(100, Math.max(0, plan.manualProgress ?? 0)))
  }
  return { roots, subplansByParentId, progressById }
}

function PlanRow({ plan, progress, call, open, child }: { plan: Plan; progress: number; call: Call; open: Open; child?: boolean }) {
  const done = planDone(plan)
  return <div className={'grid min-w-0 gap-2 ' + (child ? 'py-2' : '')}>
    <div data-plan-row className="flex min-w-0 items-start gap-2.5">
      <Checkbox shape="circle" className="mt-0.5 shrink-0" checked={done} aria-label={'完成规划 ' + plan.title}
        onChange={event => { void call('togglePlan', { id: plan.id, done: event.target.checked }) }} />
      <div className={contentText}>
        <h3 data-plan-title className={'m-0 min-w-0 whitespace-pre-wrap leading-snug font-semibold [overflow-wrap:anywhere] ' +
          (child ? 'text-[14px]' : 'text-[15px]') + (done ? ' text-[var(--tb-muted)] line-through' : ' text-[var(--tb-text)]')}>{plan.title}</h3>
        {plan.note && <p className={muted + ' mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]'}>{plan.note}</p>}
      </div>
      <div data-plan-tags className="flex max-w-[45%] shrink-0 flex-wrap justify-end gap-1">
        <Badge tone={done ? 'success' : plan.status === 'active' ? 'warm' : 'muted'}>{done ? '已完成' : statusLabels[plan.status]}</Badge>
        <Badge>{horizonLabels[plan.horizonType]}</Badge>
        {plan.periodKey && <Badge><span className="[overflow-wrap:anywhere]">{plan.periodKey}</span></Badge>}
      </div>
    </div>
    <div className="ml-[28px] flex items-center gap-2.5 text-[12px] text-[var(--tb-subtle)] tabular-nums">
      <div role="progressbar" aria-label={plan.title + ' 完成进度'} aria-valuenow={progress} className="h-[4px] min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
        <div className={'h-full rounded-full transition-[width] duration-300 ' + (done ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-warm)]')} style={{ width: `${progress}%` }} />
      </div>
      <span aria-hidden="true">{progress}%</span>
    </div>
    <div data-plan-actions className="ml-5 flex min-w-0 flex-wrap items-center gap-0.5">
      <Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[13px] !font-normal" onClick={() => { void call('sendPlan', { id: plan.id }) }}><Icon name="send" />发到今日</Button>
      {!child && !plan.parentId && <Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[13px] !font-normal" onClick={() => open({ type: 'plan', parent: plan.id })}><Icon name="plus" />子规划</Button>}
      <Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[13px] !font-normal" onClick={() => open({ type: 'plan', id: plan.id })}><Icon name="edit" />编辑</Button>
    </div>
  </div>
}

export function Plans({ state, call, open }: ViewProps) {
  const data = state.docs.todos
  const { roots, subplansByParentId, progressById } = useMemo(() => indexPlans(data), [data])
  return <div className="grid min-w-0 gap-3.5">
    <PageTitle>规划</PageTitle>
    <Card className="relative min-w-0 overflow-hidden !py-2.5 !pr-4 !pl-5 before:absolute before:inset-y-2.5 before:left-2.5 before:w-[3px] before:rounded-full before:bg-[var(--tb-warm)]">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 text-[12px] font-semibold text-[var(--tb-warm)]">阶段聚焦</h3>
          <p className="m-0 mt-1 whitespace-pre-wrap font-[family-name:var(--tb-display)] text-[15px] leading-snug font-semibold text-[var(--tb-text)] [overflow-wrap:anywhere] min-[840px]:text-[16px]">{data.stageFocus.text || '还没有阶段重点'}</p>
        </div>
        <Button tone="quiet" className="shrink-0 !min-h-7 !gap-1 !px-2 !text-[12px]" onClick={() => open({ type: 'focus' })}><Icon name="edit" />编辑重点</Button>
      </div>
    </Card>
    {roots.length ? <div data-plan-grid className="grid min-w-0 grid-cols-1 items-start gap-3 xl:grid-cols-2">
      {roots.map(plan => {
        const children = subplansByParentId.get(plan.id)
        return <Card key={plan.id} data-plan-card className="min-w-0 !p-3.5">
          <PlanRow {...{ plan, call, open }} progress={progressById.get(plan.id) ?? 0} />
          {children && <div className={'mt-2.5 border-0 border-t border-solid border-[var(--tb-border)] pl-3.5 ' + dividers}>
            {children.map(child => <PlanRow key={child.id} plan={child} {...{ call, open }} progress={progressById.get(child.id) ?? 0} child />)}
          </div>}
        </Card>
      })}
    </div> : <EmptyState title="还没有规划" action={<Button tone="primary" onClick={() => open({ type: 'plan' })}><Icon name="plus" />新建规划</Button>} />}
  </div>
}

type ReadingEntry = {
  id: string; kind: 'thought' | 'journal'; title: string; content: string; preview: string; date: string; dateTime: string
  pinned?: boolean; mood?: Journal['mood']
}

const preview = (body: string) => body.slice(0, 160).trim().replace(/\s+/g, ' ')
function thoughtEntry(item: Thought): ReadingEntry {
  const timestamp = new Date(item.updatedAt)
  const validDate = Number.isFinite(timestamp.getTime())
  return { id: item.id, kind: 'thought', title: item.title, content: item.content, preview: preview(item.content), pinned: item.pinned,
    date: validDate ? localDate.format(timestamp) : '', dateTime: validDate ? timestamp.toISOString() : '' }
}
const journalEntry = (item: Journal): ReadingEntry => ({ id: item.id, kind: 'journal', title: item.title || '无标题日记', content: item.content,
  preview: preview(item.content), date: item.dateKey, dateTime: item.dateKey, mood: item.mood })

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

function ReadingDetail({ item, call, open }: { item: ReadingEntry; call: Call; open: Open }) {
  return <article className="max-w-[64ch] min-w-0 [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-[12px] text-[var(--tb-muted)] tabular-nums">
        {item.date && <time dateTime={item.dateTime}>{item.date}</time>}
        {item.mood && <Badge tone="warm">{moodLabels[item.mood]}</Badge>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {item.kind === 'thought' && <Star {...{ item, call }} />}
        <Button tone="quiet" className="!min-h-7 !gap-1 !px-2 !text-[13px]" onClick={() => open({ type: item.kind, id: item.id })}><Icon name="edit" />编辑</Button>
      </div>
    </div>
    <h3 className="m-0 mt-2 border-0 border-b border-solid border-[var(--tb-border)] pb-3 font-[family-name:var(--tb-display)] text-[20px] leading-snug font-semibold text-[var(--tb-text)] min-[900px]:text-[22px]">{item.title}</h3>
    <p className="m-0 mt-3.5 whitespace-pre-wrap text-[14px] leading-[1.75] text-[var(--tb-text)]/90">{item.content || '还没有正文'}</p>
  </article>
}

export function Thinking({ state, call, open, mode, onMode }: ViewProps & { mode: string; onMode: (mode: string) => void }) {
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
  const [selected, setSelected] = useState({ thought: '', journal: '' })
  const kind = mode === 'journal' ? 'journal' : 'thought'
  const journalMode = kind === 'journal'
  const wide = useSyncExternalStore(subscribeReader, isWideReader)
  const records = journalMode ? journals.entriesById : thoughtsById
  const current = records.get(selected[kind])

  function indexRow(item: ReadingEntry) {
    const active = current?.id === item.id
    return <div key={item.id} className="min-w-0 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] min-[900px]:rounded-none min-[900px]:border-0 min-[900px]:bg-transparent">
      <div className={'flex min-w-0 items-start gap-1 rounded-[8px] p-1 transition-[background-color,transform] duration-150 motion-reduce:transition-none active:scale-[0.99] ' + (active ? 'bg-[var(--tb-nav-active)]' : 'hover:bg-[var(--tb-nav-hover)]')}>
        <button type="button" aria-pressed={wide ? active : undefined} aria-expanded={!wide ? active : undefined}
          onClick={() => setSelected(value => ({ ...value, [kind]: !wide && active ? '' : item.id }))}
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
  const pane = <div className="grid min-w-0 items-start gap-3.5 min-[900px]:grid-cols-[264px_minmax(0,1fr)]">
    {!wide && journalMode && <JournalTemplates open={open} />}
    <div data-thinking-index className="grid min-w-0 content-start gap-2 min-[900px]:min-h-[440px] min-[900px]:max-h-[min(74dvh,46rem)] min-[900px]:overflow-y-auto min-[900px]:overscroll-contain min-[900px]:rounded-[var(--tb-radius)] min-[900px]:border min-[900px]:border-solid min-[900px]:border-[var(--tb-border)] min-[900px]:bg-[var(--tb-surface)] min-[900px]:p-1.5 min-[900px]:shadow-[var(--tb-shadow-sm)]">
      {records.size === 0 ? <p className={muted + ' p-2.5'}>{journalMode ? '还没有日记' : '还没有思考主题'}</p> : journalMode
        ? [...journals.journalsByMonth].map(([month, entries]) => <section className="grid min-w-0 gap-1.5 min-[900px]:gap-0.5" key={month}>
          <h3 className="m-0 px-2 pt-1.5 pb-0.5 text-[12px] font-semibold text-[var(--tb-subtle)] tabular-nums">{month}</h3>
          <div className="grid min-w-0 gap-1.5 min-[900px]:gap-0.5">{entries.map(indexRow)}</div>
        </section>) : <div className="grid min-w-0 gap-1.5 min-[900px]:gap-0.5">{thoughts.map(indexRow)}</div>}
    </div>
    {wide && <Card data-thinking-reader className="grid min-h-[440px] min-w-0 content-start gap-4 !p-5">
      {journalMode && <JournalTemplates open={open} />}
      {current ? <ReadingDetail item={current} {...{ call, open }} /> : <div className="flex min-h-56 max-w-[60ch] flex-col items-start justify-center gap-2.5">
        <span className="grid size-9 place-items-center rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]"><Icon name={journalMode ? 'journal' : 'thinking'} /></span>
        <p className={muted}>{records.size ? journalMode ? '选择一篇日记开始阅读' : '选择一个主题开始阅读' : journalMode ? '可以从模板开始写日记' : '新建一个主题，记下值得思考的事'}</p>
      </div>}
    </Card>}
  </div>
  return <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 min-[900px]:grid-cols-[minmax(0,1fr)_auto_auto] [&>[role=tabpanel]]:col-span-full [&>[role=tabpanel]]:min-w-0 [&>[role=tablist]]:row-start-2 min-[900px]:[&>[role=tablist]]:row-start-1 min-[900px]:[&>[role=tablist]]:col-start-2">
    <PageTitle>思考</PageTitle>
    <Button className="col-start-2 justify-self-end min-[900px]:col-start-3" onClick={() => open({ type: kind })}><Icon name="plus" />新建</Button>
    <Tabs label="思考和日记" value={mode} onChange={onMode} items={[
      { id: 'thought', label: '主题思考', content: pane }, { id: 'journal', label: '日记', content: pane },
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
    <PageTitle>积分</PageTitle>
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

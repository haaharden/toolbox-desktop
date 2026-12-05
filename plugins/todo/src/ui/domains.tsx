import { useState } from 'react'
import { Badge, Button, Card, Checkbox, IconButton, Tabs } from '@toolbox/ui'
import { live, planDone } from '../model'
import type { Plan } from '../model'
import { Blank, Section, contentText, horizonLabels, moodLabels, muted, statusLabels, surface, triggerLabels } from './shared'
import type { ViewProps } from './shared'

function PlanRow({ plan, props, child }: { plan: Plan; props: ViewProps; child?: boolean }) {
  const { call, open } = props
  const done = planDone(plan)
  const completedText = done ? '已完成' : statusLabels[plan.status]
  return <div className={'grid min-w-0 gap-2 ' + (child ? 'border-0 border-l border-solid border-[var(--tb-border)] pl-3' : '')}>
    <div data-plan-row className="flex min-w-0 items-start gap-2.5">
      <Checkbox className="mt-0.5 shrink-0" checked={done} aria-label={'完成规划 ' + plan.title}
        onChange={event => { void call('togglePlan', { id: plan.id, done: event.target.checked }) }} />
      <div className={contentText}>
        <h3 data-plan-title className="m-0 min-w-0 text-sm leading-snug font-semibold [overflow-wrap:anywhere]">{plan.title}</h3>
        {plan.note && <p className={muted + ' mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]'}>{plan.note}</p>}
      </div>
      <div data-plan-tags className="flex max-w-[42%] shrink-0 flex-wrap justify-end gap-1 text-right">
        <Badge tone={done ? 'muted' : 'accent'}>{completedText}</Badge><Badge>{horizonLabels[plan.horizonType]}</Badge>
      </div>
    </div>
    {plan.periodKey && <div className="ml-6 text-xs text-[var(--tb-muted)] [overflow-wrap:anywhere]">{plan.periodKey}</div>}
    <div data-plan-actions className="ml-6 flex min-w-0 flex-wrap items-center gap-1">
      <Button tone="quiet" onClick={() => { void call('sendPlan', { id: plan.id }) }}>放进今日</Button>
      {!child && <Button tone="quiet" onClick={() => open({ type: 'plan', parent: plan.id })}>添加子规划</Button>}
      <Button tone="quiet" onClick={() => open({ type: 'plan', id: plan.id })}>编辑</Button>
    </div>
  </div>
}

export function Plans(props: ViewProps) {
  const { state, open } = props
  const data = state.docs.todos
  const plans = data.plans.filter(live).sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(planDone(a)) - Number(planDone(b)) || b.createdAt - a.createdAt)
  const ids = new Set(plans.map(item => item.id))
  return <div className="grid min-w-0 gap-4">
    <Card className="min-w-0 border-l-4 border-l-[var(--tb-accent)]">
      <Section title="阶段重点" actions={<Button tone="quiet" onClick={() => open({ type: 'focus' })}>编辑重点</Button>}>
        <p className={muted + ' whitespace-pre-wrap [overflow-wrap:anywhere]'}>{data.stageFocus.text || '还没有阶段重点'}</p>
      </Section>
    </Card>
    {plans.length ? <div className="grid min-w-0 gap-3">
      {plans.filter(item => !item.parentId || !ids.has(item.parentId)).map(plan => <Card className="grid min-w-0 gap-3" key={plan.id} data-plan-card>
        <PlanRow plan={plan} props={props} />
        {plans.filter(value => value.parentId === plan.id).map(value => <div key={value.id} className="ml-5 min-w-0"><PlanRow plan={value} props={props} child /></div>)}
      </Card>)}
    </div> : <Blank title="还没有规划" action={<Button onClick={() => open({ type: 'plan' })}>新建规划</Button>} />}
  </div>
}

export function Thinking({ state, call, open, mode, onMode }: ViewProps & { mode: string; onMode: (mode: string) => void }) {
  const thoughts = state.docs.thoughts.thoughts.filter(live).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
  const journals = state.docs.journals.entries.filter(live).sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt - a.createdAt)
  const months = new Set(journals.map(item => item.dateKey.slice(0, 7)))
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const summary = <div className="mt-3 grid min-w-0 gap-2">
    {thoughts.length ? thoughts.map(item => <Card key={item.id} className="grid min-w-0 gap-2">
      <div className="flex min-w-0 items-start gap-2">
        <button type="button" aria-expanded={Boolean(expanded[item.id])} className={contentText + ' cursor-pointer border-0 bg-transparent p-0 text-left font-[inherit] text-sm font-semibold text-[var(--tb-text)] focus-visible:outline-[var(--tb-accent)]'}
          onClick={() => setExpanded(value => ({ ...value, [item.id]: !value[item.id] }))}>{expanded[item.id] ? '▾' : '▸'} {item.title}</button>
        <IconButton label={item.pinned ? '取消置顶主题' : '置顶主题'} aria-pressed={item.pinned}
          onClick={() => { void call('saveThought', { id: item.id, pinned: !item.pinned }) }}>{item.pinned ? '★' : '☆'}</IconButton>
        <IconButton label={'编辑主题 ' + item.title} onClick={() => open({ type: 'thought', id: item.id })}>⋯</IconButton>
      </div>
      {expanded[item.id] && <p className={muted + ' whitespace-pre-wrap [overflow-wrap:anywhere]'}>{item.content || '没有正文'}</p>}
    </Card>) : <Blank title="还没有思考主题" action={<Button onClick={() => open({ type: 'thought' })}>新建主题</Button>} />}
  </div>
  const journal = <div className="mt-3 grid min-w-0 gap-4">
    <div className="flex flex-wrap gap-2"><Button onClick={() => open({ type: 'journal', template: 'day' })}>日小结</Button>
      <Button onClick={() => open({ type: 'journal', template: 'stage' })}>阶段复盘</Button></div>
    {journals.length ? [...months].map(month => <Section key={month} title={month}>
      {journals.filter(item => item.dateKey.startsWith(month)).map(item => <Card key={item.id} className="grid min-w-0 gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <div className={contentText}><span className="text-xs text-[var(--tb-muted)]">{item.dateKey}</span>
            {item.title && <h4 className="m-0 text-sm [overflow-wrap:anywhere]">{item.title}</h4>}</div>
          {item.mood && <Badge tone="accent">{moodLabels[item.mood]}</Badge>}
          <IconButton label="编辑日记" onClick={() => open({ type: 'journal', id: item.id })}>⋯</IconButton>
        </div>
        <p className={muted + ' whitespace-pre-wrap [overflow-wrap:anywhere]'}>{item.content}</p>
      </Card>)}
    </Section>) : <Blank title="还没有日记" action={<Button onClick={() => open({ type: 'journal' })}>新建日记</Button>} />}
  </div>
  return <Tabs label="思考和日记" value={mode} onChange={onMode} items={[
    { id: 'thought', label: '主题思考', content: summary }, { id: 'journal', label: '日记', content: journal },
  ]} />
}

export function Points({ state, call, open }: ViewProps) {
  const { rules, rewards, ledger } = state.docs.rewards
  const balance = Math.max(0, ledger.reduce((sum, row) => sum + (row.revokedAt === null ? row.pointsDelta : 0), 0))
  return <div className="grid min-w-0 gap-5">
    <div className="rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-accent-surface)] p-4">
      <div className="text-sm font-semibold text-[var(--tb-accent)]">积分余额</div>
      <div className="mt-1 text-4xl font-semibold tracking-tight text-[var(--tb-accent)] tabular-nums [overflow-wrap:anywhere]">{balance}</div>
    </div>
    {state.canSeed && <Button className="justify-self-start" onClick={() => { void call('seed') }}>载入默认规则与奖励</Button>}
    <Section title="积分规则" actions={<Button tone="quiet" onClick={() => open({ type: 'rule' })}>新增规则</Button>}>
      {rules.filter(live).length ? rules.filter(live).map(rule => <div key={rule.id} className={surface + ' flex flex-wrap items-center gap-2 p-3'}>
        <div className="min-w-32 flex-1 [overflow-wrap:anywhere]"><div className="text-sm font-semibold">{rule.name}</div>
          <div className="mt-1 text-xs text-[var(--tb-muted)]">{triggerLabels[rule.triggerKind]} · +{rule.points}{rule.dailyLimit ? ' · 每日 ' + rule.dailyLimit + ' 次' : ''}</div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {rule.triggerKind === 'manual_action' && <Button tone="quiet" disabled={!rule.enabled} onClick={() => { void call('earn', { id: rule.id }) }}>打卡</Button>}
          <Checkbox aria-label={'启用 ' + rule.name} className="shrink-0" checked={rule.enabled}
            onChange={event => { void call('saveRule', { id: rule.id, enabled: event.target.checked }) }} />
          <IconButton label={'编辑 ' + rule.name} onClick={() => open({ type: 'rule', id: rule.id })}>⋯</IconButton>
        </div>
      </div>) : <p className={muted}>暂无积分规则</p>}
    </Section>
    <Section title="奖励池" actions={<Button tone="quiet" onClick={() => open({ type: 'reward' })}>新增奖励</Button>}>
      {rewards.filter(live).length ? rewards.filter(live).map(item => <div key={item.id} className={surface + ' flex flex-wrap items-center gap-2 p-3'}>
        <div className="min-w-24 flex-1 [overflow-wrap:anywhere]"><div className="text-sm font-semibold">{item.name} <span className="text-[var(--tb-accent)]">{item.cost} 分</span></div>
          {item.note && <p className={muted}>{item.note}</p>}
        </div>
        <Button tone="quiet" disabled={!item.enabled || balance < item.cost} onClick={() => { void call('redeem', { id: item.id }) }}>兑换</Button>
        <IconButton label={'编辑 ' + item.name} onClick={() => open({ type: 'reward', id: item.id })}>⋯</IconButton>
      </div>) : <p className={muted}>暂无奖励</p>}
    </Section>
    <Section title="积分流水">
      {ledger.length ? <div className={surface + ' divide-y divide-solid divide-[var(--tb-border)]'}>{ledger.map(item => <div key={item.id} className="flex min-w-0 items-center gap-2 p-3">
        <div className={contentText}><div className="text-sm font-semibold">{item.title}</div><div className="text-xs text-[var(--tb-muted)]">{item.dayKey}{item.detail && ' · ' + item.detail}</div></div>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{item.pointsDelta > 0 ? '+' : ''}{item.pointsDelta}</span>
        {item.revokedAt === null ? <Button tone="quiet" onClick={() => { void call('revoke', { id: item.id }) }}>撤销</Button>
          : <Badge>{item.sourceKey && item.revokedAt === item.createdAt ? '重复' : '已撤销'}</Badge>}
      </div>)}</div> : <p className={muted}>暂无流水</p>}
    </Section>
  </div>
}

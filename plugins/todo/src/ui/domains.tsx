import { useState } from 'react'
import { Button, Card, IconButton, Input, Textarea } from '@toolbox/ui'
import { live } from '../model'
import type { Thought } from '../model'
import { Icon } from './icons'
import { dividers, localDateTime, muted, PointBadge, quiet, Section, signedPoints } from './shared'
import type { Call, ViewProps } from './shared'
import { useWritingDraft, WritingStatus } from './writing'

function ThoughtDetail({ item, call, open }: { item: Thought; call: Call; open: ViewProps['open'] }) {
  const fields = (row: Thought) => ({ title: row.title, content: row.content })
  const writing = useWritingDraft({ value: fields(item), stamp: item.updatedAt }, async patch => {
    const saved = await call('saveThought', { id: item.id, ...patch }) as Thought
    return { value: fields(saved), stamp: saved.updatedAt }
  }, next => next.title.trim() ? '' : '标题不能为空')
  return <article className="grid min-w-0 gap-3">
    <header className="flex min-w-0 items-start gap-2">
      <Input aria-label="思考标题" value={writing.value.title} className="w-full min-w-0 flex-1 !border-transparent !bg-transparent !px-1 !text-lg !font-semibold !shadow-none"
        onChange={event => writing.change({ title: event.currentTarget.value })} onBlur={() => { void writing.flush() }} />
      <IconButton label="编辑主题设置" className={quiet} onClick={() => open({ type: 'thought', id: item.id })}><Icon name="edit" /></IconButton>
    </header>
    <Textarea aria-label="思考正文" value={writing.value.content} autoGrow rows={12} maxHeight={640} placeholder="写下你的想法…"
      className="w-full min-w-0 !bg-[var(--tb-surface)] !text-[14px] !leading-relaxed" onChange={event => writing.change({ content: event.currentTarget.value })}
      onBlur={() => { void writing.flush() }} />
    <WritingStatus {...writing} />
  </article>
}

export function Thinking({ state, call, open, selected, onSelect }: ViewProps & { selected: string; onSelect: (id: string) => void }) {
  const entries = state.docs.thoughts.thoughts.filter(live)
  const item = entries.find(row => row.id === selected) ?? entries[0]
  return <div data-thinking-view className="grid min-w-0 items-start gap-x-7 gap-y-5 @min-[640px]/workspace:grid-cols-[218px_minmax(0,1fr)]">
    <aside className="grid min-w-0 gap-2 @min-[640px]/workspace:border-0 @min-[640px]/workspace:border-r @min-[640px]/workspace:border-solid @min-[640px]/workspace:border-[var(--tb-border)] @min-[640px]/workspace:pr-4">
      <Section title="主题思考" actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'thought' })}><Icon name="plus" />新建主题</Button>}>
        <div className="grid min-w-0 gap-1">
          {entries.map(row => <button key={row.id} type="button" aria-pressed={row.id === item?.id} onClick={() => onSelect(row.id)}
            className={'grid min-w-0 cursor-pointer gap-1 rounded-md border-0 px-2 py-2 text-left text-[13px] text-[var(--tb-text)] hover:bg-[var(--tb-nav-hover)] ' +
              (row.id === item?.id ? 'bg-[var(--tb-nav-active)]' : 'bg-transparent')}>
            <span className="font-medium [overflow-wrap:anywhere]">{row.title}</span>
            {row.content.trim() && <span className="truncate text-[11px] text-[var(--tb-muted)]">{row.content.trim().replace(/\s+/g, ' ')}</span>}
          </button>)}
        </div>
      </Section>
    </aside>
    {item ? <ThoughtDetail key={item.id} {...{ item, open, call }} /> : <p className={muted}>新建一个主题，留出时间想清楚一件事。</p>}
  </div>
}

export function Points({ state, call, open, toast }: ViewProps) {
  const { rules, rewards, ledger } = state.docs.rewards
  const actions = rules.filter(rule => live(rule) && rule.enabled && rule.triggerKind === 'manual_action')
  const catalog = rewards.filter(row => live(row) && row.enabled)
  const [pending, setPending] = useState<string[]>([])
  const [hiddenRevocations, setHiddenRevocations] = useState<string[]>([])
  const activeLedger = ledger.filter(row => row.revokedAt === null && !hiddenRevocations.includes(row.id))
  const balance = Math.max(0, activeLedger.reduce((sum, row) => sum + row.pointsDelta, 0))
  const revoke = (id: string) => {
    setHiddenRevocations(ids => [...ids, id])
    void call('revoke', { id }).then(() => toast?.('已撤销'), () => setHiddenRevocations(ids => ids.filter(key => key !== id)))
  }
  const run = (method: string, id: string, message: string) => {
    setPending(ids => [...ids, id])
    void call(method, { id }).then(() => toast?.(message), () => {}).finally(() => setPending(ids => ids.filter(key => key !== id)))
  }
  return <div data-points-view className="grid min-w-0 items-start gap-5 @min-[760px]/workspace:grid-cols-[minmax(0,1fr)_320px]">
    <div className="grid min-w-0 gap-4">
      <Card className="min-w-0 !bg-[var(--tb-surface)]">
        <h2 className="m-0 text-[13px] font-medium text-[var(--tb-muted)]">当前积分余额</h2>
        <p data-point-balance className="my-1 text-[42px] font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]">{balance}</p>
        <p className={muted}>待办、规划、习惯和反思默认 0 分。仅在自定义设分项完成时入账。每日专注次日自动兑换。</p>
      </Card>
      <Card className="min-w-0 !bg-[var(--tb-surface)]">
        <Section title="快捷扣分与手动记分" actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'rule' })}><Icon name="plus" />新增扣分/加分项</Button>}>
          {!actions.length && <p className={muted}>没有手动记分项。</p>}
          <div className={dividers}>{actions.map(rule => <div key={rule.id} data-point-rule={rule.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
            <span className="min-w-[min(7rem,100%)] flex-1 text-[13px] [overflow-wrap:anywhere]">{rule.name}</span>
            <Button disabled={pending.includes(rule.id)} className={quiet} onClick={() => run('earn', rule.id, '已记分')}>
              {rule.points < 0 ? '扣 ' + Math.abs(rule.points) + ' 分' : '+' + rule.points + ' 分'}
            </Button>
            <IconButton className={quiet} label={'编辑 ' + rule.name} onClick={() => open({ type: 'rule', id: rule.id })}><Icon name="edit" /></IconButton>
          </div>)}</div>
        </Section>
      </Card>
      <Card className="min-w-0 !bg-[var(--tb-surface)]">
        <Section title="奖励兑换" actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'reward' })}><Icon name="plus" />新建奖励</Button>}>
          {!catalog.length && <p className={muted}>添加一项想兑换的奖励。</p>}
          <div className={dividers}>{catalog.map(item => <div key={item.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2">
            <div className="min-w-[min(7rem,100%)] flex-1 [overflow-wrap:anywhere]">
              <div className="text-[13px]">{item.name}</div>{item.note && <p className={muted + ' !text-[11px]'}>{item.note}</p>}
            </div>
            <span className="text-[11px] text-[var(--tb-muted)]">{item.cost} 分</span>
            <Button className={quiet} disabled={balance < item.cost || pending.includes(item.id)} onClick={() => run('redeem', item.id, '已兑换')}>兑换</Button>
            <IconButton className={quiet} label={'编辑奖励 ' + item.name} onClick={() => open({ type: 'reward', id: item.id })}><Icon name="edit" /></IconButton>
          </div>)}</div>
        </Section>
      </Card>
    </div>
    <Card className="min-w-0 !bg-[var(--tb-surface)]">
      <Section title="积分明细" actions={<span data-ledger-count className="text-[11px] tabular-nums text-[var(--tb-muted)]">{activeLedger.length} 条</span>}>
        {!activeLedger.length && <p className={muted}>还没有积分记录。</p>}
        <div data-points-ledger className={'min-w-0 max-h-[64vh] overflow-y-auto overflow-x-hidden ' + dividers}>
          {activeLedger.map(row => <div key={row.id} data-ledger-id={row.id} className="grid min-w-0 gap-1 py-2.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="min-w-[min(6rem,100%)] flex-1 text-[13px] [overflow-wrap:anywhere]">{row.title}</span>
              <PointBadge points={row.pointsDelta} />
              <Button tone="quiet" className={quiet} onClick={() => revoke(row.id)}>撤销</Button>
            </div>
            <time dateTime={row.dayKey} className="text-[11px] tabular-nums text-[var(--tb-muted)]">{localDateTime.format(row.createdAt)}<span className="sr-only"> {signedPoints(row.pointsDelta)}</span></time>
            {row.detail && <p className={muted + ' !text-[11px] [overflow-wrap:anywhere]'}>{row.detail}</p>}
          </div>)}
        </div>
      </Section>
    </Card>
  </div>
}

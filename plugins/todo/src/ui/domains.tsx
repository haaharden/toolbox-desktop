import { Fragment, useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Card, IconButton, Input, Textarea } from '@toolbox/ui'
import { live } from '../model'
import type { Thought } from '../model'
import { Icon } from './icons'
import { dividers, localDateTime, muted, PointBadge, quiet, reveal, Section, signedPoints } from './shared'
import type { Call, ViewProps } from './shared'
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
  if (!content.trim()) return <p className={muted + ' px-5 py-4 @min-[700px]/workspace:px-6 @min-[700px]/workspace:py-5'}>正文为空，切回编辑模式开始书写。</p>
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

function ThoughtDetail({ item, call, open }: { item: Thought; call: Call; open: ViewProps['open'] }) {
  const [preview, setPreview] = useState(false)
  const fields = (row: Thought) => ({ title: row.title, content: row.content })
  const writing = useWritingDraft({ value: fields(item), stamp: item.updatedAt }, async patch => {
    const saved = await call('saveThought', { id: item.id, ...patch }) as Thought
    return { value: fields(saved), stamp: saved.updatedAt }
  }, next => next.title.trim() ? '' : '标题不能为空')
  const charCount = writing.value.content.replace(/\s+/g, '').length

  return <article data-thought-detail className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
    <header className="grid min-w-0 gap-1.5 border-0 border-b border-solid border-[var(--tb-border-subtle)] px-5 pt-4 pb-3.5 @min-[700px]/workspace:px-6 @min-[700px]/workspace:pt-5 @min-[700px]/workspace:pb-3.5">
      <div className="flex min-w-0 items-center gap-2">
        <Input aria-label="思考标题" value={writing.value.title}
          className="w-full min-w-0 flex-1 !border-transparent !bg-transparent !px-0 !py-0.5 !font-[family-name:var(--tb-display)] !text-[20px] !leading-[1.3] !font-semibold !tracking-[-0.02em] !shadow-none !ring-0"
          onChange={event => writing.change({ title: event.currentTarget.value })} onBlur={() => { void writing.flush() }} />
        <div className="inline-flex shrink-0 items-center gap-0.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-segment-track)] p-[2px]">
          <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}
            className={'min-h-6 cursor-pointer rounded-[6px] border-0 px-2.5 py-0.5 font-[inherit] text-[12px] transition-[background-color,color,box-shadow] ' +
              (!preview ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            编辑
          </button>
          <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}
            className={'min-h-6 cursor-pointer rounded-[6px] border-0 px-2.5 py-0.5 font-[inherit] text-[12px] transition-[background-color,color,box-shadow] ' +
              (preview ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]' : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}>
            预览
          </button>
        </div>
        <IconButton label="编辑主题设置" className={quiet} onClick={() => open({ type: 'thought', id: item.id })}><Icon name="edit" /></IconButton>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--tb-subtle)]">
        {item.pinned && <span className="inline-flex items-center gap-1 font-medium text-[var(--tb-warm)]"><Icon name="pin" className="size-3" />已置顶</span>}
        <span className="tabular-nums">{charCount} 字</span>
        {item.updatedAt > 0 && <span className="tabular-nums">更新于 {localDateTime.format(item.updatedAt)}</span>}
        <div className="ml-auto"><WritingStatus {...writing} /></div>
      </div>
    </header>

    {preview ? <MarkdownPreview content={writing.value.content} />
      : <Textarea aria-label="思考正文" value={writing.value.content} autoGrow rows={16} maxHeight={760} placeholder="把一件事慢慢想清楚… 支持 Markdown 标题、引用与列表。"
        className="block w-full min-w-0 !rounded-none !border-0 !bg-transparent !px-5 !py-4 !text-[15px] !leading-[1.8] !shadow-none !ring-0 focus:!border-transparent focus:!bg-transparent @min-[700px]/workspace:!px-6 @min-[700px]/workspace:!py-5"
        onChange={event => writing.change({ content: event.currentTarget.value })}
        onBlur={() => { void writing.flush() }} />}
  </article>
}

export function Thinking({ state, call, open, selected, onSelect }: ViewProps & { selected: string; onSelect: (id: string) => void }) {
  const entries = [...state.docs.thoughts.thoughts.filter(live)].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)
  const item = entries.find(row => row.id === selected) ?? entries[0]
  return <div data-thinking-view className="grid min-w-0 items-start gap-5 @min-[680px]/workspace:grid-cols-[240px_minmax(0,1fr)]">
    <aside className="min-w-0 overflow-hidden rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center justify-between gap-2 border-0 border-b border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)]/70 px-3.5 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold tracking-[-0.01em] text-[var(--tb-text)]">主题思考</h2>
          <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--tb-surface-2)] px-1.5 py-[2px] text-[11px] leading-none font-medium tabular-nums text-[var(--tb-muted)]">{entries.length}</span>
        </div>
        <Button tone="quiet" className={quiet} onClick={() => open({ type: 'thought' })}><Icon name="plus" />新建</Button>
      </div>
      <div className="p-2">
        {entries.length === 0 ? <p className={muted + ' px-2 py-1.5 text-[12.5px]'}>还没有笔记主题。</p>
          : <div className="grid min-w-0 gap-0.5">
            {entries.map(row => {
              const active = row.id === item?.id
              const excerpt = row.content.trim().replace(/^#+\s*/gm, '').replace(/\s+/g, ' ')
              return <button key={row.id} type="button" aria-pressed={active} onClick={() => onSelect(row.id)}
                className={'grid min-w-0 cursor-pointer gap-1 rounded-[9px] border border-solid px-2.5 py-2 text-left font-[inherit] transition-[background-color,border-color,box-shadow] duration-150 ' +
                  (active
                    ? 'border-[var(--tb-border-strong)] bg-[var(--tb-segment-active)] shadow-[var(--tb-segment-shadow)]'
                    : 'border-transparent bg-transparent hover:bg-[var(--tb-nav-hover)]')}>
                <div className="flex min-w-0 items-center gap-1.5">
                  {row.pinned && <Icon name="pin" className="size-3 shrink-0 text-[var(--tb-warm)]" />}
                  <span className={'min-w-0 flex-1 truncate text-[13.5px] ' + (active ? 'font-semibold text-[var(--tb-text)]' : 'font-medium text-[var(--tb-text)]/90')}>{row.title}</span>
                </div>
                {excerpt && <span className="line-clamp-2 text-[11.5px] leading-[1.45] text-[var(--tb-muted)]">{excerpt}</span>}
              </button>
            })}
          </div>}
      </div>
    </aside>
    {item ? <ThoughtDetail key={item.id} {...{ item, open, call }} /> : <div className="flex min-w-0 flex-wrap items-center justify-between gap-4 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-5 py-5 shadow-[var(--tb-shadow-sm)]">
      <div className="flex min-w-0 items-center gap-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)]">
          <Icon name="thinking" className="size-4.5" />
        </div>
        <div className="grid gap-0.5">
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold text-[var(--tb-text)]">留出安静的一页</h2>
          <p className={muted + ' !text-[12.5px]'}>新建一个主题，用来沉淀长期思考、读书笔记或项目方案。</p>
        </div>
      </div>
      <Button tone="primary" onClick={() => open({ type: 'thought' })}><Icon name="plus" />新建主题</Button>
    </div>}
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
  const todayLedger = activeLedger.filter(row => row.dayKey === state.today)
  const todayEarned = todayLedger.filter(row => row.pointsDelta > 0).reduce((sum, row) => sum + row.pointsDelta, 0)
  const todaySpent = todayLedger.filter(row => row.pointsDelta < 0).reduce((sum, row) => sum + row.pointsDelta, 0)
  const tracker = state.settings.focusTracker
  const pendingFocusPoints = Math.floor(tracker.todaySeconds / 60) * tracker.pointsPerMinute

  const revoke = (id: string) => {
    setHiddenRevocations(ids => [...ids, id])
    void call('revoke', { id }).then(() => toast?.('已撤销'), () => setHiddenRevocations(ids => ids.filter(key => key !== id)))
  }
  const run = (method: string, id: string, message: string) => {
    setPending(ids => [...ids, id])
    void call(method, { id }).then(() => toast?.(message), () => {}).finally(() => setPending(ids => ids.filter(key => key !== id)))
  }

  return <div data-points-view className="grid min-w-0 items-start gap-5 @min-[820px]/workspace:grid-cols-[minmax(0,1fr)_344px]">
    <div className="grid min-w-0 gap-4">
      <Card className="relative min-w-0 overflow-hidden !bg-[linear-gradient(125deg,var(--tb-gold-surface)_0%,var(--tb-surface)_46%)] !p-5">
        <div className="grid min-w-0 gap-2.5">
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
            <div className="grid gap-0.5">
              <h1 className="m-0 text-[12.5px] font-semibold text-[var(--tb-muted)]">当前积分余额</h1>
              <div className="flex items-baseline gap-1.5">
                <p data-point-balance className="m-0 font-[family-name:var(--tb-display)] text-[38px] leading-[1.05] font-semibold tracking-[-0.03em] text-[var(--tb-text)] tabular-nums [overflow-wrap:anywhere]">{balance}</p>
                <span className="text-[13px] font-medium text-[var(--tb-muted)]">分</span>
              </div>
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
                明日专注预计 +{pendingFocusPoints} 分
              </span>}
            </div>
          </div>
          <p className="m-0 text-[12.5px] leading-[1.55] text-[var(--tb-muted)]">
            待办、规划和反思默认 0 分，仅在自定义设分项完成时入账；每日专注时长于次日自动兑换。
          </p>
        </div>
      </Card>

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
                  onClick={() => run('earn', rule.id, penalty ? '已扣分' : '已记分')}>
                  {penalty ? '扣 ' + Math.abs(rule.points) + ' 分' : '+' + rule.points + ' 分'}
                </Button>
              </div>
            })}
          </div>
        </Section>
      </Card>

      <Card className="min-w-0">
        <Section title="奖励兑换" count={catalog.length} actions={<Button tone="quiet" className={quiet} onClick={() => open({ type: 'reward' })}><Icon name="plus" />新建奖励</Button>}>
          {!catalog.length && <p className={muted}>添加一项想用积分犒劳自己的奖励。</p>}
          <div className="grid min-w-0 gap-3 @min-[540px]/workspace:grid-cols-2">
            {catalog.map(item => {
              const affordable = balance >= item.cost
              const ratio = Math.min(100, Math.round((balance / Math.max(1, item.cost)) * 100))
              const missingPoints = Math.max(0, item.cost - balance)
              return <div key={item.id}
                className={'group/row flex min-w-0 flex-col justify-between gap-3.5 rounded-[12px] border border-solid p-4 transition-[border-color,box-shadow] duration-150 ' +
                  (affordable
                    ? 'border-[var(--tb-gold-border)] bg-[var(--tb-surface-subtle)]'
                    : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/65')}>
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className={'grid size-8 shrink-0 place-items-center rounded-[9px] ' +
                    (affordable ? 'bg-[var(--tb-gold-surface)] text-[var(--tb-gold)]' : 'bg-[var(--tb-surface-2)] text-[var(--tb-muted)]')}>
                    <Icon name="gift" className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                    <div className="text-[14px] font-semibold text-[var(--tb-text)]">{item.name}</div>
                    {item.note && <p className="m-0 mt-0.5 text-[12px] leading-[1.5] text-[var(--tb-muted)]">{item.note}</p>}
                  </div>
                  <IconButton className={quiet + ' ' + reveal} label={'编辑奖励 ' + item.name} onClick={() => open({ type: 'reward', id: item.id })}><Icon name="edit" /></IconButton>
                </div>

                <div className="grid gap-2">
                  <div className="flex items-center justify-between gap-2 text-[12px] tabular-nums">
                    <span className="font-semibold text-[var(--tb-gold)]">{item.cost} 分</span>
                    <span className={affordable ? 'font-medium text-[var(--tb-success)]' : 'text-[var(--tb-subtle)]'}>
                      {affordable ? '可立即兑换' : `还差 ${missingPoints} 分`}
                    </span>
                  </div>
                  <div aria-hidden="true" className="h-[4px] w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
                    <div className={'h-full rounded-full transition-[width] duration-200 ' + (affordable ? 'bg-[var(--tb-success)]' : 'bg-[var(--tb-gold)]')}
                      style={{ width: `${ratio}%` }} />
                  </div>
                  <div className="flex justify-end pt-0.5">
                    <Button tone={affordable ? 'primary' : 'neutral'} className="!min-h-8 !px-3.5 !text-[12.5px]"
                      disabled={!affordable || pending.includes(item.id)} onClick={() => run('redeem', item.id, '已兑换')}>
                      兑换
                    </Button>
                  </div>
                </div>
              </div>
            })}
          </div>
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
              {row.detail && <p className="m-0 text-[12px] leading-[1.5] text-[var(--tb-muted)] [overflow-wrap:anywhere]">{row.detail}</p>}
            </div>
          </Fragment>)}
        </div>
      </Section>
    </Card>
  </div>
}

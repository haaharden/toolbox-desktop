import { useRef, useState } from 'react'
import type { RewardRule } from '../model'
import { manualPointRules, rewardBalance } from '../points'
import { Icon } from './icons'
import { pointFeedback, signedNumber } from './shared'
import type { ViewProps } from './shared'

const actionButton = 'inline-flex min-h-9 min-w-0 max-w-full cursor-pointer items-center justify-center gap-2 rounded-[9px] border border-solid px-3 py-1.5 text-left font-[inherit] text-[13px] leading-5 font-medium text-[var(--tb-text)] shadow-[var(--tb-sheen)] transition duration-150 motion-safe:enabled:hover:-translate-y-px motion-safe:enabled:active:scale-[0.98] motion-reduce:transition-none'

function RuleButton({ rule, call, toast }: Pick<ViewProps, 'call' | 'toast'> & { rule: RewardRule }) {
  const locked = useRef(false)
  const [busy, setBusy] = useState(false)
  const positive = rule.points > 0
  async function record() {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    // Keep the pressed feedback visible and absorb the second click of a double-click.
    const feedback = new Promise<void>(resolve => window.setTimeout(resolve, 450))
    try {
      await call('earn', { id: rule.id })
      toast?.(pointFeedback(rule.name, rule.points))
    } catch { /* The workspace reports RPC errors. */ }
    finally {
      await feedback
      locked.current = false
      setBusy(false)
    }
  }
  return <button type="button" data-quick-rule={rule.id} disabled={busy} aria-busy={busy} onClick={record}
    className={actionButton + ' border-[var(--tb-border)] bg-[var(--tb-surface)] enabled:hover:border-[var(--tb-control-border)] disabled:cursor-default ' +
      (positive ? 'disabled:border-[var(--tb-success-border)] disabled:bg-[var(--tb-success-surface)]' : 'disabled:border-[var(--tb-warm-border)] disabled:bg-[var(--tb-warm-surface)]')}>
    <span className="min-w-0 [overflow-wrap:anywhere]">{rule.name}</span>
    <span className={'shrink-0 rounded-full px-1.5 py-0.5 text-[11.5px] leading-4 font-semibold tabular-nums ' + (positive
      ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]' : 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]')}>{signedNumber(rule.points)}</span>
  </button>
}

export function QuickPoints({ state, call, open, toast, manageRules }: ViewProps & { manageRules: () => void }) {
  const rewards = state.docs.rewards
  const rules = manualPointRules(rewards.rules).sort((a, b) => Number(a.points < 0) - Number(b.points < 0))
  return <section aria-label="快速记分" data-quick-points className="grid min-w-0 gap-2.5 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-3.5 py-3 shadow-[var(--tb-sheen)]">
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h3 className="m-0 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold text-[var(--tb-text)]">快速记分</h3>
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--tb-muted)]">
        <span data-quick-balance className="font-medium tabular-nums"><span className="sr-only">当前余额 </span>{rewardBalance(rewards)} 分</span>
        <a href="#points" onClick={event => { event.preventDefault(); manageRules() }}
          className="rounded-md px-1.5 py-0.5 text-[var(--tb-muted)] no-underline transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">规则 <span aria-hidden="true">→</span></a>
      </div>
    </header>
    <div className="flex min-w-0 flex-wrap gap-2">
      <button type="button" className={actionButton + ' border-[var(--tb-warm-border)] bg-[var(--tb-surface)] hover:border-[var(--tb-warm)] hover:bg-[var(--tb-warm-surface)]'} onClick={() => open({ type: 'adjustPoints' })}>
        <Icon name="plus" className="size-4 text-[var(--tb-warm)]" />自定义加分
      </button>
      {rules.map(rule => <RuleButton key={rule.id} {...{ rule, call, toast }} />)}
    </div>
  </section>
}

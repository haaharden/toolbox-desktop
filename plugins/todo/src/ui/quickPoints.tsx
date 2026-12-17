import { useRef, useState } from 'react'
import { pressFeedback } from '@toolbox/ui'
import { Balance } from './Balance'
import type { RewardRule } from '../model'
import { manualPointRules, rewardBalance } from '../points'
import { Icon } from './icons'
import { pointFeedback, signedNumber } from './shared'
import type { ViewProps } from './shared'

const ruleTile =
  'flex h-9 min-w-0 w-full cursor-pointer items-center justify-between gap-2 rounded-[9px] border border-solid px-2.5 text-left font-[inherit] text-[12.5px] leading-none font-medium text-[var(--tb-text)] transition-colors duration-150 motion-safe:enabled:active:scale-[0.98] motion-reduce:transition-none'

function RuleButton({ rule, call, toast }: Pick<ViewProps, 'call' | 'toast'> & { rule: RewardRule }) {
  const locked = useRef(false)
  const [busy, setBusy] = useState(false)
  const positive = rule.points > 0
  async function record() {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    try {
      await call('earn', { id: rule.id })
      toast?.(pointFeedback(rule.name, rule.points))
    } catch { /* The workspace reports RPC errors. */ }
    finally {
      locked.current = false
      setBusy(false)
    }
  }
  return <button type="button" data-quick-rule={rule.id} title={rule.name} aria-disabled={busy} aria-busy={busy}
    onKeyDown={event => { if (event.repeat && event.key === 'Enter') event.preventDefault() }}
    onClick={event => {
      if (locked.current || event.detail > 1) return
      pressFeedback(event.currentTarget.lastElementChild)
      void record()
    }}
    className={ruleTile + ' bg-[var(--tb-surface-subtle)] enabled:hover:border-[var(--tb-control-border)] enabled:hover:bg-[var(--tb-surface-2)] aria-busy:cursor-default ' +
      (positive
        ? 'border-[var(--tb-border)] aria-busy:border-[var(--tb-success-border)] aria-busy:bg-[var(--tb-success-surface)]'
        : 'border-dashed border-[var(--tb-border-strong)] aria-busy:border-[var(--tb-warm-border)] aria-busy:bg-[var(--tb-warm-surface)]')}>
    <span className="min-w-0 flex-1 truncate">{rule.name}</span>
    <span className={'shrink-0 rounded-full px-1.5 py-[2px] text-[11px] leading-4 font-semibold tabular-nums ' + (positive
      ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]' : 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]')}>{signedNumber(rule.points)}</span>
  </button>
}

export function QuickPoints({ state, call, open, toast, manageRules }: ViewProps & { manageRules: () => void }) {
  const rewards = state.docs.rewards
  const rules = manualPointRules(rewards.rules).sort((a, b) => Number(a.points < 0) - Number(b.points < 0))
  return <section aria-label="快速记分" data-quick-points
    className="grid min-w-0 gap-2.5 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-4 py-3.5 shadow-[var(--tb-shadow-sm)]">
    <header className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <div className="flex min-w-0 items-center gap-2">
        <h3 className="m-0 font-[family-name:var(--tb-display)] text-[13.5px] font-semibold text-[var(--tb-text)]">快速记分</h3>
        <span data-quick-balance
          className="inline-flex items-center rounded-full bg-[var(--tb-success-surface)] px-2 py-0.5 text-[11px] leading-none font-semibold tabular-nums text-[var(--tb-success)]">
          <span className="sr-only">当前余额 </span><Balance value={rewardBalance(rewards)} /> 分
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--tb-muted)]">
        <button type="button" data-quick-custom
          className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[7px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] px-2 font-[inherit] text-[11.5px] font-medium text-[var(--tb-warm)] transition-colors hover:border-[var(--tb-warm)]"
          onClick={() => open({ type: 'adjustPoints' })}>
          <Icon name="plus" className="size-3" />自定义
        </button>
        <a href="#points" onClick={event => { event.preventDefault(); manageRules() }}
          className="rounded-md px-1.5 py-0.5 text-[11.5px] text-[var(--tb-muted)] no-underline transition-colors hover:bg-[var(--tb-nav-hover)] hover:text-[var(--tb-text)]">规则 <span aria-hidden="true">→</span></a>
      </div>
    </header>
    {rules.length > 0 ? <div className="grid min-w-0 grid-cols-2 gap-2">
      {rules.map(rule => <RuleButton key={rule.id} {...{ rule, call, toast }} />)}
    </div> : <p className="m-0 rounded-[9px] border border-dashed border-[var(--tb-border-strong)] bg-[var(--tb-surface-subtle)] px-3 py-2 text-[12px] text-[var(--tb-muted)]">
      暂无快捷规则，可点右上角「+ 自定义」直接记分或添加规则。
    </p>}
  </section>
}

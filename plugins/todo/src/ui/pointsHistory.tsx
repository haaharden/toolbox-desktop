import { useState } from 'react'
import { Input } from '@toolbox/ui'
import { formatLedgerDetail } from '../domain/ledgerDisplay'
import { rewardBalance } from '../points'
import { dividers, muted, quietControl, signedNumber, type ViewProps } from './shared'

export function Points({ state, onBack }: ViewProps & { onBack: () => void }) {
  const [query, setQuery] = useState('')
  const { ledger } = state.docs.rewards
  const search = query.trim().toLowerCase()
  const rows = ledger.map(row => ({ ...row, detail: formatLedgerDetail(row.detail) }))
    .filter(row => !search || [row.dayKey, row.title, row.detail].some(text => text.toLowerCase().includes(search)))
    .sort((a, b) => b.createdAt - a.createdAt)

  return <section aria-label="积分历史" className="mx-auto grid min-w-0 max-w-[720px] gap-5 px-1 pb-8">
    <header className="grid min-w-0 gap-2">
      <button type="button" onClick={onBack} className={quietControl + ' -ml-2 justify-self-start'}>← 返回回顾</button>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="m-0 font-[family-name:var(--tb-display)] text-[22px] font-semibold">积分历史</h2>
        {ledger.length > 0 && <span className="text-[13px] tabular-nums text-[var(--tb-muted)]">历史结余 {rewardBalance({ ledger })} 分</span>}
      </div>
      <p className={muted}>已停止计分和兑换。这里仅保留过去的记录。</p>
    </header>
    {ledger.length > 0 && <Input type="search" aria-label="搜索积分历史" placeholder="搜索记录或日期"
      value={query} onChange={e => setQuery(e.currentTarget.value)} />}
    <div data-points-ledger className={'min-w-0 ' + dividers}>
      {rows.length === 0 && <p role="status" className={muted}>{search ? '没有匹配的记录' : '没有历史积分记录'}</p>}
      {rows.map(row => <div key={row.id} data-ledger-id={row.id}
        className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 gap-y-1 py-3">
        <div className="text-[14px] font-medium [overflow-wrap:anywhere]">{row.title}</div>
        <span className={'text-[14px] tabular-nums ' + (row.revokedAt === null ? '' : 'text-[var(--tb-muted)] line-through')}>
          {signedNumber(row.pointsDelta)}
        </span>
        <div className="col-span-2 flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-[12px] text-[var(--tb-muted)]">
          <time className="tabular-nums" dateTime={row.dayKey}>{row.dayKey}</time>
          {row.revokedAt !== null && <span>已撤销</span>}
          {row.detail && <span className="[overflow-wrap:anywhere]">{row.detail}</span>}
        </div>
      </div>)}
    </div>
  </section>
}

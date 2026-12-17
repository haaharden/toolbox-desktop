import type { Snapshot } from '../model'
import { reflectionSummary } from '../contracts/focusReport'
import { duration } from './focusTimer'
import { muted } from './shared'
import { Icon } from './icons'

export function FocusSummary({state, date}: { state: Snapshot; date:string }) {
  if (state.settings.tasksFolded) return null
  const data = state.docs.focus
  const {report, focus, unlocks, fun} = reflectionSummary(data,date,Date.now())
  const reviews = data.reviews.filter(r => r.id.endsWith(':'+date))
  return <details data-focus-summary className="grid min-w-0 gap-2 rounded-[10px] bg-[var(--tb-surface-subtle)] px-3 py-2 text-[13px] leading-relaxed">
    <summary className="cursor-pointer font-medium text-[var(--tb-text)]">专注与数字健康{report.focus !== null && ' · '+duration(report.focus)}</summary>
    <div className="mt-2 grid min-w-0 gap-1 text-[var(--tb-muted)]">
      <span>专注 {duration(report.focus)} · 娱乐 {duration(report.metric('funSec').value)} · 解锁 {report.metric('unlocks').value ?? '—'} 次</span>
      <span>前 7 天日均 · 专注 {duration(focus)} · 娱乐 {duration(fun)} · 解锁 {unlocks ?? '—'} 次</span>
      <span>{report.peak ? '娱乐最集中的时段为 '+report.peak.label : '没有可判断的分心时段'}。缺少完整记录的指标不作比较。</span>
      {reviews.map(r => <article key={r.id} className="grid gap-1 pt-2 text-[var(--tb-text)] [overflow-wrap:anywhere]">
        <strong className="flex items-center gap-1"><Icon name="spark" />{r.id.startsWith('daily:') ? 'AI 每日总结' : 'AI 每周复盘'}</strong>
        <p className={muted}>{r.summary}</p>
        {r.suggestions.map((s,i) => <span key={i}>{i+1}. {s}</span>)}
      </article>)}
      {!reviews.length && <span>{state.settings.focusLocal.ai ? '尚无 AI 回填。完整日结束后由个人 AI 管家生成。' : 'AI 复盘未开启'}</span>}
    </div>
  </details>
}

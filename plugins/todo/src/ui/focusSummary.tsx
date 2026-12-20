import type { Snapshot } from '../model'
import { reflectionMetrics, reflectionSummary } from '../contracts/focusReport'
import { duration } from './focusTimer'
import { muted } from './shared'
import { Icon } from './icons'

export function FocusSummary({ state, date }: { state: Snapshot; date: string }) {
  if (state.settings.tasksFolded) return null
  const data = state.docs.focus
  const { report, focus, unlocks, fun } = reflectionSummary(data, date, Date.now())
  const metrics = reflectionMetrics(state.docs, date)
  const behaviorRows = state.docs.rewards.ledger.filter(
    row => row.revokedAt === null && row.dayKey === date && row.pointsDelta > 0 &&
      (row.ruleId?.startsWith('points-rule:') || row.sourceKey?.startsWith('exercise-day:')),
  )
  const behaviorPoints = behaviorRows.reduce((sum, row) => sum + row.pointsDelta, 0)
  const behaviorNames = [...new Set(behaviorRows.map(row => row.title))]
  const reviews = data.reviews.filter(r => r.id.endsWith(':' + date))
  return <details data-focus-summary className="grid min-w-0 gap-2 rounded-[9px] bg-[var(--tb-surface-subtle)] px-3 py-2 text-[13px] leading-relaxed">
    <summary className="cursor-pointer font-medium text-[var(--tb-text)]">专注与数字健康{report.focus !== null && ' · ' + duration(report.focus)}</summary>
    <div className="mt-2 grid min-w-0 gap-1 text-[var(--tb-muted)]">
      <span>专注 {duration(report.focus)} · 娱乐 {duration(report.metric('funSec').value)} · 解锁 {report.metric('unlocks').value ?? '—'} 次</span>
      <span>运动 {metrics.exerciseMinutes} 分钟 · 电脑 X/哔哩 {metrics.computerOpens} 次 / {metrics.computerMinutes} 分钟</span>
      <span>防沉迷触发 {metrics.guardTriggers} 次 / 解除 {metrics.guardReleases} 次 · 启动 5 分钟 {metrics.startFive} 次</span>
      {behaviorRows.length > 0 && <span>今日已计分 +{behaviorPoints} 分 · {behaviorNames.join('、')}</span>}
      <span>前 7 天日均 · 专注 {duration(focus)} · 娱乐 {duration(fun)} · 解锁 {unlocks ?? '—'} 次</span>
      {report.peak && <span>娱乐高峰 {report.peak.label}</span>}
      {reviews.map(r => <article key={r.id} className="grid gap-1 pt-2 text-[var(--tb-text)] [overflow-wrap:anywhere]">
        <strong className="flex items-center gap-1"><Icon name="spark" />{r.id.startsWith('daily:') ? 'AI 每日总结' : 'AI 每周复盘'}</strong>
        <p className={muted}>{r.summary}</p>
        {r.suggestions.map((s, i) => <span key={i}>{i + 1}. {s}</span>)}
      </article>)}
      {!reviews.length && <span>{state.settings.focusLocal.ai ? '暂无 AI 复盘' : 'AI 复盘未开启'}</span>}
    </div>
  </details>
}

import { useMemo, useState } from 'react'
import { Button, Checkbox, Input, SegmentTrack } from '@toolbox/ui'
import { addDays, dayKey } from '../dates'
import { intervals, running } from '../contracts/focus'
import { focusReport } from '../contracts/focusReport'
import { FocusSummary } from './focusSummary'
import { FocusWidget, duration, useClock } from './focusTimer'
import { Icon } from './icons'
import { listCard, localDateTime, localTime, muted, quiet, Section, type ViewProps } from './shared'

type Props = Omit<ViewProps, 'open'>
const box = listCard + ' grid content-start gap-3 p-4'
const group = 'flex flex-wrap items-center gap-2'
const line = 'flex min-w-0 flex-wrap items-center justify-between gap-2'
const tab = 'cursor-pointer rounded-[7px] border-0 bg-transparent px-2.5 py-1 font-[inherit] text-[12.5px] text-[var(--tb-muted)] aria-pressed:font-semibold aria-pressed:text-[var(--tb-text)]'

function FocusGuardCard({ state, call, toast }: Props) {
  const { guardEnabled } = state.docs.focus.settings
  const { guardX, guardBilibili, guardKeywords } = state.settings.focusLocal
  const videoSocialEnabled = guardX || guardBilibili
  const mutedHere = state.settings.mutedFocusId && running(state.docs.focus, Date.now())?.id === state.settings.mutedFocusId
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  const run = (payload: Record<string, unknown>, message?: string) => {
    if (pending) return
    setPending(true)
    setError('')
    void call('focusRound', payload)
      .then(() => { if (message) toast?.(message) }, err => setError(err instanceof Error ? err.message : '操作失败'))
      .finally(() => setPending(false))
  }

  return <section data-global-guard aria-label="电脑专注提醒" className={box}>
    <div className={line}>
      <Checkbox data-guard-toggle checked={guardEnabled} disabled={pending}
        onChange={e => run({ action: 'guard', guardEnabled: e.currentTarget.checked })}>
        专注时提醒我减少分心
      </Checkbox>
      <span className={muted} data-guard-status>{!guardEnabled ? '提醒已关闭' : mutedHere ? '本轮已静音' : '仅专注时提醒'}</span>
    </div>
    {error && <p role="alert" className="m-0 text-[12px] text-[var(--tb-danger)]">{error}</p>}
    <details data-guard-config className="border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2.5">
      <summary
        title="仅在专注期间检查活动窗口标题与进程名。"
        aria-description="仅在专注期间检查活动窗口标题与进程名。"
        className="cursor-pointer text-[12.5px] font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]"
      >
        选择要提醒的应用和网页
      </summary>
      <form
        key={`${videoSocialEnabled}-${guardKeywords.join(',')}`}
        className="mt-3 grid min-w-0 gap-3"
        onSubmit={event => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          const rawKeywords = String(values.get('guardKeywords') ?? '')
            .split(/[,，、\n]/)
            .map(s => s.trim())
            .filter(Boolean)
          run({
            action: 'guard',
            guardX: values.has('guardEntertainment'),
            guardBilibili: values.has('guardEntertainment'),
            guardKeywords: rawKeywords,
          }, '已保存专注提醒')
        }}
      >
        <div className={group}>
          <Checkbox name="guardEntertainment" defaultChecked={videoSocialEnabled}>X 和 bilibili</Checkbox>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex min-w-0 flex-1 basis-56 items-center gap-2">
            <span className="shrink-0">自定义标题关键词</span>
            <Input
              name="guardKeywords"
              placeholder="逗号分隔，例如 YouTube, 微博"
              defaultValue={guardKeywords.join(', ')}
            />
          </label>
        </div>
        <Button type="submit" tone="neutral" disabled={pending} className="justify-self-start">保存提醒设置</Button>
      </form>
    </details>
  </section>
}

function ReviewSettings({ state, call }: Props) {
  const [pending, setPending] = useState(false)
  const hint = '仅允许已连接本机的 Dot 根据汇总统计复盘，不含应用名与反思正文。'
  return <div className={line}>
    <Checkbox name="ai" checked={state.settings.focusLocal.ai} disabled={pending}
      title={hint} aria-description={hint}
      onChange={event => {
        setPending(true)
        void call('focusRound', { action: 'reviewConsent', ai: event.currentTarget.checked })
          .catch(() => {}).finally(() => setPending(false))
      }}>
      允许已连接的 Dot 使用专注统计复盘
    </Checkbox>
    <Button tone="quiet" className={quiet} title="应用限制与排行需在手机端单独开启。"
      aria-description="应用限制与排行需在手机端单独开启。"
      onClick={() => void call('openCloud').catch(() => {})}>
      <Icon name="cloud" />打开同步设置
    </Button>
  </div>
}

type Bar = { label:string; focus:number | null; fun:number | null }
function Chart({rows,title}:{rows:Bar[];title:string}) {
  const [selected,select] = useState<number>()
  const max = Math.max(1,...rows.flatMap(r => [r.focus ?? 0,r.fun ?? 0]))
  const index = selected !== undefined && rows[selected] ? selected : rows.length-1
  const row = rows[index]!
  const desc = (r:Bar) => r.label+' · 专注 '+duration(r.focus)+' · 娱乐 '+duration(r.fun)
  return <Section title={title}>
    <div className={line+' text-[12px]'}>
      <span className={group}><span className="text-[var(--tb-warm)]">● 专注</span><span className="text-[var(--tb-muted)]">◆ 娱乐</span></span>
      <output className="tabular-nums">{desc(row)}</output>
    </div>
    <div className="min-w-0 overflow-x-auto pb-1">
      <div className="flex h-28 items-end gap-0.5 border-0 border-b border-solid border-[var(--tb-border-strong)]"
        style={{ minWidth:Math.min(rows.length*10,3800) }} role="group" aria-label={title}>
        {rows.map((r,i) => <button key={r.label} type="button" aria-label={desc(r)} title={desc(r)}
          onFocus={() => select(i)} onClick={() => select(i)} onPointerEnter={() => select(i)}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-end justify-center gap-px rounded-t border-0 bg-transparent p-0 hover:bg-[var(--tb-nav-hover)] focus-visible:outline-offset-[-2px]">
          {[r.focus,r.fun].map((v,j) => v === null ?
            <span key={j} className="mb-1 h-px w-[35%] max-w-3 bg-[var(--tb-border-strong)]" /> :
            <span key={j} className={'w-[40%] max-w-5 rounded-t-[3px] transition-[height] motion-reduce:transition-none ' +
              (j ? 'bg-[var(--tb-muted)]/65' : 'bg-[var(--tb-warm)]')}
              style={{height:v ? Math.max(2,v/max*96)+'%' : 0}} />)}
        </button>)}
      </div>
    </div>
    <div className={line+' text-[11px] tabular-nums text-[var(--tb-muted)]'}>
      <span>{rows[0]?.label}</span>{rows.length > 3 && <span>{rows[Math.floor(rows.length/2)]?.label}</span>}
      {rows.length > 1 && <span>{rows.at(-1)?.label}</span>}
    </div>
  </Section>
}

function change(value:number|null, time=true) {
  return value === null ? '—' : (value>0 ? '+' : value<0 ? '−' : '') + (time ? duration(Math.abs(value)) : Math.abs(value)+' 次')
}

export function FocusPage(props:Props) {
  const {state} = props
  const data = state.docs.focus, today = state.today
  const [expanded, setExpanded] = useState(false)
  const [period,setPeriod] = useState(7)
  const [start,setStart] = useState(addDays(today,-6))
  const [end,setEnd] = useState(today)
  const [rank,setRank] = useState<'seconds'|'opens'|'giveUps'>('seconds')
  const from = period ? addDays(today,1-period) : start
  const to = period ? today : end
  const active = running(data,Date.now())
  const now = useClock(expanded && !!active)
  const report = useMemo(() => expanded && to <= today && focusReport(data,from,to,now), [expanded,data,from,to,today,now])
  const history = !report ? [] : intervals(data,now).filter(r => dayKey(r.s.startedAt) <= to && dayKey(r.end-1) >= from).reverse()
  const metric = (key:'screenSec'|'funSec'|'longestSec'|'unlocks'|'giveUps'|'focusOpens') => {
    if (!report) return ''
    const {count,value} = report.metric(key)
    return (value === null ? '—' : key.endsWith('Sec') ? duration(value) : String(value)+' 次') +
      (count && count < report.length ? ' · '+count+' 天' : '')
  }
  const newest = data.days.at(-1)
  const status = !state.focusSync ? '专注同步未开启' : !navigator.onLine ? '离线，显示上次记录' :
    !newest ? '未收到手机统计，请检查手机授权与分享设置' :
    newest.day < today || now-newest.updatedAt > 30*60_000 ? '手机数据可能已过时' : '手机统计已更新'
  const reviews = !report ? [] : data.reviews.filter(r => from <= r.id.split(':')[1]! && r.id.split(':')[1]! <= to)
  return <main data-focus-view className="mx-auto grid w-full min-w-0 max-w-[940px] gap-3.5 text-[13px] text-[var(--tb-text)]">
    <div className={line}>
      <h1 className="m-0 flex items-center gap-2 font-[family-name:var(--tb-display)] text-[19px] font-semibold">
        <Icon name="focus" className="size-5 text-[var(--tb-warm)]" />专注
      </h1>
    </div>
    <FocusWidget state={state} call={props.call} toast={props.toast} />
    {!state.settings.tasksFolded && <>
      <FocusGuardCard {...props} />
      <details className={box} data-focus-rules onToggle={e => setExpanded(e.currentTarget.open)}>
        <summary className="cursor-pointer text-[14px] font-semibold">统计、历史与复盘</summary>
        {expanded && <div className="mt-3 grid min-w-0 gap-3">
          <div className={line}>
            <SegmentTrack value={String(period)} className="flex flex-wrap gap-0.5 rounded-[9px] bg-[var(--tb-segment-track)] p-0.5">
              {[1,7,30,0].map(n => <button key={n} type="button" data-focus-period={n} aria-pressed={n===period} className={tab}
                onClick={() => setPeriod(n)}>{n === 0 ? '自定义' : n === 1 ? '今日' : '近 '+n+' 天'}</button>)}
            </SegmentTrack>
            <span className={muted}>{status}{newest && ' · '+localDateTime.format(newest.updatedAt)}</span>
          </div>
          {!period && <div className={group}>
            <Input aria-label="开始日期" type="date" max={today} value={start} className="!w-40" onChange={e => setStart(e.target.value)} />
            至<Input aria-label="结束日期" type="date" max={today} value={end} className="!w-40" onChange={e => setEnd(e.target.value)} />
          </div>}
          <ReviewSettings {...props} />
          {!report ? <p role="alert" className={muted}>请选择不晚于今天的有效日期，范围最多 366 天。</p> : <>
            <div className={box}>
              <div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-4 @min-[610px]/workspace:grid-cols-4">
                {[
                  ['专注时长',duration(report.focus)],['专注次数',report.count === null ? '—' : report.count+' 次'],
                  ['手机使用',metric('screenSec')],['娱乐时长',metric('funSec')],['解锁',metric('unlocks')],
                  ['返回桌面',metric('giveUps')],['最长连续娱乐',metric('longestSec')],['专注时打开娱乐',metric('focusOpens')],
                ].map(([label,value]) => <div key={label} className="grid content-start gap-1">
                  <span className={muted}>{label}</span><strong className="text-[16px] font-semibold tabular-nums">{value}</strong>
                </div>)}
              </div>
              <p className={muted}>{from} 至 {to} · 专注 {report.measured} 天 · 手机完整 {report.complete}/{report.length} 天（— 为缺数据）</p>
              {report.focus === null && !report.rows.length ? <p className={muted}>暂无记录。</p> :
                <p className={muted}>较前 {report.length} 天 · 专注 {change(report.compare('focus'))} · 娱乐 {change(report.compare('funSec'))} · 解锁 {change(report.compare('unlocks'),false)}</p>}
            </div>
            {!!(report.measured || report.rows.length) && <div className={box+' @min-[760px]/workspace:grid-cols-2'}>
              {report.length > 1 && <Chart title="每日趋势" rows={report.days.map(d => ({label:d.day.slice(5),focus:d.focus ? d.focus.ms/1000 : null,fun:d.phone?.funSec ?? null}))} />}
              <Chart title="按小时累计" rows={report.hours} />
            </div>}
            <div className="grid min-w-0 gap-3.5 @min-[720px]/workspace:grid-cols-2">
              <div className={box}>
                <Section title="应用排行" actions={<div className={group}>
                  {(['seconds','opens','giveUps'] as const).map((k,i) => <button className={tab} key={k} aria-pressed={rank===k} onClick={() => setRank(k)}>{['时长','次数','返回桌面'][i]}</button>)}
                </div>}>
                  {!report.apps.length && <p className={muted}>暂无应用汇总。</p>}
                  <div className="grid max-h-56 gap-2 overflow-auto">
                    {report.apps.sort((a,b) => b[rank]-a[rank]).map(a => <div className={line} key={a.name}>
                      <span className="[overflow-wrap:anywhere]">{a.name}</span><strong>{rank==='seconds' ? duration(a.seconds) : a[rank]+' 次'}</strong>
                    </div>)}
                  </div>
                </Section>
              </div>
              <div className={box}>
                <Section title="专注历史" count={history.length}>
                  {!history.length && <p className={muted}>暂无记录。</p>}
                  <div className="grid max-h-56 gap-2 overflow-auto tabular-nums">
                    {history.map(({s,end}) => <div key={s.id} className={line}>
                      <span>{localDateTime.format(s.startedAt)} – {active?.id === s.id ? '进行中' :
                        dayKey(s.startedAt) === dayKey(end) ? localTime.format(end) : localDateTime.format(end)}</span>
                      <strong>{duration((end-s.startedAt)/1000)}</strong>
                    </div>)}
                  </div>
                </Section>
              </div>
            </div>
            <div className={box}>
              <Section title="每日总结与每周复盘">
                <FocusSummary state={state} date={to} />
                {[...new Set(reviews.map(r => r.id.split(':')[1]!))].filter(day => day !== to).sort().reverse().map(day =>
                  <div key={day} className="grid gap-1"><span className={muted}>{day}</span><FocusSummary state={state} date={day} /></div>)}
              </Section>
            </div>
          </>}
        </div>}
      </details>
    </>}
  </main>
}

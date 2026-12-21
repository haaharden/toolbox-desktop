import { useMemo, useState } from 'react'
import { Badge, Button, Checkbox, formatElapsedTime, Input, SegmentTrack } from '@toolbox/ui'
import { addDays, dayKey } from '../dates'
import { ENTERTAINMENT_MIN_MINUTES, baseline, entertainmentQuotaState, entertainmentRedeemCost, intervals, running } from '../contracts/focus'
import { focusReport } from '../contracts/focusReport'
import { DEFAULT_ZONE } from '../model'
import { rewardBalance } from '../points'
import { FocusSummary } from './focusSummary'
import { FocusWidget, duration, useClock } from './focusTimer'
import { Icon } from './icons'
import { listCard, localDateTime, localTime, muted, quiet, Section, type ViewProps } from './shared'

type Props = Omit<ViewProps, 'open'>
const box = listCard + ' grid content-start gap-3 p-4'
const group = 'flex flex-wrap items-center gap-2'
const line = 'flex min-w-0 flex-wrap items-center justify-between gap-2'
const tab = 'cursor-pointer rounded-[7px] border-0 bg-transparent px-2.5 py-1 font-[inherit] text-[12.5px] text-[var(--tb-muted)] aria-pressed:font-semibold aria-pressed:text-[var(--tb-text)]'

function GlobalGuardCard({ state, call, toast, now }: Props & { now: number }) {
  const { guardEnabled } = state.docs.focus.settings
  const { guardX, guardBilibili, guardKeywords } = state.settings.focusLocal
  const videoSocialEnabled = guardX || guardBilibili
  const balance = rewardBalance(state.docs.rewards)
  const peaceOptions = [10, 20, 30, 60] as const
  const [pending, setPending] = useState(false)
  const [redeemMinutesText, setRedeemMinutesText] = useState('10')
  const [redeemError, setRedeemError] = useState('')
  const quota = entertainmentQuotaState(state.docs.focus.settings, now, dayKey(now, DEFAULT_ZONE))
  const remainingSec = Math.max(0, Math.ceil(quota.remainingMs / 1000))
  const dailySec = Math.max(0, Math.ceil(quota.dailyRemainingMs / 1000))
  const bankSec = Math.max(0, Math.ceil(quota.bankMs / 1000))
  const parsedMinutes = /^\d{1,4}$/.test(redeemMinutesText.trim()) ? Number(redeemMinutesText.trim()) : NaN
  const validMinutes = Number.isSafeInteger(parsedMinutes) && parsedMinutes >= ENTERTAINMENT_MIN_MINUTES && parsedMinutes <= 1440
  const customCost = validMinutes ? entertainmentRedeemCost(parsedMinutes, quota.unitMinutes, quota.pricePoints) : 0
  const activeTargets = [
    ...(videoSocialEnabled ? ['视频与社交'] : []),
    ...guardKeywords,
  ]
  const statusText = quota.active
    ? `娱乐模式中：剩 ${formatElapsedTime(remainingSec)}`
    : !guardEnabled
      ? '已关闭'
      : remainingSec === 0
        ? '守护中：额度已用完'
        : activeTargets.length
          ? `守护中：监测 ${activeTargets.join('、')}`
          : '守护中：尚未启用监测目标'
  const statusTone = quota.active ? 'warm' : !guardEnabled ? 'muted' : remainingSec === 0 ? 'warm' : 'success'

  const run = (payload: Record<string, unknown>, message?: string) => {
    if (pending) return
    setPending(true)
    setRedeemError('')
    void call('focusRound', payload)
      .then(() => { if (message) toast?.(message) }, err => setRedeemError(err instanceof Error ? err.message : '操作失败'))
      .finally(() => setPending(false))
  }

  const redeem = (minutes: number) => {
    if (!Number.isSafeInteger(minutes) || minutes < ENTERTAINMENT_MIN_MINUTES || minutes > 1440) {
      setRedeemError('最低兑换 10 分钟（整数 10–1440）')
      return
    }
    run(
      { action: 'redeemPeace', minutes },
      quota.active ? `已加兑 ${minutes} 分钟并延长当前娱乐时间` : `已兑换 ${minutes} 分钟，永久有效`,
    )
  }

  return <section data-global-guard aria-label="全局防沉迷" className={box}>
    <div className={line}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Icon name="shield" className="size-4 text-[var(--tb-warm)]" />
        <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold">全局防沉迷</h2>
        <Badge tone={statusTone} className="max-w-full truncate">
          <span data-guard-status>{statusText}</span>
        </Badge>
      </div>
      <Checkbox
        data-guard-toggle
        checked={guardEnabled}
        disabled={pending}
        onChange={e => run({ action: 'guard', guardEnabled: e.currentTarget.checked }, e.currentTarget.checked ? '已开启全局防沉迷' : '已关闭全局防沉迷')}
      >
        开启全局防沉迷
      </Checkbox>
    </div>

    <div className="grid gap-2.5 rounded-[10px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3">
      <div className={line}>
        <div className={muted + ' flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums'}>
          <span>今日免费 <strong className="font-semibold text-[var(--tb-text)]">{formatElapsedTime(dailySec)}</strong></span>
          <span>永久余额 <strong className="font-semibold text-[var(--tb-success)]">{formatElapsedTime(bankSec)}</strong></span>
          <span>价格 <strong className="font-semibold text-[var(--tb-gold)]">{quota.unitMinutes}分={quota.pricePoints}积分</strong></span>
          <span>积分 <strong className="font-semibold text-[var(--tb-text)]">{balance}</strong></span>
        </div>
        {quota.active ? (
          <Button
            tone="neutral"
            data-guard-end-peace
            disabled={pending}
            onClick={() => run({ action: 'exitEntertainment' }, '已回到正常模式，剩余额度已保留')}
          >
            回到正常模式
          </Button>
        ) : remainingSec > 0 ? (
          <Button
            tone="primary"
            data-guard-enter-entertainment
            disabled={pending}
            onClick={() => run({ action: 'enterEntertainment' }, '已进入娱乐模式')}
          >
            进入娱乐模式
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2" data-guard-redeem-peace-options>
        {peaceOptions.map(minutes => {
          const cost = entertainmentRedeemCost(minutes, quota.unitMinutes, quota.pricePoints)
          return (
            <Button
              key={minutes}
              tone="neutral"
              data-guard-redeem-peace={minutes === 10 ? true : undefined}
              data-guard-redeem-peace-minutes={minutes}
              disabled={pending || balance < cost}
              onClick={() => redeem(minutes)}
            >
              +{minutes} 分钟（-{cost}）
            </Button>
          )
        })}
        <form className="ml-auto flex items-center gap-1.5" onSubmit={e => { e.preventDefault(); redeem(parsedMinutes) }}>
          <Input
            aria-label="自定义兑换分钟"
            type="number"
            min={ENTERTAINMENT_MIN_MINUTES}
            max={1440}
            value={redeemMinutesText}
            onChange={e => { setRedeemMinutesText(e.currentTarget.value); setRedeemError('') }}
            className="!w-20 text-center tabular-nums"
          />
          <Button type="submit" tone="primary" disabled={pending || !validMinutes || balance < customCost}>
            兑换（{validMinutes ? `-${customCost}` : '≥10'}）
          </Button>
        </form>
      </div>
      {redeemError && <p role="alert" className="m-0 text-[12px] text-[var(--tb-danger)]">{redeemError}</p>}
    </div>

    <details data-guard-config className="border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2.5">
      <summary
        title="仅检查活动窗口标题与进程名，命中后 2 分钟复提醒。"
        aria-description="仅检查活动窗口标题与进程名，命中后 2 分钟复提醒。"
        className="cursor-pointer text-[12.5px] font-medium text-[var(--tb-muted)] hover:text-[var(--tb-text)]"
      >
        防沉迷规则与目标设置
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
          }, '防沉迷配置已保存')
        }}
      >
        <div className={group}>
          <Checkbox name="guardEntertainment" defaultChecked={videoSocialEnabled}>监测视频与社交（X、bilibili）</Checkbox>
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
        <Button type="submit" tone="neutral" disabled={pending} className="justify-self-start">保存防沉迷配置</Button>
      </form>
    </details>
  </section>
}

function FocusRules({state,call,toast}:Props) {
  const data = state.docs.focus, current = data.settings
  const base = baseline(data,Date.now())
  return <details className={box} data-focus-rules>
    <summary className="cursor-pointer text-[14px] font-semibold">手机规则、积分与 AI 复盘</summary>
    <form key={current.updatedAt} className="mt-3 grid min-w-0 gap-3" onSubmit={event => {
      event.preventDefault()
      const values = new FormData(event.currentTarget)
      const goal = (k:string) => values.get(k) ? Number(values.get(k)) : null
      const settings = { enabled:values.has('enabled'), cap:Number(values.get('cap')),
        ...(base.count === 7 ? {unlockGoal:goal('unlock'), funGoalMin:goal('fun'), bedtimeGoal:values.has('bed')} : {}) }
      void call('focusRound',{action:'settings',settings,ai:values.has('ai')}).then(() => toast?.('专注设置已保存'), () => {})
    }}>
      <Button
        className="justify-self-start"
        title="应用限制与排行需在手机端单独开启。"
        aria-description="应用限制与排行需在手机端单独开启。"
        onClick={() => void call('openCloud').catch(() => {})}
      ><Icon name="cloud" />打开同步设置</Button>
      <Checkbox
        name="enabled"
        defaultChecked={current.enabled}
        title="按北京时间每日累计：每 25 分钟 +3，满 2 小时 +5，满 4 小时 +10；完整日目标各 +5。"
        aria-description="按北京时间每日累计：每 25 分钟 +3，满 2 小时 +5，满 4 小时 +10；完整日目标各 +5。"
      ><span title="按北京时间每日累计：每 25 分钟 +3，满 2 小时 +5，满 4 小时 +10；完整日目标各 +5。">启用专注与目标积分</span></Checkbox>
      <label className={group}>每日上限
        <Input required name="cap" type="number" min="0" max="500" className="!w-24" defaultValue={current.cap} /> 分
      </label>
      {base.count === 7 ? <>
        <span data-focus-baseline className={muted + ' tabular-nums'} title="前 7 日均值；目标留空即关闭">基准：解锁 {base.unlocks} 次 · 娱乐 {base.funMin} 分 · 留空关闭</span>
        <div className={group}>
          <label className={group}>解锁最多<Input type="number" min="0" max="10000" name="unlock" className="!w-24" defaultValue={current.unlockGoal ?? ''} />次</label>
          <label className={group}>娱乐最多<Input type="number" min="0" max="1440" name="fun" className="!w-24" defaultValue={current.funGoalMin ?? ''} />分钟</label>
        </div>
        <Checkbox name="bed" defaultChecked={current.bedtimeGoal}>睡前保护达标</Checkbox>
      </> : <span data-focus-baseline className={muted + ' tabular-nums'} title="收齐 7 天完整数据后可选填目标">基准观察 {base.count}/7 天</span>}
      <Checkbox
        name="ai"
        defaultChecked={state.settings.focusLocal.ai}
        title="仅提供汇总统计，不含应用名与反思正文；关闭后停止请求。"
        aria-description="仅提供汇总统计，不含应用名与反思正文；关闭后停止请求。"
      ><span title="仅提供汇总统计，不含应用名与反思正文；关闭后停止请求。">允许个人 AI 管家生成每日总结和每周复盘</span></Checkbox>
      <Button type="submit" tone="primary" className="justify-self-start">保存设置</Button>
    </form>
  </details>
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
  const {state,call} = props
  const data = state.docs.focus, today = state.today
  const [period,setPeriod] = useState(7)
  const [start,setStart] = useState(addDays(today,-6))
  const [end,setEnd] = useState(today)
  const [rank,setRank] = useState<'seconds'|'opens'|'giveUps'>('seconds')
  const from = period ? addDays(today,1-period) : start
  const to = period ? today : end
  const active = running(data,Date.now())
  const now = useClock(!!active || data.settings.peaceUntil > Date.now())
  const report = useMemo(() => to <= today && focusReport(data,from,to,now), [data,from,to,today,now])
  const history = intervals(data,now).filter(r => dayKey(r.s.startedAt) <= to && dayKey(r.end-1) >= from).reverse()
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
  const reviews = data.reviews.filter(r => from <= r.id.split(':')[1]! && r.id.split(':')[1]! <= to)
  return <main data-focus-view className="grid min-w-0 gap-3.5 text-[13px] text-[var(--tb-text)]">
    <div className={line}>
      <h1 className="m-0 flex items-center gap-2 font-[family-name:var(--tb-display)] text-[19px] font-semibold">
        <Icon name="focus" className="size-5 text-[var(--tb-warm)]" />专注
      </h1>
      {!state.settings.tasksFolded && <SegmentTrack value={String(period)} className="flex flex-wrap gap-0.5 rounded-[9px] bg-[var(--tb-segment-track)] p-0.5">
        {[1,7,30,0].map(n => <button key={n} type="button" data-focus-period={n} aria-pressed={n===period} className={tab}
          onClick={() => setPeriod(n)}>{n === 0 ? '自定义' : n === 1 ? '今日' : '近 '+n+' 天'}</button>)}
      </SegmentTrack>}
    </div>
    <FocusWidget state={state} call={call} toast={props.toast} />
    {!state.settings.tasksFolded && <>
      <GlobalGuardCard {...props} now={now} />
      {!period && <div className={group}>
        <Input aria-label="开始日期" type="date" max={today} value={start} className="!w-40" onChange={e => setStart(e.target.value)} />
        至<Input aria-label="结束日期" type="date" max={today} value={end} className="!w-40" onChange={e => setEnd(e.target.value)} />
      </div>}
      <div className={line}>
        <span className={muted}>{status}{newest && ' · '+localDateTime.format(newest.updatedAt)}</span>
        <Button tone="quiet" className={quiet} onClick={() => {
          const rules = document.querySelector<HTMLDetailsElement>('[data-focus-rules]')
          if (rules) { rules.open = true; rules.querySelector('summary')?.focus(); rules.scrollIntoView({block:'start'}) }
        }}>
          <Icon name="settings" />规则与目标</Button>
      </div>
      {!report ? <p role="alert" className={muted}>请选择不晚于今天的有效日期，范围最多 366 天。</p> : <>
        <div className={box}>
          <div className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-4 @min-[610px]/workspace:grid-cols-4">
            {[
              ['专注时长',duration(report.focus)],['专注次数',report.count === null ? '—' : report.count+' 次'],
              ['手机使用',metric('screenSec')],['娱乐时长',metric('funSec')],['解锁',metric('unlocks')],
              ['主动放弃',metric('giveUps')],['最长连续娱乐',metric('longestSec')],['专注时打开娱乐',metric('focusOpens')],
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
              {(['seconds','opens','giveUps'] as const).map((k,i) => <button className={tab} key={k} aria-pressed={rank===k} onClick={() => setRank(k)}>{['时长','次数','放弃'][i]}</button>)}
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
      <FocusRules {...props} />
    </>}
  </main>
}

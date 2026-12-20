import { useMemo, useState } from 'react'
import { Badge, Button, Checkbox, formatElapsedTime, Input, SegmentTrack } from '@toolbox/ui'
import { addDays, dayKey } from '../dates'
import { baseline, intervals, running } from '../contracts/focus'
import { focusReport } from '../contracts/focusReport'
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

const SEDENTARY_PRESETS = [30, 45, 50, 60, 90] as const

function StartFivePanel({ state, call }: Props) {
  const sessions = state.settings.startFiveSessions ?? []
  const target = state.docs.todos.todos.find(row => !row.deletedAt && !row.done)
  const active = sessions.find(row => row.status === 'running')
  const choice = sessions.find(row => row.status === 'completed')
  return <section className={box + ' !gap-2'} data-focus-start-five>
    <div className={line}>
      <div className="grid gap-0.5"><strong>启动 5 分钟</strong><span className={muted}>先启动，再决定是否进入正式专注</span></div>
      {!active && !choice && <Button tone="warm" disabled={!target} onClick={() => target && void call('startTodoFive', { id: target.id })}>开始启动</Button>}
    </div>
    {active && <div className="flex flex-wrap items-center justify-between gap-2"><span className={muted}>正在启动，完成后自动计入积分</span><Button tone="quiet" onClick={() => void call('finishTodoFive', { sessionId: active.id, outcome: 'failed' })}>没能坚持 5 分钟</Button></div>}
    {choice && <div className="flex flex-wrap items-center justify-between gap-2"><span className={muted}>5 分钟完成，选择下一步</span><div className="flex gap-2"><Button tone="primary" onClick={() => void call('finishTodoFive', { sessionId: choice.id, outcome: 'formal' })}>进入正式专注</Button><Button tone="quiet" onClick={() => void call('finishTodoFive', { sessionId: choice.id, outcome: 'end' })}>先结束</Button></div></div>}
  </section>
}

function SedentaryCard({ state, call, toast, now }: Props & { now: number }) {
  const cfg = state.settings.sedentary
  const status = state.sedentaryStatus
  const [intervalInput, setIntervalInput] = useState(String(cfg.intervalMinutes))
  const [syncedInterval, setSyncedInterval] = useState(cfg.intervalMinutes)
  const [pending, setPending] = useState(false)
  if (cfg.intervalMinutes !== syncedInterval) {
    setSyncedInterval(cfg.intervalMinutes)
    setIntervalInput(String(cfg.intervalMinutes))
  }

  const saveConfig = (patch: { enabled?: boolean; intervalMinutes?: number }, message?: string) => {
    if (pending) return
    setPending(true)
    void call('configure', { sedentary: { ...cfg, ...patch } })
      .then(() => { if (message) toast?.(message) }, () => {})
      .finally(() => setPending(false))
  }

  const runAction = (action: 'startRest' | 'finishRest' | 'snooze' | 'markActive', message?: string) => {
    if (pending) return
    setPending(true)
    void call('sedentaryAction', { action })
      .then(() => { if (message) toast?.(message) }, () => {})
      .finally(() => setPending(false))
  }

  const restRemainingSec = status?.phase === 'resting' && status.restEndsAt !== null
    ? Math.max(0, Math.ceil((status.restEndsAt - now) / 1000))
    : 0
  const sittingMinutes = status?.sittingStartedAt !== null && status && (status.phase === 'sitting' || status.phase === 'deferred' || status.phase === 'prompt')
    ? Math.max(0, Math.floor((now - status.sittingStartedAt) / 60_000))
    : 0

  const badgeText = !cfg.enabled
    ? '已关闭'
    : !status || status.phase === 'away'
      ? '离开或锁屏暂停'
      : status.phase === 'resting'
        ? `休息倒计时 ${formatElapsedTime(restRemainingSec)}`
        : status.phase === 'rest_done'
          ? '3 分钟休息结束'
          : status.phase === 'deferred'
            ? '专注中，等待本轮结束（最多延迟 10 分钟）'
            : status.phase === 'snoozed'
              ? '已延后 5 分钟提醒'
              : status.phase === 'prompt'
                ? '提醒中，建议起身活动'
                : `已连续使用电脑 ${sittingMinutes} / ${cfg.intervalMinutes} 分钟`

  const badgeTone = !cfg.enabled || !status || status.phase === 'away'
    ? 'muted'
    : status.phase === 'resting' || status.phase === 'rest_done'
      ? 'success'
      : status.phase === 'prompt' || status.phase === 'deferred' || status.phase === 'snoozed'
        ? 'warm'
        : 'accent'

  return (
    <section
      data-sedentary-card
      aria-label="电脑防久坐提醒"
      title="仅本机空闲计时，不同步云端。"
      aria-description="仅本机空闲计时，不同步云端。"
      className={box}
    >
      <div className={line}>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Icon name="clock" className="size-4 text-[var(--tb-warm)]" />
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[15px] font-semibold">电脑防久坐提醒</h2>
          <Badge tone={badgeTone} className="max-w-full truncate">
            <span data-sedentary-status>{badgeText}</span>
          </Badge>
        </div>
        <Checkbox
          data-sedentary-toggle
          checked={cfg.enabled}
          disabled={pending}
          onChange={e => saveConfig({ enabled: e.currentTarget.checked }, e.currentTarget.checked ? '已开启防久坐提醒' : '已关闭防久坐提醒')}
        >
          开启防久坐提醒
        </Checkbox>
      </div>

      <div className={line}>
        <div className={group}>
          <span className={muted}>提醒间隔</span>
          {SEDENTARY_PRESETS.map(mins => (
            <button
              key={mins}
              type="button"
              data-sedentary-preset={mins}
              aria-pressed={cfg.intervalMinutes === mins}
              disabled={pending}
              onClick={() => saveConfig({ intervalMinutes: mins }, `防久坐间隔已设为 ${mins} 分钟`)}
              className={'inline-flex h-7 cursor-pointer items-center rounded-[7px] border border-solid px-2 font-[inherit] text-[12px] tabular-nums transition-colors disabled:opacity-50 ' +
                (cfg.intervalMinutes === mins
                  ? 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
                  : 'border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}
            >
              {mins} 分
            </button>
          ))}
          <form
            className="inline-flex items-center gap-1"
            onSubmit={e => {
              e.preventDefault()
              const parsed = Math.round(Number(intervalInput))
              if (Number.isFinite(parsed) && parsed >= 10 && parsed <= 180) {
                saveConfig({ intervalMinutes: parsed }, `防久坐间隔已设为 ${parsed} 分钟`)
              } else {
                setIntervalInput(String(cfg.intervalMinutes))
                toast?.('防久坐间隔需在 10 至 180 分钟之间')
              }
            }}
          >
            <Input
              aria-label="自定义防久坐间隔（分钟）"
              data-sedentary-interval
              type="number"
              min={10}
              max={180}
              value={intervalInput}
              disabled={pending}
              className="!w-[68px] !py-1 text-center !text-[12.5px] tabular-nums"
              onChange={e => setIntervalInput(e.currentTarget.value)}
            />
            <span className={muted}>分钟</span>
            {Number(intervalInput) !== cfg.intervalMinutes && (
              <Button type="submit" tone="neutral" disabled={pending} className="!min-h-7 !px-2 !text-[12px]">
                应用
              </Button>
            )}
          </form>
        </div>

        {cfg.enabled && (
          <div className={group}>
            {status?.phase === 'resting' ? (
              <Button
                tone="neutral"
                data-sedentary-finish-rest-btn
                disabled={pending}
                className="!min-h-7 !px-2.5 !text-[12px]"
                onClick={() => runAction('finishRest', '已结束休息并重新计时')}
              >
                提前结束休息
              </Button>
            ) : status?.phase === 'rest_done' ? (
              <Button
                tone="primary"
                data-sedentary-finish-rest-btn
                disabled={pending}
                className="!min-h-7 !px-2.5 !text-[12px]"
                onClick={() => runAction('finishRest', '已重新开始久坐计时')}
              >
                继续工作
              </Button>
            ) : (
              <>
                <Button
                  tone="primary"
                  data-sedentary-start-rest-btn
                  disabled={pending}
                  className="!min-h-7 !px-2.5 !text-[12px]"
                  onClick={() => runAction('startRest', '开始 3 分钟休息倒计时')}
                >
                  开始休息 3 分钟
                </Button>
                <Button
                  tone="neutral"
                  data-sedentary-active-btn
                  disabled={pending}
                  className="!min-h-7 !px-2.5 !text-[12px]"
                  onClick={() => runAction('markActive', '已重置防久坐计时')}
                >
                  刚活动过
                </Button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function GlobalGuardCard({ state, call, toast, now }: Props & { now: number }) {
  const { guardEnabled, peaceUntil } = state.docs.focus.settings
  const { guardX, guardBilibili, guardKeywords } = state.settings.focusLocal
  const videoSocialEnabled = guardX || guardBilibili
  const balance = rewardBalance(state.docs.rewards)
  const peaceOptions = [10, 20, 30, 60] as const
  const [pending, setPending] = useState(false)
  const peaceRemaining = peaceUntil > now ? Math.ceil((peaceUntil - now) / 1000) : 0
  const activeTargets = [
    ...(videoSocialEnabled ? ['视频与社交'] : []),
    ...guardKeywords,
  ]
  const statusText = !guardEnabled
    ? '已关闭'
    : peaceRemaining > 0
      ? `安心玩免打扰中：剩余 ${formatElapsedTime(peaceRemaining)}`
      : activeTargets.length
        ? `守护中：监测 ${activeTargets.join('、')}`
        : '守护中：尚未启用监测目标'
  const statusTone = !guardEnabled ? 'muted' : peaceRemaining > 0 ? 'warm' : 'success'

  const run = (payload: Record<string, unknown>, message?: string) => {
    if (pending) return
    setPending(true)
    void call('focusRound', payload)
      .then(() => { if (message) toast?.(message) }, () => {})
      .finally(() => setPending(false))
  }

  const redeem = (minutes: number) => run(
    { action: 'redeemPeace', minutes },
    `${peaceRemaining > 0 ? '已续兑' : '已兑换'} ${minutes} 分钟安心玩`,
  )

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

    <div className={line}>
      <span className={muted + ' tabular-nums'}>
        当前可用积分 <strong className="font-semibold text-[var(--tb-text)]">{balance}</strong> · 1 积分 = 1 分钟
      </span>
      <div className="flex flex-wrap items-center justify-end gap-2" data-guard-redeem-peace-options>
        {peaceOptions.map(minutes => (
          <Button
            key={minutes}
            tone={peaceRemaining > 0 ? 'neutral' : 'primary'}
            data-guard-redeem-peace={minutes === 10 ? true : undefined}
            data-guard-redeem-peace-minutes={minutes}
            disabled={pending || balance < minutes}
            onClick={() => redeem(minutes)}
          >
            {peaceRemaining > 0 ? '续兑' : '兑换'} {minutes} 分钟（-{minutes}）
          </Button>
        ))}
        {peaceRemaining > 0 && <>
          <Button
            tone="danger"
            data-guard-end-peace
            disabled={pending}
            onClick={() => run({ action: 'endPeace' }, '已提前结束安心玩')}
          >
            提前结束安心玩
          </Button>
        </>}
      </div>
    </div>

    <details data-guard-config className="border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2.5">
      <summary
        title="仅检查活动窗口标题与进程名，命中后 1 分钟复提醒。"
        aria-description="仅检查活动窗口标题与进程名，命中后 1 分钟复提醒。"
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
  const sedentaryTicking = state.sedentaryStatus?.phase === 'resting' || state.sedentaryStatus?.phase === 'sitting' || state.sedentaryStatus?.phase === 'deferred'
  const now = useClock(!!active || data.settings.peaceUntil > Date.now() || sedentaryTicking)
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
    <FocusWidget state={state} call={call} />
    <StartFivePanel state={state} call={call} />
    <SedentaryCard {...props} now={now} />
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

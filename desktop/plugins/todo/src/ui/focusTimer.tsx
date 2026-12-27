import { useEffect, useMemo, useState } from 'react'
import { Button, Checkbox, FocusGlyph, formatElapsedTime, IconButton, Input, SegmentTrack } from '@toolbox/ui'
import { focusDays, hardLimit, lastRound, phoneStatus, running } from '../contracts/focus'
import type { Snapshot } from '../model'
import { Icon } from './icons'
import { listCard, localDateTime, localTime, muted, quiet, type Call } from './shared'

export function duration(seconds: number | null) {
  if (seconds === null) return '—'
  if (seconds < 60) return Math.floor(seconds) + ' 秒'
  const minutes = Math.floor(seconds / 60)
  return minutes >= 60 ? Math.floor(minutes / 60) + ' 小时 ' + minutes % 60 + ' 分' : minutes + ' 分'
}

export function useClock(liveTick: boolean) {
  const [time, set] = useState(Date.now)
  useEffect(() => {
    set(Date.now())
    const timer = setInterval(() => set(Date.now()), liveTick ? 1000 : 60_000)
    return () => clearInterval(timer)
  }, [liveTick])
  return Math.max(time, Date.now())
}

type Props = { state: Snapshot; call: Call; compact?: boolean; privacyPeek?: boolean; toast?: (text: string) => void }
const choices = [['5', '5 分钟'], ['25', '25 分钟'], ['up', '不限时'], ['custom', '自定义']] as const
const choiceFor = (minutes: number | null) => minutes === null ? 'up' : minutes === 5 || minutes === 25 ? String(minutes) : 'custom'
const upHint = '不限时为手动结束的正向计时。'

export function FocusWidget({ state, call, compact = false, privacyPeek = false }: Props) {
  const { focus } = state.docs
  const { focusTracker: legacy, focusLocal: prefs, tasksFolded: work } = state.settings
  const [choice, setChoice] = useState(choiceFor(prefs.lastMinutes))
  const [pending, setPending] = useState(false)
  const [restrict, setRestrict] = useState(prefs.restrict)
  const [custom, setCustom] = useState(choice === 'custom' ? String(prefs.lastMinutes) : '')
  const [connected, setConnected] = useState(state.focusSync)
  const activeLegacy = legacy.runningStartedAt !== null
  const s = running(focus, Date.now())
  const startFiveSessions = state.settings.startFiveSessions ?? []
  const activeStartFive = [...startFiveSessions].reverse().find(row => row.status === 'running' || row.status === 'completed') ?? null
  const now = useClock(!!s || activeLegacy || activeStartFive?.status === 'running')
  const start = s?.startedAt ?? legacy.sessionStartedAt ?? legacy.runningStartedAt
  const elapsed = start === null ? 0 : Math.max(0, Math.floor((now - start) / 1000))
  const rest = s?.kind === 'break'
  const remaining = s && s.minutes !== null ? Math.max(0, Math.ceil((s.endsAt - now) / 1000)) : 0
  const startFiveRemaining = activeStartFive ? Math.max(0, Math.ceil((activeStartFive.endsAt - now) / 1000)) : 0
  const startFiveReady = activeStartFive !== null && (activeStartFive.status === 'completed' || startFiveRemaining <= 0)
  const taskId = s && s.id === state.settings.taskFocus?.id ? state.settings.taskFocus.todoId : activeStartFive?.todoId
  const task = compact && !privacyPeek && !work && taskId
    ? state.docs.todos.todos.find(row => row.id === taskId && row.deletedAt === null)?.text
    : null
  const phone = phoneStatus(focus, now, !!connected && navigator.onLine)
  const days = useMemo(() => compact ? null : focusDays(focus, now, undefined, {
    from: state.today.slice(0, 7) + '-01', to: state.today,
  }), [compact, focus, now, state.today])
  const carry = legacy.runningStartedAt === null ? 0 : Math.max(0, Math.floor((now - legacy.runningStartedAt) / 1000))
  const today = legacy.todaySeconds + carry + Math.floor((days?.get(state.today)?.ms ?? 0) / 1000)
  const last = lastRound(focus)
  const result = !s && last && last.id === prefs.lastResult?.id && now - prefs.lastResult.at < 3600_000 ? prefs.lastResult : null
  const minutes = choice === 'up' ? null : choice === 'custom' ? Number(custom) : Number(choice)
  const valid = choice !== 'custom' || /^\d{1,3}$/.test(custom) && +custom >= 1 && +custom <= 720
  useEffect(() => {
    if (compact) return
    let disposed = false
    const refresh = () => void call('focusConnected').then(ok => { if (!disposed) setConnected(ok === true) }, () => {})
    refresh()
    const interval = setInterval(refresh, s ? 5000 : 30_000)
    return () => { disposed = true; clearInterval(interval) }
  }, [call, s?.id, compact])

  const run = (action: string, extra: object = {}) => {
    if (pending) return
    setPending(true)
    void call('focusRound', { action, id: s?.id, opId: s?.opId, ...extra }).catch(() => {})
      .finally(() => setPending(false))
  }
  const finishFive = (outcome: 'formal' | 'end' | 'cancel') => {
    if (!activeStartFive || pending) return
    setPending(true)
    void call('finishTodoFive', { sessionId: activeStartFive.id, outcome })
      .catch(() => {}).finally(() => setPending(false))
  }
  const stop = () => {
    if (activeLegacy) { void call('standaloneFocus', { action: 'stop' }).catch(() => {}); return }
    run('end')
  }
  const restrictHint = (connected ? '手机确认后生效，' : '未开专注同步，') + '保护满 12 小时自动解除。'
  const active = start !== null
  const label = rest ? '休息中' : active ? '专注中' : minutes === null ? '正向计时' : '倒计时'
  const time = active ? formatElapsedTime(s?.minutes ? remaining : elapsed) :
    valid ? formatElapsedTime((minutes ?? 0) * 60) : '––:––'
  const hud = active && state.focusHudHidden && !rest &&
    <Button tone="quiet" className={quiet} onClick={() => void call('showFocusHud').catch(() => {})}>
      <Icon name="eye" className="size-3.5" />显示浮窗
    </Button>
  const endButton = <Button tone="neutral" data-focus-end disabled={pending} onClick={stop}>
    <FocusGlyph running />{rest ? '结束休息' : '结束专注'}
  </Button>
  const progress = s && s.minutes !== null && <div aria-hidden="true" className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
    <div className="h-full rounded-full bg-[var(--tb-warm)] transition-[width] duration-300 motion-reduce:transition-none"
      style={{ width: Math.min(100, elapsed * 100000 / (s.endsAt - s.startedAt)) + '%' }} />
  </div>

  if (compact && !active && !activeStartFive) return null
  return <section data-standalone-focus data-todo-focus-compact={compact || undefined} aria-label="专注计时"
    className={listCard + (compact ? ' grid gap-2 px-3 py-2' : ' grid gap-4 px-4 py-5')}>
    {activeStartFive &&
      <div data-start-five-strip className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <strong>{startFiveReady ? '已完成 5 分钟' : '专注中 '}</strong>
          {!startFiveReady && <span role="timer" className="tabular-nums">{formatElapsedTime(startFiveRemaining)}</span>}
          {task && <p className={muted + ' truncate'}>{task}</p>}
        </div>
        {startFiveReady ? <>
          <Button tone="warm" disabled={pending} onClick={() => finishFive('formal')}>记入历史</Button>
          <Button tone="quiet" disabled={pending} onClick={() => finishFive('end')}>跳过</Button>
        </> : <Button tone="neutral" disabled={pending} onClick={() => finishFive('cancel')}>结束</Button>}
      </div>}
    {compact && active && <>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Icon name="focus" className="size-4 text-[var(--tb-warm)]" />
        <strong className="whitespace-nowrap text-[13px] font-medium">{label} · <span role="timer" className="tabular-nums">{time}</span></strong>
        <span className={muted + ' min-w-0 flex-1 truncate'}>{task}</span>
        {hud}{endButton}
      </div>
      {progress}
    </>}
    {!compact && (active || !activeStartFive) && <>
      <div className="mx-auto grid w-full min-w-0 max-w-[30rem] justify-items-center gap-4 py-3">
        <span className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--tb-muted)]">
          <Icon name="focus" className="size-4 text-[var(--tb-warm)]" />{label}
        </span>
        <span role="timer" className={'text-[clamp(34px,9cqi,64px)] font-medium leading-none tracking-[-0.03em] tabular-nums' +
          (active ? ' text-[var(--tb-warm)]' : '')}>{time}</span>
        {active ? <>
          {progress}
          {s && <div className={muted + ' text-center tabular-nums'}>
            {s.minutes === null ? '不限时 · 正向计时' : '已用 ' + formatElapsedTime(elapsed) + ' · ' + localTime.format(s.endsAt) + ' 结束'}
            {s.restrict && <div>手机限制 · {phone}</div>}
            {s.minutes === null && s.restrict && now < s.endsAt &&
              <div>本轮手机保护最晚至 {localDateTime.format(s.endsAt)}，计时继续。</div>}
          </div>}
          {s && !rest && s.minutes !== null && <div className="flex flex-wrap justify-center gap-1.5">
            {[5, 15, 30].map(extra => <Button key={extra} tone="quiet" className={quiet}
              data-focus-extend={extra} disabled={pending || s.endsAt + extra * 60_000 > s.startedAt + hardLimit}
              onClick={() => run('extend', { minutes: extra })}>延长 {extra} 分</Button>)}
          </div>}
          <div className="flex flex-wrap justify-center gap-2">{endButton}{hud}</div>
        </> : <form className="grid min-w-0 justify-items-center gap-4" onSubmit={e => {
          e.preventDefault()
          if (valid) run('begin', { minutes, restrict: !work && restrict })
        }}>
          <SegmentTrack value={choice} className="flex max-w-full flex-wrap justify-center gap-0.5 rounded-[11px] bg-[var(--tb-segment-track)] p-1">
            {choices.map(([value, text]) =>
              <button key={value} type="button" disabled={pending} data-focus-minutes={value}
                aria-pressed={choice === value} onClick={() => setChoice(value)}
                title={value === 'up' ? upHint : undefined} aria-description={value === 'up' ? upHint : undefined}
                className="cursor-pointer rounded-[8px] border-0 bg-transparent px-2 py-1.5 font-[inherit] text-[13px] text-[var(--tb-muted)] aria-pressed:font-semibold aria-pressed:text-[var(--tb-text)] @min-[500px]/workspace:px-4">
                {text}
              </button>)}
          </SegmentTrack>
          {choice === 'custom' && <div className="grid max-w-48 gap-1">
            <Input inputMode="numeric" value={custom} aria-label="自定义分钟" placeholder="自定义 1–720 分钟"
              aria-invalid={custom !== '' && !valid} onChange={e => setCustom(e.target.value)} />
            {custom && !valid && <p role="alert" className={muted}>请输入 1 至 720 的整数分钟</p>}
          </div>}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button type="submit" tone="warm" data-focus-toggle disabled={pending || !valid} className="!min-h-10 !rounded-[11px] !px-5">
              <FocusGlyph running={false} />开始专注
            </Button>
            <Button type="button" tone="quiet" className={quiet} disabled={pending} data-focus-break onClick={() => run('break')}>
              休息 5 分钟
            </Button>
          </div>
          {!work && <Checkbox name="restrict" checked={restrict} onChange={e => setRestrict(e.target.checked)}
            title={restrictHint} aria-description={restrictHint}>同时限制手机娱乐应用</Checkbox>}
        </form>}
        {!work && <div className={muted + ' flex flex-wrap items-center justify-center gap-1 tabular-nums'}>
          {result && last && <span data-focus-result className="flex items-center gap-1">
            <span role="status">{last.kind === 'break' ? '休息已结束' : '本次 ' + duration((result.at - last.startedAt) / 1000)}</span>
            <IconButton label="收起本轮结果" onClick={() => run('dismiss')}><Icon name="close" /></IconButton>
          </span>}
          今日 {duration(today)}
        </div>}
      </div>
    </>}
  </section>
}

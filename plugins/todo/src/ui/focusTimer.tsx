import { useEffect, useMemo, useState } from 'react'
import { Button, Checkbox, Dialog, FocusGlyph, formatElapsedTime, IconButton, Input } from '@toolbox/ui'
import { entertainmentQuotaState, focusDays, hardLimit, lastRound, phoneStatus, running } from '../contracts/focus'
import { dayKey } from '../dates'
import { DEFAULT_ZONE, live, type Snapshot } from '../model'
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

type Props = { state: Snapshot; call: Call }
export const FOCUS_MINUTE_PRESETS = [10, 25, 45, 60] as const

export function FocusWidget({ state, call }: Props) {
  const { focus } = state.docs
  const { focusTracker: legacy, focusLocal: prefs, tasksFolded: work } = state.settings
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [restrict, setRestrict] = useState(prefs.restrict)
  const [custom, setCustom] = useState('')
  const [connected, setConnected] = useState(state.focusSync)
  const activeLegacy = legacy.runningStartedAt !== null
  const s = running(focus, Date.now())
  const startFiveSessions = state.settings.startFiveSessions ?? []
  const activeStartFive = [...startFiveSessions].reverse().find(row => row.status === 'running' || row.status === 'completed') ?? null
  const inEntertainmentInit = focus.settings.peaceUntil > Date.now()
  const now = useClock(!!s || activeLegacy || activeStartFive?.status === 'running' || inEntertainmentInit)
  const quota = entertainmentQuotaState(focus.settings, now, dayKey(now, DEFAULT_ZONE))
  const quotaSec = Math.max(0, Math.ceil(quota.remainingMs / 1000))
  const start = s?.startedAt ?? legacy.sessionStartedAt ?? legacy.runningStartedAt
  const elapsed = start === null ? 0 : Math.max(0, Math.floor((now - start) / 1000))
  const rest = s?.kind === 'break'
  const remaining = s && s.minutes !== null ? Math.max(0, Math.ceil((s.endsAt - now) / 1000)) : 0
  const startFiveRemaining = activeStartFive ? Math.max(0, Math.ceil((activeStartFive.endsAt - now) / 1000)) : 0
  const startFiveReady = activeStartFive !== null && (activeStartFive.status === 'completed' || startFiveRemaining <= 0)
  const startFiveTodo = activeStartFive
    ? state.docs.todos.todos.find(row => row.id === activeStartFive.todoId)?.text ?? '当前任务'
    : null
  const firstOpenTodo = state.docs.todos.todos.find(row => live(row) && !row.done) ?? null
  const phone = phoneStatus(focus, now, !!connected && navigator.onLine)
  const days = useMemo(() => focusDays(focus, now, undefined, {
    from: state.today.slice(0, 7) + '-01', to: state.today,
  }), [focus, now, state.today])
  const carry = legacy.runningStartedAt === null ? 0 : Math.max(0, Math.floor((now - legacy.runningStartedAt) / 1000))
  const today = legacy.todaySeconds + carry + Math.floor((days.get(state.today)?.ms ?? 0) / 1000)
  const month = legacy.monthSeconds + carry + Math.floor([...days].reduce((n, [d, row]) =>
    n + (d.startsWith(state.today.slice(0, 7)) ? row.ms : 0), 0) / 1000)
  const last = lastRound(focus)
  const result = !s && last && last.id === prefs.lastResult?.id && now - prefs.lastResult.at < 3600_000 ? prefs.lastResult : null
  const valid = /^\d{1,3}$/.test(custom) && +custom >= 1 && +custom <= 720
  const stopScrollPts = state.docs.rewards.pointsRules?.activeStopScrolling.points ?? 5
  const focusReturnPts = state.docs.rewards.pointsRules?.focusReturn.points ?? 5
  const startFivePts = state.docs.rewards.pointsRules?.procrastinationStart5m.points ?? 5

  useEffect(() => {
    let disposed = false
    const refresh = () => void call('focusConnected').then(ok => { if (!disposed) setConnected(ok === true) }, () => {})
    refresh()
    const interval = setInterval(refresh, s ? 5000 : 30_000)
    return () => { disposed = true; clearInterval(interval) }
  }, [call, s?.id, open])

  const run = (action: string, extra: object = {}) => {
    if (pending) return
    setPending(true)
    void call('focusRound', { action, id: s?.id, opId: s?.opId, ...extra }).then(() => setOpen(false), () => {})
      .finally(() => setPending(false))
  }
  const begin = (minutes: number | null) => run('begin', { minutes, restrict })
  const toggle = () => {
    if (activeLegacy) { void call('standaloneFocus', { action: 'stop' }).catch(() => {}); return }
    setRestrict(prefs.restrict)
    setCustom(prefs.lastMinutes && !FOCUS_MINUTE_PRESETS.includes(prefs.lastMinutes as typeof FOCUS_MINUTE_PRESETS[number]) ? String(prefs.lastMinutes) : '')
    setOpen(true)
  }
  const restrictHint = (connected ? '手机确认后生效，' : '未开专注同步，') + '保护满 12 小时自动解除。'
  const label = activeLegacy ? '停止专注' : !s ? '开始专注' : rest ? '休息中' : '专注中'
  const showMeta = activeLegacy || Boolean(s) || (!work && (today > 0 || month > 0))

  return <section data-standalone-focus aria-label="专注计时" className={listCard + ' relative grid gap-2.5 px-3.5 py-3'}>
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <Button tone={start === null ? 'warm' : 'neutral'} data-focus-toggle disabled={pending}
        aria-haspopup={activeLegacy ? undefined : 'dialog'} onClick={toggle} className="!min-h-8 !px-3.5">
        <FocusGlyph running={start !== null} className="size-3.5" />{label}
        {s && <span role="timer" className="text-[14.5px] font-semibold tabular-nums">{formatElapsedTime(s.minutes ? remaining : elapsed)}</span>}
      </Button>
      {start === null && !activeLegacy && !activeStartFive && (
        <Button
          tone="neutral"
          data-start-five-focus
          disabled={pending || !firstOpenTodo}
          title={firstOpenTodo ? `先启动 5 分钟：${firstOpenTodo.text}` : '当前没有待完成的待办'}
          className="!min-h-8 !border-[var(--tb-border-strong)] !bg-[var(--tb-surface-subtle)] !px-3 !text-[12.5px] !font-medium text-[var(--tb-text)] hover:!border-[var(--tb-warm-border)] hover:!bg-[var(--tb-warm-surface)] hover:!text-[var(--tb-warm)]"
          onClick={() => { if (firstOpenTodo) void call('startTodoFive', { id: firstOpenTodo.id }) }}
        >
          <Icon name="spark" className="size-3.5 text-[var(--tb-warm)]" />
          启动 5 分钟
        </Button>
      )}
      {!work && (
        <Button
          tone={quota.active ? 'primary' : 'neutral'}
          data-entertainment-toggle
          disabled={pending || (!quota.active && quotaSec <= 0)}
          title={quota.active ? '点击回到正常模式并保留剩余额度' : quotaSec > 0 ? '点击进入娱乐模式，每天 30 分钟免费额度' : '今日免费额度已用完，可在专注页加兑'}
          className="!min-h-8 !px-3 !text-[12.5px] !font-medium tabular-nums"
          onClick={() => {
            if (pending) return
            setPending(true)
            void call('focusRound', { action: quota.active ? 'exitEntertainment' : 'enterEntertainment' })
              .catch(() => {})
              .finally(() => setPending(false))
          }}
        >
          {quota.active
            ? `娱乐中 ${formatElapsedTime(quotaSec)} · 退出`
            : quotaSec > 0
              ? `娱乐模式 · ${formatElapsedTime(quotaSec)}`
              : '额度已用完'}
        </Button>
      )}
      {start !== null && state.focusHudHidden && !rest && (
        <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]" onClick={() => void call('showFocusHud').catch(() => {})}>
          <Icon name="eye" className="size-3.5" />显示浮窗
        </Button>
      )}
      {start !== null && !rest && (
        <div className="ml-auto flex flex-wrap gap-1.5">
          <Button tone="neutral" className="!min-h-7 !rounded-full !border-[var(--tb-gold-border)] !bg-[var(--tb-gold-surface)]/70 !px-2.5 !text-[11.5px] !font-medium !text-[var(--tb-gold)]"
            onClick={() => void call('activeStopScrolling').catch(() => {})}>
            停下刷屏 +{stopScrollPts}
          </Button>
          <Button tone="neutral" className="!min-h-7 !rounded-full !border-[var(--tb-gold-border)] !bg-[var(--tb-gold-surface)]/70 !px-2.5 !text-[11.5px] !font-medium !text-[var(--tb-gold)]"
            onClick={() => void call('focusReturn').catch(() => {})}>
            回到任务 +{focusReturnPts}
          </Button>
        </div>
      )}
    </div>

    {activeStartFive && (
      <div data-start-five-strip className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[9px] border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)]/65 px-3 py-2 text-[12.5px]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 font-medium text-[var(--tb-text)]">
            <span className="truncate">{startFiveReady ? `已完成 5 分钟 (+${startFivePts} 分)` : '5 分钟启动中'}</span>
            {!startFiveReady && <span role="timer" className="font-[family-name:var(--tb-mono)] font-semibold tabular-nums text-[var(--tb-warm)]">{formatElapsedTime(startFiveRemaining)}</span>}
          </div>
          {startFiveTodo && <div className="truncate text-[11.5px] text-[var(--tb-muted)]">{startFiveTodo}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {startFiveReady ? (
            <>
              <Button tone="warm" className="!min-h-7 !px-2.5 !text-[12px]"
                onClick={() => void call('finishTodoFive', { id: activeStartFive.id, outcome: 'formal' })}>
                进入正式专注
              </Button>
              <Button tone="neutral" className="!min-h-7 !px-2.5 !text-[12px]"
                onClick={() => void call('finishTodoFive', { id: activeStartFive.id, outcome: 'end' })}>
                先结束
              </Button>
            </>
          ) : (
            <Button tone="quiet" className="!min-h-7 !px-2 !text-[12px]"
              onClick={() => void call('finishTodoFive', { id: activeStartFive.id, outcome: 'cancel' })}>
              放弃
            </Button>
          )}
        </div>
      </div>
    )}

    {showMeta && (
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2 text-[12px] tabular-nums text-[var(--tb-muted)]">
        <div className="flex flex-wrap items-center gap-2">
          {activeLegacy && <span role="timer">{formatElapsedTime(elapsed)}</span>}
          {s && <span>手机限制 · {phone}</span>}
        </div>
        {!work && (today > 0 || month > 0 || s) && <span>今日 {duration(today)} · 本月 {duration(month)}</span>}
      </div>
    )}

    {s && s.minutes !== null && <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--tb-surface-2)]">
      <div className="h-full bg-[var(--tb-warm)] transition-[width] duration-300 motion-reduce:transition-none"
        style={{ width: Math.min(100, elapsed * 100000 / (s.endsAt - s.startedAt)) + '%' }} /></div>}

    {result && last && <div data-focus-result className="grid min-w-0 gap-1 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2">
      <div className="flex items-center justify-between gap-1">
        <span role="status" className={muted}>{last.kind === 'break' ? '休息已结束' :
          '本次 ' + duration((result.at - last.startedAt) / 1000) + (work ? '' : ' · 今日 ' + duration(today) + ' · +' + result.points + ' 分')}</span>
        <IconButton label="收起本轮结果" onClick={() => run('dismiss')}><Icon name="close" /></IconButton>
      </div>
      <div className="flex flex-wrap gap-2">
        {last.kind !== 'break' && <Button disabled={pending} className={quiet} onClick={() => run('break')}>休息 5 分钟</Button>}
        <Button disabled={pending} className={quiet} onClick={() => run('begin', { minutes: prefs.lastMinutes, restrict: prefs.restrict })}>再来一轮</Button>
      </div>
    </div>}

    {open && <Dialog open size="sm" leading={<FocusGlyph running={!!s} className="size-4" />} title={label} onClose={() => setOpen(false)}>
      {s ? <div className="grid gap-3 text-[13px]">
        <div className="flex flex-wrap justify-between gap-1 tabular-nums">
          <strong>已用 {formatElapsedTime(elapsed)}</strong>
          <span>{s.minutes === null ? '不限时 · 正向计时' :
            '剩余 ' + formatElapsedTime(remaining) + ' · ' + localTime.format(s.endsAt) + ' 结束'}</span>
        </div>
        <span className={muted}>手机娱乐限制 · {phone}</span>
        {s.minutes === null && s.restrict && <span className={muted}>
          {now < s.endsAt ? '本轮手机保护最晚至 ' + localDateTime.format(s.endsAt) + '，计时继续。' :
            '正向计时继续，手机其他规则按原设置执行。'}
        </span>}
        {!rest && s.minutes !== null && <div className="flex flex-wrap gap-2">
          {[5, 15, 30].map(minutes => <Button key={minutes} disabled={pending || s.endsAt + minutes * 60_000 > s.startedAt + hardLimit}
            onClick={() => run('extend', { minutes })}>延长 {minutes} 分</Button>)}
        </div>}
        <Button tone="danger" data-focus-end disabled={pending} onClick={() => run('end')}>{rest ? '结束休息' : s.minutes === null ? '结束专注' : '提前结束'}</Button>
      </div> : <div className="grid gap-3">
        <div className="grid grid-cols-3 gap-2">
          {[...FOCUS_MINUTE_PRESETS, null].map(m => <Button key={m ?? 'up'} data-focus-minutes={m ?? 'up'} disabled={pending}
            title={m === null ? '不限时为手动结束的正向计时。' : undefined}
            aria-description={m === null ? '不限时为手动结束的正向计时。' : undefined}
            data-autofocus={m === prefs.lastMinutes ? '' : undefined} tone={m === prefs.lastMinutes ? 'warm' : 'neutral'}
            className="!px-1.5" onClick={() => begin(m)}>{m ? m + ' 分钟' : '不限时'}</Button>)}
        </div>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (valid) begin(+custom) }}>
          <Input inputMode="numeric" value={custom} aria-label="自定义分钟" placeholder="自定义 1–720 分钟"
            aria-invalid={custom !== '' && !valid} onChange={e => setCustom(e.target.value)} />
          <Button type="submit" disabled={!valid || pending}>开始</Button>
        </form>
        {custom && !valid && <p role="alert" className={muted}>请输入 1 至 720 的整数分钟</p>}
        <Checkbox checked={restrict} onChange={e => setRestrict(e.target.checked)}
          title={restrictHint} aria-description={restrictHint}>
          <span title={restrictHint}>同时限制手机娱乐应用</span>
        </Checkbox>
      </div>}
    </Dialog>}
  </section>
}

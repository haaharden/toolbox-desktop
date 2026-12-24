import { useEffect, useLayoutEffect, useState } from 'react'
import { Button, formatElapsedTime } from '@toolbox/ui'
import type { GuardPromptSnapshot } from '../bridge'

function redeemCost(minutes: number, unitMinutes: number, pricePoints: number): number {
  const safeUnit = Math.max(1, Math.min(1440, Math.floor(unitMinutes || 10)))
  const safePrice = Math.max(1, Math.min(10000, Math.floor(pricePoints || 10)))
  return Math.floor((minutes * safePrice + safeUnit - 1) / safeUnit)
}

export function GuardPromptView() {
  const api = window.guardPrompt
  const [state, setState] = useState<GuardPromptSnapshot | null>(null)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState<'stop' | 'continue' | 'enter' | 'peace' | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    document.title = '全局防沉迷提醒'
    let received = false
    const unsubscribe = api.subscribe(next => {
      received = true
      setState(next)
      setError(null)
    })
    void api.snapshot().then(next => {
      if (!received && next) setState(next)
    })
    return () => {
      received = true
      unsubscribe()
    }
  }, [api])

  useLayoutEffect(() => {
    if (state) document.documentElement.dataset.theme = state.theme
  }, [state?.theme])

  const openedAt = state?.openedAt
  const cooldownSeconds = state?.cooldownSeconds ?? 0

  useEffect(() => {
    if (openedAt === undefined) return
    setNow(Date.now())
    void api.ready()
    const timer = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(timer)
  }, [api, openedAt])

  if (!state) return null

  const readyAt = state.openedAt + cooldownSeconds * 1000
  const remainingSec = Math.max(0, Math.ceil((readyAt - now) / 1000))
  const canContinue = remainingSec === 0 && !busy
  const quotaSec = Math.max(0, Math.ceil(state.quotaRemainingMs / 1000))
  const dailySec = Math.max(0, Math.ceil((state.quotaDailyMs ?? state.quotaRemainingMs) / 1000))
  const bankSec = Math.max(0, Math.ceil((state.quotaBankMs ?? 0) / 1000))
  const hasQuota = quotaSec > 0
  const peaceOptions = [10, 20, 30, 60] as const

  const quotaLabel = !hasQuota
    ? `额度已用完 · 积分 ${state.balance}`
    : dailySec > 0 && bankSec > 0
      ? `日 ${formatElapsedTime(dailySec)} + 兑 ${formatElapsedTime(bankSec)}`
      : dailySec > 0
        ? `今日额度 ${formatElapsedTime(dailySec)}`
        : `兑换余额 ${formatElapsedTime(bankSec)}`

  const title = !hasQuota
    ? '娱乐额度已用完'
    : state.reason === 'recheck'
      ? `2 分钟到了，继续看 ${state.label}？`
      : `正在浏览 ${state.label}`

  const run = (kind: 'stop' | 'continue' | 'enter' | 'peace', action: () => Promise<void>) => {
    if (busy) return
    setBusy(kind)
    setError(null)
    void action().catch(err => {
      setError(err instanceof Error ? err.message : '操作失败，请重试')
      setBusy(null)
    })
  }

  return (
    <main
      data-guard-prompt
      aria-label="全局防沉迷提醒"
      className="box-border flex h-full w-full flex-col justify-between gap-5 overflow-hidden rounded-[14px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-7 py-6 text-[var(--tb-text)] select-none"
    >
      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--tb-warm)]">
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 2.25 13 4.25v3.6c0 3.05-2.05 5.2-5 6.15-2.95-.95-5-3.1-5-6.15v-3.6l5-2Z" />
            </svg>
            {state.label}
          </span>
          <span
            data-guard-quota
            className={'rounded-full px-2.5 py-0.5 text-[12px] font-semibold tabular-nums ' + (
              hasQuota
                ? 'bg-[var(--tb-surface-2)] text-[var(--tb-text)]'
                : 'bg-[var(--tb-danger-surface)] text-[var(--tb-danger)]'
            )}
          >
            {quotaLabel}
          </span>
        </div>

        <h1
          data-guard-title
          className="m-0 font-[family-name:var(--tb-display)] text-[22px] leading-[1.3] font-bold tracking-[-0.02em] text-[var(--tb-text)]"
        >
          {title}
        </h1>

        {error && (
          <p role="alert" className="m-0 text-[12.5px] font-medium text-[var(--tb-danger)]">
            {error}
          </p>
        )}
      </div>

      <div className="grid gap-2.5">
        <Button
          tone="warm"
          data-guard-stop
          disabled={busy !== null}
          className="!min-h-11 w-full !rounded-[10px] !text-[15px] !font-semibold"
          onClick={() => run('stop', () => api.stop())}
        >
          {busy === 'stop' ? '正在停下来…' : '停下来'}
        </Button>

        {hasQuota ? (
          <Button
            tone="primary"
            data-guard-enter-entertainment
            disabled={busy !== null}
            className="!min-h-10 w-full !rounded-[10px] !text-[13.5px] !font-medium tabular-nums"
            onClick={() => run('enter', () => api.enterEntertainment())}
          >
            {busy === 'enter' ? '正在进入…' : `进入娱乐模式 · 剩 ${formatElapsedTime(quotaSec)}`}
          </Button>
        ) : (
          <div data-guard-peace-options className="grid grid-cols-4 gap-2">
            {peaceOptions.map(minutes => {
              const cost = redeemCost(minutes, state.unitMinutes, state.pricePoints)
              return (
                <Button
                  key={minutes}
                  tone="primary"
                  data-guard-peace={minutes === 10 ? true : undefined}
                  data-guard-peace-minutes={minutes}
                  disabled={busy !== null || state.balance < cost}
                  className="!min-h-11 w-full !flex-col !gap-0 !rounded-[10px] !px-1 !py-1 !leading-tight tabular-nums"
                  onClick={() => run('peace', () => api.redeemPeace(minutes))}
                >
                  <span className="text-[12.5px] font-semibold">{busy === 'peace' ? '…' : `+${minutes}分`}</span>
                  <span className="text-[10.5px] opacity-85">{cost}积分</span>
                </Button>
              )
            })}
          </div>
        )}

        <Button
          tone="neutral"
          data-guard-continue
          disabled={!canContinue}
          className="!min-h-10 w-full !rounded-[10px] !text-[13px] tabular-nums"
          onClick={() => run('continue', () => api.continueWatching())}
        >
          {busy === 'continue'
            ? '正在放行…'
            : remainingSec > 0
              ? `等待 ${remainingSec} 秒后可继续`
              : '继续看 · 2 分钟后再提醒'}
        </Button>
      </div>
    </main>
  )
}

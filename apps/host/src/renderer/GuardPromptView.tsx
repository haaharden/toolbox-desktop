import { useEffect, useLayoutEffect, useState } from 'react'
import { Button } from '@toolbox/ui'
import type { GuardPromptSnapshot } from '../bridge'

export function GuardPromptView() {
  const api = window.guardPrompt
  const [state, setState] = useState<GuardPromptSnapshot | null>(null)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState<'stop' | 'continue' | 'peace' | null>(null)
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
  const peaceOptions = [10, 20, 30, 60] as const

  const title = state.reason === 'recheck'
    ? `1 分钟到了，还要继续看 ${state.label} 吗？`
    : `正在浏览 ${state.label}，现在要停下来吗？`

  const run = (kind: 'stop' | 'continue' | 'peace', action: () => Promise<void>) => {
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
      className="box-border flex h-full w-full flex-col justify-between overflow-hidden rounded-[12px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-7 py-6 text-[var(--tb-text)] select-none"
    >
      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--tb-warm)]">
            <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 2.25 13 4.25v3.6c0 3.05-2.05 5.2-5 6.15-2.95-.95-5-3.1-5-6.15v-3.6l5-2Z" />
            </svg>
            全局防沉迷 · {state.label}
          </span>
          <span className="text-[12px] tabular-nums text-[var(--tb-muted)]">
            可用积分 <strong className="font-semibold text-[var(--tb-text)]">{state.balance}</strong>
          </span>
        </div>

        <h1
          data-guard-title
          className="m-0 font-[family-name:var(--tb-display)] text-[24px] leading-[1.35] font-bold tracking-[-0.02em] text-[var(--tb-text)]"
        >
          {title}
        </h1>

        <p data-guard-meta className="m-0 text-[13px] leading-relaxed tabular-nums text-[var(--tb-muted)]">
          今日已触发 {state.todayCount} 次
          {state.continueStreak > 0 ? ` · 已连续续看 ${state.continueStreak} 次` : ' · 本次首次提醒'}
          {' · '}
          {state.kind === 'browser' ? '点「停下来」将关闭当前娱乐标签页' : '点「停下来」将最小化当前窗口'}
        </p>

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
          className="!min-h-11 w-full !rounded-[10px] !text-[15px]"
          onClick={() => run('stop', () => api.stop())}
        >
          {busy === 'stop' ? '正在停下来…' : '停下来'}
        </Button>

        <Button
          tone="neutral"
          data-guard-continue
          disabled={!canContinue}
          className="!min-h-10 w-full !rounded-[10px] !text-[13.5px] tabular-nums"
          onClick={() => run('continue', () => api.continueWatching())}
        >
          {busy === 'continue'
            ? '正在放行…'
            : remainingSec > 0
              ? `冷静 ${remainingSec} 秒后可继续…`
              : '继续看 · 1 分钟后再提醒'}
        </Button>

        <div data-guard-peace-options className="grid grid-cols-2 gap-2">
          {peaceOptions.map(minutes => (
            <Button
              key={minutes}
              tone="primary"
              data-guard-peace={minutes === 10 ? true : undefined}
              data-guard-peace-minutes={minutes}
              disabled={busy !== null || state.balance < minutes}
              className="!min-h-10 w-full !rounded-[10px] !text-[13px] tabular-nums"
              onClick={() => run('peace', () => api.redeemPeace(minutes))}
            >
              {busy === 'peace'
                ? '正在兑换…'
                : state.balance < minutes
                  ? `${minutes} 分钟（积分不足）`
                  : `安心玩 ${minutes} 分钟（-${minutes}）`}
            </Button>
          ))}
        </div>
        <Button
          tone="quiet"
          data-guard-open-rewards
          disabled={busy !== null}
          className="!min-h-9 w-full !rounded-[10px] !text-[12.5px]"
          onClick={() => run('continue', () => api.openRewards())}
        >
          查看完整奖励目录或自定义一次性奖励
        </Button>
      </div>
    </main>
  )
}

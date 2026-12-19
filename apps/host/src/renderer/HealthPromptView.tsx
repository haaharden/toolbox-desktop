import { useEffect, useLayoutEffect, useState } from 'react'
import { Button, formatElapsedTime } from '@toolbox/ui'
import type { HealthPromptSnapshot } from '../bridge'

export function HealthPromptView() {
  const api = window.healthPrompt
  const [state, setState] = useState<HealthPromptSnapshot | null>(null)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.title = 'Toolbox 提醒'
    let received = false
    const unsubscribe = api.subscribe(next => {
      received = true
      setState(next)
      setBusy(false)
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

  const kind = state?.kind
  const restEndsAt = state?.kind === 'sedentary_resting' ? state.restEndsAt : undefined

  useEffect(() => {
    if (!kind) return
    setNow(Date.now())
    void api.ready()
    if (kind !== 'sedentary_resting') return
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [api, kind, restEndsAt])

  if (!state) return null

  const run = (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    void action().catch(() => setBusy(false))
  }

  if (state.kind === 'sedentary_resting') {
    const totalMs = Math.max(1_000, state.restEndsAt - state.restStartedAt)
    const remainingMs = Math.max(0, state.restEndsAt - now)
    const remainingSec = Math.ceil(remainingMs / 1000)
    const pct = Math.min(100, Math.max(0, ((totalMs - remainingMs) / totalMs) * 100))
    return (
      <main
        data-health-prompt="sedentary-resting"
        aria-label="防久坐休息倒计时"
        className="box-border flex h-full w-full flex-col justify-between overflow-hidden rounded-[12px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-5 py-4 text-[var(--tb-text)] select-none"
      >
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-solid border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--tb-success)]">
              休息倒计时 · 3 分钟
            </span>
            <span data-sedentary-countdown className="font-[family-name:var(--tb-mono)] text-[22px] leading-none font-bold tabular-nums text-[var(--tb-text)]">
              {formatElapsedTime(remainingSec)}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
            <div className="h-full rounded-full bg-[var(--tb-success)] transition-[width] duration-200" style={{ width: `${pct}%` }} />
          </div>
          <p className="m-0 text-[12.5px] leading-relaxed text-[var(--tb-muted)]">
            离开屏幕，起身走动、活动肩颈并远眺片刻。倒计时结束后会自动提示。
          </p>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button
            tone="neutral"
            data-sedentary-finish-rest
            disabled={busy}
            className="!min-h-8 !rounded-[8px] !px-3 !text-[12.5px]"
            onClick={() => run(() => api.sedentaryFinishRest())}
          >
            提前结束休息
          </Button>
        </div>
      </main>
    )
  }

  if (state.kind === 'sedentary_rest_done') {
    return (
      <main
        data-health-prompt="sedentary-rest-done"
        aria-label="休息结束提示"
        className="box-border flex h-full w-full flex-col justify-between overflow-hidden rounded-[12px] border border-solid border-[var(--tb-success-border)] bg-[var(--tb-surface)] px-5 py-4 text-[var(--tb-text)] select-none"
      >
        <div className="grid gap-1.5">
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-solid border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--tb-success)]">
            休息结束
          </span>
          <h1 data-health-title className="m-0 font-[family-name:var(--tb-display)] text-[17px] leading-snug font-semibold text-[var(--tb-text)]">
            3 分钟休息完成，可以继续了
          </h1>
          <p className="m-0 text-[12.5px] leading-relaxed text-[var(--tb-muted)]">
            点击下方按钮将重新开始本轮久坐计时。
          </p>
        </div>
        <div className="flex items-center justify-end gap-2">
          <Button
            tone="primary"
            data-sedentary-finish-rest
            disabled={busy}
            className="!min-h-8 !rounded-[8px] !px-3.5 !text-[12.5px]"
            onClick={() => run(() => api.sedentaryFinishRest())}
          >
            继续工作
          </Button>
        </div>
      </main>
    )
  }

  if (state.kind === 'sedentary_prompt') {
    const minutes = Math.max(1, Math.round(state.sittingSeconds / 60))
    return (
      <main
        data-health-prompt="sedentary"
        aria-label="防久坐提醒"
        className="box-border flex h-full w-full flex-col justify-between overflow-hidden rounded-[12px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-5 py-4 text-[var(--tb-text)] select-none"
      >
        <div className="grid gap-1.5">
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--tb-warm)]">
            防久坐提醒 · 每 {state.intervalMinutes} 分钟
          </span>
          <h1 data-health-title className="m-0 font-[family-name:var(--tb-display)] text-[17px] leading-snug font-semibold text-[var(--tb-text)]">
            已连续使用电脑约 {minutes} 分钟
          </h1>
          <p className="m-0 text-[12.5px] leading-relaxed text-[var(--tb-muted)]">
            起来走动几步、喝口水或拉伸一下，让身体保持轻快。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            tone="primary"
            data-sedentary-rest
            disabled={busy}
            className="!min-h-8 flex-1 !rounded-[8px] !px-3 !text-[12.5px]"
            onClick={() => run(() => api.sedentaryRest())}
          >
            开始休息 3 分钟
          </Button>
          <Button
            tone="neutral"
            data-sedentary-snooze
            disabled={busy}
            className="!min-h-8 !rounded-[8px] !px-2.5 !text-[12.5px]"
            onClick={() => run(() => api.sedentarySnooze())}
          >
            5 分钟后
          </Button>
          <Button
            tone="quiet"
            data-sedentary-active
            disabled={busy}
            className="!min-h-8 !rounded-[8px] !px-2.5 !text-[12.5px]"
            onClick={() => run(() => api.sedentaryActive())}
          >
            刚活动过
          </Button>
        </div>
      </main>
    )
  }

  const subtitle = state.totalCount > 0 && state.pendingCount > 0
    ? `今天还有 ${state.pendingCount} 个反思主题待完成，点击直接进入今日反思。`
    : '花几分钟完成今天的反思与日常记录，点击直接进入今日表单。'
  return (
    <main
      data-health-prompt="reflection"
      aria-label="今晚反思提醒"
      className="box-border flex h-full w-full flex-col justify-between overflow-hidden rounded-[12px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-5 py-4 text-[var(--tb-text)] select-none"
    >
      <div className="grid gap-1.5">
        <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-[var(--tb-warm)]">
          今晚反思 · {state.time}
        </span>
        <h1 data-health-title className="m-0 font-[family-name:var(--tb-display)] text-[17px] leading-snug font-semibold text-[var(--tb-text)]">
          今日反思待完成
        </h1>
        <p className="m-0 text-[12.5px] leading-relaxed text-[var(--tb-muted)]">
          {subtitle}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          tone="primary"
          data-reflection-open
          disabled={busy}
          className="!min-h-8 flex-1 !rounded-[8px] !px-3 !text-[12.5px]"
          onClick={() => run(() => api.reflectionOpen())}
        >
          立即填写今日反思
        </Button>
        <Button
          tone="neutral"
          data-reflection-snooze
          disabled={busy}
          className="!min-h-8 !rounded-[8px] !px-2.5 !text-[12.5px]"
          onClick={() => run(() => api.reflectionSnooze())}
        >
          稍后提醒
        </Button>
        <Button
          tone="quiet"
          data-reflection-dismiss
          disabled={busy}
          className="!min-h-8 !rounded-[8px] !px-2 !text-[12.5px]"
          onClick={() => run(() => api.reflectionDismiss())}
        >
          知道了
        </Button>
      </div>
    </main>
  )
}

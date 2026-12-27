import { useEffect, useLayoutEffect, useState } from 'react'
import { Button } from '@toolbox/ui'
import type { HealthPromptSnapshot } from '../bridge'

export function HealthPromptView() {
  const api = window.healthPrompt
  const [state, setState] = useState<HealthPromptSnapshot | null>(null)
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

  useEffect(() => {
    if (state) void api.ready()
  }, [api, state?.date, state?.time])

  if (!state) return null

  const run = (action: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    void action().catch(() => setBusy(false))
  }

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
          想记点什么吗？
        </h1>
        <p className="m-0 text-[12.5px] leading-relaxed text-[var(--tb-muted)]">
          可以写一条随记，或看看最近的记录。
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
          查看记录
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

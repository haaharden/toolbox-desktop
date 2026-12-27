import { useEffect, useLayoutEffect, useState } from 'react'
import { Button } from '@toolbox/ui'
import type { GuardPromptSnapshot } from '../bridge'

export function GuardPromptView() {
  const api = window.guardPrompt
  const [state, setState] = useState<GuardPromptSnapshot | null>(null)
  const [busy, setBusy] = useState<'stop' | 'continue' | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    document.title = '专注提醒'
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

  const ready = !!state
  useEffect(() => {
    if (ready) void api.ready()
  }, [api, ready])

  if (!state) return null

  const run = (kind: 'stop' | 'continue', action: () => Promise<void>) => {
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
      aria-label="专注提醒"
      className="box-border flex h-full w-full flex-col justify-between gap-3 overflow-auto rounded-[14px] border border-solid border-[var(--tb-border-strong)] bg-[var(--tb-surface)] px-7 py-6 text-[var(--tb-text)] select-none"
    >
      <div className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--tb-warm)]">
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M8 2.25 13 4.25v3.6c0 3.05-2.05 5.2-5 6.15-2.95-.95-5-3.1-5-6.15v-3.6l5-2Z" />
            </svg>
            专注中
          </span>
        </div>

        <h1
          data-guard-title
          className="m-0 font-[family-name:var(--tb-display)] text-[22px] leading-[1.3] font-bold tracking-[-0.02em] text-[var(--tb-text)]"
        >
          正在浏览 {state.label}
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
          {busy === 'stop' ? '处理中…' : state.kind === 'browser' ? '关闭当前标签页' : '最小化应用'}
        </Button>

        <Button
          tone="neutral"
          data-guard-continue
          disabled={busy !== null}
          className="!min-h-10 w-full !rounded-[10px] !text-[13px] tabular-nums"
          onClick={() => run('continue', () => api.continueWatching())}
        >
          本轮不再提醒
        </Button>
      </div>
    </main>
  )
}

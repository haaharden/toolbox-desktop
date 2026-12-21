import { useEffect, useLayoutEffect, useState } from 'react'
import type { CSSProperties } from 'react'
import { FocusGlyph, formatElapsedTime, pressFeedback, SegmentTrack } from '@toolbox/ui'
import { hudPresets } from '../bridge'
import type { HudSize, HudSnapshot } from '../bridge'
import { HostIcon } from './icons'

const sizes: readonly HudSize[] = ['S', 'M', 'L']
const labels = { S: '迷你', M: '标准', L: '大号' }
export function FocusHudView() {
  const hud = window.focusHud
  const [state, setState] = useState<HudSnapshot | null>(null)
  const [now, setNow] = useState(Date.now)
  const [size, setSize] = useState<HudSize>()
  const [stopFailed, setStopFailed] = useState(false)
  const startedAt = state?.startedAt

  useEffect(() => {
    document.title = '专注计时'
    let received = false
    const unsubscribe = hud.subscribe(next => { received = true; setState(next) })
    void hud.snapshot().then(next => { if (!received) setState(next) })
    const resized = () => setSize(sizes.find(key => Math.abs(hudPresets[key].width - innerWidth) <= 1
      && Math.abs(hudPresets[key].height - innerHeight) <= 1))
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.repeat) void hud.hideHud()
    }
    window.addEventListener('keydown', keydown)
    resized()
    window.addEventListener('resize', resized)
    return () => {
      received = true
      unsubscribe()
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('resize', resized)
    }
  }, [hud])

  useLayoutEffect(() => {
    if (state) document.documentElement.dataset.theme = state.theme
  }, [state?.theme])

  useEffect(() => {
    if (startedAt === undefined) return
    let tick: ReturnType<typeof setTimeout>
    const update = () => {
      const time = Date.now()
      setNow(time)
      tick = setTimeout(update, 1000 - Math.max(0, time - startedAt) % 1000)
    }
    update()
    void hud.ready()
    return () => clearTimeout(tick)
  }, [hud, startedAt])

  if (startedAt === undefined) return null
  const time = formatElapsedTime(Math.max(0, Math.floor((now - startedAt) / 1000)))
  const peaceRemaining = state?.peaceUntil && state.peaceUntil > now ? Math.ceil((state.peaceUntil - now) / 1000) : 0
  const peacePaused = peaceRemaining === 0 && state?.peacePausedRemainingMs && state.peacePausedRemainingMs > 0
    ? Math.ceil(state.peacePausedRemainingMs / 1000) : 0
  return <main className="focus-hud" data-hovered={state?.hovered} data-peace={peaceRemaining > 0 || undefined} aria-label="本次专注">
    <div className="hud-face" style={{ '--digits': time.length } as CSSProperties}>
      <div className="hud-clock" role="timer" aria-label={'本次专注 ' + time}>
        <i className="hud-dot" aria-hidden="true" />
        <span>{time}</span>
      </div>
      {peaceRemaining > 0 && <div className="hud-peace" data-hud-peace role="status">
        安心玩 {formatElapsedTime(peaceRemaining)}
      </div>}
      {peacePaused > 0 && <div className="hud-peace" data-hud-peace-paused role="status">
        安心玩已暂停 {formatElapsedTime(peacePaused)}
      </div>}
      <div className="hud-tools" role="group" aria-label="浮窗控制">
        <SegmentTrack value={size ?? ''} className="hud-sizes" role="group" aria-label="浮窗大小">
          {sizes.map(key => <button key={key} type="button" data-preset={key} aria-pressed={key === size}
            aria-label={labels[key] + '浮窗'} title={labels[key] + '浮窗'} onClick={() => void hud.setPresetSize(key)}>{key}</button>)}
        </SegmentTrack>
        <button type="button" aria-label="回到主窗口" title="回到主窗口" onClick={() => void hud.focusMain()}><HostIcon name="restore" /></button>
        <button type="button" aria-label="停止专注" title={stopFailed ? '停止失败，点击重试' : '停止专注'} onClick={event => {
          pressFeedback(event.currentTarget.querySelector('svg'))
          setStopFailed(false)
          void hud.stopFocus().catch(() => setStopFailed(true))
        }}><FocusGlyph running className="hud-stop" /></button>
        <button type="button" aria-label="隐藏浮窗" title="隐藏浮窗，继续专注" onClick={() => void hud.hideHud()}><HostIcon name="close" /></button>
      </div>
    </div>
  </main>
}

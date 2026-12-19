export const DEFAULT_SEDENTARY_INTERVAL_MIN = 50
export const MIN_SEDENTARY_INTERVAL_MIN = 10
export const MAX_SEDENTARY_INTERVAL_MIN = 180
export const SEDENTARY_REST_MS = 3 * 60_000
export const SEDENTARY_SNOOZE_MS = 5 * 60_000
export const SEDENTARY_LONG_IDLE_SEC = 180
export const SEDENTARY_MAX_FOCUS_DELAY_MS = 10 * 60_000

export type SedentaryPhase =
  | 'disabled'
  | 'away'
  | 'sitting'
  | 'deferred'
  | 'snoozed'
  | 'prompt'
  | 'resting'
  | 'rest_done'

export interface SedentaryConfig {
  enabled: boolean
  intervalMinutes: number
}

export interface SedentaryTickInput {
  now: number
  systemIdleSec: number
  locked: boolean
  suspended: boolean
  focusActive: boolean
  guardPromptOpen: boolean
}

export interface SedentaryMachineOptions {
  longIdleSec?: number
  restMs?: number
  snoozeMs?: number
  maxFocusDelayMs?: number
  sleepGapMs?: number | null
}

export interface SedentarySnapshot {
  phase: SedentaryPhase
  enabled: boolean
  intervalMinutes: number
  sittingStartedAt: number | null
  sittingSeconds: number
  nextReminderAt: number | null
  deferDeadline: number | null
  snoozeUntil: number | null
  restStartedAt: number | null
  restEndsAt: number | null
}

export function clampSedentaryInterval(minutes: number): number {
  if (!Number.isFinite(minutes)) return DEFAULT_SEDENTARY_INTERVAL_MIN
  return Math.max(MIN_SEDENTARY_INTERVAL_MIN, Math.min(MAX_SEDENTARY_INTERVAL_MIN, Math.round(minutes)))
}

export class SedentaryStateMachine {
  private readonly longIdleSec: number
  private readonly restMs: number
  private readonly snoozeMs: number
  private readonly maxFocusDelayMs: number
  private readonly sleepGapMs: number | null

  private config: SedentaryConfig = { enabled: false, intervalMinutes: DEFAULT_SEDENTARY_INTERVAL_MIN }
  private phase: SedentaryPhase = 'disabled'
  private sittingStartedAt: number | null = null
  private deferredSince: number | null = null
  private deferDeadline: number | null = null
  private snoozeUntil: number | null = null
  private restStartedAt: number | null = null
  private restEndsAt: number | null = null
  private restDoneAt: number | null = null
  private lastTickAt: number | null = null
  private locked = false
  private suspended = false

  constructor(options: SedentaryMachineOptions = {}) {
    this.longIdleSec = options.longIdleSec ?? SEDENTARY_LONG_IDLE_SEC
    this.restMs = options.restMs ?? SEDENTARY_REST_MS
    this.snoozeMs = options.snoozeMs ?? SEDENTARY_SNOOZE_MS
    this.maxFocusDelayMs = options.maxFocusDelayMs ?? SEDENTARY_MAX_FOCUS_DELAY_MS
    this.sleepGapMs = options.sleepGapMs === undefined ? null : options.sleepGapMs
  }

  private clearAllTimers() {
    this.sittingStartedAt = null
    this.deferredSince = null
    this.deferDeadline = null
    this.snoozeUntil = null
    this.restStartedAt = null
    this.restEndsAt = null
    this.restDoneAt = null
  }

  private intervalMs() {
    return this.config.intervalMinutes * 60_000
  }

  private enterAway() {
    this.clearAllTimers()
    this.phase = this.config.enabled ? 'away' : 'disabled'
  }

  private startSitting(now: number) {
    this.clearAllTimers()
    this.phase = 'sitting'
    this.sittingStartedAt = now
  }

  configure(next: SedentaryConfig, now: number) {
    const enabled = Boolean(next.enabled)
    const intervalMinutes = clampSedentaryInterval(next.intervalMinutes)
    const wasEnabled = this.config.enabled
    this.config = { enabled, intervalMinutes }
    if (!enabled) {
      this.clearAllTimers()
      this.phase = 'disabled'
      return
    }
    if (!wasEnabled) {
      if (this.locked || this.suspended) {
        this.enterAway()
      } else {
        this.startSitting(now)
      }
      return
    }
    // If user raised interval above current elapsed time while deferred, resume normal sitting.
    if (this.phase === 'deferred' && this.sittingStartedAt !== null && now - this.sittingStartedAt < this.intervalMs()) {
      this.deferredSince = null
      this.deferDeadline = null
      this.phase = 'sitting'
    }
  }

  onLock(now: number) {
    this.locked = true
    this.lastTickAt = now
    if (this.config.enabled) this.enterAway()
  }

  onUnlock(now: number) {
    this.locked = false
    this.lastTickAt = now
    if (this.config.enabled && !this.suspended) {
      this.startSitting(now)
    }
  }

  onSuspend(now: number) {
    this.suspended = true
    this.lastTickAt = now
    if (this.config.enabled) this.enterAway()
  }

  onResume(now: number) {
    this.suspended = false
    this.lastTickAt = now
    if (this.config.enabled && !this.locked) {
      this.startSitting(now)
    }
  }

  startRest(now: number) {
    if (!this.config.enabled) return
    this.clearAllTimers()
    this.phase = 'resting'
    this.restStartedAt = now
    this.restEndsAt = now + this.restMs
    this.lastTickAt = now
  }

  finishRest(now: number) {
    if (!this.config.enabled) return
    this.lastTickAt = now
    if (this.locked || this.suspended) {
      this.enterAway()
      return
    }
    this.startSitting(now)
  }

  snooze(now: number) {
    if (!this.config.enabled) return
    this.lastTickAt = now
    if (this.locked || this.suspended) {
      this.enterAway()
      return
    }
    this.deferredSince = null
    this.deferDeadline = null
    this.restStartedAt = null
    this.restEndsAt = null
    this.restDoneAt = null
    this.phase = 'snoozed'
    this.snoozeUntil = now + this.snoozeMs
  }

  markActive(now: number) {
    if (!this.config.enabled) return
    this.lastTickAt = now
    if (this.locked || this.suspended) {
      this.enterAway()
      return
    }
    this.startSitting(now)
  }

  evaluate(input: SedentaryTickInput): SedentarySnapshot {
    const { now, systemIdleSec, focusActive, guardPromptOpen } = input
    this.locked = input.locked
    this.suspended = input.suspended

    if (!this.config.enabled) {
      this.clearAllTimers()
      this.phase = 'disabled'
      this.lastTickAt = now
      return this.snapshot(now)
    }

    // Handle backwards clock jump defensively.
    if (this.lastTickAt !== null && now < this.lastTickAt) {
      this.lastTickAt = now
      if (this.phase === 'sitting' || this.phase === 'deferred' || this.phase === 'snoozed' || this.phase === 'prompt') {
        if (this.locked || this.suspended || systemIdleSec >= this.longIdleSec) this.enterAway()
        else this.startSitting(now)
        return this.snapshot(now)
      }
    }

    // Detect unexpected sleep gap (e.g., OS sleep without suspend event) — never pop a catch-up reminder on wake.
    if (
      this.sleepGapMs !== null &&
      this.lastTickAt !== null &&
      now - this.lastTickAt > this.sleepGapMs
    ) {
      this.lastTickAt = now
      if (this.locked || this.suspended || systemIdleSec >= this.longIdleSec) {
        this.enterAway()
      } else {
        this.startSitting(now)
      }
      return this.snapshot(now)
    }
    this.lastTickAt = now

    if (this.locked || this.suspended) {
      this.enterAway()
      return this.snapshot(now)
    }

    const longIdle = systemIdleSec >= this.longIdleSec

    if (this.phase === 'resting') {
      if (this.restEndsAt !== null && now >= this.restEndsAt) {
        this.phase = 'rest_done'
        this.restDoneAt = now
      }
      return this.snapshot(now)
    }

    if (this.phase === 'rest_done') {
      // Do not immediately dismiss rest_done because systemIdleSec naturally reaches 180s at the end of a 3-min rest.
      // Only clear if the user stayed away for another longIdleSec after rest finished.
      if (longIdle && this.restDoneAt !== null && now - this.restDoneAt >= this.longIdleSec * 1000) {
        this.enterAway()
      }
      return this.snapshot(now)
    }

    if (longIdle) {
      this.enterAway()
      return this.snapshot(now)
    }

    if (this.phase === 'away' || this.phase === 'disabled') {
      this.startSitting(now)
      return this.snapshot(now)
    }

    if (this.phase === 'prompt') {
      if (guardPromptOpen) {
        // Yield cleanly to FocusGuard so prompts never stack; resume prompt once guard closes.
        this.phase = 'snoozed'
        this.snoozeUntil = now
      }
      return this.snapshot(now)
    }

    if (this.phase === 'snoozed') {
      if (this.snoozeUntil !== null && now >= this.snoozeUntil && !guardPromptOpen) {
        this.snoozeUntil = null
        this.phase = 'prompt'
      }
      return this.snapshot(now)
    }

    if (this.phase === 'deferred') {
      if (this.sittingStartedAt !== null && now - this.sittingStartedAt < this.intervalMs()) {
        this.deferredSince = null
        this.deferDeadline = null
        this.phase = 'sitting'
        return this.snapshot(now)
      }
      const expired = this.deferDeadline !== null && now >= this.deferDeadline
      if ((!focusActive || expired) && !guardPromptOpen) {
        this.deferredSince = null
        this.deferDeadline = null
        this.phase = 'prompt'
      }
      return this.snapshot(now)
    }

    // phase === 'sitting'
    if (this.sittingStartedAt === null) {
      this.sittingStartedAt = now
    }
    const elapsed = Math.max(0, now - this.sittingStartedAt)
    if (elapsed >= this.intervalMs()) {
      if (focusActive) {
        this.phase = 'deferred'
        this.deferredSince = now
        this.deferDeadline = now + this.maxFocusDelayMs
      } else if (!guardPromptOpen) {
        this.phase = 'prompt'
      }
    }
    return this.snapshot(now)
  }

  nextCheckDelayMs(now: number, pollMs = 15_000): number | null {
    if (!this.config.enabled || this.suspended || this.locked) return null
    if (this.phase === 'resting' && this.restEndsAt !== null) {
      return Math.max(50, Math.min(pollMs, this.restEndsAt - now))
    }
    if (this.phase === 'snoozed' && this.snoozeUntil !== null) {
      return Math.max(50, Math.min(pollMs, this.snoozeUntil - now))
    }
    if (this.phase === 'deferred' && this.deferDeadline !== null) {
      return Math.max(50, Math.min(pollMs, this.deferDeadline - now))
    }
    if (this.phase === 'sitting' && this.sittingStartedAt !== null) {
      const dueAt = this.sittingStartedAt + this.intervalMs()
      return Math.max(50, Math.min(pollMs, dueAt - now))
    }
    return pollMs
  }

  snapshot(now: number): SedentarySnapshot {
    const sittingSeconds = this.sittingStartedAt !== null && (this.phase === 'sitting' || this.phase === 'deferred' || this.phase === 'prompt')
      ? Math.max(0, Math.floor((now - this.sittingStartedAt) / 1000))
      : 0
    let nextReminderAt: number | null = null
    if (this.phase === 'sitting' && this.sittingStartedAt !== null) {
      nextReminderAt = this.sittingStartedAt + this.intervalMs()
    } else if (this.phase === 'deferred') {
      nextReminderAt = this.deferDeadline
    } else if (this.phase === 'snoozed') {
      nextReminderAt = this.snoozeUntil
    }
    return {
      phase: this.phase,
      enabled: this.config.enabled,
      intervalMinutes: this.config.intervalMinutes,
      sittingStartedAt: this.sittingStartedAt,
      sittingSeconds,
      nextReminderAt,
      deferDeadline: this.deferDeadline,
      snoozeUntil: this.snoozeUntil,
      restStartedAt: this.restStartedAt,
      restEndsAt: this.restEndsAt,
    }
  }
}

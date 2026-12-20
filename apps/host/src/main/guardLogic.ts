export interface ActiveWindowInfo {
  hwnd: string
  processName: string
  title: string
  minimized: boolean
}

export interface WindowProbe {
  getActiveWindow(): Promise<ActiveWindowInfo | null>
  inspectWindow?(hwnd: string): Promise<ActiveWindowInfo | null>
  closeActiveTab(hwnd: string): Promise<boolean>
  minimizeWindow(hwnd: string): Promise<boolean>
  dispose?(): void
}

export interface GuardTargetConfig {
  x: boolean
  bilibili: boolean
  keywords: readonly string[]
}

export interface GuardMatch {
  targetId: string
  label: string
  kind: 'browser' | 'app'
  hwnd: string
  title: string
}

export interface ActiveGuardPrompt {
  targetId: string
  label: string
  kind: 'browser' | 'app'
  hwnd: string
  reason: 'initial' | 'recheck'
  cooldownSeconds: number
  openedAt: number
  todayCount: number
  continueStreak: number
}

// Continuing a protected window grants a short pass before the next reminder.
// Keep this separate from focus rounds, break timers, and peace duration.
export const GUARD_PASS_MS = 1 * 60_000

const EXCLUDED_PROCESSES = new Set([
  'toolboxnext',
  'electron',
  'code',
  'code - insiders',
  'cursor',
  'orca',
  'windowsterminal',
  'pwsh',
  'powershell',
  'cmd',
  'devenv',
  'idea64',
  'explorer',
])

const BROWSER_PROCESSES = new Set([
  'chrome',
  'chromium',
  'msedge',
  'ego',
  'ego-browser',
  'ego-lite',
  'firefox',
  'zen',
  'brave',
  'arc',
  'vivaldi',
  'opera',
])

const BILIBILI_APP_RE = /^(?:哔哩哔哩|bilibili)$/i
const EDGE_TAIL_RE = /\s*[-—]\s*Microsoft\u200b?\s*Edge\s*$/i
const OTHER_BROWSER_TAIL_RE = /\s*[-—]\s*(?:Google Chrome|Chromium|Ego(?:\s*Browser|[\s-]Lite)?|Mozilla Firefox|Zen(?:\s*Browser)?|Brave|Opera|Vivaldi|Arc)\s*$/i
const EDGE_MORE_PAGES_RE = /\s*(?:和另外\s*\d+\s*个页面|and\s*\d+\s*more\s*pages?)\s*$/i
const TRAILING_SEGMENT_RE = /\s*-\s*([^-]+)$/
const UNREAD_BADGE_RE = /^\(\d+\+?\)\s*/
const X_TITLE_RE = /(?:\/\s*X\b|^X$|\bon X\b)/
const BILIBILI_TITLE_RE = /(?:哔哩哔哩|bilibili)/i

function normalizeProcessName(name: string) {
  return name.trim().replace(/\.exe$/i, '').toLowerCase()
}

function recordKey(targetId: string): string {
  // X and bilibili share one video/social pass, streak, and reminder count.
  // Their target IDs remain separate so the correct window can still be closed.
  return targetId === 'x' || targetId === 'bilibili' ? 'video-social' : targetId
}

function segmentLooksProtected(segment: string, keywords: readonly string[]) {
  const s = segment.trim()
  if (!s) return false
  if (BILIBILI_TITLE_RE.test(s) || X_TITLE_RE.test(s)) return true
  const lower = s.toLowerCase()
  return keywords.some(kw => {
    const trimmed = kw.trim().toLowerCase()
    return trimmed.length > 0 && lower.includes(trimmed)
  })
}

export function extractBrowserPageTitle(rawTitle: string, keywords: readonly string[] = []): string {
  let title = rawTitle.trim()
  if (!title) return ''
  const isEdge = EDGE_TAIL_RE.test(title)
  if (isEdge) {
    title = title.replace(EDGE_TAIL_RE, '').trim()
    const profileMatch = TRAILING_SEGMENT_RE.exec(title)
    if (profileMatch && !segmentLooksProtected(profileMatch[1]!, keywords)) {
      title = title.slice(0, profileMatch.index).trim()
    }
    title = title.replace(EDGE_MORE_PAGES_RE, '').trim()
  } else {
    title = title.replace(OTHER_BROWSER_TAIL_RE, '').trim()
    title = title.replace(EDGE_MORE_PAGES_RE, '').trim()
  }
  return title.replace(UNREAD_BADGE_RE, '').trim()
}

export function matchGuardWindow(win: ActiveWindowInfo | null, config: GuardTargetConfig): GuardMatch | null {
  if (!win || win.minimized || !win.hwnd) return null
  const proc = normalizeProcessName(win.processName)
  if (!proc || EXCLUDED_PROCESSES.has(proc)) return null
  if (BILIBILI_APP_RE.test(proc)) {
    if (!config.bilibili) return null
    return { targetId: 'bilibili', label: 'bilibili', kind: 'app', hwnd: win.hwnd, title: win.title.trim() }
  }
  if (!BROWSER_PROCESSES.has(proc)) return null
  const pageTitle = extractBrowserPageTitle(win.title, config.keywords)
  if (!pageTitle) return null
  if (config.x && X_TITLE_RE.test(pageTitle)) {
    return { targetId: 'x', label: 'X', kind: 'browser', hwnd: win.hwnd, title: pageTitle }
  }
  if (config.bilibili && BILIBILI_TITLE_RE.test(pageTitle)) {
    return { targetId: 'bilibili', label: 'bilibili', kind: 'browser', hwnd: win.hwnd, title: pageTitle }
  }
  const lower = pageTitle.toLowerCase()
  for (const raw of config.keywords) {
    const kw = raw.trim()
    if (!kw) continue
    if (lower.includes(kw.toLowerCase())) {
      return { targetId: 'kw:' + kw.toLowerCase(), label: kw, kind: 'browser', hwnd: win.hwnd, title: pageTitle }
    }
  }
  return null
}

export function cooldownForStreak(streak: number): number {
  if (streak <= 0) return 3
  if (streak === 1) return 5
  return 10
}

interface TargetRecord {
  passUntil: number
  continueStreak: number
  todayCount: number
  todayDayKey: string
}

export interface GuardEvalContext {
  now: number
  dayKey: string
  guardEnabled: boolean
  peaceUntil: number
  inBreak: boolean
}

export type GuardEvalDecision =
  | { action: 'none' }
  | { action: 'close' }
  | { action: 'keep'; prompt: ActiveGuardPrompt }
  | { action: 'show'; prompt: ActiveGuardPrompt }

export class GuardStateMachine {
  private readonly records = new Map<string, TargetRecord>()
  private current: ActiveGuardPrompt | null = null

  get activePrompt(): ActiveGuardPrompt | null {
    return this.current
  }

  private getRecord(targetId: string, dayKey: string): TargetRecord {
    let rec = this.records.get(targetId)
    if (!rec) {
      rec = { passUntil: 0, continueStreak: 0, todayCount: 0, todayDayKey: dayKey }
      this.records.set(targetId, rec)
    } else if (rec.todayDayKey !== dayKey) {
      rec.todayDayKey = dayKey
      rec.todayCount = 0
    }
    return rec
  }

  evaluate(match: GuardMatch | null, ctx: GuardEvalContext): GuardEvalDecision {
    if (!ctx.guardEnabled || ctx.inBreak || ctx.now < ctx.peaceUntil) {
      if (this.current) {
        this.current = null
        return { action: 'close' }
      }
      return { action: 'none' }
    }
    if (this.current) {
      return { action: 'keep', prompt: this.current }
    }
    if (!match) return { action: 'none' }
    const rec = this.getRecord(recordKey(match.targetId), ctx.dayKey)
    if (rec.passUntil > ctx.now) {
      return { action: 'none' }
    }
    const reason: 'initial' | 'recheck' = rec.passUntil > 0 ? 'recheck' : 'initial'
    rec.todayCount += 1
    const prompt: ActiveGuardPrompt = {
      targetId: match.targetId,
      label: match.label,
      kind: match.kind,
      hwnd: match.hwnd,
      reason,
      cooldownSeconds: cooldownForStreak(rec.continueStreak),
      openedAt: ctx.now,
      todayCount: rec.todayCount,
      continueStreak: rec.continueStreak,
    }
    this.current = prompt
    return { action: 'show', prompt }
  }

  chooseStop(): ActiveGuardPrompt | null {
    const prompt = this.current
    if (!prompt) return null
    this.current = null
    const rec = this.records.get(recordKey(prompt.targetId))
    if (rec) {
      rec.passUntil = 0
      rec.continueStreak = 0
    }
    return prompt
  }

  chooseContinue(now: number): { passUntil: number; continueStreak: number } | null {
    const prompt = this.current
    if (!prompt) return null
    const readyAt = prompt.openedAt + prompt.cooldownSeconds * 1000 - 150
    if (now < readyAt) throw new Error('冷静倒计时尚未结束')
    this.current = null
    const rec = this.records.get(recordKey(prompt.targetId))
    const passUntil = now + GUARD_PASS_MS
    let continueStreak = prompt.continueStreak + 1
    if (rec) {
      rec.passUntil = passUntil
      rec.continueStreak = continueStreak
    } else {
      this.records.set(recordKey(prompt.targetId), {
        passUntil,
        continueStreak,
        todayCount: prompt.todayCount,
        todayDayKey: '',
      })
    }
    return { passUntil, continueStreak }
  }

  dismissWithoutPass() {
    this.current = null
  }

  resetPasses() {
    this.current = null
    for (const rec of this.records.values()) {
      rec.passUntil = 0
      rec.continueStreak = 0
    }
  }
}

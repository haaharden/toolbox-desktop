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

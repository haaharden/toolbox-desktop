import type { FocusTimer, PluginManifest, ResolvedTheme, ThemeMode } from '@toolbox/sdk'

export interface InstalledPlugin extends PluginManifest {
  enabled: boolean
  status: 'ready' | 'active' | 'disabled' | 'failed'
  revision: string
  warning?: string
}

export type Panel = 'plugins' | 'settings'
export type Destination = { panel: Panel } | { pluginId: string }

export interface Settings {
  theme: ThemeMode
  startOnLogin: boolean
  accelerator: string
  updateRepo: string
}

export interface HostUpdateInfo {
  currentVersion: string
  latestVersion?: string
  isNewer: boolean
  notes?: string
  releaseUrl?: string
  assetUrl?: string
  assetName?: string
  manifestUrl?: string
  status: 'idle' | 'downloading' | 'ready' | 'error'
  error?: string
}

export interface UpdateSnapshot {
  checking: boolean
  checkedAt?: number
  host: HostUpdateInfo
}

export interface WindowState {
  maximized: boolean
  fullscreen: boolean
}

export interface CloudRow {
  id: string; title: string; enabled: boolean; detailPending?: boolean; detailError?: string; error?: string; success?: number
  history: { time: number; digest: string; detail: string }[]
}
export interface CloudState {
  recoveryPaused?: boolean
  restricted?: boolean
  connected: boolean; authorizing: boolean; running?: string; pending: boolean
  accountTag?: string; accountEmail?: string; needsLogin?: boolean
  consent?: boolean; switching?: boolean; error?: string; rows: CloudRow[]
}
export type CloudCommand = 'login' | 'cancel' | 'disconnect' | 'enable' | 'disable' | 'sync' | 'restore' | 'open'
export interface HostSnapshot {
  cloud?: CloudState
  plugins: InstalledPlugin[]
  settings: Settings
  updates: UpdateSnapshot
  dataDir: string
  windowState: WindowState
  destination?: Destination
  destinationId: number
}

export interface RecoveryPoint {
  id: string; createdAt: number; version: string; bytes: number; files: number
  kind: 'manual' | 'upgrade' | 'before-restore'
}
export type RecoveryAction = 'list' | 'create' | 'verify' | 'restore' | 'remove' | 'leave'
export type RecoveryDiff = { added: number; changed: number; removed: number; sqlite?: { records: number | null } }
export interface RecoveryBridge {
  execute(action: RecoveryAction, id?: string): Promise<{ points: RecoveryPoint[]; inaccessible: number; paused: boolean; diff?: RecoveryDiff | undefined }>
}
export interface ToolboxHost {
  restartForRecovery(action: 'enter' | 'resumeSync'): Promise<void>
  cloud(action: CloudCommand, scopes?: string[], digest?: string): Promise<void>
  snapshot(): Promise<HostSnapshot>
  rendererReady(): Promise<void>
  subscribe(listener: (snapshot: HostSnapshot) => void): () => void
  subscribeEvents(listener: (pluginId: string, event: string, payload: unknown) => void): () => void
  setEnabled(id: string, enabled: boolean): Promise<void>
  activate(id: string, revision: string): Promise<void>
  invoke(id: string, revision: string, method: string, payload: unknown): Promise<unknown>
  updateSettings(patch: Partial<Settings>): Promise<void>
  checkUpdates(): Promise<UpdateSnapshot>
  installHostUpdate(): Promise<void>
  openDataDir(): Promise<void>
  show(): void
  toggle(): void
  minimize(): Promise<void>
  toggleMaximize(): Promise<void>
  toggleFullscreen(): Promise<void>
  close(): Promise<void>
}

export const hudPresets = {
  S: { width: 156, height: 48 },
  M: { width: 216, height: 64 },
  L: { width: 296, height: 92 },
} as const
export type HudSize = keyof typeof hudPresets
export interface HudSnapshot extends FocusTimer { theme: ResolvedTheme; hovered: boolean }
export interface FocusHudBridge {
  snapshot(): Promise<HudSnapshot | null>
  subscribe(listener: (state: HudSnapshot) => void): () => void
  ready(): Promise<void>
  setPresetSize(preset: HudSize): Promise<void>
  hideHud(): Promise<void>
  stopFocus(): Promise<void>
  focusMain(): Promise<void>
}

export interface GuardPromptSnapshot {
  targetId: string
  label: string
  kind: 'browser' | 'app'
  reason: 'initial' | 'recheck'
  cooldownSeconds: number
  openedAt: number
  todayCount: number
  continueStreak: number
  peaceCost: number
  balance: number
  quotaRemainingMs: number
  quotaTotalMs: number
  quotaDailyMs: number
  quotaBankMs: number
  unitMinutes: number
  pricePoints: number
  theme: ResolvedTheme
}
export interface GuardPromptBridge {
  snapshot(): Promise<GuardPromptSnapshot | null>
  subscribe(listener: (state: GuardPromptSnapshot) => void): () => void
  ready(): Promise<void>
  stop(): Promise<void>
  continueWatching(): Promise<void>
  enterEntertainment(): Promise<void>
  redeemPeace(minutes: number): Promise<void>
  openRewards(): Promise<void>
}

export type HealthPromptSnapshot = {
  kind: 'reflection_prompt'
  date: string
  time: string
  pendingCount: number
  totalCount: number
  theme: ResolvedTheme
}

export interface HealthPromptBridge {
  snapshot(): Promise<HealthPromptSnapshot | null>
  subscribe(listener: (state: HealthPromptSnapshot) => void): () => void
  ready(): Promise<void>
  reflectionOpen(): Promise<void>
  reflectionSnooze(): Promise<void>
  reflectionDismiss(): Promise<void>
}

declare global {
  interface Window {
    toolboxHost: ToolboxHost
    recovery?: RecoveryBridge
    focusHud: FocusHudBridge
    guardPrompt: GuardPromptBridge
    healthPrompt: HealthPromptBridge
  }
}

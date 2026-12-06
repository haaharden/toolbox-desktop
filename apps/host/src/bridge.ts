import type { PluginManifest, ThemeMode } from '@toolbox/sdk'

export interface InstalledPlugin extends PluginManifest {
  enabled: boolean
  status: 'ready' | 'active' | 'disabled' | 'failed'
  revision: string
  warning?: string
  stylePath?: string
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
  status: 'idle' | 'downloading' | 'ready' | 'error'
  error?: string
}

export interface PluginUpdateInfo {
  id: string
  name: string
  repo: string
  installedVersion?: string
  latestVersion?: string
  isNewer: boolean
  notes?: string
  archiveUrl?: string
  manifestUrl?: string
  status: 'idle' | 'downloading' | 'installing' | 'error'
  error?: string
}

export interface UpdateSnapshot {
  checking: boolean
  checkedAt?: number
  error?: string
  host: HostUpdateInfo
  plugins: PluginUpdateInfo[]
}

export interface WindowState {
  maximized: boolean
  fullscreen: boolean
}

export interface HostSnapshot {
  plugins: InstalledPlugin[]
  settings: Settings
  updates: UpdateSnapshot
  dataDir: string
  windowState: WindowState
  destination?: Destination
  destinationId: number
}

export interface ToolboxHost {
  snapshot(): Promise<HostSnapshot>
  subscribe(listener: (snapshot: HostSnapshot) => void): () => void
  subscribeEvents(listener: (pluginId: string, event: string, payload: unknown) => void): () => void
  install(): Promise<boolean>
  setEnabled(id: string, enabled: boolean): Promise<void>
  uninstall(id: string): Promise<void>
  activate(id: string, revision: string): Promise<void>
  invoke(id: string, revision: string, method: string, payload: unknown): Promise<unknown>
  updateSettings(patch: Partial<Settings>): Promise<void>
  checkUpdates(): Promise<UpdateSnapshot>
  installPluginUpdate(id: string): Promise<void>
  installPluginFromRepo(repo: string): Promise<void>
  installHostUpdate(): Promise<void>
  updateAll(): Promise<void>
  openDataDir(): Promise<void>
  show(): void
  toggle(): void
  minimize(): Promise<void>
  toggleMaximize(): Promise<void>
  toggleFullscreen(): Promise<void>
  close(): Promise<void>
}

declare global {
  interface Window { toolboxHost: ToolboxHost }
}

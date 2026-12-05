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
}

export interface WindowState {
  maximized: boolean
  fullscreen: boolean
}

export interface HostSnapshot {
  plugins: InstalledPlugin[]
  settings: Settings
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
  openDataDir(): Promise<void>
  show(): void
  toggle(): void
  minimize(): Promise<void>
  toggleMaximize(): Promise<void>
  toggleFullscreen(): Promise<void>
  close(): Promise<void>
  setBlurLock(locked: boolean): void
}

declare global {
  interface Window { toolboxHost: ToolboxHost }
}

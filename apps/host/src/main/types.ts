export interface SecretAccess {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

export interface CloudFiles {
  names(): string[]
  read(name: string): Promise<Uint8Array>
  put(name: string, data: Uint8Array): Promise<void>
  check(): void
}

export interface LaunchRuntime {
  dist: string
  shellDist: string
  appVersion: string
  shellVersion: string
  shellAbi: number
  bundleRoot: string
  bundleSource: 'builtin' | 'hot'
  allowedRendererFiles?: ReadonlySet<string>
  bootstrapped?: boolean
  onHealthy?: () => void
  requestRelaunch?: () => void
}

export interface HostUpdateInfo {
  currentVersion: string
  shellVersion?: string
  bundleSource?: 'builtin' | 'hot'
  updateMode?: 'bundle' | 'installer'
  fallbackReason?: string
  received?: number
  total?: number
  speedBps?: number
  etaSeconds?: number
  phase?: 'verify' | 'extract' | 'backup' | 'launch'
  latestVersion?: string
  isNewer: boolean
  notes?: string
  releaseUrl?: string
  assetUrl?: string
  assetName?: string
  manifestUrl?: string
  status: 'idle' | 'downloading' | 'downloaded' | 'ready' | 'error'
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

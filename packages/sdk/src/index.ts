import type { ComponentType } from 'react'

export const HOST_API_LEVEL = 1

export interface PluginManifest {
  id: string
  name: string
  shortLabel: string
  description: string
  version: string
  minHostApi: number
  icon: string
  accentColor: string
  order: number
  activateOnStartup?: boolean
}

export interface PluginAction {
  id: string
  title: string
  description: string
  paramsSchema: Readonly<Record<string, unknown>>
  execute(params: unknown, ctx: PluginHostContext): unknown | Promise<unknown>
}

export type PluginActionSpec = Omit<PluginAction, 'execute'> & { pluginId: string }

export interface PluginActions {
  listEnabledActions(): readonly PluginActionSpec[]
  execute(id: string, params: unknown): Promise<unknown>
  actionsFingerprint(): string
}

type ActionRegistration = {
  enabled: boolean
  actions: ReadonlyMap<string, PluginAction>
  activate: () => Promise<PluginHostContext>
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  return '{' + Object.entries(value).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1)
    .map(([key, item]) => JSON.stringify(key) + ':' + canonical(item)).join(',') + '}'
}

export class PluginActionBus implements PluginActions {
  private registrations = new Map<string, ActionRegistration>()

  register(pluginId: string, actions: readonly PluginAction[], activate: ActionRegistration['activate']) {
    const entries = new Map<string, PluginAction>()
    for (const action of actions) {
      const { id, execute } = action
      if (!id || entries.has(id) || typeof execute !== 'function') {
        throw new Error('Invalid or duplicate action in ' + pluginId)
      }
      for (const [owner, registration] of this.registrations) {
        if (owner !== pluginId && registration.actions.has(id)) {
          throw new Error('Action already registered: ' + id)
        }
      }
      entries.set(id, {
        id, title: action.title, description: action.description,
        paramsSchema: structuredClone(action.paramsSchema), execute: execute.bind(action),
      })
    }
    this.registrations.set(pluginId, { enabled: true, actions: entries, activate })
  }

  unregister(pluginId: string) { this.registrations.delete(pluginId) }

  setEnabled(pluginId: string, enabled: boolean) {
    const registration = this.registrations.get(pluginId)
    if (registration) registration.enabled = enabled
  }

  listEnabledActions(): readonly PluginActionSpec[] {
    const specs: PluginActionSpec[] = []
    for (const [pluginId, registration] of this.registrations) {
      if (!registration.enabled) continue
      for (const { id, title, description, paramsSchema } of registration.actions.values()) {
        specs.push({ id, pluginId, title, description, paramsSchema: structuredClone(paramsSchema) })
      }
    }
    return specs.sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1)
  }

  actionsFingerprint() { return canonical(this.listEnabledActions()) }

  async execute(id: string, params: unknown) {
    for (const [pluginId, registration] of this.registrations) {
      const action = registration.actions.get(id)
      if (!registration.enabled || !action) continue
      const ctx = await registration.activate()
      if (registration.enabled && this.registrations.get(pluginId) === registration) {
        return action.execute(params, ctx)
      }
      break
    }
    throw new Error('Action is unavailable: ' + id)
  }
}

export type ThemeMode = 'system' | 'light' | 'dark'
export type ResolvedTheme = Exclude<ThemeMode, 'system'>

export interface SecretAccess {
  get(key: string): Promise<string | undefined>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

export interface FocusTimer {
  startedAt: number
  todaySeconds: number
  peaceUntil?: number
}

export interface FocusGuardState {
  guardEnabled: boolean
  peaceUntil: number
  peaceCost: number
  balance: number
  inBreak: boolean
  targets: {
    x: boolean
    bilibili: boolean
    keywords: string[]
  }
}

export interface FocusGuardControls {
  redeemPeace(minutes: number): Promise<{ peaceUntil: number; balance: number }>
  openRewards?(): Promise<void> | void
}

export interface FocusGuardHandle {
  update(state: FocusGuardState): void
  dispose(): void
}

export interface FocusHudHandle {
  update(timer: FocusTimer | null): void
  show(): void
  dispose(): void
}

export interface FocusHudControls {
  stop(): Promise<void>
  visibilityChanged(visible: boolean): void
}

export type SedentaryPhase =
  | 'disabled'
  | 'away'
  | 'sitting'
  | 'deferred'
  | 'snoozed'
  | 'prompt'
  | 'resting'
  | 'rest_done'

export interface SedentaryStatus {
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

export interface SedentaryHostInput {
  enabled: boolean
  intervalMinutes: number
  focusActive: boolean
}

export interface SedentaryControls {
  onStatus(status: SedentaryStatus): void
}

export interface SedentaryHandle {
  update(input: SedentaryHostInput): void
  startRest(): void
  finishRest(): void
  snooze(): void
  markActive(): void
  dispose(): void
}

export interface ReflectionPromptState {
  date: string
  time: string
  pendingCount: number
  totalCount: number
  firedAt: number
}

export interface ReflectionPromptControls {
  openToday(): void
  snooze(): Promise<void>
  dismiss(): void
}

export interface ReflectionPromptHandle {
  show(prompt: ReflectionPromptState): void
  hide(): void
  dispose(): void
}

export interface PluginWindow {
  pickImage?(): Promise<{ bytes: Uint8Array; type: string } | null>
  attachFocusHud?(controls: FocusHudControls): FocusHudHandle
  attachFocusGuard?(controls: FocusGuardControls): FocusGuardHandle
  attachSedentary?(controls: SedentaryControls): SedentaryHandle
  attachReflectionPrompt?(controls: ReflectionPromptControls): ReflectionPromptHandle
  show(): void
  hide(): void
  toggle(): void
  focusPlugin(pluginId: string): void
}

/** The host binds a file collection to one account and one plugin scope. */
export interface CloudFiles {
  preserve?(name:string,bytes:Uint8Array):Promise<void>
  recover?(name:string):Promise<Uint8Array|undefined>
  names(): string[]
  read(name: string): Promise<Uint8Array>
  put(name: string, value: Uint8Array): Promise<void>
  check(): void
}
export interface CloudAdapter {
  details?(data: unknown): {path:string[]; key:string; title:string; content:string}[]
  id: string
  title: string
  snapshot(): Promise<unknown>
  describe(data: unknown): string
  reconcile(local: unknown, heads: unknown[], first: boolean, files: CloudFiles, restore?: unknown): Promise<unknown>
  apply(before: unknown, result: unknown, check: () => void): Promise<unknown>
}
export interface CloudControl {
  /** Mask local backup descriptions without altering the backup or cloud data. */
  setHistoryDetailHidden?(scopes: string[], hidden: boolean): void
  owns(scope: string): boolean
  active(scope: string): boolean
  edited(priorityScope?: 'focus'): void
  sync(): Promise<void>
  open(): void
}
export interface PluginHostContext {
  cloud?: CloudControl
  pluginId: string
  hostApiLevel: number
  dataDir: string
  secrets: SecretAccess
  notify(options: { title: string; body: string; silent?: boolean; onClick?: () => void; onFailed?: () => void; key?: string }): void
  dismissNotifications?(keys: Set<string>): void
  registerHotkey(key: string, accelerator: string, handler: () => void): boolean
  unregisterHotkeys(): void
  actions: PluginActions
  openPath?(directory: string): Promise<void>
  window: PluginWindow
  emit(event: string, payload: unknown): void
}

export type HostActivity = 'focus' | 'suspend' | 'resume' | 'unlock'

export interface DesktopPluginMain {
  cloud?: (ctx: PluginHostContext) => CloudAdapter[]
  onActivate(ctx: PluginHostContext): void | Promise<void>
  onDeactivate?(): void | Promise<void>
  onHostActivity?(activity: HostActivity): void
  actions?: readonly PluginAction[]
  rpc?: Readonly<Record<string, (payload: unknown, ctx: PluginHostContext) => unknown | Promise<unknown>>>
}

export interface ToastAction { label: string; onAction: () => void }
export type ToastInput = string | { text: string; action?: ToastAction; durationMs?: number }

export interface PluginUIProps {
  pluginId: string
  invoke(method: string, payload?: unknown): Promise<unknown>
  onEvent(event: string, handler: (payload: unknown) => void): () => void
  theme: ResolvedTheme
  toast(input: ToastInput): void
  windowControls: Pick<PluginWindow, 'show' | 'hide' | 'toggle'>
}

export interface DesktopPluginUI {
  default: ComponentType<PluginUIProps>
  getBadge?: () => string | number | undefined | Promise<string | number | undefined>
}

import type { Documents, Settings, Snapshot } from '../model'

export type ChangeOrigin = 'local' | 'cloud' | 'preferences'
export type Mutation<T> = (docs: Documents, settings: Settings, now: number) => T | Promise<T>
export type UndoTodoId<T> = false | ((result: T) => string)

export interface ChangePort {
  change<T>(mutate: Mutation<T>, undoTodoId?: UndoTodoId<T>, origin?: ChangeOrigin): Promise<T>
}

export interface FocusScopePort extends ChangePort {
  clock(): number
  focusSnapshot(): Documents['focus']
}

export interface ZonedChangePort extends ChangePort {
  readonly zone: string
}

export interface TodoPort extends ZonedChangePort {
  readonly lifeOnly: boolean
  clock(): number
  dismissAlert(kind: 'todo' | 'habit' | 'reflection', id?: string): void
  undoTodo(todoId?: string): Promise<void>
}

export interface PlanPort extends ZonedChangePort {
  readonly lifeOnly: boolean
  readonly workOnly: boolean
}

export interface JournalPort extends ZonedChangePort {
  snoozeReflection(minutes?: number): Promise<void>
}

export interface FocusRpcPort extends ZonedChangePort {
  view(): Snapshot
  openCloud(): void
  focusConnected(): boolean
  showFocusHud(): void
  configure(patch: Partial<Settings>): Promise<Snapshot>
  syncNow(): Promise<Snapshot>
}

export type RpcPort = FocusRpcPort & TodoPort & PlanPort & JournalPort

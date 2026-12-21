import type { DesktopPluginMain } from '@toolbox/sdk'
import type { TodoService } from './service'
import { focusHandlers } from './rpc/focusHandlers'
import { journalHandlers } from './rpc/journalHandlers'
import { planHandlers } from './rpc/planHandlers'
import { rewardHandlers } from './rpc/rewardHandlers'
import { todoHandlers } from './rpc/todoHandlers'

export function handlers(service: TodoService) {
  return {
    ...focusHandlers(service),
    ...todoHandlers(service),
    ...planHandlers(service),
    ...journalHandlers(service),
    ...rewardHandlers(service),
  } satisfies DesktopPluginMain['rpc']
}

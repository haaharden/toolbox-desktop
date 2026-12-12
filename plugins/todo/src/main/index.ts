import type { DesktopPluginMain } from '@toolbox/sdk'
import { pluginActions } from './actions'
import { todoScope } from './cloud'
import { TodoService } from './service'

let service: TodoService | undefined
const current = () => {
  if (!service) throw new Error('待办插件尚未启动')
  return service
}

const entry: DesktopPluginMain = {
  async onActivate(ctx) {
    service = new TodoService(ctx)
    await service.start()
  },
  async onDeactivate() {
    const active = service
    service = undefined
    await active?.stop()
  },
  onHostActivity(activity) { service?.hostActivity(activity) },
  cloud: () => [todoScope('todo', current()), todoScope('habits', current())],
  actions: pluginActions(current),
  get rpc() { return current().rpc },
}

export default entry

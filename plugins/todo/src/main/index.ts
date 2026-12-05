import type { DesktopPluginMain } from '@toolbox/sdk'
import { handlers, pluginActions } from './commands'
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
  actions: pluginActions(current),
  get rpc() { return handlers(current()) },
}

export default entry

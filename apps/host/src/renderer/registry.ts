import type { DesktopPluginUI } from '@toolbox/sdk'
import todo from '@toolbox/plugin-todo/manifest'

export const pluginUI: Readonly<Record<string, () => Promise<DesktopPluginUI>>> = {
  [todo.id]: () => import('@toolbox/plugin-todo/ui'),
}

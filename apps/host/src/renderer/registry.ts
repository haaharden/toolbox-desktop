import type { DesktopPluginUI } from '@toolbox/sdk'
import todo from '@toolbox/plugin-todo/manifest'

export const pluginUI: Readonly<Record<string, () => Promise<DesktopPluginUI>>> = {
  reader: () => import('@toolbox/plugin-reader/ui'),
  meals: () => import('@toolbox/plugin-meals/ui'),
  [todo.id]: () => import('@toolbox/plugin-todo/ui'),
}

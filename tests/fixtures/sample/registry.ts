import type { DesktopPluginUI } from '@toolbox/sdk'
import manifest from './plugin.json'

export const pluginUI: Readonly<Record<string, () => Promise<DesktopPluginUI>>> = {
  [manifest.id]: () => import('./ui'),
}

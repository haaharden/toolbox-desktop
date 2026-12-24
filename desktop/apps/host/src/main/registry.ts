import manifest from '@toolbox/plugin-todo/manifest'
import type { BuiltinPlugin } from './pluginManager'

export const builtinPlugins = [
  { manifest, load: () => import('@toolbox/plugin-todo/main') },
] satisfies readonly BuiltinPlugin[]

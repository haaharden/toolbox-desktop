import meals from '@toolbox/plugin-meals/manifest'
import reader from '@toolbox/plugin-reader/manifest'
import manifest from '@toolbox/plugin-todo/manifest'
import type { BuiltinPlugin } from './pluginManager'

export const builtinPlugins = [
  { manifest: reader, load: () => import('@toolbox/plugin-reader/main') },
  { manifest, load: () => import('@toolbox/plugin-todo/main') },
  { manifest: meals, load: () => import('@toolbox/plugin-meals/main') },
] satisfies readonly BuiltinPlugin[]

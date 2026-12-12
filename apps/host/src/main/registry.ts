import manifest from '@toolbox/plugin-todo/manifest'
import type { BuiltinPlugin } from './pluginManager'
import { migrateMeals } from './migrateMeals'

export const builtinPlugins = [
  { manifest, prepareData: migrateMeals, load: () => import('@toolbox/plugin-todo/main') },
] satisfies readonly BuiltinPlugin[]

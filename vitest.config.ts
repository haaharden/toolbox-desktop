import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@toolbox/sdk': resolve('packages/sdk/src/index.ts') } },
  test: { include: ['tests/**/*.test.ts'] },
})

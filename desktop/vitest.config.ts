import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: {
    '@toolbox/sdk': resolve('packages/sdk/src/index.ts'),
    '@toolbox/ui': resolve('packages/ui/src/index.tsx'),
  } },
  test: { include: ['tests/**/*.test.ts'], maxWorkers: 3, testTimeout: 20000 },
})

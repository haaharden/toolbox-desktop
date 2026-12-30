import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], maxWorkers: 3, testTimeout: 20000 },
})

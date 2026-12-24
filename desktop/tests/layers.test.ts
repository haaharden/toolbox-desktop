import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'

const todo = 'plugins/todo/src'
function check(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'toolbox-layers-'))
  try {
    copyFileSync('tsconfig.json', join(root, 'tsconfig.json'))
    for (const [path, text] of Object.entries(files)) {
      const file = join(root, path)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
    }
    return spawnSync(process.execPath, ['tools/check-layers.mjs', root], { encoding: 'utf8', windowsHide: true })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('allows registries, assembly and acyclic shared imports; ignores comments and strings', () => {
  const result = check({
    'apps/host/src/main/registry.ts': `import('@toolbox/plugin-todo/main')`,
    'apps/host/src/renderer/registry.ts': `import('@toolbox/plugin-todo/ui')`,
    [`${todo}/main/index.ts`]: `import '../meals/main'; import './service'`,
    [`${todo}/meals/main/index.ts`]: `import 'node:fs'`,
    [`${todo}/main/service.ts`]: `import '@toolbox/sdk'`,
    [`${todo}/ui/index.tsx`]: `import '@toolbox/ui'; import '@toolbox/sdk'`,
    'packages/ui/src/index.tsx': `export * from '@toolbox/sdk'`,
    'packages/sdk/src/index.ts': `// import 'node:fs'\nconst text = "import('@toolbox/ui')"`,
  })
  expect(result.status, result.stderr).toBe(0)
})

test('reports independent SCCs including type imports, re-exports, lazy imports and self loops', () => {
  const { status, stderr } = check({
    [`${todo}/ui/a.ts`]: `import type { B } from './b.js'`,
    [`${todo}/ui/b.tsx`]: `export type { B } from './c'`,
    [`${todo}/ui/c/index.ts`]: 'export type B = typeof import(`../a`)',
    'packages/ui/src/index.tsx': `export * from './lazy'`,
    'packages/ui/src/lazy.ts': `void import(/* lazy */ '@toolbox/ui')`,
    'apps/host/src/main/self.ts': `import './self'`,
  })
  expect(status).toBe(1)
  expect(stderr).toMatch(/\[cycle\].*a\.ts.*b\.tsx.*c\/index\.ts/)
  expect(stderr).toMatch(/\[cycle\].*index\.tsx.*lazy\.ts/)
  expect(stderr).toContain('[cycle] apps/host/src/main/self.ts')
})

test('rejects unclassified sources, forbidden builtins and reverse or cross-feature edges', () => {
  const { status, stderr } = check({
    [`${todo}/new.ts`]: `import(name); import '../helper.js'`,
    'plugins/todo/helper.ts': 'export {}',
    [`${todo}/core/a.ts`]: `import 'node:fs'; export * from '../ui'`,
    [`${todo}/ui/index.tsx`]: `import('node:fs/promises')`,
    [`${todo}/meals/main/a.ts`]: `import '../../diet/main/b'`,
    [`${todo}/diet/main/b.ts`]: '',
    'packages/sdk/src/index.ts': `import '@toolbox/ui'`,
    'packages/ui/src/index.tsx': '',
  })
  expect(status).toBe(1)
  for (const message of ['[outside graph]', '[unclassified]', '[nonliteral]', '"node:fs"', '"node:fs/promises"', '[core -> ui]', '[cross-feature]', '[sdk -> sharedUI]']) {
    expect(stderr).toContain(message)
  }
})

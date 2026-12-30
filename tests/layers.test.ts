import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'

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

test('allows acyclic hostMain, preload, and editorSrc graphs; ignores comments and strings', () => {
  const result = check({
    'apps/host/src/main/a.ts': `import './b'; import 'node:fs'`,
    'apps/host/src/main/b.ts': `// import 'react'\nexport const ok = "import('node:fs')"`,
    'apps/host/src/workspacePreload.ts': `export const ready = true`,
    'workspace-v2-src/editor/index.ts': `import './helper'`,
    'workspace-v2-src/editor/helper.ts': `export const v = 1`,
  })
  expect(result.status, result.stderr).toBe(0)
})

test('reports cyclic dependencies including self loops', () => {
  const { status, stderr } = check({
    'apps/host/src/main/a.ts': `import './b'`,
    'apps/host/src/main/b.ts': `import './a'`,
    'apps/host/src/main/self.ts': `import './self'`,
  })
  expect(status).toBe(1)
  expect(stderr).toMatch(/\[cycle\].*a\.ts.*b\.ts/)
  expect(stderr).toContain('[cycle] apps/host/src/main/self.ts')
})

test('rejects unclassified sources, forbidden builtins, react imports, and reverse edges', () => {
  const { status, stderr } = check({
    'apps/host/src/stray.ts': `import(name)`,
    'apps/host/src/workspacePreload.ts': `import './main/a'`,
    'apps/host/src/main/a.ts': `import 'react'`,
    'workspace-v2-src/editor/index.ts': `import 'node:fs'; import 'electron'`,
  })
  expect(status).toBe(1)
  for (const message of ['[unclassified]', '[nonliteral]', '[preload -> hostMain]', '"react"', '"node:fs"', '"electron"']) {
    expect(stderr).toContain(message)
  }
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const script = join(import.meta.dirname, 'import-local-data.mjs')
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'toolbox-import-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const old = join(root, '@toolbox', 'host'), next = join(root, 'ToolboxNext')
  const todo = join('plugins', 'todo', 'data')
  const put = (name, value) => writeFile(join(old, name), typeof value === 'string' ? value : JSON.stringify(value))
  for (const dir of [todo, 'secrets', 'drive']) await mkdir(join(old, dir), { recursive: true })
  await put(join(todo, 'todos.json'), { version: 6, todos: [{ id: 'a', text: '合成数据', extra: { test: true } }] })
  await put(join(todo, 'thoughts.json'), { version: 1, thoughts: [] })
  await put(join(todo, 'journals.json'), { version: 1, entries: [] })
  await put(join(todo, 'rewards.json'), { version: 1, rules: [{ id: 'r', name: 'test', points: 6, triggerKind: 'todo_complete', enabled: true }] })
  await put(join(todo, 'settings.json'), 'ignored')
  await put(join('drive', 'settings.json'), 'ignored')
  await put(join('secrets', 'cloud'), 'ignored')
  const run = (...args) => spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, APPDATA: root }, encoding: 'utf8',
  })
  return { root, old, next, todo, put, run }
}

test('default is read-only, apply publishes a verified business-only profile once', async t => {
  const { old, next, todo, run } = await fixture(t)
  const preview = run()
  assert.equal(preview.status, 0, preview.stderr)
  assert.equal(JSON.parse(preview.stdout).mode, 'preview')
  assert.equal(JSON.parse(preview.stdout).files, 4)
  await assert.rejects(readdir(next), { code: 'ENOENT' })
  const result = run('--source', old, '--target', next, '--apply')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).mode, 'applied')
  assert.deepEqual(await readdir(next), ['plugins'])
  await assert.rejects(readFile(join(next, todo, 'settings.json')), { code: 'ENOENT' })
  for (const f of ['todos.json', 'thoughts.json', 'journals.json', 'rewards.json'])
    assert.deepEqual(await readFile(join(next, todo, f)), await readFile(join(old, todo, f)))
  assert.match(run('--apply').stderr, /已存在/)
})

test('rejects relative, overlapping and previously initialized profiles, even if empty', async t => {
  const { root, old, next, run } = await fixture(t)
  for (const target of ['relative', old, join(old, 'new'), root]) {
    assert.equal(run('--target', target, '--apply').status, 1)
  }
  assert.equal(run('--source', 'relative', '--apply').status, 1)
  await mkdir(next)
  assert.match(run('--apply').stderr, /已存在/)
  assert.deepEqual(await readdir(next), [])
})

test('invalid source documents or pending transactions never publish', async t => {
  const { root, old, next, todo, put, run } = await fixture(t)
  const pending = join(todo, '.pending-transaction.json')
  await put(pending, {})
  assert.match(run('--apply').stderr, /未完成的事务/)
  await rm(join(old, pending))
  await put(join(todo, 'thoughts.json'), '{')
  assert.match(run('--apply').stderr, /JSON/)
  await put(join(todo, 'thoughts.json'), { thoughts: [{ id: 'missing-title' }] })
  assert.match(run('--apply').stderr, /格式无效/)
  await assert.rejects(readdir(next), { code: 'ENOENT' })
  assert.deepEqual(await readdir(root), ['@toolbox'])
})

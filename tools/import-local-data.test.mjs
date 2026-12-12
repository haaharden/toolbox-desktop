import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const read = async path => JSON.parse(await readFile(path, 'utf8'))
const script = join(import.meta.dirname, 'import-local-data.mjs')
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'toolbox-import-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const old = join(root, '@toolbox', 'host'), next = join(root, 'ToolboxNext')
  const todo = join('plugins', 'todo', 'data'), reader = join('plugins', 'reader', 'data')
  const put = (name, value) => writeFile(join(old, name), typeof value === 'string' ? value : JSON.stringify(value))
  for (const dir of [todo, reader, 'secrets', 'drive']) await mkdir(join(old, dir), { recursive: true })
  await put(join(todo, 'todos.json'), { version: 6, todos: [{ id: 'a', text: '合成数据', extra: { test: true } }] })
  await put(join(todo, 'thoughts.json'), { version: 1, thoughts: [] })
  await put(join(todo, 'journals.json'), { version: 1, entries: [] })
  await put(join(todo, 'rewards.json'), { version: 1, rules: [{ id: 'r', name: 'test', points: 6, triggerKind: 'todo_complete', enabled: true }] })
  await put(join(todo, 'settings.json'), 'ignored')
  await put(join('drive', 'settings.json'), 'ignored')
  await put(join('secrets', 'cloud'), 'ignored')
  const body = '合成正文', id = digest(body), second = digest('云端')
  const book = id => ({ v: 1, id, kind: 'txt', title: '合成', source: '', stamp: 123, device: 'old',
    position: { spine: 's', anchor: 'a', paragraph: 3, offset: 7 } })
  const shelf = { v: 1, device: 'old', cached: [id], books: { [id]: book(id), [second]: book(second) },
    revisions: { [id]: digest(JSON.stringify(book(id))), [second]: digest(JSON.stringify(book(second))) },
    seen: ['r-' + digest('old')], synced: 1, account: 'ignored' }
  await put(join(reader, 'shelf'), shelf)
  await put(join(reader, 'b-' + id), body)
  await put(join(reader, 'm-' + id), { length: 10, toc: [] })
  await put(join(reader, 'b-' + digest('orphan')), 'orphan')
  const run = (...args) => spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, APPDATA: root }, encoding: 'utf8',
  })
  return { root, old, next, todo, reader, id, shelf, put, run }
}

test('default is read-only, apply publishes a verified business-only profile once', async t => {
  const { old, next, todo, reader, id, shelf, run } = await fixture(t)
  const preview = run()
  assert.equal(preview.status, 0, preview.stderr)
  assert.equal(JSON.parse(preview.stdout).mode, 'preview')
  assert.equal(JSON.parse(preview.stdout).notDownloaded, 1)
  await assert.rejects(readdir(next), { code: 'ENOENT' })
  const result = run('--source', old, '--target', next, '--apply')
  assert.equal(result.status, 0, result.stderr)
  assert.equal(JSON.parse(result.stdout).mode, 'applied')
  assert.deepEqual(await readdir(next), ['plugins'])
  await assert.rejects(readFile(join(next, todo, 'settings.json')), { code: 'ENOENT' })
  for (const f of ['todos.json', 'thoughts.json', 'journals.json', 'rewards.json'])
    assert.deepEqual(await readFile(join(next, todo, f)), await readFile(join(old, todo, f)))
  assert.deepEqual((await readdir(join(next, reader))).sort(), ['b-' + id, 'm-' + id, 'shelf'])
  const s = await read(join(next, reader, 'shelf'))
  assert.deepEqual(s.books, shelf.books)
  assert.deepEqual(s.cached, [id])
  assert.deepEqual(s.seen, [])
  assert.equal(s.account, undefined)
  assert.equal(digest(await readFile(join(next, reader, 'b-' + id))), id)
  assert.deepEqual(await read(join(old, reader, 'shelf')), shelf)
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

test('invalid source documents, pending transactions or corrupt local books never publish', async t => {
  const { root, old, next, todo, reader, id, put, run } = await fixture(t)
  const pending = join(todo, '.pending-transaction.json')
  await put(pending, {})
  assert.match(run('--apply').stderr, /未完成的事务/)
  await rm(join(old, pending))
  await put(join(todo, 'thoughts.json'), '{')
  assert.match(run('--apply').stderr, /JSON/)
  await put(join(todo, 'thoughts.json'), { thoughts: [{ id: 'missing-title' }] })
  assert.match(run('--apply').stderr, /格式无效/)
  await put(join(todo, 'thoughts.json'), { version: 1 })
  await put(join(reader, 'b-' + id), 'corrupt')
  assert.match(run('--apply').stderr, /摘要不匹配/)
  await rm(join(old, reader, 'b-' + id))
  assert.match(run('--apply').stderr, /缺少已缓存/)
  await assert.rejects(readdir(next), { code: 'ENOENT' })
  assert.deepEqual(await readdir(root), ['@toolbox'])
})

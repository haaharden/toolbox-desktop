import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { validateTodoBackup } from '../plugins/todo/src/coordinators/validateBackup'
import { decodeDocument, documentKeys } from '../plugins/todo/src/model'

let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'todo-validation-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

async function put(name: string, value: unknown) {
  const path = join(dir, name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, Buffer.isBuffer(value) ? value : JSON.stringify(value))
}

it('requires business data, not settings, an inbox or historical copies', async () => {
  await expect(validateTodoBackup(dir)).rejects.toThrow('缺少业务文档')
  await put('settings.json', { showDone: true })
  await put('focus-ai.json', [])
  await put('backups/old/todos.json', { version: 6, todos: [] })
  await expect(validateTodoBackup(dir)).rejects.toThrow('缺少业务文档')
  await put('todos.json', { showDone: true })
  await expect(validateTodoBackup(dir)).rejects.toThrow('todos.json')
})

it('preserves malformed optional inboxes and abandoned write temporaries without counting them as data', async () => {
  const bytes = Buffer.from([123, 255])
  const names = ['focus-ai.json', 'todos.json.tmp', '.pending-transaction.json.tmp',
    'diet/diet-guide.json.abandoned.tmp', '.diet-import-v1/pending.dpapi.abandoned']
  for (const name of names) await put(name, bytes)
  await expect(validateTodoBackup(dir)).rejects.toThrow('缺少业务文档')
  await put('todos.json', { todos: [] })
  await validateTodoBackup(dir)
  for (const name of names) expect(await readFile(join(dir, name))).toEqual(bytes)
  await put('focus-ai.json', [{}])
  await validateTodoBackup(dir)
  expect(await readFile(join(dir, 'focus-ai.json'), 'utf8')).toBe('[{}]')
})

it('accepts sparse older documents and current defaults without normalizing the staged copy', async () => {
  for (const key of documentKeys) await put(`${key}.json`, decodeDocument(key, {}))
  const legacy = { todos: [], extension: 1 }
  await put('todos.json', legacy)
  await put('diet/diet-undo.json', [{ collection: 'items', id: 'x', updatedAt: 1, until: 2 }])
  await put('diet/diet-guide.json', { version: 1, items: [] })
  const before = await readdir(dir, { recursive: true })
  await validateTodoBackup(dir)
  expect(await readdir(dir, { recursive: true })).toEqual(before)
  expect(await readFile(join(dir, 'todos.json'), 'utf8')).toBe(JSON.stringify(legacy))
})

it.each<[string, unknown]>([
  ['todos.json', { version: 7, todos: [] }],
  ['todos.json', { version: 6, inboxCollapsed: true, unknown: [] }],
  ['thoughts.json', { version: 1 }],
  ['journals.json', { reflectionReminderUpdatedAt: 1 }],
  ['rewards.json', { version: 1 }],
  ['focus.json', { version: 1, settings: {} }],
  ['diet/diet-guide.json', { version: 1, unknown: [] }],
  ['diet/diet-guide.json', { version: 2, items: [] }],
  ['thoughts.json', { thoughts: [{}] }],
  ['rewards.json', { ledger: 'lost' }],
  ['journals.json', { entries: [null] }],
  ['focus.json', { sessions: [{}] }],
  ['settings.json', { showDone: 1 }],
  ['meals/meals.json', { version: 1, records: [{}] }],
  ['diet/diet-guide.json', { version: 1, notices: [{}] }],
  ['diet/diet-undo.json', [{}]],
  ['symptoms/symptoms.json', { version: 1, records: [{}] }],
  ['articles/articles.json', { version: 1, articles: [], commands: [{}] }],
  ['articles/articles.json', { version: 1, articles: [], links: false }],
  ['todos.json', Buffer.from('{')],
  ['todos.json', Buffer.concat([Buffer.from('{"todos":[],"extra":"'), Buffer.from([255]), Buffer.from('"}')])],
])('rejects damaged %s even alongside another valid document', async (name, value) => {
  await put('symptoms/symptoms.json', { version: 1, records: [] })
  await put('thoughts.json', { thoughts: [] })
  await put(name, value)
  await expect(validateTodoBackup(dir)).rejects.toThrow(name)
})

it.each(['.pending-transaction.json', '.diet-import-v1/pending.dpapi', '.diet-prune-notices-v1/planned.dpapi'])('does not replay or clear %s', async name => {
  await put('todos.json', { todos: [] })
  await put(name, { todos: { version: 6 }, settings: {} })
  await expect(validateTodoBackup(dir)).rejects.toThrow('未完成事务')
  expect(await readFile(join(dir, 'todos.json'), 'utf8')).toBe('{"todos":[]}')
  expect(await readFile(join(dir, name), 'utf8')).toContain('settings')
})

it('limits the optional SQLite comparison by original bytes, not compacted length', async () => {
  const counts: (number | null)[] = []
  const content = '{"version":1,"records":[]}'
  for (const size of [1_000_000, 1_000_001]) {
    await put('symptoms/symptoms.json', Buffer.from(content.padEnd(size)))
    await validateTodoBackup(dir, count => counts.push(count))
  }
  expect(counts).toEqual([0, null])
})

it('validates committed documents before materialization, without editing the journal', async () => {
  const name = '.pending-transaction.json'
  const pair = { todos: { todos: [] }, rewards: { ledger: [] } }
  await put('todos.json', Buffer.from('partial'))
  await put(name, pair)
  await validateTodoBackup(dir)
  expect(await readFile(join(dir, 'todos.json'), 'utf8')).toBe('partial')
  expect(await readFile(join(dir, name), 'utf8')).toBe(JSON.stringify(pair))
  await put(name, { ...pair, unknown: {} })
  await expect(validateTodoBackup(dir)).rejects.toThrow('未完成事务')
  await put(name, { ...pair, rewards: { ledger: 'bad' } })
  await expect(validateTodoBackup(dir)).rejects.toThrow('未完成事务')
})

it('accepts only abandoned importer locks without reclaiming them during verification', async () => {
  const name = '.diet-import-v1/transaction.lock'
  await put('todos.json', { todos: [] })
  const owner = (pid: number) => Buffer.from('diet-stage-v1:' + pid + ':12345678-1234-1234-1234-123456789abc')
  await put(name, owner(process.pid))
  await expect(validateTodoBackup(dir)).rejects.toThrow('未完成事务')
  await put(name, Buffer.from('unknown'))
  await expect(validateTodoBackup(dir)).rejects.toThrow('未完成事务')
  await put(name, owner(2147483647))
  await validateTodoBackup(dir)
  expect(await readFile(join(dir, name))).toEqual(owner(2147483647))
})

const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
it('requires matching JPEGs for live meal cards but not tombstones', async () => {
  const photo = Buffer.from([255, 216, 1, 255, 217])
  const hash = sha(photo)
  const meal = { id: 'm', dateKey: '2026-12-11', mealType: 'dinner', capturedAt: 1, fileStem: 'card-dinner-m',
    hash, note: '', analysis: null, updatedAt: 2, deletedAt: null }
  const save = (row: unknown) => put('meals/meals.json', { version: 1, records: [row] })
  await save({ ...meal, deletedAt: 2 })
  await validateTodoBackup(dir)
  await save(meal)
  await expect(validateTodoBackup(dir)).rejects.toThrow('meals.json')
  await put(`meals/${hash}.jpg`, Buffer.from([255, 216, 2, 255, 217]))
  await expect(validateTodoBackup(dir)).rejects.toThrow('meals.json')
  await put(`meals/${hash}.jpg`, photo)
  await validateTodoBackup(dir)
  const bad = Buffer.from('not JPEG')
  await save({ ...meal, hash: sha(bad) })
  await put(`meals/${sha(bad)}.jpg`, bad)
  await expect(validateTodoBackup(dir)).rejects.toThrow('meals.json')
})

it('checks declared offline article assets, not remote images or deleted articles', async () => {
  const image = Buffer.from('article asset')
  const name = sha(image) + '.png'
  const article = { id: 'a', title: 'A', source: '', sourceUrl: '', contentMarkdown: '![remote](https://example.invalid/a.png)',
    assets: [], readingMinutes: 1, read: false, createdAt: 1, updatedAt: 2, deletedAt: null }
  const save = (row: unknown) => put('articles/articles.json', { version: 1, articles: [row] })
  await save(article)
  await validateTodoBackup(dir)
  await save({ ...article, assets: [name], deletedAt: 2 })
  await validateTodoBackup(dir)
  await save({ ...article, assets: [name] })
  await expect(validateTodoBackup(dir)).rejects.toThrow('articles.json')
  await put(`articles/${name}`, Buffer.from('wrong'))
  await expect(validateTodoBackup(dir)).rejects.toThrow('articles.json')
  await put(`articles/${name}`, image)
  await validateTodoBackup(dir)
})

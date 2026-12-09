import { lstat, mkdir, readFile, readdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PluginActionBus } from '@toolbox/sdk'
import type { PluginHostContext } from '@toolbox/sdk'
import { parseQuickCapture } from '../plugins/todo/src/capture'
import { decodeDocument, documentKeys, live, settingsDecoder } from '../plugins/todo/src/model'
import type { Documents } from '../plugins/todo/src/model'
import { merge } from '../plugins/todo/src/main/merge'
import { TodoService } from '../plugins/todo/src/main/service'
import { Storage } from '../plugins/todo/src/main/storage'
import { vaultPath } from '../plugins/todo/src/main/vault'
import { scratch } from './support'

const fsRace = vi.hoisted(() => ({ beforeClaim: undefined as ((path: string) => void) | undefined }))
vi.mock('node:fs', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs')>()
  return { ...real, renameSync: ((from, to) => {
    if (String(to).endsWith('.vault-recovery')) fsRace.beforeClaim?.(String(from))
    return real.renameSync(from, to)
  }) as typeof real.renameSync }
})

const today = '2026-12-05'
const now = Date.parse(today + 'T12:00:00Z')
const epoch = (date: string) => Date.parse(date + 'T12:00:00Z')
function context(dataDir: string) {
  const secrets = new Map<string, string>()
  return {
    pluginId: 'todo', hostApiLevel: 1, dataDir, actions: new PluginActionBus(),
    secrets: { get: async (key: string) => secrets.get(key), set: async (key, value) => { secrets.set(key, value) },
      delete: async key => { secrets.delete(key) } },
    window: { show: vi.fn(), hide: vi.fn(), toggle: vi.fn(), focusPlugin: vi.fn() }, openPath: vi.fn(async () => {}),
    registerHotkey: vi.fn(() => true), unregisterHotkeys: vi.fn(), emit: vi.fn(), notify: vi.fn(),
  } satisfies PluginHostContext
}

async function setup(clock = () => now, fetcher?: typeof fetch) {
  const root = await scratch(), data = join(root, 'data'), vault = join(root, 'vault')
  const ctx = context(data), service = new TodoService(ctx, fetcher, clock, 'UTC', vault)
  const read = (file: string) => readFile(join(vault, file), 'utf8')
  const write = (file: string, text: string) => writeFile(join(vault, file), text)
  return { root, data, vault, ctx, service, rpc: service.rpc, read, write }
}

it('adopts an existing indexed vault from an empty profile without losing editable rows or its audit mirror', async () => {
  const { root, data, vault, service, read } = await setup()
  const decoded: Documents = {
    todos: decodeDocument('todos', {
      stageFocus: { text: 'Ship\r\n\r\nThen rest\n', guardrails: ['No multitasking', 'Ask for help'], updatedAt: now - 1 },
      memos: [{ id: 'memo', content: 'Harvest notes\r\n\r\nNow\n', createdAt: now - 8 }],
      plans: [{ id: 'plan0012-root', title: 'R&D', note: 'Root\n\n<!-- toolbox:plan -->\nEnd\n', weight: 'primary', stage: 'now',
        milestones: [{ id: 'ms', title: 'Outline', done: true }], createdAt: now - 1 },
      { id: 'childplan', title: 'Next experiment', note: 'Data\r\n\r\nLook again', parentId: 'plan0012-root', stage: 'next', weight: 'secondary',
        color: 'purple', manualProgress: 41, milestones: [{ id: 'x', title: 'Add variables' }], createdAt: now - 20 },
      { id: 'doneplan', title: 'Previous experiment', parentId: 'plan0012-root', stage: 'later', weight: 'maintenance',
        done: true, doneAt: now - 30, status: 'completed', createdAt: now - 11 }],
      todos: [{ id: 'task1', text: '[P0] Literal @mention\r\n  保留\r\n\r\n- [ ] literal checkbox\n> 第一步：literal\n\\slash\n', createdAt: now - 5,
        updatedAt: now - 2, priority: 'p1', energy: 'deep', timeSlot: 'morning', focusOrder: 1, bucket: 'active',
        nextStep: 'Open notebook', pinned: true, categoryId: 'cat', planScope: 'day', planTarget: today, planId: 'plan0012-root' },
      { id: 'sub', parentId: 'task1', text: 'Check detail\n  Preserve indent', createdAt: now - 7, energy: 'quick' },
      { id: 'radar1', text: '2027 rendezvous', bucket: 'radar', priority: 'p3', energy: 'steady', timeSlot: 'any', strongAlert: true,
        planTarget: '2027-03-01', planScope: 'day', reminder: { date: '2027-03-02', time: '12:00', timeZone: 'UTC', nextAt: epoch('2027-03-02'),
          repeat: { kind: 'weekly', interval: 2, weekdays: [2] } }, createdAt: now - 6 },
      { id: 'radar2', text: 'Earlier countdown', planTarget: '2027-01-01', planScope: 'day', createdAt: now - 4 },
      { id: 'archive', text: 'Done', done: true, doneAt: epoch('2026-11-01'), parentId: 'task1', createdAt: now - 4_000_000_000 }],
    }),
    thoughts: decodeDocument('thoughts', { thoughts: [{ id: 'thought1', title: 'Ideas / draft', content: '# Markdown\r\n\r\n````\r\n---\r\n````\r\n', pinned: true, createdAt: 3 }] }),
    journals: decodeDocument('journals', { entries: [{ id: 'journal1', dateKey: today, title: 'Report', content: 'One\r\n\r\n<!-- toolbox:journal -->\n\n',
      mood: 'fulfilled', energyLevel: 5, tomorrowOneThing: 'Write unit tests', createdAt: now - 3 },
    { id: 'journal2', dateKey: today, title: 'Another entry on the same date', content: '\nTwo\n', createdAt: now - 2 }] }),
    rewards: decodeDocument('rewards', {
      rules: [{ id: 'rule1', name: 'Idea points', triggerKind: 'manual_action', points: 5, createdAt: 1, enabled: false }],
      rewards: [{ id: 'reward1', name: 'Tea', cost: 3, createdAt: 2, note: 'Mint\nGreen' }],
      ledger: [{ id: 'ledger1', kind: 'earn', title: 'Good work', detail: 'A\r\nB\n', pointsDelta: 5, createdAt: now - 71,
        dayKey: today, ruleId: 'rule1', sourceKey: 'manual:test' }],
    }),
  }
  const storage = new Storage(data)
  await storage.commit({ ...await storage.load(), ...decoded })
  await service.start()
  try {
    expect(service.snapshot().vault.warning).toBeNull()
    const tasks = await read('tasks/active.md')
    expect(tasks).not.toContain('今日必做 Top 3')
    expect(tasks).toContain('  - [ ] Check detail')
    expect(tasks).not.toContain('  > 第一步：Open notebook')
    expect(tasks).not.toContain('\r')
    expect(tasks).toContain('2027 rendezvous 📅2027-03-02 12:00 🔁weekly 🔔强')
    expect(tasks).toContain('Earlier countdown 📅2027-01-01')
    await expect(read('tasks/radar.md')).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(read('FOCUS.md')).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await read('tasks/archive/2026-11.md')).toContain('- [x] Done')
    const planFile = await read('plans/r-d-plan0012.md')
    expect(planFile).not.toContain('## Next')
    expect(planFile).toContain('rewardPoints: 0')
    expect(planFile).toContain('## Linked active tasks (read-only)')
    expect(await read('AGENT_GUIDE.md')).toContain('Toolbox Vault')
  } finally { await service.stop() }
  const originalIndex = JSON.parse(await read('.toolbox-vault-index.json'))
  const archivedLedger = await read('rewards/ledger-2026-12.md')
  const archivedTodos = await read('tasks/archive/2026-11.md')
  const restored = new TodoService(context(join(root, 'restored')), undefined, () => now, 'UTC', vault)
  await restored.start()
  try {
    const normalized = JSON.parse(JSON.stringify(decoded).replaceAll('\\r\\n', '\\n')) as Documents
    expect(restored.snapshot().vault.warning).toBeNull()
    normalized.rewards.ledger = [] // Reward ledgers are never imported.
    normalized.rewards.rules.push(...restored.snapshot().docs.rewards.rules.filter(rule => rule.id.startsWith('rule_penalty_')))
    normalized.todos.todos = normalized.todos.todos.filter(row => !row.done)
    normalized.todos.stageFocus = decodeDocument('todos', {}).stageFocus
    for (const key of documentKeys) expect(restored.snapshot().docs[key]).toEqual(merge(key, normalized[key], normalized[key], now))
    expect(JSON.parse(await read('.toolbox-vault-index.json')).profileId).not.toBe(originalIndex.profileId)
    expect(await read('rewards/ledger-2026-12.md')).toBe(archivedLedger)
    expect(await read('tasks/archive/2026-11.md')).toBe(archivedTodos)
  } finally { await restored.stop() }
}, 15_000)

it('re-adopts the vault after the same profile’s JSON store was reset', async () => {
  const { data, vault, service, rpc, ctx } = await setup()
  await service.start()
  const memo = await rpc.saveMemo({ content: 'Recover this reset profile' })
  await service.stop()
  await new Storage(data).commit({ todos: decodeDocument('todos', {}) })
  const restarted = new TodoService(ctx, undefined, () => now, 'UTC', vault)
  await restarted.start()
  try { expect(restarted.snapshot().docs.todos.memos).toEqual([memo]) } finally { await restarted.stop() }
})

it('recovers empty task, memo, plan and thought collections while a local journal survives', async () => {
  const { data, vault, service, rpc, ctx, read } = await setup()
  await service.start()
  const plan = await rpc.savePlan({ title: 'Recover project' })
  const task = await rpc.saveTodo({ text: 'Recover task', planId: plan.id })
  const memo = await rpc.saveMemo({ content: 'Recover capture' })
  const note = await rpc.saveThought({ title: 'Recover thought', content: 'An important detail' })
  const journal = await rpc.saveJournal({ title: 'Unaffected journal' })
  await service.stop()
  const storage = new Storage(data)
  await storage.commit({ todos: decodeDocument('todos', {}), thoughts: decodeDocument('thoughts', {}) })
  const restarted = new TodoService(ctx, undefined, () => now, 'UTC', vault)
  await restarted.start()
  try {
    const { docs, vault: status } = restarted.snapshot()
    expect(status.warning).toBeNull()
    expect(docs.todos.todos).toEqual([task])
    expect(docs.todos.memos).toEqual([memo])
    expect(docs.todos.plans).toEqual([plan])
    expect(docs.thoughts.thoughts).toEqual([note])
    expect(docs.journals.entries).toEqual([journal])
    expect(await read('tasks/active.md')).toContain('Recover task')
  } finally { await restarted.stop() }
})

it('adopts unchanged Markdown from a foreign index over stale local records with the same IDs', async () => {
  const { root, vault, service, rpc, read } = await setup()
  await service.start()
  const task = await rpc.saveTodo({ text: 'Newer vault task', priority: 'p0' })
  const note = await rpc.saveThought({ title: 'Newer vault note', content: 'Newer note body' })
  await rpc.saveFocus({ text: 'Newer focus', guardrails: ['Keep this principle'] })
  await service.stop()
  const foreignProfile = JSON.parse(await read('.toolbox-vault-index.json')).profileId
  const data = join(root, 'stale-profile')
  const storage = new Storage(data)
  await storage.load()
  await storage.commit({
    todos: decodeDocument('todos', {
      todos: [{ ...task, text: 'Stale local task', priority: 'p2', createdAt: now - 2, updatedAt: now - 1 }],
      stageFocus: { text: 'Stale local focus', updatedAt: now - 1 },
    }),
    thoughts: decodeDocument('thoughts', { thoughts: [{ ...note, title: 'Stale local note', content: 'Stale body', createdAt: now - 2, updatedAt: now - 1 }] }),
  })
  const adopted = new TodoService(context(data), undefined, () => now + 50, 'UTC', vault)
  await adopted.start()
  try {
    const { docs } = adopted.snapshot()
    expect(docs.todos.todos[0]).toMatchObject({ id: task.id, text: task.text, priority: 'p0', updatedAt: now + 50 })
    expect(docs.thoughts.thoughts[0]).toMatchObject({ id: note.id, title: note.title, content: note.content })
    expect(docs.todos.stageFocus).toMatchObject({ text: 'Stale local focus', guardrails: [] })
    expect(await read('tasks/active.md')).not.toContain('Stale local task')
    expect(JSON.parse(await read('.toolbox-vault-index.json')).profileId).not.toBe(foreignProfile)
  } finally { await adopted.stop() }
})

it('keeps the task archive export-only while importing a concurrent sibling edit from Active', async () => {
  const { service, rpc, read, write } = await setup()
  await service.start()
  try {
    const task = await rpc.saveTodo({ text: 'Complete from Markdown' })
    const sibling = await rpc.saveTodo({ text: 'Concurrent sibling' })
    await rpc.syncVault()
    const before = await read('tasks/active.md')
    await write('tasks/active.md', before.replace('- [ ] Complete from Markdown', '- [x] Complete from Markdown'))
    await rpc.syncVault()
    const archive = 'tasks/archive/2026-12.md'
    const original = await read(archive)
    expect(original).toContain('- [x] Complete from Markdown')
    // An editor kept the pre-completion Active file open while the task was archived.
    await write('tasks/active.md', before.replace('Concurrent sibling', 'Sibling edit survives'))
    await write(archive, original.replace('- [x] Complete from Markdown', '- [ ] Tampered archive task'))
    await rpc.syncVault()
    const { docs, vault } = service.snapshot()
    expect(vault.warning).toBeNull()
    expect(docs.todos.todos.find(row => row.id === task.id)).toMatchObject({ text: task.text, done: true, deletedAt: null })
    expect(docs.todos.todos.find(row => row.id === sibling.id)?.text).toBe('Sibling edit survives')
    expect(await read('tasks/active.md')).not.toContain(task.id)
    expect(await read(archive)).toBe(original)
  } finally { await service.stop() }
})

it('protects newer or tied local records and tombstones when adopting a foreign vault', async () => {
  const { root, vault, service, rpc, write, read } = await setup()
  await service.start()
  const [newer, tied, deleted, edited] = await Promise.all([
    rpc.saveTodo({ text: 'Foreign A' }), rpc.saveTodo({ text: 'Foreign B' }),
    rpc.saveTodo({ text: 'Foreign C' }), rpc.saveTodo({ text: 'Foreign D' }),
  ])
  await service.stop()
  const file = 'tasks/active.md'
  await write(file, (await read(file)).replace('Foreign D', 'Newer external edit'))
  const fileTime = new Date(now + 500)
  await utimes(join(vault, file), fileTime, fileTime)
  const data = join(root, 'lww-profile')
  const storage = new Storage(data)
  await storage.load()
  const local = [
    { ...newer, text: 'Keep newer local edit', updatedAt: now + 50 },
    { ...tied, text: 'Keep equal clock local edit' },
    { ...deleted, deletedAt: now + 70, updatedAt: now + 1 },
    { ...edited, text: 'Older local version', updatedAt: now + 30 },
  ]
  await storage.commit({ todos: decodeDocument('todos', { todos: local }) })
  const adopted = new TodoService(context(data), undefined, () => now + 100, 'UTC', vault)
  await adopted.start()
  try {
    const byId = new Map(adopted.snapshot().docs.todos.todos.map(row => [row.id, row]))
    for (const row of local.slice(0, 3)) expect(byId.get(row.id)).toEqual(row)
    expect(byId.get(edited.id)).toMatchObject({ text: 'Newer external edit', updatedAt: fileTime.getTime() })
    expect(await read(file)).not.toContain('Foreign C')
  } finally { await adopted.stop() }
})

it('leaves task archives export-only even on a fresh profile or a store reset', async () => {
  const { service, rpc, data, ctx, vault, read, write } = await setup()
  await service.start()
  const directory = 'tasks/archive/2026-12.md'
  const history = '# External archive\n\n- [x] Historical task <!-- id:external -->\n'
  await write(directory, history)
  await rpc.syncVault()
  expect(service.snapshot().docs.todos.todos).toEqual([])
  await service.stop()
  const storage = new Storage(data)
  await storage.commit({ todos: decodeDocument('todos', {}) })
  const restarted = new TodoService(ctx, undefined, () => now, 'UTC', vault)
  await restarted.start()
  try {
    expect(restarted.snapshot().docs.todos.todos).toEqual([])
    expect(await read(directory)).toBe(history)
  } finally { await restarted.stop() }
})

it('removes an indexed month’s archive after reopening its last completed task', async () => {
  const { service, rpc, write, read } = await setup()
  await service.start()
  try {
    const task = await rpc.saveTodo({ text: 'Reopen the only completed task' })
    await rpc.toggleTodo({ id: task.id })
    await rpc.syncVault()
    const file = 'tasks/archive/2026-12.md'
    const index = '.toolbox-vault-index.json'
    expect(await read(file)).toContain(task.id)
    expect(JSON.parse(await read(index)).files[file]).toBeDefined()
    const untracked = 'tasks/archive/2026-10.md'
    await write(untracked, '# Unindexed history\n')
    await rpc.toggleTodo({ id: task.id })
    await rpc.syncVault()
    await expect(read(file)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(JSON.parse(await read(index)).files[file]).toBeUndefined()
    expect(await read(untracked)).toBe('# Unindexed history\n')
    expect(await read('tasks/active.md')).toContain(task.id)
  } finally { await service.stop() }
})

it('ignores legacy Focus and Radar files, including entries in an existing index', async () => {
  const { service, rpc, vault, data, ctx, read, write } = await setup()
  await service.start()
  const task = await rpc.saveTodo({ text: 'Saved far-future task', bucket: 'radar', planTarget: '2027-04-01' })
  await rpc.saveFocus({ text: 'Keep synced focus' })
  await service.stop()
  const focus = '# North Star\n\nDo not import me\n'
  const radar = '# Radar\n\n- [ ] Legacy-only task\n'
  await write('FOCUS.md', focus)
  await write('tasks/radar.md', radar)
  const name = '.toolbox-vault-index.json'
  const index = JSON.parse(await read(name))
  index.files['FOCUS.md'] = index.files['tasks/active.md']
  index.files['tasks/radar.md'] = index.files['tasks/active.md']
  await write(name, JSON.stringify(index))
  const next = new TodoService(ctx, undefined, () => now, 'UTC', vault)
  await next.start()
  try {
    expect(next.snapshot().vault.warning).toBeNull()
    expect(next.snapshot().docs.todos.stageFocus.text).toBe('Keep synced focus')
    expect(next.snapshot().docs.todos.todos.map(row => row.id)).toEqual([task.id])
    expect(await read('tasks/active.md')).toContain(task.text)
    expect(await read('FOCUS.md')).toBe(focus)
    expect(await read('tasks/radar.md')).toBe(radar)
    expect(Object.keys(JSON.parse(await read(name)).files)).not.toContain('FOCUS.md')
  } finally { await next.stop() }
})

it('watches CRLF agent edits, normalizes anonymous IDs, commits Storage, and runs the debounced four-file GitHub bridge', async () => {
  const writes = new Map<string, unknown>()
  const fake = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input)), name = url.pathname.split('/').at(-1)!
    if (url.pathname.endsWith('/repos/test/private')) return Response.json({ private: true })
    if (init?.method === 'PUT') {
      writes.set(name, JSON.parse(Buffer.from(JSON.parse(String(init.body)).content, 'base64').toString('utf8')))
      return Response.json({ content: { sha: 'written' } })
    }
    if (!writes.has(name)) return new Response(null, { status: 404 })
    return Response.json({ type: 'file', sha: 'written', encoding: 'base64', content: Buffer.from(JSON.stringify(writes.get(name))).toString('base64') })
  })
  const { data, service, rpc, read, write } = await setup(() => now, fake)
  await service.start()
  try {
    await rpc.configure({ githubSyncEnabled: true, githubSyncRepo: 'test/private', pat: 'github_pat_test' })
    const task = await rpc.saveTodo({ text: 'Finish me' })
    const memo = await rpc.saveMemo({ content: 'Remove this' })
    await rpc.sync()
    await rpc.syncVault()
    const active = (await read('tasks/active.md')).replace('- [ ] Finish me', '- [x] Finish me')
    await write('tasks/active.md', (active + '- [ ] Added by Agent ⭐+20分\n  Extra detail\n- [ ] Beyond the horizon 📅2027-04-01\n').replaceAll('\n', '\r\n'))
    await write('INBOX.md', '# Inbox\n\n- New capture\n  second line\n')
    await write('notes/new-idea.md', '---\ntitle: New Idea\npinned: true\n---\nMarkdown\n\nBody\n')
    await write('journal/2026-12-09.md', '---\ntitle: New Journal\nenergyLevel: 9\ntomorrowOneThing: Take a walk\n---\nMorning\n\nEvening')
    await vi.waitFor(() => {
      const { docs, vault } = service.snapshot()
      expect(vault.warning).toBeNull()
      expect(docs.todos.todos.find(row => row.id === task.id)?.done).toBe(true)
      expect(docs.todos.todos.find(row => row.text.startsWith('Added by Agent'))).toMatchObject({ text: 'Added by Agent\nExtra detail',
        rewardPoints: 20 })
      expect(docs.todos.todos.find(row => row.text === 'Beyond the horizon')).toMatchObject({ bucket: null, planTarget: '2027-04-01' })
      expect(docs.todos.memos.find(row => row.id === memo.id)?.deletedAt).not.toBeNull()
      expect(docs.todos.memos.filter(live)).toMatchObject([{ content: 'New capture\nsecond line' }])
      expect(docs.thoughts.thoughts[0]).toMatchObject({ title: 'New Idea', pinned: true, content: 'Markdown\n\nBody\n' })
      expect(docs.journals.entries[0]).toMatchObject({ dateKey: '2026-12-09', energyLevel: 5, tomorrowOneThing: 'Take a walk', content: 'Morning\n\nEvening' })
    }, { timeout: 4_000 })
    const added = service.snapshot().docs.todos.todos.find(row => row.text.startsWith('Added by Agent'))!
    await vi.waitFor(async () => expect(await read('tasks/active.md')).toContain('<!-- id:' + added.id + ' -->'), { timeout: 4_000 })
    expect(JSON.parse(await readFile(join(data, 'todos.json'), 'utf8')).todos).toContainEqual(added)
    await vi.waitFor(() => {
      expect([...writes.keys()].sort()).toEqual(['journals.json', 'rewards.json', 'sync-data.json', 'thoughts.json'])
      expect(writes.get('sync-data.json')).toMatchObject({ version: 6, todos: expect.arrayContaining([expect.objectContaining({ rewardPoints: 20 })]) })
      expect(writes.get('thoughts.json')).toMatchObject({ version: 1, thoughts: [{ title: 'New Idea' }] })
      expect(writes.get('journals.json')).toMatchObject({ version: 1, entries: [{ energyLevel: 5 }] })
    }, { timeout: 6_000 })
  } finally { await service.stop() }
}, 12_000)

it('isolates malformed files, preserves tracked records, and accepts a repaired file and single-note removal', async () => {
  const { vault, service, rpc, read, write } = await setup()
  await service.start()
  try {
    const keep = await rpc.saveTodo({ text: 'Preserve task' })
    const doomed = await rpc.saveTodo({ text: 'Delete only this task' })
    const thought = await rpc.saveThought({ title: 'Keep note', content: 'Real data' })
    await rpc.syncVault()
    const path = 'notes/' + (await readdir(join(vault, 'notes')))[0]!
    const note = await read(path)
    const tasks = await read('tasks/active.md')
    const index = await read('.toolbox-vault-index.json')
    await write(path, '---\ntitle: [broken YAML\n---\nBad')
    await write('tasks/active.md', '# Active Tasks\n\n- INVALID')
    await write('INBOX.md', '# Inbox\n\n- independent valid edit\n')
    const scanned = await rpc.syncVault()
    expect(scanned.vault.warning).toContain(path)
    expect(scanned.vault.warning).toContain('tasks/active.md')
    expect(scanned.docs.thoughts.thoughts[0]).toEqual(thought)
    expect(scanned.docs.todos.todos).toContainEqual(keep)
    expect(scanned.docs.todos.todos).toContainEqual(doomed)
    expect(scanned.docs.todos.memos[0]?.content).toBe('independent valid edit')
    expect(await read(path)).toContain('[broken YAML')
    expect(JSON.parse(await read('.toolbox-vault-index.json')).files[path]).toEqual(JSON.parse(index).files[path])
    await write(path, note)
    const removed = tasks.split('\n').filter((line, i, lines) => !line.includes('id:' + doomed.id) && !lines[i - 1]?.includes('id:' + doomed.id)).join('\n')
    await write('tasks/active.md', removed)
    await vi.waitFor(async () => {
      const snapshot = await rpc.syncVault()
      expect(snapshot.docs.todos.todos.find(row => row.id === doomed.id)?.deletedAt).toBeGreaterThan(now)
      expect(snapshot.vault.warning).toBeNull()
    }, { timeout: 4_000 })
    expect(service.snapshot().docs.todos.todos.find(row => row.id === keep.id)).toEqual(keep)
    await rename(join(vault, 'tasks/active.md'), join(vault, 'tasks/active.tmp'))
    await rpc.syncVault()
    expect(service.snapshot().docs.todos.todos.find(row => row.id === keep.id)).toEqual(keep)
    await rename(join(vault, 'tasks/active.tmp'), join(vault, 'tasks/active.md'))
    await rm(join(vault, path))
    await vi.waitFor(() => expect(service.snapshot().docs.thoughts.thoughts[0]?.deletedAt).toBeGreaterThan(now), { timeout: 4_000 })
  } finally { await service.stop() }
})

it('ingests offline edits by field, keeps newer JSON changes, preserves identity on rename and rebinds the vault', async () => {
  const { data, root, vault, ctx, service, rpc, read, write } = await setup()
  await service.start()
  const task = await rpc.saveTodo({ text: 'Original title', priority: 'p1' })
  const thought = await rpc.saveThought({ title: 'Original name', content: 'Keep same ID' })
  await rpc.syncVault()
  const tasks = await read('tasks/active.md')
  const noteName = (await readdir(join(vault, 'notes')))[0]!
  const note = await read('notes/' + noteName)
  await service.stop()
  const disk = new Storage(data), existing = await disk.load()
  existing.todos.todos[0]!.priority = 'p0'
  existing.todos.todos[0]!.updatedAt = now + 50
  await disk.commit({ todos: existing.todos })
  await write('tasks/active.md', tasks.replace('Original title', 'Edited while closed'))
  await rename(join(vault, 'notes', noteName), join(vault, 'notes/agent-rename.md'))
  await write('notes/agent-rename.md', note.replace('Original name', 'New name'))
  const restored = new TodoService(ctx, undefined, () => now, 'UTC', vault)
  await restored.start()
  try {
    expect(restored.snapshot().docs.todos.todos[0]).toMatchObject({ id: task.id, text: 'Edited while closed', priority: 'p0', updatedAt: now + 51 })
    expect(restored.snapshot().docs.thoughts.thoughts).toMatchObject([{ id: thought.id, title: 'New name' }])
    const relocated = join(root, 'new-vault')
    await mkdir(relocated)
    await restored.rpc.configure({ vaultPath: relocated })
    await restored.rpc.openVault()
    expect(ctx.openPath).toHaveBeenCalledWith(relocated)
    expect(restored.rpc.getAgentPrompt({ kind: 'daily_review' })).toContain(join(relocated, 'tasks/active.md'))
    expect(await readFile(join(relocated, 'AGENT_GUIDE.md'), 'utf8')).toContain('reflections/YYYY-MM-DD.md')
    await restored.rpc.configure({ vaultEnabled: false })
    expect(restored.snapshot().vault.enabled).toBe(false)
    await expect(restored.rpc.openVault()).rejects.toThrow('未启用')
  } finally { await restored.stop() }
})

it('keeps stable IDs through a filename-only rename and allows a second anonymous capture with the same text', async () => {
  const { vault, service, rpc, read, write } = await setup()
  await service.start()
  try {
    const thought = await rpc.saveThought({ title: 'Same name', content: 'Same body' })
    await rpc.syncVault()
    const name = (await readdir(join(vault, 'notes')))[0]!
    await rename(join(vault, 'notes', name), join(vault, 'notes/renamed-by-agent.md'))
    await rpc.syncVault()
    await rpc.syncVault()
    expect(service.snapshot().docs.thoughts.thoughts).toEqual([thought])
    expect(await readdir(join(vault, 'notes'))).toEqual([name])
    await write('INBOX.md', '# Inbox\n\n- Repeatable capture\n')
    await rpc.syncVault()
    const first = service.snapshot().docs.todos.memos[0]!
    await write('INBOX.md', (await read('INBOX.md')) + '- Repeatable capture\n')
    await rpc.syncVault()
    const memos = service.snapshot().docs.todos.memos
    expect(memos).toHaveLength(2)
    expect(memos).toContainEqual(first)
    expect(new Set(memos.map(row => row.id)).size).toBe(2)
    await rm(join(vault, 'notes'), { recursive: true })
    await rpc.syncVault()
    expect(service.snapshot().docs.thoughts.thoughts).toEqual([thought])
    expect(await readdir(join(vault, 'notes'))).toEqual([name])
  } finally { await service.stop() }
})

it('preserves populated lists and their index across partial external saves, then imports the completed edits', async () => {
  const { vault, data, service, rpc, read, write } = await setup()
  await service.start()
  try {
    for (const name of ['First', 'Second', 'Third']) {
      await rpc.saveTodo({ text: name })
      await rpc.saveHabit({ name })
      await rpc.saveReflectionTopic({ name })
    }
    const plan = await rpc.savePlan({ title: 'Root' })
    await rpc.savePlan({ title: 'Child', parentId: plan.id })
    await rpc.syncVault()
    const planFile = 'plans/' + (await readdir(join(vault, 'plans')))[0]!
    const files = ['tasks/active.md', 'habits.md', 'reflections/topics.md', planFile]
    const [tasks, habits, topics, plans] = await Promise.all(files.map(read)) as [string, string, string, string]
    const before = service.snapshot().docs, index = await read('.toolbox-vault-index.json')
    const disk = () => Promise.all(['todos.json', 'journals.json'].map(name => readFile(join(data, name), 'utf8')))
    const saved = await disk()
    // One complete task, zero bytes, a valid list heading, and a complete root plan without its children or footer.
    const partial = [tasks.split('\n- [ ]').slice(0, 2).join('\n- [ ]'), '', '# Reflection topics\n', plans.split('<!-- toolbox:plan -->')[0]!]
    vi.useFakeTimers({ toFake: ['Date'] })
    for (const [i, name] of files.entries()) {
      await write(name, partial[i]!)
      await utimes(join(vault, name), 1, 1)
    }
    for (const elapsed of [0, 10_000]) {
      vi.setSystemTime(now + elapsed)
      const snapshot = await rpc.syncVault()
      for (const file of files) expect(snapshot.vault.warning).toContain(file)
      expect(snapshot.docs).toEqual(before)
      expect(await disk()).toEqual(saved)
      expect(await read('.toolbox-vault-index.json')).toBe(index)
      expect(await Promise.all(files.map(read))).toEqual(partial)
    }
    await Promise.all([write(files[0]!, tasks.replace('First', 'Edited')), write(files[1]!, habits),
      write(files[2]!, topics), write(planFile, plans)])
    const repaired = await rpc.syncVault()
    expect(repaired.vault.warning).toBeNull()
    expect(repaired.docs.todos.todos.filter(live)).toHaveLength(3)
    expect(repaired.docs.todos.todos.some(task => task.text === 'Edited')).toBe(true)
  } finally { vi.useRealTimers(); await service.stop() }
})

it('defers header-only lists and revives restored IDs after stable single-item deletions', async () => {
  const { vault, service, rpc, read, write } = await setup()
  await service.start()
  try {
    const memo = await rpc.saveMemo({ content: 'Keep capture' })
    const task = await rpc.saveTodo({ text: 'Keep active task' })
    await rpc.saveThought({ title: 'Restored note', content: 'The same note' })
    await rpc.syncVault()
    const files = ['INBOX.md', 'tasks/active.md']
    const headers = ['# Inbox', '# Active Tasks']
    const original = await Promise.all(files.map(read))
    const setHeaders = async () => { for (const [i, file] of files.entries()) await write(file, headers[i]!) }
    const state = () => service.snapshot().docs
    await setHeaders()
    await rpc.syncVault()
    expect(state().todos.memos.filter(live).map(row => row.id)).toEqual([memo.id])
    expect(state().todos.todos.filter(live).map(row => row.id)).toEqual([task.id])
    for (const [i, file] of files.entries()) expect(await read(file)).toBe(headers[i])
    for (const [i, file] of files.entries()) await write(file, original[i]!)
    await rpc.syncVault()
    expect(state().todos.todos.filter(live)).toHaveLength(1)

    await setHeaders()
    const old = new Date(Date.now() - 5_000)
    for (const file of files) await utimes(join(vault, file), old, old)
    await rpc.syncVault()
    expect(state().todos.memos.filter(live)).toEqual([memo])
    expect(state().todos.todos.filter(live)).toEqual([task])
    await vi.waitFor(() => expect([...state().todos.memos, ...state().todos.todos].every(row => row.deletedAt !== null)).toBe(true), { timeout: 4_000 })
    await rpc.syncVault()
    const deleted = [...state().todos.memos, ...state().todos.todos]
    for (const [i, file] of files.entries()) await write(file, original[i]!)
    await rpc.syncVault()
    const revived = [...state().todos.memos, ...state().todos.todos]
    expect(revived.map(row => row.id)).toEqual(deleted.map(row => row.id))
    for (const row of revived) {
      expect(row.deletedAt).toBeNull()
      expect(row.updatedAt).toBeGreaterThan(deleted.find(previous => previous.id === row.id)!.updatedAt)
    }
    const note = state().thoughts.thoughts[0]!
    const filename = join(vault, 'notes', (await readdir(join(vault, 'notes')))[0]!)
    await rename(filename, filename + '.editor-temp')
    await rpc.syncVault()
    await rpc.syncVault()
    const tombstone = state().thoughts.thoughts[0]!
    expect(tombstone.deletedAt).not.toBeNull()
    await rename(filename + '.editor-temp', filename)
    await rpc.syncVault()
    expect(state().thoughts.thoughts[0]).toMatchObject({ id: note.id, content: note.content, deletedAt: null })
    expect(state().thoughts.thoughts[0]!.updatedAt).toBeGreaterThan(tombstone.updatedAt)
  } finally { await service.stop() }
})

it('preserves an atomic editor replacement during Desktop publication of a different task', async () => {
  const { vault, service, rpc, read } = await setup()
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs')
  await service.start()
  try {
    const task = await rpc.saveTodo({ text: 'Change points' })
    const sibling = await rpc.saveTodo({ text: 'Old sibling title' })
    await rpc.syncVault()
    const source = await read('tasks/active.md')
    const path = join(vault, 'tasks/active.md'), replacement = path + '.editor-temp'
    await writeFile(replacement, source.replace('Old sibling title', 'Edited during rename'))
    await rpc.quickPatchTodo({ id: task.id, patch: { rewardPoints: -7 } })
    let replaced = false
    fsRace.beforeClaim = file => {
      if (file !== path || replaced) return
      fs.renameSync(replacement, path)
      replaced = true
    }
    await rpc.syncVault()
    expect(replaced).toBe(true)
    expect(await read('tasks/active.md')).toContain('Edited during rename')
    await rpc.syncVault()
    expect(await read('tasks/active.md')).toContain('⭐-7分')
    expect(service.snapshot().docs.todos.todos.find(row => row.id === sibling.id)?.text).toBe('Edited during rename')
  } finally { fsRace.beforeClaim = undefined; await service.stop() }
})

it('keeps a sibling task’s snooze, reminder timestamps and update clock while importing a different task edit', async () => {
  let tick = now
  const { service, rpc, read, write } = await setup(() => tick)
  await service.start()
  try {
    const task = await rpc.saveTodo({ text: 'Snoozed task', reminder: { date: today, time: '12:01' } })
    const sibling = await rpc.saveTodo({ text: 'Other task' })
    tick += 60_000
    await service.reminderTick()
    await rpc.syncVault()
    const active = await read('tasks/active.md')
    const snoozed = await rpc.snoozeTodo({ id: task.id, mode: '15m' })
    expect(snoozed.reminder?.nextAt).toBe(tick + 15 * 60_000)
    await write('tasks/active.md', active.replace('Other task', 'Changed task'))
    await rpc.syncVault()
    const tasks = service.snapshot().docs.todos.todos
    expect(tasks.find(row => row.id === sibling.id)?.text).toBe('Changed task')
    expect(tasks.find(row => row.id === task.id)).toEqual(snoozed)
  } finally { await service.stop() }
})

it('rebuilds a tampered audit mirror without importing revocations or deleting valid re-earned credit', async () => {
  const { data, service, rpc, read, write } = await setup()
  const rewards = decodeDocument('rewards', { ledger: [
    { id: 'old', kind: 'earn', pointsDelta: 10, title: 'Revoked old entry', detail: 'Original detail', dayKey: today,
      createdAt: now - 40, revokedAt: now - 30, sourceKey: 'manual:shared' },
    { id: 'new', kind: 'earn', pointsDelta: 10, title: 'Valid earned credit', dayKey: today, createdAt: now - 20, sourceKey: 'manual:shared' },
  ] })
  const storage = new Storage(data)
  await storage.load()
  await storage.commit({ rewards })
  await service.start()
  try {
    const original = service.snapshot().docs.rewards.ledger
    const file = 'rewards/ledger-2026-12.md', mirror = await read(file)
    expect(mirror).toContain('Valid earned credit')
    expect(mirror).not.toMatch(/Revoked old entry|Original detail/)
    await write(file, mirror.replace('Valid earned credit', 'Altered audit line'))
    await rpc.syncVault()
    expect(service.snapshot().docs.rewards.ledger).toEqual(original)
    expect(service.snapshot().docs.rewards.ledger.find(row => row.id === 'new')?.revokedAt).toBeNull()
    expect(await read(file)).toBe(mirror)
    expect(await read('AGENT_GUIDE.md')).toContain('export-only audit mirrors')
  } finally { await service.stop() }
})

it('removes the monthly mirror after the last revocation, keeping the tombstone in rewards.json', async () => {
  const { data, service, rpc, read } = await setup()
  await service.start()
  try {
    const rule = await rpc.saveRule({ name: 'One credit', points: 10, triggerKind: 'manual_action' })
    await rpc.earn({ id: rule.id })
    const entry = service.snapshot().docs.rewards.ledger.find(row => row.ruleId === rule.id)!
    const file = 'rewards/ledger-2026-12.md'
    await rpc.syncVault()
    expect(await read(file)).toContain(rule.name)
    await rpc.revoke({ id: entry.id })
    await rpc.syncVault()
    await expect(read(file)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(JSON.parse(await read('.toolbox-vault-index.json')).files).not.toHaveProperty([file])
    const { ledger } = JSON.parse(await readFile(join(data, 'rewards.json'), 'utf8')) as Documents['rewards']
    expect(ledger).toMatchObject([{ id: entry.id, revokedAt: expect.any(Number) }])
  } finally { await service.stop() }
})

it('keeps legacy task metadata through Markdown and flushes local writes on shutdown', async () => {
  const { root, data, vault, service, rpc, read } = await setup()
  const storage = new Storage(data)
  const { todos } = await storage.load()
  await storage.commit({ todos: decodeDocument('todos', { ...todos,
    todos: [{ id: 'legacy', text: 'Legacy task', nextStep: 'Open\r\nDraft\rWrite' }],
    stageFocus: { text: 'Focus', guardrails: ['First\r\nSecond', 'Third\rFourth'], updatedAt: now },
  }) })
  await service.start()
  await rpc.saveMemo({ content: 'Commit this before shutdown' })
  await service.stop()
  const active = await read('tasks/active.md')
  expect(active).not.toContain('> 第一步：')
  expect(active).toContain('"nextStep":')
  await expect(read('FOCUS.md')).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await read('INBOX.md')).toContain('Commit this before shutdown')
  const adopted = new TodoService(context(join(root, 'restored-crlf')), undefined, () => now, 'UTC', vault)
  await adopted.start()
  try {
    expect(adopted.snapshot().docs.todos.todos[0]?.nextStep).toBe('Open\nDraft\nWrite')
    expect(adopted.snapshot().docs.todos.stageFocus.guardrails).toEqual([])
  } finally { await adopted.stop() }
})

it('captures inline hints, preserves plain text, and atomically triages each memo target', async () => {
  expect(parseQuickCapture('Read attentively !P0 @deep 明天 16:30', today)).toEqual({ text: 'Read attentively', priority: 'p0', energy: 'deep', date: '2026-12-06', time: '16:30' })
  expect(parseQuickCapture('2026-12-08 Review #顺手 !p3', today)).toEqual({ text: 'Review', priority: 'p3', energy: 'quick', date: '2026-12-08' })
  expect(parseQuickCapture('Plain text\r\n  line 2', today)).toEqual({ text: 'Plain text\n  line 2' })
  expect(parseQuickCapture('24:00 2026-02-30 !p4', today)).toEqual({ text: '24:00 2026-02-30 !p4' })
  const { service, rpc } = await setup()
  await service.start()
  try {
    const capture = await rpc.saveMemo({ content: 'Submit 明天 16:30 !p0 @deep' })
    await expect(rpc.triageMemo({ id: capture.id, target: 'todo', payload: { priority: 'nope' } })).rejects.toThrow()
    expect(service.snapshot().docs.todos.memos[0]?.archived).toBe(false)
    await expect(rpc.triageMemo({ id: capture.id, target: 'todo' })).resolves.toMatchObject({ text: 'Submit', priority: 'p0', energy: 'deep', planTarget: '2026-12-06',
      reminder: { date: '2026-12-06', time: '16:30' } })
    expect(service.snapshot().docs.todos.memos[0]).toMatchObject({ archived: true, archivedAt: now + 1 })
    await expect(rpc.triageMemo({ id: capture.id, target: 'todo' })).rejects.toThrow('已归档')
    for (const target of ['radar', 'plan', 'thought'] as const) {
      const row = await rpc.saveMemo({ content: 'Test ' + target })
      const payload = target === 'radar' ? { date: '2027-01-01' } : target === 'plan' ? { stage: 'later' } : { pinned: true }
      const result = await rpc.triageMemo({ id: row.id, target, payload })
      expect(result).toMatchObject(target === 'radar' ? { bucket: 'radar', planTarget: '2027-01-01' } : payload)
      expect(service.snapshot().docs.todos.memos.find(value => value.id === row.id)?.archived).toBe(true)
    }
    await rpc.archiveMemo({ id: capture.id, archived: false })
    await rpc.deleteMemo({ id: capture.id })
    expect(service.snapshot().docs.todos.memos.find(value => value.id === capture.id)?.deletedAt).toBeGreaterThan(now)
  } finally { await service.stop() }
})

it('keeps reminder alerts and snooze working without a task-linked focus timer', async () => {
  let tick = now
  const { service, rpc, ctx } = await setup(() => tick)
  await service.start()
  try {
    const task = await rpc.saveTodo({ text: 'Reminder', reminder: { date: today, time: '12:01' }, strongAlert: true })
    const habit = await rpc.saveHabit({ name: 'Stretch', reminderTime: '12:01' })
    tick += 60_000
    await service.reminderTick()
    const state = () => service.snapshot()
    expect(state().dueAlerts.todos).toMatchObject([{ id: task.id, firedAt: tick }])
    expect(state().dueAlerts.habits).toMatchObject([{ id: habit.id, firedAt: tick }])
    expect(ctx.notify).toHaveBeenCalledTimes(2)
    await service.reminderTick()
    expect(state().dueAlerts.todos).toHaveLength(1)
    await rpc.snoozeTodo({ id: task.id, mode: '15m' })
    expect(state().dueAlerts.todos).toHaveLength(0)
    expect(state().docs.todos.todos.find(row => row.id === task.id)?.reminder).toMatchObject({ time: '12:16', nextAt: tick + 15 * 60_000 })
    rpc.dismissAlert({ id: habit.id, kind: 'habit' })
    expect(state().dueAlerts.habits).toHaveLength(0)
  } finally { await service.stop() }
})

it('round-trips two reflection topics and dated Markdown, edits signed item points, and revokes erased reflections', async () => {
  const { service, rpc, read, write, vault, root } = await setup()
  await service.start()
  const first = await rpc.saveReflectionTopic({ name: 'KC / 饮食', prompt: '一道菜\n一份观察', points: 12, order: 1 })
  const second = await rpc.saveReflectionTopic({ name: '活动', points: -3, order: 2 })
  const firstEntry = await rpc.saveReflectionEntry({ topicId: first.id, dateKey: today, content: 'Lunch\n\n## Markdown subheading\n\n<!-- toolbox:reflection -->\n' })
  const secondEntry = await rpc.markReflectionDone({ topicId: second.id, dateKey: today })
  const task = await rpc.saveTodo({ text: 'Signed item', rewardPoints: -5 })
  const plan = await rpc.savePlan({ title: 'Signed plan', rewardPoints: 20 })
  const habit = await rpc.saveHabit({ name: 'Signed habit', rewardPoints: 8 })
  const file = 'reflections/' + today + '.md'
  try {
    await rpc.syncVault()
    expect(service.snapshot().vault.warning).toBeNull()
    const date = await read(file), topics = await read('reflections/topics.md')
    expect(date).toContain('## KC / 饮食\n<!-- data:')
    expect(date).toContain('## 活动\n<!-- data:')
    expect(date).toContain('## Markdown subheading')
    expect(topics).toContain('name: "KC / 饮食"')
    expect(topics).toContain('points: 12')
    expect(await read('tasks/active.md')).toContain('⭐-5分')
    const plans = await readdir(join(vault, 'plans'))
    expect(await read('plans/' + plans[0])).toContain('rewardPoints: 20')
    expect(await read('habits.md')).toContain('rewardPoints: 8')
    await write('tasks/active.md', (await read('tasks/active.md')).replace('⭐-5分', '⭐+10分'))
    await write('habits.md', (await read('habits.md')).replace('rewardPoints: 8', 'rewardPoints: -2'))
    await write(file, date.replace('Lunch', 'Edited lunch').replace(secondEntry.content, ''))
    await rpc.syncVault()
    const { docs } = service.snapshot()
    expect(docs.journals.entries.find(row => row.id === firstEntry.id)?.content).toBe(firstEntry.content.replace('Lunch', 'Edited lunch'))
    expect(docs.journals.entries.find(row => row.id === secondEntry.id)?.content).toBe('')
    expect(docs.rewards.ledger.filter(row => row.revokedAt === null)).toMatchObject([{ pointsDelta: 12 }])
    expect(docs.todos.todos.find(row => row.id === task.id)?.rewardPoints).toBe(10)
    expect(docs.todos.habits.find(row => row.id === habit.id)?.rewardPoints).toBe(-2)
  } finally { await service.stop() }
  const adopted = new TodoService(context(join(root, 'reflection-import')), undefined, () => now, 'UTC', vault)
  await adopted.start()
  try {
    const { docs } = adopted.snapshot()
    expect(adopted.snapshot().vault.warning).toBeNull()
    expect(docs.journals.reflectionTopics).toMatchObject([first, second])
    expect(docs.journals.entries.find(row => row.id === firstEntry.id)?.content).toBe(firstEntry.content.replace('Lunch', 'Edited lunch'))
    expect(docs.journals.entries.find(row => row.id === secondEntry.id)?.content).toBe('')
    expect(docs.todos.plans.find(row => row.id === plan.id)?.rewardPoints).toBe(20)
  } finally { await adopted.stop() }
})

it('resolves only an isolated default under test, honors an isolated override, and leaves the live vault alone', async () => {
  const { data, root } = await setup()
  const livePath = join(homedir(), 'Desktop', 'Self', 'toolbox-vault')
  const stamp = () => lstat(livePath).then(stat => stat.mtimeMs, (error: NodeJS.ErrnoException) => error.code)
  const before = process.platform === 'win32' ? await stamp() : undefined
  vi.stubEnv('TOOLBOX_VAULT_DIR', '')
  try {
    expect(vaultPath(settingsDecoder({}), data)).toBe(join(data, 'vault'))
    const isolated = join(root, 'override')
    vi.stubEnv('TOOLBOX_VAULT_DIR', isolated)
    expect(vaultPath(settingsDecoder({ vaultPath: join(root, 'different') }), data)).toBe(isolated)
    if (process.platform === 'win32') {
      vi.stubEnv('TOOLBOX_VAULT_DIR', livePath)
      expect(vaultPath(settingsDecoder({}), data)).toBe(join(data, 'vault'))
      const liveParent = join(homedir(), 'Desktop', 'Self')
      const exists = await lstat(liveParent).then(() => true, () => false)
      if (exists) {
        const alias = join(root, 'real-vault-junction')
        await symlink(liveParent, alias, 'junction')
        vi.stubEnv('TOOLBOX_VAULT_DIR', join(alias, 'toolbox-vault'))
        expect(vaultPath(settingsDecoder({}), data)).toBe(join(data, 'vault'))
      }
      expect(await stamp()).toBe(before)
    }
  } finally { vi.unstubAllEnvs() }
})

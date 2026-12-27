import { expect, it } from 'vitest'
import { isDailyReflectionCompleted } from '../plugins/todo/src/contracts/dailyCheckins'
import { ideaTask } from '../plugins/todo/src/domain/thoughtHistory'
import { project, reconcile, todoScope } from '../plugins/todo/src/main/cloud'
import { consumeDotInbox, editReading } from '../plugins/todo/src/main/dotInbox'
import { merge } from '../plugins/todo/src/main/merge'
import { plan, readingVersion, thought } from '../plugins/todo/src/model'
import type { TodoService } from '../plugins/todo/src/main/service'
import { documents, todo } from '../plugins/todo/src/model'

const now = Date.parse('2026-12-26T16:05:00Z')
const add = { action: 'todo_add', requestId: 'task_001', text: '交报告' }
const input = (...rows: unknown[]) => rows.map(row => JSON.stringify(row)).join('\r\n')
function empty() {
  return {
    todos: documents.todos({}), thoughts: documents.thoughts({}), rewards: documents.rewards({}),
    journals: documents.journals({}), focus: documents.focus({}),
  }
}
const permission = () => ({ dotDriveEnabled: true, workOnly: false, lifeOnly: false, clock: () => now })

it('keeps the source and every revision without editing or reclassifying linked tasks', () => {
  const docs = empty()
  docs.todos.todos.push(todo({ id: 't', text: '取书', createdAt: 100, pinned: true, planId: 'other' }))
  const original = structuredClone(docs.todos.todos)
  const create = { action: 'plan_create', requestId: 'create01', title: '阅读', summary: '先借一本', links: ['t'] }
  const update = { action: 'plan_update', requestId: 'update01', id: 'dot-plan:create01', expected: now, summary: '读完再还', next: '写读后感' }
  const send = (...rows: unknown[]) => consumeDotInbox('todo', docs, input(...rows), new Set(), now)
  expect(send(create, update).map(r => r.status)).toEqual(['applied', 'applied'])
  const row = docs.todos.plans[0]!
  expect(row).toMatchObject({ title: '阅读', note: '', updatedAt: now, planGroup: 'personal',
    readings: [{ id: 'update01', at: now+1, links: ['t'] }, { id: 'create01', at: now }] })
  const expected = readingVersion(row)
  expect(send(create, { ...update, requestId: 'outdated' },
    { ...update, expected, requestId: 'twolinks', links: ['t', 't'] },
    { ...update, expected, requestId: 'unlinked', links: ['missing'] },
    { ...update, expected, requestId: 'badpatch', title: '不能覆盖原文' },
    { ...update, expected, requestId: 'toomuch1', detail: '文'.repeat(12001) }).map(r => r.code))
    .toEqual(['conflict', 'conflict', 'invalid', 'conflict', 'invalid', 'invalid'])
  expect(row.readings).toHaveLength(2)
  const restore = { action: 'reading_restore', requestId: 'restore1', kind: 'plan', id: row.id, revision: 'create01', expected }
  expect(send(restore)[0]?.status).toBe('applied')
  expect(row.readings?.[0]).toMatchObject({ summary: '先借一本', restoreOf: 'create01', at: now+2 })
  expect(() => editReading(docs, now, restore, 'local-stale', true)).toThrow(/已变更/)
  editReading(docs, now, { ...restore, expected: now+2, revision: '@original' }, 'local-original', true)
  expect(row.readings?.[0]).toMatchObject({ summary: '', restoreOf: '@original', links: ['t'] })
  expect(docs.todos.todos).toEqual(original)
})

it('unions concurrent summaries independently of source text and tombstones', () => {
  const docs = empty()
  const topic = thought({ id: 'topic', title: '旧题目', content: '原文', createdAt: 1,
    ideas: [{ id: 'a', content: '旧想法', createdAt: 2, deletedAt: 5 }] })
  expect(readingVersion(topic)).toBe(5)
  docs.thoughts.thoughts.push(topic)
  const other = structuredClone(docs)
  const update = { action: 'thought_update', requestId: 'update01', id: 'topic', summary: '结论', expected: 5 }
  for (const [state, at] of [[docs, 9], [other, 12]] as const)
    expect(consumeDotInbox('todo', state, input(update), new Set(), at)[0]?.status).toBe('applied')
  editReading(docs, 15, { ...update, expected: 9, kind: 'thought', summary: '校正' }, 'local-01', false)
  other.thoughts.thoughts[0]!.content = '修订原文'
  other.thoughts.thoughts[0]!.updatedAt = 18
  const merged = merge('thoughts', other.thoughts, docs.thoughts, 20)
  expect(merged).toEqual(merge('thoughts', docs.thoughts, other.thoughts, 20))
  expect(merged.thoughts[0]).toMatchObject({ content: '修订原文', ideas: [{ deletedAt: 5 }],
    readings: [{ id: 'local-01', at: 15 }, { id: 'update01', at: 9 }] })
  expect(readingVersion(merged.thoughts[0]!)).toBe(18)
  expect(plan({ id: 'old', title: '旧规划', readings: [] })).not.toHaveProperty('readings')
})

it('only exports plans with explicit opt-in and includes the version of hidden deleted notes', () => {
  const service = permission()
  const adapter = todoScope('todo', service as TodoService)
  const docs = empty()
  docs.todos.plans.push(plan({ id: 'a', title: '隐私规划', createdAt: 3 }))
  docs.thoughts.thoughts.push(thought({ id: 't', title: '保留', ideas: [{ id: 'i', content: '已删除', deletedAt: 100 }] }))
  const text = () => adapter.details!(project('todo', docs)).map(d => d.content).join('')
  expect(text()).toContain('"readingVersion":100')
  expect(text()).not.toContain('已删除')
  expect(text()).toContain('隐私规划')
  service.dotDriveEnabled = false
  expect(text()).not.toContain('隐私规划')
  service.dotDriveEnabled = service.workOnly = true
  expect(text()).not.toMatch(/保留|隐私规划/)
})

it('pauses both scopes without consuming requests when disabled or in a filtered view', () => {
  for (const scope of ['todo', 'habits'] as const) {
    const service = permission()
    const adapter = todoScope(scope, service as TodoService)
    const data = project(scope, empty())
    const source = input(add, { action: 'reflection_add', requestId: 'memo_001', content: '反思' })
    for (const blocked of [{ dotDriveEnabled: false }, { workOnly: true }, { lifeOnly: true }]) {
      Object.assign(service, permission(), blocked)
      expect(adapter.dotEnabled!()).toBe(false)
      expect(adapter.receiveDot!(data, source, new Set())).toEqual({ data, receipts: [] })
    }
    Object.assign(service, permission())
    expect(adapter.dotEnabled!()).toBe(true)
    const accepted = adapter.receiveDot!(data, source, new Set())
    expect(accepted.receipts.map(r => r.requestId)).toEqual([scope === 'todo' ? 'task_001' : 'memo_001'])
    expect(data).toEqual(project(scope, empty()))
    expect(accepted.data).not.toEqual(data)
    expect(adapter.receiveDot!(accepted.data, source, new Set(['task_001', 'memo_001'])))
      .toEqual({ data: accepted.data, receipts: [] })
  }
})

it('skips malformed lines and out-of-scope actions, rejects invalid fields and continues in file order', () => {
  const docs = empty()
  const source = '\uFEFF' + input({ ...add, time: '08:30' }) + '\r\n\r\n{broken\n' + input(
    null, [], { ...add, text: '重复请求' }, { ...add, action: 'todo_delete', requestId: 'ignore01' },
    { ...add, requestId: 'bad:id' }, { ...add, requestId: 'known001' },
    { ...add, requestId: 'invalid1', rewardPoints: 10 }, { ...add, requestId: 'invalid1' },
    { ...add, requestId: 'invalid2', date: '2026-02-29' }, { ...add, requestId: 'invalid3', time: '00:04' },
    { ...add, requestId: 'invalid4', text: 'x'.repeat(1001) }, { ...add, requestId: 'invalid5', time: null },
    { ...add, requestId: 'invalid6', text: '\0' }, { ...add, requestId: 'task_002', text: '  休息  ' },
  )
  const receipts = consumeDotInbox('todo', docs, source, new Set(['known001']), now)
  expect(receipts.map(r => r.code ?? r.id)).toEqual(['dot-task:task_001', ...Array(6).fill('invalid'), 'dot-task:task_002'])
  expect(docs.todos.todos).toMatchObject([
    { text: '交报告', planTarget: '2026-12-27', reminder: { timeZone: 'Asia/Shanghai', nextAt: now + 505 * 60000 } },
    { text: '休息', planTarget: '2026-12-27', reminder: null, hideable: true },
  ])
  expect(JSON.stringify(receipts)).not.toContain('交报告')
})

it('reschedules by revision, keeps the previous time zone on omission and clears a reminder on explicit null', () => {
  const docs = empty()
  const row = todo({ id: 't', text: '行程', updatedAt: now, sortOrder: 3, note: 'local',
    reminder: { date: '2026-12-25', time: '10:00', timeZone: 'Asia/Tokyo', lastFiredAt: now - 1 } })
  docs.todos.todos.push(row)
  const move = { action: 'todo_reschedule', requestId: 'move_001', id: row.id, expected: now, date: '2026-12-28' }
  const receipts = consumeDotInbox('todo', docs, input(move,
    { ...move, requestId: 'move_002', time: '12:00' }, { ...move, requestId: 'move_003', expected: now + 1, time: '25:00' }
  ), new Set(), now)
  expect(receipts.map(r => r.code ?? r.id)).toEqual(['t', 'conflict', 'invalid'])
  expect(row).toMatchObject({ planTarget: '2026-12-28', updatedAt: now + 1, note: 'local', sortOrder: 3,
    reminder: { time: '10:00', timeZone: 'Asia/Tokyo', nextAt: Date.parse('2026-12-28T01:00Z'), lastFiredAt: null } })
  consumeDotInbox('todo', docs, input({ ...move, requestId: 'move_004', expected: now + 1, time: null }), new Set(), now)
  expect(row).toMatchObject({ updatedAt: now + 2, reminder: null })
})

it('coalesces simultaneous completions without issuing points or modifying unrelated rows', () => {
  const docs = empty()
  docs.todos.todos.push(todo({ id: 't', text: '交报告', rewardPoints: 10, createdAt: now - 1 }))
  const source = input({ action: 'todo_done', requestId: 'done_001', id: 't', expected: now - 1 })
  const data = project('todo', docs)
  const service = permission()
  const adapter = todoScope('todo', service as TodoService)
  const first = adapter.receiveDot!(data, source, new Set())
  service.clock = () => now + 100
  const second = adapter.receiveDot!(data, source, new Set())
  const merged = reconcile('todo', first.data, [second.data], now + 100)
  expect(merged).toMatchObject({ todos: { todos: [{ done: true, doneAt: now + 100 }], completions: [
    { id: 'dot-completion:done_001', todoId: 't', revision: now + 100, zone: 'Asia/Shanghai' },
  ] }, rewards: { ledger: [] } })
  expect(adapter.receiveDot!(merged, source, new Set()).receipts[0]?.code).toBe('conflict')
  const changed = structuredClone(docs)
  Object.assign(changed.todos.todos[0]!, { updatedAt: now, text: '已修改' })
  const current = reconcile('todo', data, [project('todo', changed)], now)
  expect(adapter.receiveDot!(current, source, new Set()).receipts[0]?.code).toBe('conflict')
})

it('never resurrects deleted items or cascades into parents, children or recurring tasks', () => {
  const docs = empty()
  docs.todos.todos.push(
    todo({ id: 'dot-task:task_001', text: '删除', deletedAt: now }),
    todo({ id: 'parent', text: '父任务' }), todo({ id: 'child', text: '子任务', parentId: 'parent' }),
    todo({ id: 'repeat', text: '重复', reminder: { date: '2026-12-27', time: '08:00', repeat: { kind: 'daily' } } }))
  const before = structuredClone(docs)
  const source = input(add, ...docs.todos.todos.flatMap(({ id }, index) => [
    { action: 'todo_done', id, expected: 0, requestId: 'done_00' + index },
    { action: 'todo_reschedule', id, expected: 0, requestId: 'move_00' + index, date: '2026-12-28' },
  ]))
  expect(consumeDotInbox('todo', docs, source, new Set(), now).map(r => r.code)).toEqual(Array(9).fill('conflict'))
  expect(docs).toEqual(before)
})

it('links ideas to an active task, rejects a stale link and keeps Dot reflections separate from check-ins', () => {
  const docs = empty()
  const todoId = '既有:a/b?'
  docs.todos.todos.push(todo({ id: todoId, text: '任务' }))
  const id = 'dot-topic:idea_001'
  const source = input(
    { action: 'thought_create', requestId: 'idea_001', title: '整理', content: '结论' },
    { action: 'thought_append', requestId: 'idea_002', id, todoId, content: ' 下一步\r\n回顾 ' },
    { action: 'thought_append', requestId: 'idea_003', id, todoId: 'missing', content: '空链接' },
    { action: 'reflection_add', requestId: 'memo_001', content: '今天很开心' })
  const receipts = consumeDotInbox('todo', docs, source, new Set(), now)
  expect(receipts.map(r => r.code ?? r.id)).toEqual([id, id, 'conflict'])
  expect(ideaTask(id, receipts[1]!.ideaId!)).toEqual({ id: todoId, external: true })
  expect(docs.thoughts.thoughts[0]?.ideas.map(i => i.content)).toEqual(['下一步\n回顾', '结论'])
  expect(consumeDotInbox('habits', docs, source, new Set(), now).map(r => r.id)).toEqual(['dot:memo_001'])
  expect(docs.journals.entries).toMatchObject([{ title: 'Dot 反思', dateKey: '2026-12-27', topicId: null }])
  expect(isDailyReflectionCompleted(docs.journals, '2026-12-27')).toBe(false)
  docs.thoughts.thoughts[0]!.ideas[0]!.deletedAt = now
  docs.journals.entries[0]!.deletedAt = now
  const before = structuredClone(docs)
  for (const scope of ['todo', 'habits'] as const) {
    const retry = consumeDotInbox(scope, docs, source, new Set(), now + 1000)
    expect(retry.every(r => r.code === 'conflict')).toBe(true)
  }
  expect(docs).toEqual(before)
})

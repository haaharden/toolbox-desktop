import type { DotCloudReceipt } from '@toolbox/sdk'
import { dayKey, isClockTime, isDateKey, wallToEpoch } from '../dates'
import { DEFAULT_ZONE, journal, live, plan, readingRevision, readingVersion, reminder, thought, thoughtIdea, todo } from '../model'
import type { Documents, Extensions, Todo } from '../model'
import { monotonicTs, todoEffectiveTs } from './timestamps'

// Drive is an unattended input. Keep this allowlist independent of the local
// bridge, whose interactive commands also permit reading and undoing changes.
const fields = {
  todo_add: ['text', 'date', 'time'],
  todo_done: ['id', 'expected'],
  todo_reschedule: ['id', 'expected', 'date', 'time'],
  thought_create: ['title', 'content', 'todoId'],
  thought_append: ['id', 'content', 'todoId'],
  plan_create: ['title', 'summary', 'detail', 'next', 'links'],
  plan_update: ['id', 'expected', 'summary', 'detail', 'next', 'links'],
  thought_update: ['id', 'expected', 'summary', 'detail', 'next', 'links'],
  reading_restore: ['kind', 'id', 'expected', 'revision'],
  reflection_add: ['title', 'content', 'date'],
}
type Command = Extensions & { action: keyof typeof fields; requestId: string }
type Result = { id: string; ideaId?: string }

class Rejection extends Error {
  constructor(readonly code: 'invalid' | 'conflict') { super(code) }
}
function text(value: unknown, max = 500) {
  if (typeof value !== 'string' || value.length > max || !value.trim() || value.includes('\0')) {
    throw new Rejection('invalid')
  }
  return value.replace(/\r\n?/g, '\n').trim()
}
function date(value: unknown, now: number, required = false) {
  if (!required && value === undefined) return dayKey(now, DEFAULT_ZONE)
  if (typeof value !== 'string' || !isDateKey(value) || value < '1000-01-01') throw new Rejection('invalid')
  return value
}
function schedule(p: Command, now: number, previous?: Todo) {
  const planTarget = date(p.date, now, !!previous)
  const old = previous?.reminder
  const time = p.time === undefined ? old?.time : p.time
  if (time === undefined || (previous && time === null)) return { planTarget, reminder: null }
  if (typeof time !== 'string' || !isClockTime(time)) throw new Rejection('invalid')
  const timeZone = p.time === undefined && old ? old.timeZone : DEFAULT_ZONE
  const nextAt = wallToEpoch(planTarget, time, timeZone)
  if (nextAt === null || nextAt <= now) throw new Rejection('invalid')
  return { planTarget, reminder: reminder({ ...old, date: planTarget, time, timeZone, nextAt, lastFiredAt: null }) }
}
function index(docs: Documents) {
  const ideaKeys = new Set<string>()
  for (const topic of docs.thoughts.thoughts) for (const idea of topic.ideas) {
    if (idea.id.startsWith('dot:')) ideaKeys.add(idea.id.split(':', 2)[1]!)
  }
  return {
    docs, ideaKeys,
    todos: new Map(docs.todos.todos.map(t => [t.id, t])),
    parents: new Set(docs.todos.todos.filter(live).map(t => t.parentId)),
    events: new Set(docs.todos.completions.map(e => e.id)),
    thoughts: new Map(docs.thoughts.thoughts.map(t => [t.id, t])),
    plans: new Map(docs.todos.plans.map(t => [t.id, t])),
    revisionIds: new Set([...docs.todos.plans, ...docs.thoughts.thoughts].flatMap(t => t.readings?.map(r => r.id) ?? [])),
    entries: new Set(docs.journals.entries.map(e => e.id)),
  }
}
type Draft = ReturnType<typeof index>
function target(todos: Draft['todos'], value: unknown) {
  const row = todos.get(text(value))
  if (!row || !live(row)) throw new Rejection('conflict')
  return row
}

function optionalText(value: unknown, max: number) {
  if (value === undefined || value === '') return ''
  return text(value, max)
}
function writeReading(p: Command, draft: Draft, now: number): Result {
  const create = p.action === 'plan_create'
  const restore = p.action === 'reading_restore'
  const kind = restore ? p.kind : p.action === 'thought_update' ? 'thought' : 'plan'
  if (kind !== 'plan' && kind !== 'thought') throw new Rejection('invalid')
  const id = create ? 'dot-plan:' + p.requestId : text(p.id)
  if (draft.revisionIds.has(p.requestId) || (create && draft.plans.has(id))) throw new Rejection('conflict')
  const created = create ? plan({ id, title: text(p.title, 200), createdAt: now, stage: 'now', planGroup: 'personal' }) : undefined
  const row = created ?? (kind === 'plan' ? draft.plans : draft.thoughts).get(id)
  if (!row || !live(row)) throw new Rejection('conflict')
  const version = readingVersion(row)
  if (!create) {
    if (typeof p.expected !== 'number' || !Number.isSafeInteger(p.expected) || p.expected < 0 ||
        p.expected >= Number.MAX_SAFE_INTEGER) throw new Rejection('invalid')
    if (p.expected !== version) throw new Rejection('conflict')
  }
  const at = create ? now : monotonicTs(now, version)
  let links = row.readings?.[0]?.links ?? []
  if (p.links !== undefined) {
    if (!Array.isArray(p.links) || p.links.length > 30) throw new Rejection('invalid')
    links = p.links.map(value => text(value))
    if (new Set(links).size !== links.length) throw new Rejection('invalid')
    for (const key of links) target(draft.todos, key)
  }
  const restoreOf = restore ? text(p.revision) : null
  const source = restoreOf ? row.readings?.find(r => r.id === restoreOf) : undefined
  if (restore && !source && restoreOf !== '@original') throw new Rejection('conflict')
  const revision = readingRevision({
    id: p.requestId, at, restoreOf, links: source?.links ?? links,
    summary: restore ? source?.summary ?? '' : text(p.summary, 1000),
    detail: restore ? source?.detail ?? '' : optionalText(p.detail, 12_000),
    next: restore ? source?.next ?? '' : optionalText(p.next, 1000),
  })
  row.readings = [revision, ...row.readings ?? []]
  draft.revisionIds.add(p.requestId)
  if (created) {
    draft.plans.set(id, created)
    draft.docs.todos.plans.push(created)
  }
  return { id }
}

export function editReading(docs: Documents, now: number, params: Extensions, requestId: string, restore: boolean) {
  const { kind, id, expected, revision, summary, detail, next } = params
  if (kind !== 'plan' && kind !== 'thought') throw Error('未知的记录类型')
  try {
    return writeReading(restore ? { action: 'reading_restore', kind, id, expected, requestId, revision }
      : { action: kind === 'plan' ? 'plan_update' : 'thought_update', id, expected, requestId, summary, detail, next }, index(docs), now)
  } catch (e) {
    if (!(e instanceof Rejection)) throw e
    throw Error(e.code === 'conflict' ? '内容已变更，请保留修改并查看最新版本' : '请检查摘要、正文和下一步的内容或长度')
  }
}

// Validate each command completely before mutating the merged projection.
// A rejected line must leave later lines with the last accepted state.
function apply(p: Command, draft: Draft, now: number): Result {
  const allowed = fields[p.action]
  if (Object.keys(p).some(k => k !== 'action' && k !== 'requestId' && !allowed.includes(k))) {
    throw new Rejection('invalid')
  }
  const { docs, todos, thoughts } = draft
  switch (p.action) {
    case 'plan_create': case 'plan_update': case 'thought_update': case 'reading_restore':
      return writeReading(p, draft, now)
    case 'todo_add': {
      const id = 'dot-task:' + p.requestId
      if (todos.has(id)) throw new Rejection('conflict')
      const row = todo({ id, text: text(p.text, 1000), hideable: true, createdAt: now,
        planScope: 'day', ...schedule(p, now) })
      todos.set(id, row)
      docs.todos.todos.push(row)
      return { id }
    }
    case 'todo_done': case 'todo_reschedule': {
      if (typeof p.expected !== 'number' || !Number.isSafeInteger(p.expected) ||
          p.expected < 0 || p.expected >= Number.MAX_SAFE_INTEGER) {
        throw new Rejection('invalid')
      }
      const row = target(todos, p.id)
      const updatedAt = monotonicTs(now, todoEffectiveTs(row))
      if (!Number.isSafeInteger(updatedAt) || row.updatedAt !== p.expected || row.done || row.parentId !== null ||
          draft.parents.has(row.id) || (row.reminder && row.reminder.repeat.kind !== 'none')) {
        throw new Rejection('conflict')
      }
      if (p.action === 'todo_done') {
        // Both devices can see the same request before either uploads its receipt.
        // A request-based event ID lets the ordinary merge coalesce the two.
        const id = 'dot-completion:' + p.requestId
        if (draft.events.has(id)) throw new Rejection('conflict')
        docs.todos.completions.push({ id, todoId: row.id, text: row.text, time: now, zone: DEFAULT_ZONE,
          revision: updatedAt, revokedAt: null })
        Object.assign(row, { done: true, doneAt: updatedAt, updatedAt })
      } else {
        Object.assign(row, { planScope: 'day', ...schedule(p, now, row), updatedAt })
      }
      return { id: row.id }
    }
    case 'thought_create': case 'thought_append': {
      const create = p.action === 'thought_create'
      const id = create ? 'dot-topic:' + p.requestId : text(p.id)
      const existing = thoughts.get(id)
      const key = 'dot:' + p.requestId
      if ((create && existing) || draft.ideaKeys.has(p.requestId)) throw new Rejection('conflict')
      const topic = create ? thought({ id, title: text(p.title, 200), createdAt: now }) : existing
      if (!topic || !live(topic)) throw new Rejection('conflict')
      const ideaId = p.todoId === undefined ? key : key + ':' + encodeURIComponent(target(todos, p.todoId).id)
      topic.ideas.unshift(thoughtIdea({ id: ideaId, content: text(p.content, 12_000), createdAt: now }))
      if (create) {
        thoughts.set(id, topic)
        docs.thoughts.thoughts.push(topic)
      }
      return { id, ideaId }
    }
    case 'reflection_add': {
      const id = 'dot:' + p.requestId
      if (draft.entries.has(id)) throw new Rejection('conflict')
      docs.journals.entries.push(journal({ id, dateKey: date(p.date, now), createdAt: now, topicId: null,
        title: p.title === undefined ? 'Dot 反思' : text(p.title, 200), content: text(p.content, 12_000) }))
      return { id }
    }
  }
}

export function consumeDotInbox(scope: 'todo' | 'habits', docs: Documents, input: string,
  known: ReadonlySet<string>, now: number): DotCloudReceipt[] {
  const seen = new Set(known)
  const receipts: DotCloudReceipt[] = []
  let draft: Draft | undefined
  for (const line of input.split(/\r\n?|\n/)) {
    const raw = line.trim()
    if (!raw.startsWith('{')) continue
    let p: Command
    try { p = JSON.parse(raw) } catch { continue }
    const { requestId, action } = p
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(requestId) || seen.has(requestId) ||
        typeof action !== 'string' || !Object.hasOwn(fields, action) ||
        (action === 'reflection_add') !== (scope === 'habits')) continue
    seen.add(requestId)
    draft ??= index(docs)
    try {
      receipts.push({ requestId, action, status: 'applied', ...apply(p, draft, now) })
    } catch (error) {
      const code = error instanceof Rejection ? error.code : 'invalid'
      receipts.push({ requestId, action, status: 'rejected', code })
    }
  }
  return receipts
}

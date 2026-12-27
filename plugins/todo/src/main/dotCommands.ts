import { createHash, randomUUID } from 'node:crypto'
import { hiddenIds } from '../contracts/visibility'
import { dayKey, isClockTime, isDateKey, wallToEpoch } from '../dates'
import { sortTasks, taskDay } from '../domain/taskSchedule'
import { ideaTask } from '../domain/thoughtHistory'
import { dotReceipt, journal, live, thought, thoughtIdea } from '../model'
import type { Documents, DotReceipt, Extensions, Settings, Todo } from '../model'
import { canonical } from './merge'
import { revoke } from './rewards'
import { remove } from './rpc/helpers'
import { saveTask } from './rpc/todoHandlers'
import { toggleTodo } from './state'
import { monotonicTs, todoEffectiveTs } from './timestamps'

export class DotError extends Error {
  constructor(message: string, readonly status = 400) { super(message) }
}

const fields = {
  status: [], today: [], todo_search: ['query', 'date'], thought_search: ['query'], thought_get: ['id'],
  todo_add: ['requestId', 'text', 'date', 'time'],
  todo_done: ['requestId', 'id', 'expected'],
  todo_reschedule: ['requestId', 'id', 'expected', 'date', 'time'],
  thought_create: ['requestId', 'title', 'content', 'todoId'],
  thought_append: ['requestId', 'id', 'content', 'todoId'],
  reflection_add: ['requestId', 'title', 'content', 'date'],
  undo: ['requestId', 'targetRequestId'],
}

type Command = Extensions & { action: keyof typeof fields }
function text(value: unknown, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
    throw new DotError('请检查文字或 ID 的长度和格式')
  }
  return value.replace(/\r\n?/g, '\n').trim()
}
function requestKey(value: unknown) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_.:-]{1,120}$/.test(value)) throw new DotError('缺少或无效的请求 ID')
  return value
}
function dateKey(value: unknown) {
  if (typeof value !== 'string' || !isDateKey(value)) throw new DotError('日期无效')
  return value
}
const hash = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex')

export function parseDot(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DotError('一次只能提交一个操作')
  const p = value as Command
  if (typeof p.action !== 'string' || !Object.hasOwn(fields, p.action)) throw new DotError('不支持该操作')
  const allowed: string[] = fields[p.action]
  if (Object.keys(p).some(k => k !== 'action' && !allowed.includes(k))) throw new DotError('包含不支持的字段')
  if (allowed.includes('requestId')) requestKey(p.requestId)
  return p
}

function checkView(settings: Settings, action: string) {
  if ((settings.tasksFolded || settings.lifeOnly) && action.startsWith('thought_') ||
      settings.tasksFolded && action === 'reflection_add') throw new DotError('当前视图不可用', 403)
}

function hidden(docs: Documents, settings: Settings) {
  return settings.tasksFolded || settings.lifeOnly ? hiddenIds(docs.todos, !settings.tasksFolded).todos : undefined
}
function visibleTodo(docs: Documents, settings: Settings, id: string) {
  const row = docs.todos.todos.find(t => t.id === id && live(t))
  if (!row || hidden(docs, settings)?.has(id)) throw new DotError('当前视图中找不到该待办', 404)
  return row
}
function findTopic(docs: Documents, id: string) {
  const row = docs.thoughts.thoughts.find(t => t.id === id && live(t))
  if (!row) throw new DotError('找不到该主题', 404)
  return row
}

export function readDot(p: Command, docs: Documents, settings: Settings, now: number, zone: string) {
  checkView(settings, p.action)
  switch (p.action) {
    case 'status': return { version: 1 }
    case 'today': case 'todo_search': {
      const search = p.action === 'todo_search'
      const today = dayKey(now, zone)
      const query = p.query === undefined ? undefined : text(p.query, 120).toLowerCase()
      const date = p.date === undefined ? undefined : dateKey(p.date)
      if (search && !query && !date) throw new DotError('查找待办需要关键词或日期')
      const excluded = hidden(docs, settings)
      const visible = docs.todos.todos.filter(row => live(row) && !excluded?.has(row.id))
      const byId = new Map(visible.map(row => [row.id, row]))
      const rows = visible.filter(row => {
        const scheduled = taskDay(row, byId, zone)
        if (search) return !row.done && (!date || scheduled === date) && (!query || row.text.toLowerCase().includes(query))
        return row.done ? (row.doneAt === null ? scheduled : dayKey(row.doneAt, zone)) === today
          : scheduled !== null && scheduled <= today
      })
      const todos = sortTasks(rows, byId, true, zone).slice(0, search ? 20 : 100).map(row => ({
        id: row.id, text: row.text, date: taskDay(row, byId, zone), time: row.reminder?.time ?? null,
        done: row.done, updatedAt: row.updatedAt,
      }))
      return { date: search ? date : today, zone, todos, truncated: rows.length > todos.length }
    }
    case 'thought_search': {
      const query = text(p.query, 120).toLowerCase()
      const rows = docs.thoughts.thoughts.filter(row => live(row) && row.title.toLowerCase().includes(query))
      const thoughts = rows.slice(0, 20).map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
      return { thoughts, truncated: rows.length > thoughts.length }
    }
    case 'thought_get': {
      const topic = findTopic(docs, text(p.id))
      const rows = topic.ideas.filter(live).sort((a, b) => b.updatedAt - a.updatedAt)
      const ideas = rows.slice(0, 20).map(({ id, content, updatedAt }) => ({ id, content, updatedAt }))
      return { id: topic.id, title: topic.title, content: topic.content, ideas, truncated: rows.length > ideas.length }
    }
  }
}

function editTodo(p: Command, docs: Documents, settings: Settings, now: number, zone: string) {
  const old = p.action === 'todo_add' ? undefined : visibleTodo(docs, settings, text(p.id))
  if (old && (old.updatedAt !== p.expected || old.done)) throw new DotError('待办已变化，请重新查看后再操作', 409)
  const previous = old && {
    planScope: old.planScope, planTarget: old.planTarget, reminder: old.reminder,
    sortOrder: old.sortOrder, doneAt: old.doneAt,
  }
  let saved: Todo
  let ledgerIds: string[] = []
  if (old && p.action === 'todo_done') {
    const others = docs.todos.todos.filter(row => row !== old && live(row)).map(row => ({ row, updatedAt: row.updatedAt }))
    const ledger = new Set(docs.rewards.ledger.map(row => row.id))
    saved = toggleTodo(docs, old.id, now, zone)
    // Parent completion and recurring task resets can cascade. Discard the whole draft in that case.
    if (others.some(({ row, updatedAt }) => row.updatedAt !== updatedAt)) {
      throw new DotError('该操作会同时更改其他待办，请在 Toolbox 内操作', 409)
    }
    ledgerIds = docs.rewards.ledger.filter(row => !ledger.has(row.id)).map(row => row.id)
  } else {
    if (old?.reminder && old.reminder.repeat.kind !== 'none') throw new DotError('请在 Toolbox 内调整重复提醒', 409)
    const date = !old && p.date === undefined ? dayKey(now, zone) : dateKey(p.date)
    const time = old && p.time === undefined ? old.reminder?.time : p.time
    const timeZone = p.time === undefined && old?.reminder ? old.reminder.timeZone : zone
    if (time !== undefined && !(old && time === null)) {
      if (typeof time !== 'string' || !isClockTime(time)) throw new DotError('提醒时间无效')
      if ((wallToEpoch(date, time, timeZone) ?? 0) <= now) throw new DotError('请指定未来的提醒时间')
    }
    saved = saveTask({ zone, lifeOnly: !!settings.lifeOnly && !settings.tasksFolded }, docs, {
      ...(old ? { id: old.id } : { text: text(p.text, 1000) }),
      planScope: 'day', planTarget: date, reminder: time ? { date, time, timeZone } : null,
    }, now)
  }
  return { id: saved.id, updatedAt: saved.updatedAt, previous, ledgerIds, afterHash: hash(saved) }
}

function writeRecord(p: Command, docs: Documents, settings: Settings, now: number, zone: string) {
  checkView(settings, p.action)
  switch (p.action) {
    case 'todo_add': case 'todo_done': case 'todo_reschedule':
      return editTodo(p, docs, settings, now, zone)
    case 'thought_create': case 'thought_append': {
      const create = p.action === 'thought_create'
      const topic = create ? thought({ id: 'dot:' + randomUUID(), title: text(p.title, 200), createdAt: now })
        : findTopic(docs, text(p.id))
      const linked = p.todoId === undefined ? undefined : visibleTodo(docs, settings, text(p.todoId))
      const ideaId = 'dot:' + randomUUID() + (linked ? ':' + encodeURIComponent(linked.id) : '')
      const idea = thoughtIdea({ id: ideaId, content: text(p.content, 12_000), createdAt: now })
      topic.ideas.unshift(idea)
      if (create) docs.thoughts.thoughts.unshift(topic)
      return { id: topic.id, ideaId, updatedAt: now, afterHash: hash(create ? topic : idea) }
    }
    case 'reflection_add': {
      const entry = journal({
        id: 'dot:' + randomUUID(), title: p.title === undefined ? 'Dot 反思' : text(p.title, 200),
        dateKey: p.date === undefined ? dayKey(now, zone) : dateKey(p.date),
        content: text(p.content, 12_000), topicId: null, createdAt: now,
      })
      docs.journals.entries.unshift(entry)
      return { id: entry.id, updatedAt: now, afterHash: hash(entry) }
    }
    default: throw new DotError('不支持该写入操作')
  }
}

const changed = () => new DotError('记录已变化，无法安全撤销', 409)
function undo(receipt: DotReceipt, docs: Documents, settings: Settings, now: number) {
  if (receipt.undone || !receipt.afterHash) throw new DotError('该操作不可再次撤销', 409)
  const { id, ideaId, action, afterHash } = receipt
  checkView(settings, action)
  let updatedAt: number
  if (action === 'reflection_add') {
    const entry = docs.journals.entries.find(row => row.id === id && live(row))
    if (!entry || hash(entry) !== afterHash) throw changed()
    remove(entry, now)
    updatedAt = entry.updatedAt
  } else if (action === 'thought_create' || action === 'thought_append') {
    const topic = findTopic(docs, id)
    const row = action === 'thought_create' ? topic : topic.ideas.find(item => item.id === ideaId && live(item))
    if (!row || !ideaId || hash(row) !== afterHash) throw changed()
    const linked = ideaTask(id, ideaId)
    if (!linked.external && docs.todos.todos.some(t => live(t) && t.id === linked.id)) throw changed()
    if (row === topic) topic.contentAt ??= topic.updatedAt
    remove(row, now)
    updatedAt = row.updatedAt
  } else {
    const row = visibleTodo(docs, settings, id)
    if (hash(row) !== afterHash) throw changed()
    if (action === 'todo_add') {
      if (docs.todos.todos.some(t => live(t) && t.parentId === id) ||
        docs.thoughts.thoughts.some(t => live(t) && t.ideas.some(i => live(i) && ideaTask(t.id, i.id).id === id))) throw changed()
      remove(row, now, todoEffectiveTs)
    } else {
      const prior = receipt.previous
      if (!prior) throw changed()
      if (action === 'todo_done') {
        const event = docs.todos.completions.find(e => e.todoId === id && e.revision === row.updatedAt)
        if (!event || event.revokedAt !== null) throw changed()
        event.revokedAt = monotonicTs(now, event.time)
        revoke(docs.rewards, e => receipt.ledgerIds.includes(e.id), now)
      }
      row.updatedAt = monotonicTs(now, todoEffectiveTs(row))
      row.done = false
      row.doneAt = prior.doneAt
      row.planScope = prior.planScope
      row.planTarget = prior.planTarget
      row.reminder = prior.reminder
      if (prior.sortOrder === null) delete row.sortOrder
      else row.sortOrder = prior.sortOrder
    }
    updatedAt = row.updatedAt
  }
  receipt.undone = true
  receipt.previous = null
  // Persist an idempotency receipt for the undo itself, without allowing undo of an undo.
  return { id, action, ideaId, updatedAt, afterHash: '' }
}

// Called only inside the service write lock. An interrupted operation and its local
// receipt are replayed together by Storage, even after the process has restarted.
export function writeDot(p: Command, docs: Documents, settings: Settings, now: number, zone: string) {
  const requestId = requestKey(p.requestId)
  const key = hash(requestId), requestHash = hash(p)
  const history = settings.dotReceipts ??= []
  const previous = history.find(r => r.key === key)
  let receipt: DotReceipt
  if (previous) {
    if (previous.requestHash !== requestHash) throw new DotError('请求 ID 已用于其他操作', 409)
    checkView(settings, previous.action)
    if (previous.action.startsWith('todo_') && (settings.tasksFolded || settings.lifeOnly)) {
      visibleTodo(docs, settings, previous.id)
    }
    receipt = previous
  } else {
    if (p.action === 'undo') {
      const target = hash(requestKey(p.targetRequestId))
      const original = history.find(r => r.key === target)
      if (!original) throw new DotError('找不到该 Dot 操作', 404)
      receipt = dotReceipt({ key, requestHash, ...undo(original, docs, settings, now) })
    } else {
      receipt = dotReceipt({ key, requestHash, action: p.action, ...writeRecord(p, docs, settings, now, zone) })
    }
    history.push(receipt)
  }
  return {
    requestId, id: receipt.id, updatedAt: receipt.updatedAt,
    ...(receipt.ideaId ? { ideaId: receipt.ideaId } : {}),
    ...(previous ? { duplicate: true } : {}), ...(receipt.undone ? { undone: true } : {}),
  }
}

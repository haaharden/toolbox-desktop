import type { CloudAdapter } from '@toolbox/sdk'
import { decodeDocument, record } from '../model'
import type { Documents } from '../model'
import { canonical, merge, preserveLocalFold } from './merge'
import { disableLegacyAutoRules } from './rewards'
import type { TodoService } from './service'

type Scope = 'todo' | 'habits'
export function project(id: Scope, docs: Documents) {
  const { habits, ...rest } = docs.todos
  if (id === 'habits') return { todos: { version: rest.version, habits }, journals: docs.journals }
  return { todos: { ...rest, inboxCollapsed: false, categories: rest.categories.map(c => ({ ...c, collapsed: false })) },
    thoughts: docs.thoughts, rewards: docs.rewards }
}
function decode(id: Scope, raw: unknown): Documents {
  const doc = record(raw)
  const todo = record(doc.todos)
  if (id === 'todo' ? ('habits' in todo || !Array.isArray(todo.todos)) : !Array.isArray(todo.habits)) throw Error('分区无效')
  return {
    todos: decodeDocument('todos', todo), thoughts: decodeDocument('thoughts', id === 'todo' ? record(doc.thoughts) : {}),
    rewards: decodeDocument('rewards', id === 'todo' ? record(doc.rewards) : {}),
    journals: decodeDocument('journals', id === 'habits' ? record(doc.journals) : {}),
  }
}
export function reconcile(id: Scope, local: unknown, heads: unknown[], now: number) {
  const docs = decode(id, local)
  for (const head of heads) {
    const remote = decode(id, head)
    docs.todos = merge('todos', docs.todos, remote.todos, now)
    if (id === 'todo') {
      docs.thoughts = merge('thoughts', docs.thoughts, remote.thoughts, now)
      docs.rewards = merge('rewards', docs.rewards, remote.rewards, now)
      disableLegacyAutoRules(docs.rewards, now)
    } else docs.journals = merge('journals', docs.journals, remote.journals, now)
  }
  return project(id, docs)
}
export function todoScope(id: Scope, service: TodoService): CloudAdapter {
  return {
    id, title: id === 'todo' ? '待办与积分' : '习惯与反思',
    ...(id === 'todo' ? { selectionChanged: () => service.selectionChanged() } : {}),
    snapshot: async () => project(id, service.snapshot().docs),
    describe: raw => {
      const { todos, journals, rewards } = decode(id, raw)
      return id === 'habits' ? `${todos.habits.length} 个习惯，${journals.entries.length} 篇日记` :
        `${todos.todos.length} 条待办，${todos.plans.length} 个规划，${rewards.ledger.length} 条流水`
    },
    async reconcile(local, heads, first, files, restore) {
      const legacy = first && await service.legacy(id).catch(() => { throw Error('legacy-github') })
      files.check()
      return reconcile(id, restore ?? local, restore ? [] : legacy ? [project(id, legacy), ...heads] : heads, service.clock())
    },
    async apply(before, result, check) {
      const next = decode(id, result)
      return service.change((draft, settings) => {
        check()
        if (canonical(project(id, draft)) !== canonical(before)) throw Error('编辑期间有新改动')
        if (id === 'habits') {
          if (draft.journals.reflectionReminderTime !== next.journals.reflectionReminderTime) settings.reflectionRemindedOn = null
          const previous = new Map(draft.todos.habits.map(h => [h.id, h.reminderTime]))
          for (const h of next.todos.habits) if (previous.get(h.id) !== h.reminderTime) delete settings.habitRemindedOn[h.id]
          draft.todos.habits = next.todos.habits
          draft.journals = next.journals
        } else {
          draft.todos = preserveLocalFold({ ...next.todos, habits: draft.todos.habits }, draft.todos)
          draft.rewards = next.rewards
          draft.thoughts = next.thoughts
        }
        return project(id, draft)
      }, false, 'cloud')
    },
  }
}

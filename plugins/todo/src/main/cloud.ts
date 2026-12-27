import type { CloudAdapter } from '@toolbox/sdk'
import { effectiveReflectionReminderTime, isDailyReflectionCompleted } from '../contracts/dailyCheckins'
import { dayKey, wallToEpoch } from '../dates'
import { decodeDocument, focusDocument, live, record } from '../model'
import type { Documents } from '../model'
import { consumeDotInbox } from './dotInbox'
import { canonical, merge, preserveLocalFold } from './merge'
import { disableLegacyAutoRules, settleFitnessWeeks } from './rewards'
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
    focus: focusDocument({}),
    todos: decodeDocument('todos', todo), thoughts: decodeDocument('thoughts', id === 'todo' ? record(doc.thoughts) : {}),
    rewards: decodeDocument('rewards', id === 'todo' ? record(doc.rewards) : {}),
    journals: decodeDocument('journals', id === 'habits' ? record(doc.journals) : {}),
  }
}
export function reconcile(id: Scope, local: unknown, heads: unknown[], now: number) {
  const docs = decode(id, local)
  for (let i = 0; i < heads.length; i++) {
    const remote = decode(id, heads[i])
    const pruneAt = i === heads.length - 1 ? now : 0
    docs.todos = merge('todos', docs.todos, remote.todos, pruneAt)
    if (id === 'todo') {
      docs.thoughts = merge('thoughts', docs.thoughts, remote.thoughts, pruneAt)
      docs.rewards = merge('rewards', docs.rewards, remote.rewards, pruneAt)
      disableLegacyAutoRules(docs.rewards, now)
    } else docs.journals = merge('journals', docs.journals, remote.journals, pruneAt)
  }
  return project(id, docs)
}
export function todoScope(id: Scope, service: TodoService): CloudAdapter {
  const dotEnabled = () => service.dotDriveEnabled && !service.workOnly && !service.lifeOnly
  return {
    id, title: id === 'todo' ? '待办与积分' : '习惯与反思',
    snapshot: async () => project(id, service.snapshot().docs),
    dotEnabled,
    receiveDot(data, text, known) {
      if (!dotEnabled() || !text.trim()) return { data, receipts: [] }
      const docs = decode(id, data)
      const receipts = consumeDotInbox(id, docs, text, known, service.clock())
      return { data: receipts.some(r => r.status === 'applied') ? project(id, docs) : data, receipts }
    },
    details: raw => {
      const {todos,thoughts,rewards,journals} = decode(id,raw)
      const file = (folder:string,key:string,title:string,rows:unknown[]) => ({ path:[folder],key,title:title+'.txt',
        content:'仅含已同步的有效明细。旧记录可能缺少时区、撤销或历史，空缺不代表零。时间戳为 Unix 毫秒。\n' + rows.map(canonical).join('\n') + '\n' })
      if (id==='todo') return [
        file('待办','todo.current','当前任务',todos.todos.filter(r=>!r.deletedAt)),
        file('待办','todo.events','逐次完成',todos.completions),
        file('待办','todo.ideas','想法',thoughts.thoughts.filter(live).map(t => ({ ...t, ideas: t.ideas.filter(live) }))),
        file('待办','todo.points','积分流水',rewards.ledger),
      ]
      const habits = todos.habits.filter(h=>!h.deletedAt)
      return [file('习惯','habit.current','习惯清单',habits),
        file('习惯','habit.days','逐日打卡',habits.flatMap(h=>[...new Set([...h.completedDates,...Object.keys(h.checkUpdatedAt)])].sort().map(day=>({id:h.id,name:h.name,day,done:h.completedDates.includes(day),updatedAt:h.checkUpdatedAt[day]??null})))),
        file('反思','journal.entries','日记原文',journals.entries.filter(r=>!r.deletedAt)),
        file('反思','journal.topics','反思主题',journals.reflectionTopics.filter(r=>!r.deletedAt))]
    },
    describe: raw => {
      const { todos, journals, rewards } = decode(id, raw)
      return id === 'habits' ? `${todos.habits.length} 个习惯，${journals.entries.length} 篇日记` :
        `${todos.todos.length} 条待办，${todos.plans.length} 个规划，${rewards.ledger.length} 条流水`
    },
    async reconcile(local, heads, _first, files, restore) {
      files.check()
      return reconcile(id, restore ?? local, restore ? [] : heads, service.clock())
    },
    async apply(before, result, check) {
      const next = decode(id, result)
      return service.change((draft, settings, now) => {
        check()
        if (canonical(project(id, draft)) !== canonical(before)) throw Error('编辑期间有新改动')
        if (id === 'habits') {
          const today = dayKey(now, service.zone)
          const isFutureToday = (time: string | null) => {
            if (!time) return false
            const at = wallToEpoch(today, time, service.zone)
            return at !== null && at > now
          }
          const nextReminder = effectiveReflectionReminderTime(next.journals)
          if (isDailyReflectionCompleted(next.journals, today) || !nextReminder) {
            settings.reflectionSnoozeDate = null
            settings.reflectionSnoozeUntil = null
          }
          const previous = new Map(draft.todos.habits.map(h => [h.id, h.reminderTime]))
          for (const h of next.todos.habits) {
            if (previous.get(h.id) !== h.reminderTime && isFutureToday(h.reminderTime)) {
              delete settings.habitRemindedOn[h.id]
            }
          }
          draft.todos.habits = next.todos.habits
          draft.journals = next.journals
          settleFitnessWeeks(draft, settings, now, service.zone)
        } else {
          draft.todos = preserveLocalFold({ ...next.todos, habits: draft.todos.habits }, draft.todos)
          draft.rewards = next.rewards
          draft.thoughts = next.thoughts
          settleFitnessWeeks(draft, settings, now, service.zone)
        }
        return project(id, draft)
      }, false, 'cloud')
    },
  }
}

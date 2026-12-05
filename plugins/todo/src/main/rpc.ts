import { randomUUID } from 'node:crypto'
import type { DesktopPluginMain } from '@toolbox/sdk'
import { dayKey, nextOccurrence } from '../dates'
import { boolean, category, habit, integer, journal, live, plan, planDone, record, reminder, rewardItem, rewardRule, stageFocus, string, thought, todo } from '../model'
import type { Decoder, Extensions, Settings } from '../model'
import { manualEarn, redeem, revoke } from './rewards'
import { active, checkHabit, migrateLegacy, postpone, sendPlanToTodayTodo, setPlanDone, toggleTodo } from './state'
import type { TodoService } from './service'

const fields = (value: Extensions, keys: string[]) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]))
const id = (value: Extensions) => string(value.id, 'ID')
const required = (value: unknown, label: string) => {
  const text = string(value, label).trim()
  if (!text) throw new Error('请填写' + label)
  return text
}
const dateKey = (value: unknown) => {
  const key = string(value, '日期')
  const epoch = Date.parse(key + 'T00:00:00Z')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key) || !Number.isFinite(epoch) || new Date(epoch).toISOString().slice(0, 10) !== key) throw new Error('日期无效')
  return key
}
const args = (value: unknown) => record(value ?? {})

const stringArray = (value: unknown) => Array.isArray(value) ? value.map(item => string(item)) : []

function save<T extends Extensions & { id: string; deletedAt: number | null }>(values: T[], value: Extensions, decode: Decoder<T>, now: number) {
  const existing = typeof value.id === 'string' ? active(values, value.id) : undefined
  const timestamps = decode === category ? {} : { createdAt: existing?.createdAt ?? now }
  const item = decode({ ...existing, ...value, ...timestamps, id: existing?.id ?? randomUUID(), updatedAt: now })
  if (existing) values[values.indexOf(existing)] = item
  else values.unshift(item)
  return item
}

function remove<T extends { deletedAt: number | null; updatedAt: number }>(item: T, now: number) {
  item.updatedAt = item.deletedAt = now
}

export function handlers(service: TodoService) {
  return {
    state: () => service.snapshot(),
    saveTodo: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), data = docs.todos
      const previous = typeof p.id === 'string' ? active(data.todos, p.id) : undefined
      const patch = fields(p, ['id', 'text', 'categoryId', 'planId', 'strongAlert', 'pinned', 'parentId', 'planScope', 'planTarget'])
      if (!previous || Object.hasOwn(patch, 'text')) patch.text = required(patch.text, '待办内容')
      const parentId = patch.parentId
      if (typeof parentId === 'string') {
        const parent = active(data.todos, parentId)
        if (parent.id === previous?.id || parent.parentId || (previous && data.todos.some(task => live(task) && task.parentId === previous.id))) throw new Error('待办最多支持两层')
        if (!previous) {
          if (!Object.hasOwn(p, 'planId')) patch.planId = parent.planId
          if (!Object.hasOwn(p, 'planScope')) Object.assign(patch, { planScope: parent.planScope, planTarget: parent.planTarget })
        }
      }
      if (!previous && !Object.hasOwn(patch, 'planScope')) Object.assign(patch, { planScope: 'day', planTarget: dayKey(now, service.zone) })
      if (patch.planScope === 'backlog') patch.planTarget = null
      if (patch.planScope === 'day' || !Object.hasOwn(patch, 'planScope') && previous?.planScope === 'day' && Object.hasOwn(patch, 'planTarget')) {
        dateKey(Object.hasOwn(patch, 'planTarget') ? patch.planTarget : previous?.planTarget)
      }
      if (Object.hasOwn(p, 'reminder')) {
        patch.reminder = null
        if (p.reminder !== null) {
          const r = args(p.reminder), repeat = args(r.repeat)
          const anchor = Object.hasOwn(r, 'repeat') && !['date', 'time', 'timeZone'].some(key => Object.hasOwn(r, key))
            ? previous?.reminder : undefined
          const base = reminder({ ...previous?.reminder, date: dateKey(anchor?.date ?? r.date), time: string(anchor?.time ?? r.time),
            timeZone: anchor?.timeZone ?? r.timeZone ?? service.zone,
            repeat: { ...previous?.reminder?.repeat, ...fields(repeat, ['kind', 'interval', 'weekdays']) } })
          if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(base.time) || base.repeat.interval < 1) throw new Error('提醒时间或重复间隔无效')
          if (!previous?.reminder || ['date', 'time', 'timeZone'].some(key => base[key] !== previous.reminder?.[key])
            || JSON.stringify(base.repeat) !== JSON.stringify(previous.reminder.repeat)) {
            base.nextAt = nextOccurrence(base, now - 1)
            base.lastFiredAt = null
          }
          patch.reminder = base
        }
      }
      if (previous && Object.keys(patch).length === 1) return previous
      return save(data.todos, patch, todo, now)
    }),
    toggleTodo: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const task = active(docs.todos.todos, id(p))
      const terminal = p.permanent === true
      if (typeof p.done === 'boolean' && (task.done === p.done || !p.done && terminal)) return task
      return toggleTodo(docs, task.id, now, service.zone, terminal)
    }, true),
    undoTodo: () => service.undoTodo(),
    deleteTodo: (value: unknown) => service.change((docs, _settings, now) => {
      const task = active(docs.todos.todos, id(args(value)))
      remove(task, now)
      for (const child of docs.todos.todos) if (live(child) && child.parentId === task.id) remove(child, now)
    }),
    postpone: (value: unknown) => service.change((docs, _settings, now) => postpone(docs.todos, stringArray(args(value).ids), now, service.zone)),
    migrate: (value: unknown) => service.change((docs, _settings, now) => migrateLegacy(docs.todos, args(value).destination === 'plan' ? 'plan' : 'backlog', now)),
    saveCategory: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      return save(docs.todos.categories, { ...fields(p, ['id']), name: required(p.name, '分类名称') }, category, now)
    }),
    fold: (value: unknown) => service.change((docs, settings) => {
      const p = args(value)
      const closed = boolean(p.closed)
      if (p.kind === 'category') active(docs.todos.categories, id(p)).collapsed = closed
      else if (p.kind === 'inbox') docs.todos.inboxCollapsed = closed
      else {
        const folded = new Set(settings.collapsedTasks)
        if (closed) folded.add(id(p)); else folded.delete(id(p))
        settings.collapsedTasks = [...folded]
      }
    }, false, 'preferences'),
    saveHabit: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const existing = typeof p.id === 'string' ? active(docs.todos.habits, p.id) : undefined
      const patch = fields(p, ['id', 'name', 'frequencyKind', 'weekdays', 'weeklyTarget', 'reminderTime', 'color', 'archived', 'planId', 'strongAlert'])
      patch.name = required(p.name ?? existing?.name, '习惯名称')
      if (patch.strongAlert !== undefined) boolean(patch.strongAlert)
      if (patch.reminderTime != null && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(string(patch.reminderTime))) throw new Error('提醒时间无效')
      return save(docs.todos.habits, patch, habit, now)
    }),
    checkHabit: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      checkHabit(docs, id(p), dateKey(p.day ?? dayKey(now, service.zone)), now)
    }),
    savePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), data = docs.todos
      const previous = typeof p.id === 'string' ? active(data.plans, p.id) : undefined
      const patch = fields(p, ['id', 'parentId', 'title', 'note', 'status', 'horizonType', 'periodKey', 'pinned', 'color', 'manualProgress'])
      patch.title = required(p.title ?? previous?.title, '规划标题')
      const parentId = Object.hasOwn(patch, 'parentId') ? patch.parentId : previous?.parentId
      if (typeof parentId === 'string') {
        const parent = active(data.plans, parentId)
        if (parent.id === previous?.id || parent.parentId || (previous && data.plans.some(item => live(item) && item.parentId === previous.id))) throw new Error('规划最多支持两层')
      }
      const period = patch.periodKey
      if (period !== undefined && period !== null) {
        const horizon = patch.horizonType ?? previous?.horizonType ?? 'open'
        const key = string(period, '目标周期')
        const patterns = { month: /^\d{4}-(0[1-9]|1[0-2])$/, quarter: /^\d{4}-Q[1-4]$/, year: /^\d{4}$/ }
        if (horizon === 'open') patch.periodKey = null
        else if (horizon === 'custom') dateKey(key)
        else if (Object.hasOwn(patterns, String(horizon)) && !patterns[horizon as keyof typeof patterns].test(key)) throw new Error('目标周期格式无效')
      }
      const desired = patch.status
      if (desired === 'completed') patch.status = previous?.status ?? 'active'
      else if (previous && planDone(previous) && desired !== undefined) patch.status = previous.status
      const item = save(data.plans, patch, plan, now)
      if (desired === 'completed' && !planDone(item)) setPlanDone(docs, item.id, true, now, service.zone)
      else if (typeof desired === 'string' && desired !== 'completed' && planDone(item)) {
        setPlanDone(docs, item.id, false, now, service.zone)
        item.status = desired as typeof item.status
      }
      return item
    }),
    togglePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), item = active(docs.todos.plans, id(p))
      return setPlanDone(docs, item.id, typeof p.done === 'boolean' ? p.done : !planDone(item), now, service.zone)
    }),
    deletePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const item = active(docs.todos.plans, id(args(value)))
      remove(item, now)
      for (const child of docs.todos.plans) if (live(child) && child.parentId === item.id) remove(child, now)
    }),
    sendPlan: (value: unknown) => service.change((docs, _settings, now) => sendPlanToTodayTodo(docs.todos, id(args(value)), now, service.zone, service.zone)),
    saveFocus: (value: unknown) => service.change((docs, _settings, now) => {
      docs.todos.stageFocus = stageFocus({ ...docs.todos.stageFocus, text: string(args(value).text), updatedAt: now })
    }),
    saveThought: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), existing = typeof p.id === 'string' ? active(docs.thoughts.thoughts, p.id) : undefined
      return save(docs.thoughts.thoughts, { ...fields(p, ['id', 'content', 'pinned']), title: required(p.title ?? existing?.title, '主题标题') }, thought, now)
    }),
    deleteThought: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.thoughts.thoughts, id(args(value))), now)),
    saveJournal: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), existing = typeof p.id === 'string' ? active(docs.journals.entries, p.id) : undefined
      const content = string(p.content ?? existing?.content ?? '')
      if (!content.trim() && !string(p.title ?? existing?.title ?? '').trim()) throw new Error('请填写日记标题或正文')
      return save(docs.journals.entries, { ...fields(p, ['id', 'title', 'mood']), content,
        dateKey: dateKey(p.dateKey ?? existing?.dateKey ?? dayKey(now, service.zone)) }, journal, now)
    }),
    deleteJournal: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.journals.entries, id(args(value))), now)),
    saveRule: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const rule = save(docs.rewards.rules, fields(p, ['id', 'name', 'points', 'triggerKind', 'enabled', 'dailyLimit', 'iconKey', 'todoScope',
        'categoryId', 'planId', 'keyword', 'habitId', 'planScope', 'usageMetric', 'maxUnlocks', 'maxScreenMinutes', 'tierGroup']), rewardRule, now)
      required(rule.name, '规则名称')
      if (rule.points <= 0) throw new Error('积分必须大于 0')
      return rule
    }),
    deleteRule: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.rewards.rules, id(args(value))), now)),
    saveReward: (value: unknown) => service.change((docs, _settings, now) => {
      const reward = save(docs.rewards.rewards, fields(args(value), ['id', 'name', 'cost', 'note', 'iconKey', 'enabled']), rewardItem, now)
      required(reward.name, '奖励名称')
      if (reward.cost <= 0) throw new Error('兑换积分必须大于 0')
      return reward
    }),
    deleteReward: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.rewards.rewards, id(args(value))), now)),
    earn: (value: unknown) => service.change((docs, _settings, now) => manualEarn(docs.rewards, id(args(value)), dayKey(now, service.zone), now)),
    redeem: (value: unknown) => service.change((docs, _settings, now) => redeem(docs.rewards, id(args(value)), dayKey(now, service.zone), now)),
    revoke: (value: unknown) => service.change((docs, _settings, now) => revoke(docs.rewards, row => row.id === id(args(value)), now)),
    seed: () => service.seed(),
    configure: (value: unknown) => {
      const p = args(value)
      return service.configure(fields(p, ['githubSyncEnabled', 'githubSyncRepo', 'showDone']) as Partial<Settings>,
        p.pat === undefined || p.pat === null ? p.pat : string(p.pat))
    },
    testConnection: (value: unknown) => {
      const p = args(value)
      return service.testConnection(string(p.repo), p.pat === undefined ? undefined : string(p.pat))
    },
    sync: () => service.syncNow(),
  } satisfies DesktopPluginMain['rpc']
}

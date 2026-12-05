import { randomUUID } from 'node:crypto'
import type { PluginAction, DesktopPluginMain } from '@toolbox/sdk'
import { addDays, dayKey, isToday, nextOccurrence } from '../dates'
import { boolean, category, habit, integer, journal, live, moodLabels, plan, planDone, record, reminder, rewardItem, rewardRule, stageFocus, string, thought, todo } from '../model'
import type { Decoder, Extensions, Plan, Settings, Todo } from '../model'
import { manualEarn, redeem, revoke, rewardBalance } from './rewards'
import { active, checkHabit, habitDue, migrateLegacy, postpone, sendPlanToTodayTodo, setPlanDone, toggleTodo } from './state'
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
const preview = (content: string) => content.trim().replace(/\s+/g, ' ').slice(0, 120)

function progress(plan: Plan, tasks: Todo[]) {
  const linked = tasks.filter(item => live(item) && item.parentId === null && item.planId === plan.id)
  const done = linked.filter(item => item.done).length
  const milestones = plan.milestones.filter(item => item.done).length
  const total = linked.length + plan.milestones.length
  const percent = planDone(plan) ? 100 : total ? Math.floor((done + milestones) * 100 / total) : Math.min(100, Math.max(0, plan.manualProgress ?? 0))
  const counts = [linked.length ? '待办 ' + done + '/' + linked.length : '',
    plan.milestones.length ? '里程碑 ' + milestones + '/' + plan.milestones.length : ''].filter(Boolean)
  const progress_label = counts.join(' · ') || (percent > 0 ? '手动进度 ' + percent + '%' : '尚未拆解步骤')
  return { percent, progress_label }
}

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
    saveTodo: (value: unknown) => service.change((docs, settings, now) => {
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
          const base = reminder({ ...previous?.reminder, date: dateKey(r.date), time: string(r.time), timeZone: r.timeZone ?? settings.reminderTimeZone,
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
    sendPlan: (value: unknown) => service.change((docs, settings, now) => sendPlanToTodayTodo(docs.todos, id(args(value)), now, service.zone, settings.reminderTimeZone)),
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
      return service.configure(fields(p, ['githubSyncEnabled', 'githubSyncRepo', 'reminderTimeZone', 'showDone']) as Partial<Settings>,
        p.pat === undefined || p.pat === null ? p.pat : string(p.pat))
    },
    testConnection: (value: unknown) => {
      const p = args(value)
      return service.testConnection(string(p.repo), p.pat === undefined ? undefined : string(p.pat))
    },
    sync: () => service.syncNow(),
  } satisfies DesktopPluginMain['rpc']
}

const prop = (type: string, description: string) => ({ type, description })
export function pluginActions(getService: () => TodoService): PluginAction[] {
  const action = (id: string, title: string, description: string, properties: Extensions,
    execute: (p: Extensions, svc: TodoService) => unknown, required: string[] = []): PluginAction => ({
    id, title, description, paramsSchema: { type: 'object', properties, required }, execute: value => execute(args(value), getService()),
  })
  const includeDone = prop('boolean', '包含已完成，默认 false')
  const includeContent = prop('boolean', '返回完整正文，默认 true')
  const content = prop('string', '日记正文')
  return [
    action('todo_list_today', '查看今日待办', '列出今日待办、遗留待办、习惯及进行中的规划和积分余额', { include_done: includeDone }, (p, svc) => {
      const { docs } = svc.snapshot()
      const now = svc.clock(), today = dayKey(now, svc.zone)
      const plans = docs.todos.plans.filter(live)
      const activePlans = plans.filter(value => value.status === 'active' && !planDone(value))
      const planTitles = new Map(plans.map(value => [value.id, value.title]))
      const todos = docs.todos.todos.filter(value => value.parentId === null && (isToday(value, today, svc.zone, now)
        || live(value) && p.include_done === true && value.done && value.doneAt !== null && dayKey(value.doneAt, svc.zone) === today))
      const weekday = new Date(today + 'T00:00:00Z').getUTCDay()
      const weekStart = addDays(today, -((weekday + 6) % 7)), weekEnd = addDays(weekStart, 7)
      const habits = docs.todos.habits.filter(value => habitDue(value, weekday))
      const habitsDone = habits.filter(value => value.completedDates.includes(today) || value.frequencyKind === 'weeklyCount'
        && value.completedDates.filter(day => day >= weekStart && day < weekEnd).length >= Math.max(1, value.weeklyTarget))
      const earned = docs.rewards.ledger.filter(row => row.dayKey === today && row.kind === 'earn' && row.revokedAt === null)
      return { today, pending_count: todos.filter(value => !value.done).length,
        todos: todos.map(value => ({ id: value.id, text: value.text, done: value.done, pinned: value.pinned,
          ...(value.planId ? { plan_id: value.planId, plan_title: planTitles.get(value.planId) } : {}) })),
        active_plans_count: activePlans.length, active_plans: activePlans.map(value => ({ id: value.id, title: value.title, ...progress(value, docs.todos.todos) })),
        habits_done: habitsDone.length, habits_total: habits.length, reward_balance: rewardBalance(docs.rewards),
        reward_today_earned: earned.reduce((sum, value) => sum + value.pointsDelta, 0) }
    }),
    action('todo_add_task', '添加待办', '新建待办并安排日期或关联规划', {
      text: prop('string', '待办内容'), scope: { ...prop('string', '安排日期或待办池'), enum: ['day', 'backlog'] },
      day_offset: prop('integer', '日期偏移，0 为今天'), pinned: prop('boolean', '是否置顶'),
      plan_id: prop('string', '关联规划 ID'), plan_title: prop('string', '按标题查找规划'),
    }, async (p, svc) => {
      const { docs } = svc.snapshot()
      const today = dayKey(svc.clock(), svc.zone)
      const match = typeof p.plan_title === 'string' ? p.plan_title.toLowerCase().trim() : ''
      const planId = typeof p.plan_id === 'string' ? p.plan_id.trim() : ''
      const linked = docs.todos.plans.find(item => live(item) && (planId ? item.id === planId : match && item.title.toLowerCase().includes(match)))
      const scope = p.scope === 'backlog' ? 'backlog' : 'day'
      const target = scope === 'day' ? addDays(today, integer(p.day_offset ?? 0)) : null
      const item = await handlers(svc).saveTodo({ text: p.text, planScope: scope, pinned: p.pinned ?? false, planTarget: target, planId: linked?.id ?? null })
      return { id: item.id, text: item.text, scope: scope.toUpperCase(), target, ...(linked ? { plan_id: linked.id, plan_title: linked.title } : {}) }
    }, ['text']),
    action('todo_complete_task', '完成待办', '按 ID 或标题关键词完成一项待办并结算积分', { todo_id: prop('string', '待办 ID'), keyword: prop('string', '标题关键词') }, (p, svc) => {
      return svc.change((docs, _settings, now) => {
        const keyword = typeof p.keyword === 'string' ? p.keyword.trim().toLowerCase() : ''
        const taskId = typeof p.todo_id === 'string' ? p.todo_id.trim() : ''
        const task = docs.todos.todos.find(value => live(value) && !value.done && (taskId ? value.id === taskId : keyword && value.text.toLowerCase().includes(keyword)))
        if (!task) throw new Error('没有找到未完成的待办')
        const ids = new Set(docs.rewards.ledger.map(row => row.id))
        const result = toggleTodo(docs, task.id, now, svc.zone)
        const points_awarded = docs.rewards.ledger.reduce((sum, row) => row.revokedAt === null && !ids.has(row.id) ? sum + row.pointsDelta : sum, 0)
        return { id: result.id, text: result.text, done: result.done, points_awarded }
      }, true)
    }),
    action('plan_list', '查看个人规划', '列出独立规划及子规划', { include_done: includeDone }, (p, svc) => {
      const rows = svc.snapshot().docs.todos.plans.filter(value => live(value) && value.status !== 'archived')
      const plans = rows.filter(value => value.parentId === null && (p.include_done === true || !planDone(value)))
        .map(value => ({ id: value.id, title: value.title, done: planDone(value), period: value.periodKey ?? '', note: value.note,
          sub_plans: rows.filter(child => child.parentId === value.id).map(child => ({ id: child.id, title: child.title, done: planDone(child) })) }))
      return { total: plans.length, plans }
    }),
    action('thought_list', '查看思考主题', '返回思考主题及正文或摘要', { include_content: includeContent }, (p, svc) => {
      const thoughts = svc.snapshot().docs.thoughts.thoughts.filter(live).map(value => ({ id: value.id, title: value.title,
        pinned: value.pinned, preview: preview(value.content), updated_at: value.updatedAt, ...(p.include_content === false ? {} : { content: value.content }) }))
      return { total: thoughts.length, thoughts }
    }),
    action('journal_list', '查看日记', '按日期倒序查看最近日记', { include_content: includeContent, limit: prop('integer', '返回条数，默认 20') }, (p, svc) => {
      const entries = svc.snapshot().docs.journals.entries.filter(live).slice(0, Math.max(1, Math.min(100, integer(p.limit ?? 20))))
        .map(value => ({ id: value.id, date: value.dateKey, title: value.title, mood: value.mood ? moodLabels[value.mood] : '',
          preview: preview(value.content), ...(p.include_content === false ? {} : { content: value.content }) }))
      return { total: entries.length, entries }
    }),
    action('journal_save', '保存日记', '新建或更新日记，可指定日期与心情', { entry_id: prop('string', '待更新的日记 ID'),
      date: prop('string', '日期 YYYY-MM-DD，默认今天'), title: prop('string', '一句话标题'), content,
      mood: { ...prop('string', '心情标签'), enum: ['fulfilled', 'calm', 'happy', 'tired', 'lost'] },
    }, async (p, svc) => {
      const translatedMood = Object.entries(moodLabels).find(([, label]) => label === p.mood)?.[0]
      const journal = await handlers(svc).saveJournal(Object.fromEntries(Object.entries({ id: p.entry_id, dateKey: p.date, title: p.title,
        content: p.content, mood: translatedMood ?? p.mood }).filter(([, value]) => value !== undefined)))
      return { id: journal.id, date: journal.dateKey, mood: journal.mood ? moodLabels[journal.mood] : '' }
    }, ['content']),
  ]
}

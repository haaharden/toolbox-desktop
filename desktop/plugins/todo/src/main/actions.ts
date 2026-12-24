import type { PluginAction } from '@toolbox/sdk'
import { addDays, dayKey, isToday } from '../dates'
import { activeIdeas, integer, live, moodLabels, planDone, record } from '../model'
import type { Extensions, Plan, Todo } from '../model'
import { rewardBalance } from './rewards'
import { habitDue, toggleTodo } from './state'
import type { TodoService } from './service'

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

const prop = (type: string, description: string) => ({ type, description })
export function pluginActions(getService: () => TodoService): PluginAction[] {
  const action = (id: string, title: string, description: string, properties: Extensions,
    execute: (p: Extensions, svc: TodoService) => unknown, required: string[] = []): PluginAction => ({
    id, title, description, paramsSchema: { type: 'object', properties, required }, execute: value => execute(record(value ?? {}), getService()),
  })
  const includeDone = prop('boolean', '包含已完成，默认 false')
  const includeContent = prop('boolean', '返回完整正文，默认 true')
  const content = prop('string', '日记正文')
  return [
    action('todo_list_today', '查看今日待办', '列出今日待办、遗留待办、习惯及进行中的规划和积分余额', { include_done: includeDone }, (p, svc) => {
      const { docs } = svc.view()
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
          priority: value.priority, energy: value.energy, time_slot: value.timeSlot, next_step: value.nextStep, focus_order: value.focusOrder,
          ...(value.planId && planTitles.has(value.planId) ? { plan_id: value.planId, plan_title: planTitles.get(value.planId) } : {}) })),
        active_plans_count: activePlans.length, active_plans: activePlans.map(value => ({ id: value.id, title: value.title, ...progress(value, docs.todos.todos) })),
        habits_done: habitsDone.length, habits_total: habits.length,
        ...(!svc.workOnly && !svc.lifeOnly ? { reward_balance: rewardBalance(docs.rewards),
          reward_today_earned: earned.reduce((sum, value) => sum + value.pointsDelta, 0) } : {}) }
    }),
    action('todo_add_task', '添加待办', '新建待办并安排日期或关联规划', {
      text: prop('string', '待办内容'), scope: { ...prop('string', '安排日期或待办池'), enum: ['day', 'backlog'] },
      day_offset: prop('integer', '日期偏移，0 为今天'), pinned: prop('boolean', '是否置顶'),
      plan_id: prop('string', '关联规划 ID'), plan_title: prop('string', '按标题查找规划'),
      priority: { ...prop('string', '优先级'), enum: ['p0', 'p1', 'p2', 'p3'] },
      energy: { ...prop('string', '脑力需求'), enum: ['deep', 'steady', 'quick'] },
      next_step: prop('string', '最小第一步'),
    }, async (p, svc) => {
      const { docs } = svc.view()
      const today = dayKey(svc.clock(), svc.zone)
      const match = typeof p.plan_title === 'string' ? p.plan_title.toLowerCase().trim() : ''
      const planId = typeof p.plan_id === 'string' ? p.plan_id.trim() : ''
      const linked = docs.todos.plans.find(item => live(item) && (planId ? item.id === planId : match && item.title.toLowerCase().includes(match)))
      const scope = p.scope === 'backlog' ? 'backlog' : 'day'
      const target = scope === 'day' ? addDays(today, integer(p.day_offset ?? 0)) : null
      const item = await svc.rpc.saveTodo({ text: p.text, planScope: scope, pinned: p.pinned ?? false, planTarget: target, planId: linked?.id ?? null,
        ...(p.priority !== undefined ? { priority: p.priority } : {}), ...(p.energy !== undefined ? { energy: p.energy } : {}),
        ...(p.next_step !== undefined ? { nextStep: p.next_step } : {}) })
      return { id: item.id, text: item.text, scope: scope.toUpperCase(), target, ...(linked ? { plan_id: linked.id, plan_title: linked.title } : {}) }
    }, ['text']),
    action('todo_complete_task', '完成待办', '按 ID 或标题关键词完成一项待办并结算积分', { todo_id: prop('string', '待办 ID'), keyword: prop('string', '标题关键词') }, (p, svc) => {
      return svc.change((docs, _settings, now) => {
        const keyword = typeof p.keyword === 'string' ? p.keyword.trim().toLowerCase() : ''
        const taskId = typeof p.todo_id === 'string' ? p.todo_id.trim() : ''
        const task = svc.view().docs.todos.todos.find(value => live(value) && !value.done && (taskId ? value.id === taskId : keyword && value.text.toLowerCase().includes(keyword)))
        if (!task) throw new Error('没有找到未完成的待办')
        const ids = new Set(docs.rewards.ledger.map(row => row.id))
        const result = toggleTodo(docs, task.id, now, svc.zone)
        const points_awarded = docs.rewards.ledger.reduce((sum, row) => row.revokedAt === null && !ids.has(row.id) ? sum + row.pointsDelta : sum, 0)
        return { id: result.id, text: result.text, done: result.done, points_awarded }
      }, item => item.id)
    }),
    action('plan_list', '查看个人规划', '列出独立规划及子规划', { include_done: includeDone }, (p, svc) => {
      const rows = svc.view().docs.todos.plans.filter(value => live(value) && value.status !== 'archived')
      const plans = rows.filter(value => value.parentId === null && (p.include_done === true || !planDone(value)))
        .map(value => ({ id: value.id, title: value.title, done: planDone(value), period: value.periodKey ?? '', note: value.note,
          sub_plans: rows.filter(child => child.parentId === value.id).map(child => ({ id: child.id, title: child.title, done: planDone(child) })) }))
      return { total: plans.length, plans }
    }),
    action('thought_list', '查看思考主题', '返回思考主题及正文或摘要', { include_content: includeContent }, (p, svc) => {
      const thoughts = svc.view().docs.thoughts.thoughts.filter(live).map(value => {
        const ideas = activeIdeas(value)
        return { id: value.id, title: value.title, pinned: value.pinned, idea_count: ideas.length,
          preview: preview(ideas[0]?.content ?? value.content), updated_at: value.updatedAt,
          ...(p.include_content === false ? {} : { content: value.content, ideas }) }
      })
      return { total: thoughts.length, thoughts }
    }),
    action('journal_list', '查看日记', '按日期倒序查看最近日记', { include_content: includeContent, limit: prop('integer', '返回条数，默认 20') }, (p, svc) => {
      const entries = svc.view().docs.journals.entries.filter(live).slice(0, Math.max(1, Math.min(100, integer(p.limit ?? 20))))
        .map(value => ({ id: value.id, date: value.dateKey, title: value.title, mood: value.mood ? moodLabels[value.mood] : '',
          energy_level: value.energyLevel, tomorrow_one_thing: value.tomorrowOneThing,
          preview: preview(value.content), ...(p.include_content === false ? {} : { content: value.content }) }))
      return { total: entries.length, entries }
    }),
    action('journal_save', '保存日记', '新建或更新日记，可指定日期与心情', { entry_id: prop('string', '待更新的日记 ID'),
      date: prop('string', '日期 YYYY-MM-DD，默认今天'), title: prop('string', '一句话标题'), content,
      mood: { ...prop('string', '心情标签'), enum: ['fulfilled', 'calm', 'happy', 'tired', 'lost'] },
      energy_level: { ...prop('integer', '精力（1–5）'), minimum: 1, maximum: 5 },
      tomorrow_one_thing: prop('string', '明天最重要的一件事'),
    }, async (p, svc) => {
      if (svc.workOnly) throw Error('当前视图不可用')
      const translatedMood = Object.entries(moodLabels).find(([, label]) => label === p.mood)?.[0]
      const journal = await svc.rpc.saveJournal(Object.fromEntries(Object.entries({ id: p.entry_id, dateKey: p.date, title: p.title,
        content: p.content, mood: translatedMood ?? p.mood, energyLevel: p.energy_level, tomorrowOneThing: p.tomorrow_one_thing }).filter(([, value]) => value !== undefined)))
      return { id: journal.id, date: journal.dateKey, mood: journal.mood ? moodLabels[journal.mood] : '' }
    }, ['content']),
  ]
}

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { documents, settingsDecoder, type Snapshot } from '../plugins/todo/src/model'
import { taskForm, TodoFields } from '../plugins/todo/src/ui/editors'
import { available, domainOrder, primaryDomains } from '../plugins/todo/src/ui/navigation'
import { DotConnection, recentUpdates } from '../plugins/todo/src/ui/DotConnection'
import { collectItems } from '../plugins/todo/src/ui/commandPalette'
import { hiddenIds, visibleState } from '../plugins/todo/src/contracts/visibility'
import { FocusWidget } from '../plugins/todo/src/ui/focusTimer'
import { Tasks, type QuickReminder } from '../plugins/todo/src/ui/tasks'

it('preserves the rail order and the visibility limits of both legacy projections', () => {
  const visible = (tasksFolded: boolean, lifeOnly = false) => primaryDomains
    .filter(page => available(page.id, { tasksFolded, lifeOnly })).map(page => page.title)
  expect(visible(false)).toEqual(['待办', '规划', '思考', '专注', '回顾', '文章', 'SIBO'])
  expect(visible(true)).toEqual(['待办', '规划', '专注'])
  expect(visible(false, true)).toEqual(['待办', '规划', '专注', '回顾', 'SIBO'])
  expect(available('points', { tasksFolded: true })).toBe(false)
  expect(available('dot', { tasksFolded: true })).toBe(true)
  expect(domainOrder(['focus', 'more', 'plans', 'points', 'focus', 7])).toEqual(
    ['focus', 'plans', 'tasks', 'thinking', 'reflections', 'articles', 'meals'])
  expect(domainOrder({})).toEqual(domainOrder())
})

it('searches current reading text, memos and reviews, and removes hidden records and Dot history from restricted views', () => {
  const state = snapshot()
  const versions = [
    { id: 'v1', summary: '旧版本', at: 15 },
    { id: 'v2', summary: '预订旅馆', detail: '避开旺季', next: '查询车票', at: 25 },
  ]
  state.docs.todos = documents.todos({
    todos: [{ id: 'todo', text: '旅行清单', hideable: true, createdAt: 1 }],
    plans: [{ id: 'plan', title: '度假', createdAt: 1, planGroup: 'personal', readings: versions }],
    memos: [{ id: 'memo', content: '旅行随记', createdAt: 1 }],
  })
  state.docs.thoughts = documents.thoughts({ thoughts: [
    { id: 'topic', title: '摄影', createdAt: 1, readings: [{ id: 'v3', summary: '租相机', next: '预约', at: 40 }] },
    { id: 'deleted', title: '删除的内容', createdAt: 1, deletedAt: 2, readings: versions },
  ] })
  state.docs.journals = documents.journals({ entries: [{ id: 'review', dateKey: state.today, content: '今天出发', createdAt: 1 }] })
  let opened = ''
  const noop = () => {}
  const actions = { newTodo: noop, newPlan: noop, newThought: noop, navigate: noop, startFocus: noop, syncCloud: noop,
    openTodo: noop, openPlan: noop, openThought: noop, openReview: (day: string) => { opened = day } }
  const items = collectItems(state, actions)
  expect(items.find(item => item.id === 'plan:plan')?.searchText).toMatch(/预订旅馆\n避开旺季\n查询车票/)
  expect(items.find(item => item.id === 'thought:topic')?.searchText).toContain('预约')
  expect(items.find(item => item.id === 'memo:memo')?.searchText).toContain('旅行随记')
  items.find(item => item.id === 'review:review')?.run()
  expect(opened).toBe(state.today)
  expect(recentUpdates(state).map(update => update.current.id)).toEqual(['v3', 'v2'])
  const markup = (state: Snapshot) => renderToStaticMarkup(createElement(DotConnection, {
    state, call: async () => {}, openPlan: noop, openThought: noop,
  }))
  expect(markup(state)).toContain('预订旅馆')
  state.settings.tasksFolded = true
  expect(markup(state)).not.toMatch(/data-dot-updates|预订旅馆|租相机|textarea/)
  const redacted = visibleState(state, hiddenIds(state.docs.todos))
  expect(JSON.stringify(collectItems(redacted, actions))).not.toMatch(/旅行清单|度假|预订旅馆|租相机|预约|旅行随记|今天出发|删除的内容/)
})

function snapshot(): Snapshot {
  const today = '2026-12-26'
  return {
    today, quickAdd: 0, revision: 1, focusHudHidden: false, canUndo: false,
    settings: settingsDecoder({}), dueAlerts: { todos: [], habits: [], reflection: null },
    docs: {
      todos: documents.todos({ todos: [
        { id: 'open', text: '整理书桌', createdAt: 1, planScope: 'day', planTarget: today, rewardPoints: 8 },
      ] }),
      focus: documents.focus({}), thoughts: documents.thoughts({}), journals: documents.journals({}),
      rewards: documents.rewards({}),
    },
  }
}

it('offers focus for the chosen task and an optional reminder without resting timers or scores', () => {
  const state = snapshot()
  const noop = () => {}
  const render = (selection?: QuickReminder) => renderToStaticMarkup(createElement(Tasks, {
    state, call: async () => {}, open: noop, openDrawer: noop, input: { current: null }, range: 'today',
    onRange: noop, draft: '洗衣服', onDraft: noop, selection, onReminder: noop, openPlans: noop, focusRequest: 0,
  }))
  const idle = render()
  expect(idle).toContain('data-open-plans')
  expect(idle).toContain('data-todo-start-five')
  expect(idle).toContain('data-quick-set-reminder')
  expect(idle).not.toMatch(/quickReminderTime|data-quick-points|data-quick-balance|data-todo-focus-compact|data-focus-toggle|积分/)
  const scheduled = render({ date: state.today, time: '11:30' })
  expect(scheduled).toContain('quickReminderTime')
  expect(scheduled).toContain('清除提醒')
  const now = Date.now()
  const timer = (compact = false, privacyPeek = false) => renderToStaticMarkup(createElement(FocusWidget, {
    state, compact, privacyPeek, call: async () => {},
  }))
  expect(timer().match(/data-focus-minutes="[^"]+"/g)).toEqual(
    ['5','25','up','custom'].map(value => 'data-focus-minutes="' + value + '"'))
  expect(timer()).not.toMatch(/积分|评价|计入专注|<dialog/)
  const owner = state.docs.todos.todos[0]!
  owner.hideable = true
  state.settings.taskFocus = { id: 'task-session', todoId: owner.id }
  state.docs.focus = documents.focus({ sessions: [{ id: 'task-session', kind: 'focus', startedAt: now,
    endsAt: now + 300_000, updatedAt: now, opId: 'operation', revision: 1, minutes: 5, restrict: false, endedAt: null }] })
  expect(render()).toContain('data-todo-focus-active')
  expect(timer(true)).toContain('整理书桌')
  expect(timer(true, true)).not.toContain('整理书桌')
  expect(timer(true)).toContain('data-focus-end')
  expect(timer(true)).not.toContain('data-start-five-strip')
  expect(visibleState(state, hiddenIds(state.docs.todos)).settings.taskFocus).toBeUndefined()
  state.docs.focus = documents.focus({})
  delete state.settings.taskFocus
  state.settings.startFiveSessions = [{
    id: 'timer', todoId: 'open', status: 'running', startedAt: now, endsAt: now + 300_000, completedAt: null, formalFocus: false,
  }]
  const active = render()
  expect(active).toContain('data-todo-focus-compact')
  expect(active).toContain('data-start-five-strip')
  expect(active).toContain('data-todo-focus-active')
  expect(active).not.toContain('data-todo-start-five')
})

it('does not schedule an unsolicited reminder or reset a hidden completion reward', () => {
  const state = snapshot()
  const fields = renderToStaticMarkup(createElement(TodoFields, { state }))
  expect(fields).toContain('提醒时间')
  expect(fields).not.toMatch(/name="strongAlert"|name="rewardPoints"|重复提醒/)
  const form = new FormData()
  form.set('text', '整理书架')
  form.set('planTarget', state.today)
  form.set('reminderTime', '')
  expect(taskForm(form, state.today, state.docs.todos.todos[0])).toEqual({ text: '整理书架' })
  form.set('reminderTime', '11:30')
  expect(taskForm(form, state.today)).toMatchObject({ reminder: { date: state.today, time: '11:30' } })
})

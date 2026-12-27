import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { documents, settingsDecoder, type Snapshot } from '../plugins/todo/src/model'
import { taskForm, TodoFields } from '../plugins/todo/src/ui/editors'
import { available, moreDomains, primaryDomain, primaryDomains } from '../plugins/todo/src/ui/navigation'
import { Tasks, type QuickReminder } from '../plugins/todo/src/ui/tasks'

it('keeps secondary tools reachable without exposing private pages in a restricted mode', () => {
  const visible = (tasksFolded: boolean, lifeOnly = false) => {
    const settings = { tasksFolded, lifeOnly }
    return [
      primaryDomains.filter(page => available(page.id, settings)).map(page => page.title),
      moreDomains.filter(page => available(page.id, settings)).map(page => page.id),
    ]
  }
  expect(visible(false)).toEqual([['今天', '思考', '更多'], ['plans', 'focus', 'meals', 'reflections', 'articles', 'points']])
  expect(visible(true)).toEqual([['今天', '更多'], ['plans', 'focus']])
  expect(visible(false, true)).toEqual([['今天', '更多'], ['plans', 'focus', 'meals', 'reflections', 'points']])
  for (const item of primaryDomains) expect(primaryDomain(item.id)).toBe(item.id)
  for (const item of moreDomains) expect(primaryDomain(item.id)).toBe('more')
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

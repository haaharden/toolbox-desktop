import { expect, it } from 'vitest'
import { dayKey } from '../plugins/todo/src/dates'
import { decodeDocument } from '../plugins/todo/src/model'
import { reviewActivity } from '../plugins/todo/src/ui/reviewActivity'

const time = new Date(2026, 11, 10, 12).getTime()
const date = dayKey(time)

it('keeps recurring completions and imported doneAt without duplicating or reviving revoked events', () => {
  const todos = decodeDocument('todos', {
    todos: ['a', 'b', 'c', 'd'].map(id => ({ id, text: id, done: true, doneAt: time, deletedAt: id === 'd' ? time : null })),
    completions: ['a', 'a', 'c', 'd', 'hidden'].map((todoId, i) => ({
      id: 'e' + i, todoId, text: 'event' + i, time, revision: time + i, zone: 'Asia/Shanghai', revokedAt: todoId === 'c' ? time : null,
    })),
  })
  const before = structuredClone(todos)
  const review = reviewActivity({ todos, thoughts: decodeDocument('thoughts', {}) })
  expect(review.get(date)?.completed).toEqual(['event0', 'event1', 'b'])
  expect(todos).toEqual(before)
})

it('uses one daily Dot revision, respects restored originals and keeps past summaries on the correct day', () => {
  const later = time + 86400000
  const readings = [
    { id: 'a', at: time, summary: '早期' },
    { id: 'b', at: time, summary: '当天结论' },
    { id: 'c', at: later, summary: '次日草稿' },
    { id: 'd', at: later + 1, summary: '', restoreOf: '@original' },
  ]
  const source = { id: 't', title: '记录', createdAt: time, updatedAt: time, readings }
  const review = reviewActivity({
    todos: decodeDocument('todos', { plans: [source] }),
    thoughts: decodeDocument('thoughts', { thoughts: [{ ...source, ideas: [{ id: 'i', createdAt: later, updatedAt: later, content: '另一个想法' }] }] }),
  })
  expect(review.get(date)?.plans).toEqual(['记录。当天结论'])
  expect(review.get(date)?.thoughts).toEqual(['记录。当天结论'])
  expect(review.get(dayKey(later))).toEqual({ completed: [], plans: [], thoughts: ['记录'] })
})

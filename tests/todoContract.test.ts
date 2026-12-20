import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodeDocument, defaultFitnessGoal, defaultMealReward, defaultPointsRules, documentKeys, pointsRules } from '../plugins/todo/src/model'
import type { DocumentKey, Documents } from '../plugins/todo/src/model'
import { canonical, equivalentForUpload, forCloud, merge, preserveLocalFold } from '../plugins/todo/src/main/merge'
import { rewardBalance } from '../plugins/todo/src/main/rewards'
import { postpone, toggleTodo } from '../plugins/todo/src/main/state'

interface MergeCase { left: unknown; right: unknown; expected: unknown }
interface Fixture extends MergeCase {
  nowMs: number
  thoughts: MergeCase
  journals: MergeCase
  todos: MergeCase
  reflectionReminderCases?: (MergeCase & { name: string })[]
  cases?: (MergeCase & { name: string })[]
  ledgerSeries: { idPrefix: string; idDigits: number; entry: object; left: number[]; right: number[]; expected: number[] }
  expectedBalance: number
  deliveryOrder: { earlier: unknown; later: unknown; undo: unknown; expected: unknown; expectedBalance: number }
  initial: unknown
  localTimeZone: string
  manualToggleId: string
  lastChildToggleId: string
  expectedNextAt: number
}
const directory = new URL('../contract/golden/', import.meta.url)
const names = readdirSync(directory).filter(name => name.endsWith('.json')).sort()

function check(key: DocumentKey, fixture: MergeCase, now: number) {
  const expected = decodeDocument(key, fixture.expected)
  expect(merge(key, fixture.left, fixture.right, now)).toEqual(expected)
  expect(merge(key, fixture.right, fixture.left, now)).toEqual(expected)
  expect(merge(key, expected, expected, now)).toEqual(expected)
}
function expand(fixture: Fixture, key: keyof MergeCase) {
  const { ledgerSeries } = fixture
  const [start, end] = ledgerSeries[key]
  if (start === undefined || end === undefined) throw new Error('Missing golden interval')
  const document = decodeDocument('rewards', fixture[key])
  const rows = Array.from({ length: end - start + 1 }, (_, index) => ({ ...ledgerSeries.entry,
    id: ledgerSeries.idPrefix + String(start + index).padStart(ledgerSeries.idDigits, '0') }))
  return { ...document, ledger: [...document.ledger, ...rows] }
}

describe('shared mobile/Desktop Todo goldens', () => {
  it('runs all twelve checked-in JSON fixtures', () => expect(names).toHaveLength(12))
  it.each(names)('%s', name => {
    const fixture: Fixture = JSON.parse(readFileSync(new URL(name, directory), 'utf8'))
    if (name === 'points-rules-v2.json') {
      expect(JSON.stringify(pointsRules(fixture))).toBe(JSON.stringify(defaultPointsRules()))
      return
    }
    const now = fixture.nowMs
    if (name === 'repeating-parent-subtasks.json') {
      const expected = decodeDocument('todos', fixture.expected)
      for (const id of [fixture.manualToggleId, fixture.lastChildToggleId]) {
        const docs = Object.fromEntries(documentKeys.map(key => [key, decodeDocument(key, key === 'todos' ? fixture.initial : {})])) as Documents
        toggleTodo(docs, id, now, fixture.localTimeZone)
        expect({...docs.todos,completions:[]}).toEqual(expected)
        expect(docs.todos.completions.some(e=>e.todoId==='parent' && !e.revokedAt)).toBe(true)
        expect(docs.todos.todos.find(item => item.id === fixture.manualToggleId)?.reminder?.nextAt).toBe(fixture.expectedNextAt)
      }
    } else if (name === 'daily-reflection-checkins.json') {
      check('journals', fixture.journals, now)
      for (const subcase of fixture.cases ?? []) check('journals', subcase, now)
    } else if (name === 'ergonomic-fields-merge.json' || name === 'custom-points-reflections.json') {
      for (const key of ['todos', 'journals'] as const) check(key, fixture[key], now)
      for (const reminderCase of fixture.reflectionReminderCases ?? []) check('journals', reminderCase, now)
    } else if (name === 'thought-journal-merge.json') {
      for (const key of ['thoughts', 'journals'] as const) check(key, fixture[key], now)
    } else if (name === 'meal-fitness-points.json') {
      const mf = JSON.parse(readFileSync(new URL(name, directory), 'utf8'))
      const legacy = decodeDocument('rewards', mf.legacyCompatibility.input)
      expect(legacy.mealReward ?? defaultMealReward()).toEqual(mf.legacyCompatibility.expectedMealReward)
      expect(legacy.fitnessGoal ?? defaultFitnessGoal()).toEqual(mf.legacyCompatibility.expectedFitnessGoal)
      expect(legacy.settledFitnessWeeks ?? []).toEqual(mf.legacyCompatibility.expectedSettledFitnessWeeks)
      check('rewards', mf.mergeCase, now)
      expect(rewardBalance(merge('rewards', mf.mergeCase.left, mf.mergeCase.right, now))).toBe(mf.mergeCase.expectedBalance)
      const clamped = decodeDocument('rewards', mf.boundaryClampCase.input)
      expect(clamped.mealReward?.points).toBe(mf.boundaryClampCase.expectedMealPoints)
      expect(clamped.fitnessGoal).toEqual(mf.boundaryClampCase.expectedFitnessGoal)
      expect(clamped.settledFitnessWeeks).toEqual(mf.boundaryClampCase.expectedSettledFitnessWeeks)
    } else if (name === 'reward-ledger-cap.json') {
      const [left, right, expected] = (['left', 'right', 'expected'] as const).map(key => expand(fixture, key))
      check('rewards', { left, right, expected }, now)
      expect(rewardBalance(merge('rewards', left, right, now))).toBe(fixture.expectedBalance)
      const { earlier, later, undo, expected: delivery, expectedBalance } = fixture.deliveryOrder
      for (const [a, b, c] of [[earlier, later, undo], [undo, later, earlier], [later, earlier, undo], [later, undo, earlier], [earlier, undo, later], [undo, earlier, later]]) {
        const result = merge('rewards', merge('rewards', a, b, now), c, now)
        expect(result).toEqual(decodeDocument('rewards', delivery))
        expect(rewardBalance(result)).toBe(expectedBalance)
      }
    } else check('todos', fixture, now)
  })
})

it('sorts canonical keys by UTF-16, excludes extensions from break ties, and protects v6 links', () => {
  expect(canonical({ 2: 'b', 10: 'a', '𐀀': '\b\n"', '\uE000': '原文' })).toBe('{"10":"a","2":"b","𐀀":"\\b\\n\\\"","":"原文"}')
  const left = { version: 5, todos: [{ id: 'a', text: 'Old', updatedAt: 20, future: 'keep' }], habits: [{ id: 'h', name: 'H', updatedAt: 30 }] }
  const right = { version: 6, todos: [{ id: 'a', text: 'Word', updatedAt: 10, planId: 'p' }], habits: [{ id: 'h', name: 'h', planId: 'p' }] }
  const result = merge('todos', left, right, 1000)
  expect(result.todos[0]).toMatchObject({ text: 'Old', planId: 'p', future: 'keep' })
  expect(result.habits[0]?.planId).toBe('p')
  const cleared = { todos: [{ id: 'a', text: 'Old', updatedAt: 21 }] }
  expect(merge('todos', result, cleared, 1000).todos[0]?.planId).toBeNull()
  const tie = merge('todos', { todos: [{ id: 't', text: 'A', extension: 'zzz' }] }, { todos: [{ id: 't', text: 'Z', peer: ['hello'] }] }, 1000)
  expect(tie.todos[0]).toMatchObject({ text: 'Z', extension: 'zzz', peer: ['hello'] })
})

it.each([
  { kind: 'none', left: 900, right: null, expected: null },
  { kind: 'daily', left: 900, right: 1200, expected: 1200 },
])('merges $kind nextAt at equal delivery timestamps and carries unknown fields from both copies', ({ kind, left, right, expected }) => {
  const base = { id: 'task', text: 'Scheduled', updatedAt: 500 }
  const schedule = { date: '2026-12-05', time: '12:00', repeat: { kind }, lastFiredAt: 100 }
  const a = { todos: [{ ...base, reminder: { ...schedule, nextAt: left, leftExtension: true } }] }
  const b = { todos: [{ ...base, reminder: { ...schedule, nextAt: right, rightExtension: true } }] }
  const result = merge('todos', a, b, 1_000)
  expect(result.todos[0]?.reminder).toMatchObject({ nextAt: expected, leftExtension: true, rightExtension: true })
  expect(merge('todos', b, a, 1_000)).toEqual(result)
  expect(merge('todos', result, result, 1_000)).toEqual(result)
})

it('retains cutoff tombstones and keeps folding device-local', () => {
  const now = 3_000_000_000
  const cutoff = now - 30 * 86_400_000
  const local = decodeDocument('todos', { inboxCollapsed: true, categories: [{ id: 'a', name: 'A', collapsed: true }] })
  const remote = decodeDocument('todos', { categories: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B', collapsed: true }],
    todos: [{ id: 'old', text: 'old', deletedAt: cutoff - 1 }, { id: 'keep', text: 'keep', deletedAt: cutoff }] })
  const result = merge('todos', local, remote, now)
  expect(result.todos.map(item => item.id)).toEqual(['keep'])
  expect(preserveLocalFold(result, local).categories.map(item => item.collapsed)).toEqual([true, false])
  expect(forCloud('todos', result, remote).categories.map(item => item.collapsed)).toEqual([false, true])
  expect(equivalentForUpload('todos', preserveLocalFold(result, local), forCloud('todos', result, remote))).toBe(true)
})

it('postpones a fired repeat on the same day, drops old one-shots and keeps future reminder clock times', () => {
  const now = Date.parse('2026-12-05T12:00:00Z')
  const docs = decodeDocument('todos', { todos: [
    { id: 'repeat', text: 'repeat', reminder: { date: '2026-12-01', time: '10:00', timeZone: 'UTC', lastFiredAt: now - 7_200_000,
      nextAt: now + 22 * 3_600_000, repeat: { kind: 'daily' } } },
    { id: 'old', text: 'old', reminder: { date: '2026-12-01', time: '10:00', timeZone: 'UTC' } },
    { id: 'future', text: 'future', reminder: { date: '2026-12-07', time: '08:00', timeZone: 'America/New_York' } },
    { id: 'too-late', text: 'too late today', reminder: { date: '2026-12-07', time: '08:00', timeZone: 'UTC' } },
  ] })
  postpone(docs, docs.todos.map(value => value.id), now, 'UTC')
  expect(docs.todos[0]?.reminder).toMatchObject({ date: '2026-12-01', lastFiredAt: null, nextAt: now - 7_200_000 })
  expect(docs.todos[1]?.reminder).toBeNull()
  expect(docs.todos[2]?.reminder).toMatchObject({ date: '2026-12-05', time: '08:00', nextAt: now + 3_600_000 })
  expect(docs.todos[3]?.reminder).toMatchObject({ date: '2026-12-05', nextAt: null })
})

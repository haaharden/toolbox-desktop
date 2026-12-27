import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { thoughtEntries } from '../plugins/todo/src/domain/thoughtHistory'
import { documents, memo, settingsDecoder, thought, type Snapshot } from '../plugins/todo/src/model'
import { Thinking } from '../plugins/todo/src/ui/domains'

it('reads legacy questions and Markdown in one timeline without changing their IDs or text', () => {
  const raw = '开头\r\n\r\n## 同名分节\r\n\r\n### 子标题\r\n保留  空格\r\n'
  const topics = [thought({ id: 'p', createdAt: 3, title: '置顶', pinned: true }),
    thought({ id: 't', createdAt: 10, title: '草稿', content: raw }),
    thought({ id: 'gone', createdAt: 12, deletedAt: 20, title: '删除' })]
  const notes = [memo({ id: 'q', createdAt: 15, content: '是否要等？\n明天再确认' }),
    memo({ id: 'old', createdAt: 14, archived: true, content: '旧问题' }),
    memo({ id: 'drop', createdAt: 12, deletedAt: 25, content: '删除' })]
  const before = structuredClone({ topics, notes })
  const list = (query = '', archived = false) => thoughtEntries(topics, notes, query, archived)
  expect(list().map(row => row.key)).toEqual(['p', 'memo:q', 't'])
  expect(list()[1]).toMatchObject({ title: '是否要等？', preview: '明天再确认', item: { id: 'q' } })
  expect(list('子标题')[0]?.item.content).toBe(raw)
  expect(list('问题')[0]?.key).toBe('memo:old')
  expect(list('删除', true)).toEqual([])
  expect(list('', true).map(row => row.key)).toEqual(['p', 'memo:q', 'memo:old', 't'])
  expect({ topics, notes }).toEqual(before)
})

it('uses the newest summary as preview but searches original text, ideas, older revisions and open questions', () => {
  const row = thought({ id: 't', createdAt: 1, title: '选择', content: '最初的理由',
    ideas: [{ id: 'm', createdAt: 2, content: '考虑明年' }, { id: 'n', createdAt: 4, content: '过期', deletedAt: 5 }],
    readings: [
      { id: 'dot-a', at: 10, summary: '当时的结论' },
      { id: 'local-b', at: 20, summary: '新结论', detail: '比较价格', next: '还要继续吗' },
    ] })
  const notes = [memo({ id: 'a', createdAt: 18, content: '第二条' })]
  const list = (query = '') => thoughtEntries([row], notes, query, false)
  expect(list()[0]).toMatchObject({ key: 't', preview: '新结论', at: 20 })
  for (const word of ['最初', '考虑', '当时', '价格', '继续', 'dot']) expect(list(word)[0]?.key).toBe('t')
  expect(list('过期')).toEqual([])
  const restored = thought({ ...row, readings: [{ id: 'local-c', at: 25, summary: '', restoreOf: '@original' }, ...row.readings!] })
  expect(thoughtEntries([restored], notes, '', false)[0]).toMatchObject({ key: 't', preview: '考虑明年', at: 25 })
})

it('renders the conclusion before its evidence, with folded sources and only live linked tasks', () => {
  const state: Snapshot = {
    today: '2026-12-27', quickAdd: 0, revision: 1, focusHudHidden: false, canUndo: false,
    settings: settingsDecoder({}), dueAlerts: { todos: [], habits: [], reflection: null },
    docs: {
      todos: documents.todos({ todos: [
        { id: 'task', text: '确认报名', createdAt: 1 },
        { id: 'drop', text: '过期待办', createdAt: 1, deletedAt: 2 },
      ] }),
      thoughts: documents.thoughts({ thoughts: [{
        id: 't', createdAt: 1, title: '去哪里旅行', content: '## 初步想法\n### 旧标题\n<aside>保留原样</aside>',
        readings: [{ id: 'dot-a', at: 10, summary: '去海边', detail: '距离合适', next: '住在哪里？', links: ['drop', 'task'] }],
      }] }),
      focus: documents.focus({}), journals: documents.journals({}), rewards: documents.rewards({}),
    },
  }
  const noop = () => {}
  const html = renderToStaticMarkup(createElement(Thinking, {
    state, selected: 't', call: async () => {}, onSelect: noop, open: noop, ideaDrafts: { drafts: new Map(), update: noop },
  }))
  expect(html).toMatch(/Dot 整理[\s\S]+目前的结论[\s\S]+去海边[\s\S]+距离合适[\s\S]+住在哪里？[\s\S]+确认报名/)
  expect(html).toMatch(/<details(?![^>]* open)[^>]*>[\s\S]+旧标题[\s\S]+&lt;aside&gt;保留原样/)
  expect(html).not.toMatch(/待思考的问题|子主题|过期待办|<textarea/)
})

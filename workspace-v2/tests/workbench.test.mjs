import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../knowledge.js'
import '../workbench.js'

const K = globalThis.ToolboxKnowledge
const WB = globalThis.ToolboxWorkbench

test('workbench split tree handles horizontal, vertical, nested splits, flattening and clean collapse', () => {
  const t1 = WB.makeTab('note', { noteId: 'n1' })
  const t2 = WB.makeTab('note', { noteId: 'n2' })
  const t3 = WB.makeTab('note', { noteId: 'n3' })
  const g1 = WB.makeGroup([t1])

  // Split right -> 2 horizontal panes
  const r1 = WB.splitGroupInTree(g1, g1.id, 'right', t2)
  assert.equal(r1.root.type, 'split')
  assert.equal(r1.root.dir, 'h')
  assert.equal(WB.allGroups(r1.root).length, 2)

  // Split second pane bottom -> nested vertical split
  const r2 = WB.splitGroupInTree(r1.root, r1.group.id, 'bottom', t3)
  assert.equal(WB.allGroups(r2.root).length, 3)
  assert.equal(r2.root.children[1].type, 'split')
  assert.equal(r2.root.children[1].dir, 'v')

  // Closing last tab in nested pane unwraps the vertical split back to 2 horizontal panes
  const c1 = WB.closeTabInTree(r2.root, r2.group.id, t3.id)
  assert.equal(WB.allGroups(c1.root).length, 2)
  assert.equal(c1.root.type, 'split')
  assert.equal(c1.root.dir, 'h')

  // Closing last tab in second horizontal pane collapses back to single group
  const c2 = WB.closeTabInTree(c1.root, r1.group.id, t2.id)
  assert.equal(c2.root.type, 'group')
  assert.equal(c2.root.tabs[0].noteId, 'n1')

  // Closing last tab in final group replaces with an empty start tab
  const c3 = WB.closeTabInTree(c2.root, c2.root.id, t1.id)
  assert.equal(c3.root.type, 'group')
  assert.equal(c3.root.tabs.length, 1)
  assert.equal(c3.root.tabs[0].kind, 'empty')
})

test('sanitizeLayout strips deleted note tabs and preserves todos tabs and valid splits', () => {
  const raw = {
    type: 'split',
    id: 's1',
    dir: 'h',
    sizes: [60, 40],
    children: [
      {
        type: 'group',
        id: 'g1',
        activeTabId: 't_gone',
        tabs: [
          { id: 't_gone', kind: 'note', noteId: 'deleted_note' },
          { id: 't_live', kind: 'note', noteId: 'n1', pinned: true },
        ],
      },
      {
        type: 'group',
        id: 'g2',
        activeTabId: 't_todo',
        tabs: [{ id: 't_todo', kind: 'todos' }],
      },
    ],
  }
  const clean = WB.sanitizeLayout(raw, new Set(['n1']), 'n1')
  assert.equal(clean.type, 'split')
  assert.equal(clean.children[0].tabs.length, 1)
  assert.equal(clean.children[0].activeTabId, 't_live')
  assert.equal(clean.children[0].tabs[0].pinned, true)
  assert.equal(clean.children[1].tabs[0].kind, 'todos')
})

test('knowledge index extracts wikilinks, backlinks, unlinked mentions and tags while ignoring code and hex colors', () => {
  const state = {
    notes: [
      {
        id: 'n1',
        deleted: false,
        title: 'Zephyr 架构',
        html: '<p>核心通信见 <a data-note-id="n2" class="te-wikilink">MCU软件开发</a> <span data-tag="RTOS" class="te-tag">#RTOS</span></p><pre><code>#not_a_tag #ff00aa</code></pre><p>颜色 #1a2b3c 和正文标签 #嵌入式</p>',
      },
      {
        id: 'n2',
        deleted: false,
        title: 'MCU软件开发',
        html: '<p>正在评估 Zephyr 架构 的线程分析与核心转储 #嵌入式</p>',
      },
      {
        id: 'n3',
        deleted: true,
        title: '已删除',
        html: '<p><a data-note-id="n2" class="te-wikilink">MCU软件开发</a> #隐藏</p>',
      },
    ],
  }
  const plain = n => n.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  const label = n => n.title
  const idx = K.buildIndex(state, plain, label)

  assert.equal(idx.outgoing.get('n1').length, 1)
  assert.equal(idx.outgoing.get('n1')[0].note.id, 'n2')
  assert.equal(idx.backlinks.get('n2').length, 1)
  assert.equal(idx.backlinks.get('n2')[0].note.id, 'n1')

  // Unlinked mention: n2 mentions "Zephyr 架构" without linking to n1
  const mentions = idx.unlinkedMentions(state.notes[0])
  assert.equal(mentions.length, 1)
  assert.equal(mentions[0].note.id, 'n2')

  // Tags exclude deleted notes, code blocks, and hex color codes
  assert.deepEqual([...idx.tags.keys()].sort(), ['RTOS', '嵌入式'])
  assert.equal(idx.tags.get('嵌入式').length, 2)
})

test('fuzzy scoring and LCS line diff produce accurate rankings and diffs', () => {
  const exact = K.fuzzyScore('mcu', 'MCU软件开发')
  const subseq = K.fuzzyScore('mka', 'MCU软件开发')
  const miss = K.fuzzyScore('xyz', 'MCU软件开发')
  assert.ok(exact && exact.score > 100)
  assert.equal(subseq, null)
  assert.equal(miss, null)
  assert.ok(K.highlightFuzzy('MCU软件开发', exact.positions).includes('<mark>MCU</mark>'))

  const rows = K.diffLines('line1\nold\nline3', 'line1\nnewA\nnewB\nline3')
  assert.equal(rows.filter(r => r.type === 'del').length, 1)
  assert.equal(rows.filter(r => r.type === 'add').length, 2)
  assert.equal(rows.filter(r => r.type === 'same').length, 2)
})

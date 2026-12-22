import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { BrowserWindow } from 'electron'
import { live, type Plan, type Snapshot } from '../../plugins/todo/src/model'
import { planColumn } from '../../plugins/todo/src/contracts/planMoves'

type Stage = 'now' | 'later'
type Group = 'company' | 'personal'
type Point = { x: number; y: number }
type Harness = {
  window: BrowserWindow
  todoRpc: <T = unknown>(method: string, payload?: unknown) => Promise<T>
  evaluate: <T = unknown>(script: string) => Promise<T>
  wait: (selector: string) => Promise<void>
  until: (script: string, label?: string) => Promise<void>
  painted: () => Promise<unknown>
  screenshot: (name: string) => Promise<void>
  assertNoOverflow: () => Promise<void>
}

const q = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')'
const all = (selector: string) => '[...document.querySelectorAll(' + JSON.stringify(selector) + ')]'
const row = (id: string, stage: Stage = 'now', group: Group = 'company') =>
  `[data-plan-id="${id}"][data-plan-stage=${stage}][data-plan-group=${group}]`
const header = (stage: Stage) => '[data-plan-header=' + stage + ']'
const workspace = '[data-todo-workspace=plans]'

// CDP targets only this hidden webContents. Chromium does the hit testing, pointer
// capture, click synthesis and keyboard routing without a native input device.
function input({ window, evaluate, wait, painted }: Harness) {
  const cdp = window.webContents.debugger
  const point = async (selector: string, edge?: 'top' | 'bottom'): Promise<Point> => {
    await wait(selector)
    const pos = await evaluate<Point & { hit: boolean }>(`(() => {
      const el = ${q(selector)}, box = el.getBoundingClientRect()
      const x = Math.round(box.left + box.width / 2)
      const y = Math.round(${edge === 'top' ? 'box.top + 2' : edge === 'bottom' ? 'box.bottom - 2' : 'box.top + box.height / 2'})
      return { x, y, hit: el.contains(document.elementFromPoint(x,y)) }
    })()`)
    assert(pos.hit, 'Unreachable target ' + selector + ' ' + JSON.stringify(pos))
    return { x: pos.x, y: pos.y }
  }
  const mouse = async (type: 'mouseMoved' | 'mousePressed' | 'mouseReleased', pos: Point, held = false) => {
    await cdp.sendCommand('Input.dispatchMouseEvent', { type, ...pos, button: type === 'mouseMoved' ? 'none' : 'left',
      buttons: type === 'mousePressed' || held ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 })
  }
  const hover = async (selector: string) => {
    const pos = await point(selector)
    await mouse('mouseMoved', pos)
    await painted()
    return pos
  }
  const click = async (selector: string) => {
    await wait(selector)
    await evaluate(q(selector) + '.scrollIntoView({block:"nearest",behavior:"instant"})')
    await painted()
    const pos = await hover(selector)
    await mouse('mousePressed', pos)
    await mouse('mouseReleased', pos)
    await painted()
  }
  const start = async (selector: string) => {
    const pos = await hover(selector)
    await mouse('mousePressed', pos)
    await mouse('mouseMoved', { x: pos.x + 2, y: pos.y }, true)
    assert.equal(await evaluate('!!' + q('[data-plan-dragging]')), false, 'pointer jitter starts a drag')
    await mouse('mouseMoved', { x: pos.x + 10, y: pos.y }, true)
    await wait('[data-plan-dragging]')
  }
  const hold = async (pos: Point) => {
    await mouse('mouseMoved', pos, true)
    await painted()
  }
  const release = async (pos: Point) => {
    await mouse('mouseReleased', pos)
    await painted()
    assert.equal(await evaluate('!!' + q('[data-plan-dragging], [data-plan-insertion], [data-plan-preview], [data-plan-drop]')), false)
  }
  const drag = async (from: string, to: string, edge?: 'top' | 'bottom', preview?: () => Promise<void>) => {
    await start(from)
    const target = await point(to, edge)
    await hold(target)
    await preview?.()
    await release(target)
  }
  const key = async (key: 'Escape' | 'Enter' | 'ArrowDown' | 'z') => {
    const code = { Escape: 27, Enter: 13, ArrowDown: 40, z: 90 }[key]
    for (const type of ['rawKeyDown', 'keyUp']) {
      await cdp.sendCommand('Input.dispatchKeyEvent', { type, key, code: key === 'z' ? 'KeyZ' : key,
        windowsVirtualKeyCode: code, modifiers: key === 'z' ? 2 : 0 })
    }
    await painted()
  }
  const type = async (text: string) => {
    await cdp.sendCommand('Input.insertText', { text })
    await painted()
  }
  return { hover, click, point, start, hold, release, drag, key, type }
}

export async function planGestures(h: Harness) {
  const { window, todoRpc, evaluate, wait, until, painted, screenshot, assertNoOverflow } = h
  const cdp = window.webContents.debugger
  cdp.attach('1.3')
  const { hover, click, point, start, hold, release, drag, key, type } = input(h)
  const save = async (title: string, fields: Partial<Plan> & { themeStage?: Stage }) =>
    (await todoRpc<Plan>('savePlan', { title, ...fields })).id
  const plans = async () => (await todoRpc<Snapshot>('state')).docs.todos.plans
  const column = async (stage: Stage, group: Group = 'company') => planColumn(await plans(), stage, group)
  const placed = async (id: string, stage: Stage, parent: string | null, group: Group = 'company') => {
    for (let i = 0; i < 80; i++) {
      if ((await column(stage, group)).find(p => p.id === id)?.parentId === parent) {
        await painted()
        return
      }
      await delay(35)
    }
    assert.fail('Unexpected ' + stage + ' placement for ' + id + ', wanted parent ' + parent + '\n' +
      JSON.stringify((await column(stage, group)).map(p => [p.title, p.id, p.parentId])))
  }
  const absent = (selector: string) => until('!' + q(selector))
  const unique = async (selector: string) => assert.equal(await evaluate(all(selector) + '.length'), 1, selector)
  const preview = (text: string) => until(q('[data-plan-preview]') + '?.innerText.includes(' + JSON.stringify(text) + ')')
  const insertion = async (selector: string) => {
    await wait('[data-plan-insertion]')
    assert(await evaluate(`(() => {
      const rect = ${q(selector)}.getBoundingClientRect()
      const line = ${q('[data-plan-insertion]')}.getBoundingClientRect()
      return Math.abs(rect.left - line.left) <= 2 && Math.abs(rect.top - line.top) <= 2
        && line.width > 0 && line.width < rect.width && line.height > 0 && line.height <= 3
    })()`), 'Expected a short insertion line aligned to the target depth')
    await absent('[data-plan-drop]')
  }

  // Begin with an entirely empty target, including no parent projections there.
  const atlas = await save('图鉴编写', { themeStage: 'now' })
  const review = await save('样张校对', { parentId: atlas, themeStage: 'now' })
  const first = await save('图鉴核对页码', { parentId: review, stage: 'now' })
  await click('[data-domain=plans]')
  await wait(workspace)
  await click('[data-period-focus=now] button')
  await type('校对两册样张')
  await until(q('[data-focus-editor]') + '.value==="校对两册样张"')
  await key('Enter')
  await absent('[data-focus-editor]')
  await until(q('[data-period-focus=now]') + '.innerText.includes("校对两册样张")')
  await wait(row(first))

  await wait('[data-period-focus=future]')
  assert.equal(await evaluate('document.querySelectorAll("[data-period-focus]").length'), 2)
  assert(await evaluate('document.querySelector("[data-plan-period=now]").getBoundingClientRect().top < document.querySelector("[data-plan-period=later]").getBoundingClientRect().top'))

  // Android can create a root plan without an explicit planGroup. It belongs
  // to the company projection, even when there are no other future plans.
  const future = await save('核对再版日期', { stage: 'later', weight: 'secondary' })
  await placed(future, 'later', null)
  await wait(row(future, 'later'))
  await unique(row(future, 'later'))
  await absent(row(future))

  // One root list: a private theme can sit on either side of an ungrouped
  // plan. Pinning in Future is position-only and can be undone.
  await click('[data-plan-period=later] [data-plan-root=start] [data-plan-add=theme]')
  await wait('[data-plan-period=later] input[placeholder]')
  await type('湖边周末')
  await key('Enter')
  await wait('[data-plan-title][title="湖边周末"]')
  const weekend = (await plans()).find(p => p.title === '湖边周末')!
  const themeRow = row(weekend.id, 'later', 'personal')
  const firstRoot = (selector: string) => until(q('[data-plan-stage=later]') + ' === ' + q(selector))
  await wait(themeRow)
  await firstRoot(themeRow)
  await drag(row(future, 'later'), themeRow, 'top', () => insertion(themeRow))
  await firstRoot(row(future, 'later'))
  await hover(themeRow)
  await click(themeRow + ' button[aria-label="置顶"]')
  await firstRoot(themeRow)
  assert.equal((await plans()).find(p => p.id === weekend.id)?.pinned, weekend.pinned)
  await key('z')
  await firstRoot(row(future, 'later'))
  await todoRpc('deletePlan', { id: weekend.id })
  await todoRpc('deletePlan', { id: future })

  await absent('[data-plan-id][data-plan-stage=later]')
  await drag(row(first), header('later'), undefined, () => preview('保留归属'))
  await wait(row(first, 'later'))
  await absent(row(first))
  await unique(row(atlas, 'later'))
  await unique(row(review, 'later'))
  assert.equal((await plans()).find(p => p.id === first)?.parentId, review)
  await key('z')
  await wait(row(first))
  await absent(row(first, 'later'))
  await absent(row(atlas, 'later'))
  await drag(row(review), '[data-plan-period=later] [data-plan-root=start]', undefined, async () => {
    await preview('顶层')
    await wait('[data-plan-insertion]')
  })
  await placed(review, 'later', null)
  await wait(row(first, 'later'))
  await absent(row(atlas, 'later'))
  await key('z')
  await wait(row(first))
  await absent(row(review, 'later'))
  await start(row(review))
  const blank = await evaluate<Point | null>(`(() => {
    const period = ${q('[data-plan-period=later]')}
    const rect = period.getBoundingClientRect(), x = Math.round(rect.left + rect.width / 2)
    for (let y = Math.floor(rect.bottom) - 5; y > rect.top; y -= 3) {
      const el = document.elementFromPoint(x,y)
      if (period.contains(el) && !el.closest('[data-plan-header],[data-plan-root],[data-plan-group=personal],button,input')) {
        return { x, y }
      }
    }
    return null
  })()`)
  assert(blank, 'Empty future column has no blank drop target')
  await hold(blank)
  await preview('保留归属')
  await release(blank)
  await placed(review, 'later', atlas)
  await wait(row(first, 'later'))
  await unique(row(atlas, 'later'))
  await key('z')
  await wait(row(first))
  await absent(row(atlas, 'later'))
  console.log('Empty column | distinguished explicit root, header and blank space, then restored via Ctrl+Z')

  // Two different themes have identically named children. One child also has
  // an existing subtree in the other period, including a legacy 'next' item.
  const second = await save('图鉴核对图例', { parentId: review, stage: 'now' })
  const nested = await save('图鉴附录', { parentId: review, themeStage: 'now' })
  const third = await save('图鉴补目录', { parentId: nested, stage: 'now' })
  const retained = await save('图鉴旧稿', { parentId: nested, stage: 'next' })
  const maps = await save('地图编写', { themeStage: 'now' })
  const other = await save('样张校对', { parentId: maps, themeStage: 'now' })
  const spare = await save('地图封面', { parentId: other, stage: 'now' })
  const after = await save('地图索引', { parentId: other, stage: 'later' })
  const lake = await save('湖边散步', { themeStage: 'now', planGroup: 'personal' })
  const trail = await save('湖边步道', { parentId: lake, themeStage: 'now' })
  const walk = await save('湖边整理路线', { parentId: trail, stage: 'now' })
  const sunset = await save('湖边看落日', { parentId: trail, stage: 'later' })
  const personalNow = (id: string) => row(id, 'now', 'personal')
  const personalLater = (id: string) => row(id, 'later', 'personal')
  await wait(personalLater(sunset))
  await wait(personalNow(walk))
  await painted()
  await assertNoOverflow()
  const branchStyle = () => evaluate(`(() => {
    const branch = ${q(row(review))}
    return [getComputedStyle(branch).backgroundColor, getComputedStyle(branch.parentElement, '::after').borderLeftColor]
  })()`)
  await hover(header('now'))
  const neutral = await branchStyle()
  await hover(row(review) + ' [data-plan-title]')
  await until('getComputedStyle(' + q(row(review) + ' [data-plan-tools]') + ').opacity === "1"')
  assert.deepEqual(await branchStyle(), neutral, 'hover changed the entire row or its incoming branch line')
  await absent('[data-plan-insertion]')
  await hover(header('now'))
  await screenshot('11-plan-tree')
  const ids = (await plans()).map(p => p.id).sort()
  const disclosure = (selector: string) => selector + ' button[aria-expanded]'
  const expanded = async (selector: string, open: boolean) => {
    const button = disclosure(selector)
    await wait(button)
    if (!await evaluate(q(button) + '.matches("[aria-expanded=' + open + ']")')) await click(button)
    await wait(button + '[aria-expanded=' + open + ']')
  }
  const order = (stage: Stage) => evaluate<string[]>(all('[data-plan-stage=' + stage + '][data-plan-id]') + '.map(e=>e.dataset.planId)')
  const ordered = (one: string, two: string, stage: Stage) =>
    until(q(row(one, stage)) + '.compareDocumentPosition(' + q(row(two, stage)) + ') & Node.DOCUMENT_POSITION_FOLLOWING')
  const undo = async (id: string, parent: string | null, stage: Stage = 'now') => {
    await key('z')
    await placed(id, stage, parent)
  }

  // Reject self/descendant, cross-group and cancelled drops. A release after
  // Escape must not synthesize an edit, completion or disclosure click.
  const before = await plans()
  const rejected = () => preview('无法移到此处')
  await drag(row(atlas), row(nested), undefined, rejected)
  await drag(row(review), row(review), undefined, rejected)
  await drag(disclosure(row(atlas)), row(nested), undefined, rejected)
  await drag(row(first) + ' input[type=checkbox]', personalNow(trail), undefined, rejected)
  await drag(row(first), personalNow(trail), undefined, rejected)
  await drag(personalNow(walk), row(other, 'later'), undefined, () => preview('会改变可见范围'))
  await drag(row(first), header('later'), undefined, async () => {
    await preview('保留归属')
    await key('Escape')
    await absent('[data-plan-preview]')
  })
  assert.deepEqual(await plans(), before)
  await absent('[data-ui-drawer]')
  await wait(row(third))
  await wait(row(first) + ' input[type=checkbox]:not(:checked)')
  console.log('Invalid targets | cycles, self, both group boundaries and Escape left plans unchanged')

  // Explicit edges mean sibling insertion. Check DOM order in both periods
  // and verify that moving a shared root cannot reorder the other column.
  for (const stage of ['now', 'later'] as const) {
    const opposite = stage === 'now' ? 'later' : 'now'
    const untouched = await order(opposite)
    const roots = (await order(stage)).filter(id => id === atlas || id === maps)
    assert.equal(roots.length, 2)
    const [a, b] = [roots[0]!, roots[1]!]
    if (stage === 'now') await drag(row(b), row(a), 'top', () => insertion(row(a)))
    else await drag(row(a, stage), row(b, stage), 'bottom', async () => {
      await wait('[data-plan-insertion]')
      assert(await evaluate('Math.abs(' + q(row(b, stage)) + '.parentElement.getBoundingClientRect().bottom - ' +
        q('[data-plan-insertion]') + '.getBoundingClientRect().top) <= 2'), 'after a branch means after its descendants')
    })
    await ordered(b, a, stage)
    assert.deepEqual(await order(opposite), untouched)
    await key('z')
    await ordered(a, b, stage)
  }
  const siblings = (await order('now')).filter(id => id === first || id === second)
  assert.equal(siblings.length, 2)
  const [a, b] = [siblings[0]!, siblings[1]!]
  await drag(row(b), row(a), 'top', async () => {
    await insertion(row(a))
    await screenshot('12-plan-insert')
  })
  await ordered(b, a, 'now')
  await placed(b, 'now', review)
  await key('z')
  await ordered(a, b, 'now')
  console.log('Insertion | sibling ordering and independent root order in both columns')

  await drag(row(review), row(maps), 'top')
  await placed(review, 'now', null)
  await placed(review, 'later', atlas)
  await undo(review, atlas)
  await drag(row(maps), row(nested))
  await placed(maps, 'now', nested)
  await placed(maps, 'later', null)
  await undo(maps, null)
  await expanded(row(maps), false)
  await absent(row(spare))
  await drag(row(nested), row(maps), undefined, async () => {
    await wait(row(maps) + '[data-plan-drop=inside]')
    await absent('[data-plan-insertion]')
    await absent(row(spare))
    await wait(row(spare))
  })
  await placed(nested, 'now', maps)
  await placed(third, 'now', nested)
  await undo(nested, review)
  console.log('Hierarchy | promote, demote, hover-expand and reparent nested branches')

  await expanded(row(review), false)
  await absent(row(third))
  await drag(row(review), header('later'), undefined, async () => {
    await preview('移至未来 · 3 项')
    await screenshot('13-plan-merge-preview')
  })
  await absent(row(review))
  await unique(row(review, 'later'))
  await expanded(row(review, 'later'), true)
  await expanded(row(nested, 'later'), true)
  for (const id of [first, second, third, retained]) await unique(row(id, 'later'))
  await placed(retained, 'later', nested)
  await placed(other, 'later', maps)
  await placed(spare, 'now', other)
  assert.deepEqual((await plans()).map(p => p.id).sort(), ids)
  await undo(review, atlas)
  await expanded(row(review), true)
  await wait(row(third))
  await wait(row(retained, 'later'))
  await absent(row(first, 'later'))

  await drag(row(other, 'later'), header('now'))
  await absent(row(other, 'later'))
  await wait(row(after))
  await placed(after, 'now', other)
  await wait(row(spare))
  await undo(after, other, 'later')
  await wait(row(after, 'later'))
  console.log('Columns | merged collapsed branches in both directions and retained distinct same-name entities')

  await drag(row(first), row(after, 'later'), 'top')
  await placed(first, 'later', other)
  await ordered(first, after, 'later')
  await undo(first, review)
  await drag(row(after, 'later'), row(nested))
  await placed(after, 'now', nested)
  await undo(after, other, 'later')

  // Editing after a move must remain independent of the position-only undo.
  await drag(row(first), row(other))
  await placed(first, 'now', other)
  await todoRpc('savePlan', { id: first, note: '图鉴保留新备注' })
  await click('[data-period-focus=now] button')
  await type('本周校对')
  await until(q('[data-focus-editor]') + '.value.includes("本周校对")')
  await evaluate(`window.addEventListener("keydown", e => { window.editorUndo = { trusted: e.isTrusted, blocked: e.defaultPrevented } }, {once:true})`)
  await key('z')
  assert.deepEqual(await evaluate('window.editorUndo'), { trusted: true, blocked: false })
  await placed(first, 'now', other)
  await key('Escape')
  await absent('[data-focus-editor]')
  await undo(first, review)
  assert.equal((await plans()).find(p => p.id === first)?.note, '图鉴保留新备注')
  console.log('Items | targeted cross-period insertion, editor shortcut isolation and position-only undo')

  // Jump to the matching identity under a collapsed ancestor, even when a
  // different branch with the same title appears first in the destination.
  await expanded(row(review, 'later'), false)
  await expanded(row(atlas, 'later'), false)
  await absent(row(retained, 'later'))
  await hover(row(review))
  await absent('[data-plan-insertion]')
  await click(row(review) + ' [data-plan-jump=later]')
  await wait(row(review, 'later') + ' [data-plan-title][aria-current=true]')
  await wait(row(retained, 'later'))
  await absent(row(other, 'later') + ' [data-plan-title][aria-current=true]')

  const addFuture = async (parent: string, kind: 'plan' | 'subtheme', title: string) => {
    const target = personalLater(parent)
    await hover(target)
    await click(target + ' [data-plan-add=' + kind + ']')
    await wait('[data-plan-period=later] input[placeholder]')
    await type(title)
    if (kind === 'plan') await screenshot('plan-future-add')
    await key('Enter')
    await wait('[data-plan-title][title="' + title + '"]')
    const matches = (await plans()).filter(p => p.title === title)
    assert.equal(matches.length, 1, 'Enter and blur must create only one record')
    const item = matches[0]!
    assert.equal(item.stage, kind === 'plan' ? 'later' : null)
    await placed(item.id, 'later', parent, 'personal')
    await unique(personalLater(item.id))
    await absent(personalNow(item.id))
    await absent(personalLater(item.id) + ' [data-plan-jump]')
    return item.id
  }
  const route = await addFuture(lake, 'subtheme', '湖边观鸟')
  await addFuture(route, 'plan', '湖边借望远镜')
  // Notifications occupy the same screen corner as the drawer's Save button.
  await absent('[popover][role=status]:popover-open')
  console.log('Shared theme | jumped through collapsed ancestors, added a personal future branch and plan')

  const picker = '[data-ui-drawer] [data-plan-parent-picker]'
  const trigger = picker + ' button[aria-haspopup=tree]'
  const search = picker + ' input[role=combobox]'
  const choice = (id: string) => picker + ' [data-plan-choice="' + id + '"]'
  const openPicker = async (selector: string) => {
    await click(selector + ' [data-plan-title]')
    await click(trigger)
    await wait(search)
  }
  const selected = (id: string) => until(q(picker + ' input[name=parentId]') + '.value===' + JSON.stringify(id))
  const submit = async () => {
    await click('[data-ui-drawer] button[form][type=submit]')
    await absent('[data-ui-drawer]')
  }
  await openPicker(personalLater(sunset))
  await absent('[data-plan-group-option]')
  await wait(choice(trail) + '[aria-selected=true]')
  await key('Escape')
  await key('Escape')
  await absent('[data-ui-drawer]')
  await openPicker(row(first))
  await wait(choice(atlas) + '[aria-expanded=true]')
  await wait(choice(review) + '[aria-selected=true]')
  await wait(choice(maps) + '[aria-expanded=false]')
  await absent(choice(other))
  await absent(choice(nested))
  await click(choice(maps) + ' button[aria-label]')
  await wait(choice(other))
  await selected(review)
  await click(choice(maps) + ' button[title]')
  await selected(maps)
  await click(trigger)
  await type('样张校对')
  await until(q(choice(review)) + '?.innerText.includes("图鉴编写 / 样张校对")')
  await until(q(choice(other)) + '?.innerText.includes("地图编写 / 样张校对")')
  await screenshot('14-plan-search')
  await key('Escape')
  await absent(search)
  await click(trigger)
  await type('地图')
  await key('ArrowDown')
  await key('Enter')
  await selected(other)
  await submit()
  await placed(first, 'now', other)
  await click(row(first) + ' [data-plan-title]')
  await click(picker + ' [aria-label="清空归属"]')
  await selected('')
  await submit()
  await placed(first, 'now', null)
  await openPicker(row(first))
  await wait(choice('') + '[aria-selected=true]')
  await click(choice(atlas) + ' button[aria-label]')
  await click(choice(review) + ' button[title]')
  await submit()
  await placed(first, 'now', review)
  console.log('Plan parent | current path, duplicate names, keyboard search, free and nested selection')

  const mode = async (name: 'both' | 'life' | 'work') => {
    const selector = '[data-mode=' + name + ']'
    await click(selector)
    await wait(selector + '[aria-checked=true]')
    await wait(workspace)
    await painted()
  }
  const checkFilter = async (name: 'life' | 'work', visible: string) => {
    const work = name === 'work'
    const forbidden = work ? /湖边|当前主线|校对两册样张/ : /图鉴|地图|样张校对/
    const hidden = work ? '湖边' : '图鉴'
    await mode(name)
    await wait(visible)
    await absent(work ? '[data-plan-group=personal]' : '[data-plan-group=company]')
    const check = async () => {
      assert.doesNotMatch(await evaluate<string>('document.body.innerHTML'), forbidden)
      assert.doesNotMatch(await evaluate<string>('document.body.innerText'), /已撤销移动|Ctrl\+Z 撤销|位置已变化/)
      const ax = await cdp.sendCommand('Accessibility.getFullAXTree')
      assert.doesNotMatch(JSON.stringify(ax.nodes), forbidden)
    }
    await check()
    const filtered = await plans()
    assert.doesNotMatch(JSON.stringify(filtered), forbidden)
    for (const stage of ['now', 'later'] as const) {
      const count = filtered.filter(p => live(p) && p.status !== 'archived' && p.stage && (p.stage === 'now') === (stage === 'now')).length
      assert.equal(await evaluate(q(header(stage)) + '.innerText.match(/\\d+/)?.[0]'), String(count))
    }
    await key('z')
    await check()
    await screenshot('plan-' + name + '-only')
    await openPicker(visible)
    await check()
    await type(hidden)
    await until(q(picker) + '.innerText.includes("未找到主题")')
    await absent(picker + ' [role=treeitem]')
    await key('Escape')
    await key('Escape')
    await absent('[data-ui-drawer]')
    await click('[data-palette-trigger]')
    await wait('[data-command-palette] input')
    await check()
    await type(hidden)
    await absent('[data-command-palette] [role=option]')
    await key('Escape')
    await absent('[data-command-palette]')
    await mode('both')
    await key('z')
  }
  await drag(personalNow(walk), header('later'))
  await wait(personalLater(walk))
  await checkFilter('work', row(first))
  await wait(personalLater(walk))
  await drag(personalLater(walk), header('now'))
  await wait(personalNow(walk))
  await drag(row(first), header('later'))
  await wait(row(first, 'later'))
  await checkFilter('life', personalNow(walk))
  await wait(row(first, 'later'))
  await drag(row(first, 'later'), header('now'))
  await wait(row(first))
  console.log('Filters | DOM, accessibility, data, counts, undo, picker and palette in both directions')

  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="light"')
  await screenshot('15-plan-light')
  window.setSize(440, 640)
  await until('innerWidth<=442')
  await painted()
  await assertNoOverflow()
  await screenshot('16-plan-narrow')
  const box = q(workspace)
  await evaluate(box + '.scrollTo({top:0,behavior:"instant"})')
  await until(box + '.scrollTop===0')
  await start(row(spare))
  const bottom = await evaluate<Point>(`(() => {
    const rect = ${box}.getBoundingClientRect()
    return { x: Math.floor(rect.left + rect.width / 2), y: Math.floor(rect.bottom) - 8 }
  })()`)
  await hold(bottom)
  await until(box + '.scrollTop>60', 'narrow viewport scrolls under held pointer')
  await until(box + '.scrollTop+' + box + '.clientHeight>=' + box + '.scrollHeight-2', 'reached other period')
  const target = await point(row(retained, 'later'), 'top')
  await hold(target)
  await insertion(row(retained, 'later'))
  await screenshot('17-plan-scroll')
  await release(target)
  await placed(spare, 'later', nested)
  await ordered(spare, retained, 'later')
  await undo(spare, other)
  await assertNoOverflow()
  console.log('Narrow | edge auto-scroll to the second column without horizontal overflow')
  cdp.detach()
}

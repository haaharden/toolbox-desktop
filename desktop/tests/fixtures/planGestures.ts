import assert from 'node:assert/strict'
import type { BrowserWindow } from 'electron'
import { live, type Plan, type Snapshot } from '../../plugins/todo/src/model'
import { planColumn } from '../../plugins/todo/src/contracts/planMoves'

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
const row = (id: string) => '[data-plan-id="' + id + '"]'
const current = (id: string) => row(id) + '[data-plan-current]'
const workspace = '[data-todo-workspace=plans]'

// Use real pointer hit testing and keyboard routing on the offscreen window.
function input({ window, evaluate, wait, painted }: Harness) {
  const cdp = window.webContents.debugger
  const click = async (selector: string) => {
    await wait(selector)
    await evaluate(q(selector) + '.scrollIntoView({block:"nearest",behavior:"instant"})')
    await painted()
    const pos = await evaluate<{ x: number; y: number; hit: boolean }>(`(() => {
      const el = ${q(selector)}, box = el.getBoundingClientRect()
      const x = Math.round(box.left + box.width / 2), y = Math.round(box.top + box.height / 2)
      return { x, y, hit: el.contains(document.elementFromPoint(x,y)) }
    })()`)
    assert(pos.hit, 'Unreachable ' + selector + ' ' + JSON.stringify(pos))
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await cdp.sendCommand('Input.dispatchMouseEvent', { type, x: pos.x, y: pos.y, button: type === 'mouseMoved' ? 'none' : 'left',
        buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 })
    }
    await painted()
  }
  const key = async (key: 'Escape' | 'Enter' | 'z') => {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await cdp.sendCommand('Input.dispatchKeyEvent', { type, key, code: key === 'z' ? 'KeyZ' : key,
        windowsVirtualKeyCode: { Escape: 27, Enter: 13, z: 90 }[key], modifiers: key === 'z' ? 2 : 0 })
    }
    await painted()
  }
  const type = async (text: string) => {
    await cdp.sendCommand('Input.insertText', { text })
    await painted()
  }
  return { click, key, type }
}

export async function planGestures(h: Harness) {
  const { window, todoRpc, evaluate, wait, until, painted, screenshot, assertNoOverflow } = h
  const cdp = window.webContents.debugger
  cdp.attach('1.3')
  const { click, key, type } = input(h)
  const save = async (title: string, fields: Partial<Plan> = {}) =>
    (await todoRpc<Plan>('savePlan', { title, ...fields })).id
  const data = async () => (await todoRpc<Snapshot>('state')).docs.todos
  const plans = async () => (await data()).plans.filter(live)
  const absent = (selector: string) => until('!' + q(selector))
  const text = (selector: string, value: string) => until(q(selector) + '?.innerText.includes(' + JSON.stringify(value) + ')')
  const choose = async (id: string) => {
    await wait(row(id))
    if (!await evaluate('!!' + q(current(id)))) await click(row(id))
    await wait(current(id))
  }
  const actions = async () => {
    if (!await evaluate(q('[data-plan-actions]') + '.open')) await click('[data-plan-actions] summary')
  }
  const atlas = await save('图鉴编写')
  const review = await save('样张校对', { parentId: atlas })
  const first = await save('图鉴核对页码', { parentId: review, stage: 'now', pinned: true, note: '原始记录，保留样张。' })
  const other = await save('图鉴核对页码', { stage: 'now', note: '独立规划' })
  const future = await save('核对下期目录', { parentId: review, stage: 'next' })
  const spare = await save('暂未排期的稿子', { weight: 'secondary' })
  const lake = await save('湖边散步', { stage: 'now', planGroup: 'personal' })
  const weekend = await save('湖边周末', { stage: 'later', planGroup: 'personal' })
  const archived = await save('先留存', { stage: 'now', status: 'archived' })
  const before = await plans()
  await click('[data-domain=plans]')
  await wait(workspace)
  await wait(current(first))
  await absent('[data-plan-group], [data-plan-parent-picker], [data-ui-drawer]')
  await wait(row(lake))
  assert.equal(await evaluate(all('[data-plan-title][title="图鉴核对页码"]') + '.length'), 2)
  await choose(other)
  await text(current(other), '独立规划')
  await choose(first)
  await absent(row(atlas))
  await click('[data-plan-relatives] summary')
  await click('[data-plan-relative="' + review + '"]')
  await wait(current(review))
  await click('[data-plan-relatives] summary')
  await click('[data-plan-relative="' + first + '"]')
  await wait(current(first))
  await click('[data-plan-tab=later]')
  for (const id of [future, spare, weekend]) await wait(row(id))
  await click('[data-plan-tab=ended]')
  await wait(current(archived))
  await absent('[data-plan-send]')
  assert.deepEqual(await plans(), before, 'browsing and switching shelves must be read-only')
  await click('[data-plan-tab=now]')
  await click('[data-period-focus=now] button')
  await type('校对两册样张')
  await key('Enter')
  await text('[data-period-focus=now]', '校对两册样张')
  await screenshot('11-plan-reader')

  await click('[data-reading-edit]')
  for (const [name, value] of [['summary', '先让读者找到页码'], ['detail', '第一册校对完成。'], ['next', '复核第二册目录']] as const) {
    await click('dialog[open] textarea[name=' + name + ']')
    await type(value)
  }
  await click('dialog[open] button[type=submit]')
  await absent('dialog[open]')
  await text(current(first), '先让读者找到页码')
  await text(current(first), '第一册校对完成')
  await text('[data-plan-step]', '复核第二册目录')
  await click('[data-plan-original] summary')
  await text('[data-plan-original]', '原始记录')
  await screenshot('12-plan-reading')
  await click('[data-reading-history]')
  await click('[data-reading-original]')
  await absent('dialog[open]')
  await text(current(first), '原始记录')
  await absent('[data-plan-original]')
  await click('[data-reading-history]')
  await click('dialog[open] details:nth-of-type(2) summary')
  await click('[data-reading-restore]')
  await absent('dialog[open]')
  await text('[data-plan-step]', '复核第二册目录')
  const revisions = (await plans()).find(p => p.id === first)!.readings!
  assert.equal(revisions.length, 3)
  assert.equal(revisions[0]!.restoreOf, revisions[2]!.id)
  assert.equal(revisions[1]!.restoreOf, '@original')

  // Sending is an explicit action. A same-named, unlinked todo stays untouched.
  await todoRpc('saveTodo', { text: '复核第二册目录' })
  const unrelated = (await data()).todos.find(row => row.text === '复核第二册目录')!
  await click('[data-plan-send]')
  await text('[data-plan-send]', '查看待办')
  await click('[data-plan-send]')
  await wait('[data-ui-drawer]')
  await key('Escape')
  await absent('[data-ui-drawer]')
  const todos = (await data()).todos
  assert.equal(todos.filter(t => t.planId === first).length, 1)
  assert.deepEqual(todos.find(t => t.id === unrelated.id), unrelated)
  const task = todos.find(t => t.planId === first)!
  assert.equal(task.text, '复核第二册目录')
  assert.equal(task.reminder, null)
  await click('[data-plan-links] summary')
  await text('[data-plan-links]', task.text)
  await screenshot('13-plan-linked-step')

  await actions()
  await click('[data-plan-move]')
  await wait('[data-plan-period=later] ' + current(first))
  await text(workspace, 'Ctrl+Z')
  assert.equal(planColumn(await plans(), 'later', 'all').find(p => p.id === first)?.parentId, review)
  await todoRpc('savePlan', { id: first, note: '保留新备注' })
  await key('z')
  await wait('[data-plan-period=now] ' + row(first))
  await text(workspace, '已撤销移动')
  const restored = (await plans()).find(p => p.id === first)!
  assert.equal(restored.note, '保留新备注')
  assert.equal(restored.parentId, review)
  assert.deepEqual(restored.readings, revisions)
  await choose(other)
  await actions()
  await click('[data-plan-archive]')
  await wait('[data-plan-period=ended] ' + current(other))
  await click('[data-plan-resume]:enabled')
  await wait('[data-plan-period=now] ' + current(other))
  await click('[data-plan-search]')
  await type('样张校对')
  await wait(current(review))
  await screenshot('14-plan-search')
  await key('Escape')
  await absent('input[aria-label=搜索所有规划]')
  await wait(row(first))

  const checkFilter = async (work: boolean) => {
    const forbidden = work ? /湖边|校对两册样张|先让读者找到页码/ : /图鉴|样张校对/
    const hidden = work ? '湖边' : '图鉴'
    if (work) await click('[data-privacy-toggle][aria-pressed=false]:enabled')
    else await todoRpc('configure', { tasksFolded: false, lifeOnly: true })
    await wait('[data-privacy-toggle][aria-pressed=true]:enabled')
    await wait(row(work ? first : lake))
    await absent(row(work ? lake : first))
    await absent('[data-reading-edit], [data-reading-history]')
    const check = async () => {
      assert.doesNotMatch(await evaluate<string>('document.body.innerHTML'), forbidden)
      assert.doesNotMatch(await evaluate<string>('document.body.innerText'), /已撤销移动|Ctrl\+Z 撤销|位置已变化/)
      const ax = await cdp.sendCommand('Accessibility.getFullAXTree')
      assert.doesNotMatch(JSON.stringify(ax.nodes), forbidden)
    }
    await check()
    assert.doesNotMatch(JSON.stringify(await plans()), forbidden)
    await key('z')
    await check()
    await screenshot(work ? 'plan-work-only' : 'plan-life-only')
    await click('[data-plan-search]')
    await type(hidden)
    await text(workspace, '没有找到匹配的规划')
    await absent('[data-plan-id]')
    await key('Escape')
    await click('[data-palette-trigger]')
    await wait('[data-command-palette] input')
    await type(hidden)
    await absent('[data-command-palette] [role=option]')
    await key('Escape')
    await absent('[data-command-palette]')
    await click('[data-privacy-toggle][aria-pressed=true]:enabled')
    await wait('[data-privacy-toggle][aria-pressed=false]:enabled')
    await wait(row(first))
    await wait(row(lake))
  }
  await checkFilter(true)
  await checkFilter(false)

  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="light"')
  await screenshot('15-plan-light')
  window.setSize(440, 640)
  await until('innerWidth<=442')
  await painted()
  await assertNoOverflow()
  await screenshot('16-plan-narrow')
  for (let n = 0; n < 12; n++) await save('样张检查第' + (n + 1) + '次 · ' + '附加说明'.repeat(n), { stage: 'now' })
  const box = q(workspace)
  await evaluate(box + '.scrollTo({top:99999,behavior:"instant"})')
  await until(box + '.scrollTop>60')
  await screenshot('17-plan-scroll')
  const last = await evaluate<string>(all('button[data-plan-id]') + '.at(-1).dataset.planId')
  await choose(last)
  await until(box + '.scrollTop===0')
  await assertNoOverflow()
  assert.equal((await plans()).length, before.length + 12)
  assert.deepEqual((await data()).todos, todos)
  console.log('Reading, history, next steps, undo, dual privacy filters and narrow screen passed')
  cdp.detach()
}

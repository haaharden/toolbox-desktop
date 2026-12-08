import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { app } from 'electron'
import { launch } from '../../apps/host/src/main/host'
import type { Snapshot, Todo } from '../../plugins/todo/src/model'

export async function todoSmoke() {
  const data = join(import.meta.dirname, 'todo-userdata')
  mkdirSync(data)
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ accelerator: 'Ctrl+Alt+Shift+F9' }))
  app.setPath('userData', data)
  const host = await launch()
  assert(host)
  const { manager, win } = host
  const installed = manager.list().find(item => item.id === 'todo')
  assert.equal(installed?.status, 'active')
  const pluginId = installed.id
  const todoRpc = (method: string, payload?: unknown) => manager.invoke(installed.id, installed.revision, method, payload)
  assert((await stat(join(data, 'plugins', 'todo', 'data', 'todos.json'))).isFile())
  const initialSnap = await todoRpc('state') as Snapshot
  assert(initialSnap.vault.enabled && initialSnap.vault.path.includes('todo-userdata'), 'smoke test must use isolated temp vault: ' + initialSnap.vault.path)

  const window = win.window
  window.setSize(440, 540)
  const contents = window.webContents
  const errors: string[] = []
  contents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message) })
  const root = 'document.querySelector("main")'
  const evaluate = <T>(script: string) => contents.executeJavaScript(script).catch(err => {
    throw new Error(`JS eval failed:\n${script}\nError: ${err}\nConsole: ${errors.join('\n')}`)
  }) as Promise<T>
  const element = (selector: string) => root + '?.querySelector(' + JSON.stringify(selector) + ')'

  async function wait(selector: string, expression = '!== null', timeout = 5000) {
    const call = element(selector)
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (await evaluate('Boolean(' + call + ') && (' + call + ' ' + expression + ')')) return
      await setTimeout(60)
    }
    throw new Error('Todo UI condition timed out: ' + selector + ' ' + expression + '\n' +
      await evaluate(root + '?.innerHTML') + '\n' + errors.join('\n'))
  }
  async function waitDoc(selector: string, expression = '!== null', timeout = 5000) {
    const call = 'document.querySelector(' + JSON.stringify(selector) + ')'
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (await evaluate('Boolean(' + call + ') && (' + call + ' ' + expression + ')')) return
      await setTimeout(60)
    }
    throw new Error('Doc UI condition timed out: ' + selector + ' ' + expression)
  }
  async function click(selector: string) { await evaluate(element(selector) + '?.click()') }
  async function clickDoc(selector: string) { await evaluate('document.querySelector(' + JSON.stringify(selector) + ')?.click()') }
  async function button(text: string, scope: string) {
    return evaluate(`(() => {
      const btn = [...(${element(scope)}?.querySelectorAll('button') ?? [])].find(value => value.textContent?.trim() === ${JSON.stringify(text)});
      if (!btn) return false;
      btn.click();
      return true;
    })()`)
  }
  async function fill(selector: string, value: string) {
    await evaluate(`(() => {
      const field = ${element(selector)};
      const type = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    })()`)
  }

  function key(keyCode: string, modifiers: Electron.InputEvent['modifiers'] = []) {
    contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
    contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
  }

  // Hold writes before they reach the service so the renderer has no updated snapshots to read.
  async function withHeldWrites(method: string, count: number, exercise: () => Promise<void>) {
    const original = manager.invoke
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const writes: Promise<unknown>[] = []
    manager.invoke = (id, revision, name, payload) => {
      if (id !== pluginId || name !== method) return original.call(manager, id, revision, name, payload)
      const request = gate.then(() => original.call(manager, id, revision, name, payload))
      writes.push(request)
      return request
    }
    try {
      await exercise()
      for (let retry = 0; writes.length < count && retry < 100; retry++) await setTimeout(20)
      assert.equal(writes.length, count, 'Unexpected number of in-flight ' + method + ' writes')
    } finally {
      manager.invoke = original
      release()
      await Promise.all(writes)
    }
  }

  const nav = 'nav[aria-label="待办主导航"]'
  const sidebar = '[data-todo-sidebar]'
  const workspace = '[data-todo-workspace]'

  async function assertNoOverflow() {
    const selectors = ['html', 'main', '[data-desk-todo]', sidebar, workspace, nav]
    const widths = await evaluate<{ selector: string; width: number; content: number }[]>(`${JSON.stringify(selectors)}.map(selector => {
      const node = document.querySelector(selector)
      return { selector, width: node.clientWidth, content: node.scrollWidth }
    })`)
    assert(widths.every(({ width, content }) => width > 0 && content <= width), JSON.stringify(widths))
  }
  async function show(domain: string) {
    const trigger = nav + ' [data-domain="' + domain + '"]'
    await click(trigger)
    await wait('[data-todo-workspace="' + domain + '"]')
    await wait(trigger, '&& ' + element(trigger) + '.getAttribute("aria-current") === "page"')
    await assertNoOverflow()
  }
  function assertSize(width: number, height: number) {
    const { width: actualWidth, height: actualHeight } = window.getBounds()
    assert(Math.abs(actualWidth - width) <= 2 && Math.abs(actualHeight - height) <= 2, `${actualWidth}×${actualHeight}`)
  }

  await wait('input[aria-label="快速添加待办"]')
  assertSize(440, 540)
  assert.equal(await evaluate(`${element(sidebar)}.getBoundingClientRect().bottom <= ${element(workspace)}.getBoundingClientRect().top`), true)
  await assertNoOverflow()
  assert.equal(await evaluate(`${element(sidebar)}.querySelectorAll(${JSON.stringify('button[aria-label="打开明文目录"]')}).length`), 1)
  await wait('[data-vault-pill]', '&& ' + element('[data-vault-pill]') + '.offsetWidth > 0')
  await wait('button[aria-label="复制 Agent 整理指令"]', '&& ' + element('button[aria-label="复制 Agent 整理指令"]') + '.offsetWidth > 0')

  // Theme switch check
  for (const theme of ['dark', 'light']) {
    await evaluate('window.toolboxHost.updateSettings({ theme: ' + JSON.stringify(theme) + ' })')
    await wait('[data-desk-todo]', '&& getComputedStyle(' + element('[data-desk-todo]') + ').colorScheme === ' + JSON.stringify(theme))
  }

  // 1. North Star & Guardrails inline edit
  await click('[data-north-star] button[aria-label="编辑北极星与护栏"]')
  await wait('[data-north-star-editor]')
  await fill('#ns-text', 'Q4 稳定交付桌面端 v0.4.0')
  await fill('#ns-guardrails', '23:30 前合上电脑\n每坐 45 分钟起身喝水')
  assert(await button('保存方向', '[data-north-star-editor]'))
  await wait('[data-north-star-text]', '&& ' + element('[data-north-star-text]') + '.textContent.includes("Q4 稳定交付桌面端 v0.4.0")')
  await wait('[data-north-star-guardrails]', '&& ' + element('[data-north-star-guardrails]') + '.textContent.includes("23:30 前合上电脑")')

  // 2. Zero-shame 60-second Morning Reset flow
  const snapshotToday = (await todoRpc('state') as Snapshot).today
  const yesterday = new Date(Date.parse(snapshotToday) - 86_400_000).toISOString().slice(0, 10)
  const carryKeep = await todoRpc('saveTodo', { text: '昨日遗留保留今天干', planScope: 'day', planTarget: yesterday }) as Todo
  const carryDrop = await todoRpc('saveTodo', { text: '昨日遗留果断放弃', planScope: 'day', planTarget: yesterday }) as Todo
  await wait('[data-morning-reset]')
  assert(await button('放弃', `[data-morning-reset-row="${carryDrop.id}"]`))
  await wait('[data-morning-reset]', '&& !' + element('[data-morning-reset-row="' + carryDrop.id + '"]'))
  assert(await button('全部移到今日', '[data-morning-reset]'))
  await wait('[data-today-command-center]', '&& ' + element('[data-morning-reset]') + ' === null')
  const afterReset = await todoRpc('state') as Snapshot
  assert.equal(afterReset.settings.morningResetDate, snapshotToday)
  assert.equal(afterReset.docs.todos.todos.find(t => t.id === carryKeep.id)?.planTarget, snapshotToday)
  assert.notEqual(afterReset.docs.todos.todos.find(t => t.id === carryDrop.id)?.deletedAt, null)

  // Two visible deadline chips and a remainder counter fit the narrow North Star strip.
  for (let offset = 1; offset <= 3; offset++) {
    const planTarget = new Date(Date.parse(snapshotToday) + offset * 86_400_000).toISOString().slice(0, 10)
    await todoRpc('saveTodo', { text: `核对近期到期项目 ${offset} ${'期限与详情'.repeat(8)}`, bucket: 'radar', planScope: 'day', planTarget })
  }
  await todoRpc('saveTodo', { text: '重复例行事项不能出现', reminder: { date: snapshotToday, time: '23:59', repeat: { kind: 'daily', interval: 1 } } })
  const deadlines = '[data-imminent-deadlines]'
  await wait(deadlines, '&& ' + element(deadlines) + '.children.length === 3 && ' + element(deadlines) + '.lastElementChild.textContent === "+1"')
  assert(await evaluate(`(() => {
    const strip = ${element('[data-north-star]')}.getBoundingClientRect();
    const chips = [...${element(deadlines)}.children].map(chip => chip.getBoundingClientRect());
    return chips.every(chip => chip.width > 0 && chip.left >= strip.left && chip.right <= strip.right);
  })()`), 'North Star deadline chips must wrap without horizontal clipping')
  await assertNoOverflow()

  // 3. Quick Capture + Right Auto-Saving Drawer + Custom DatePicker/TimePicker + Subtasks + Multiline
  const draftTitle = '验证可自然换行的窄窗待办：' + 'LongUnbrokenText'.repeat(4)
  const editedTitle = draftTitle + '（抽屉自动保存）'
  key('N', ['control'])
  const captureInput = 'input[aria-label="快速添加待办"]'
  await wait(captureInput, '&& document.activeElement === ' + element(captureInput))
  await fill(captureInput, draftTitle)
  key('Enter')
  await wait(`[data-task-title]`, `&& [...document.querySelectorAll('[data-task-title]')].some(el => el.textContent === ${JSON.stringify(draftTitle)})`)
  const taskId = ((await todoRpc('state') as Snapshot).docs.todos.todos.find(item => item.text === draftTitle))!.id
  const taskCard = `[data-todo-id="${taskId}"]`
  const taskRow = `${taskCard} [data-task-row]`

  // Open Right Slide-Over Auto-Saving Drawer
  await click(taskRow)
  await wait('[data-ui-drawer] textarea[name="text"]')
  const textareaHeight = await evaluate<number>(`${element('[data-ui-drawer] textarea[name="text"]')}.offsetHeight`)
  assert(textareaHeight >= 40, `autoGrow textarea must not collapse inside drawer, got ${textareaHeight}px`)

  // Edit title + nextStep (debounced auto-save), priority, energy, Top-3 slot #1
  await fill('[data-ui-drawer] textarea[name="text"]', editedTitle)
  await fill('[data-ui-drawer] input[name="nextStep"]', '先跑通本地端到端冒烟')
  await click('[data-ui-drawer] [data-priority-btn="p0"]')
  await click('[data-ui-drawer] [data-energy-btn="deep"]')
  await click('[data-ui-drawer] [data-focus-slot-btn="1"]')
  // Add subtask inside drawer & navigate into subtask + back
  await fill('[data-ui-drawer] [data-subtasks-card] input[aria-label="添加子任务"]', '子任务自动保存检查')
  assert(await button('添加', '[data-ui-drawer] [data-subtasks-card]'))
  await wait('[data-ui-drawer] [data-subtask-editor-row]', '&& ' + element('[data-ui-drawer] [data-subtask-editor-row]') + '.textContent.includes("子任务自动保存检查")')
  assert(await button('子任务自动保存检查', '[data-ui-drawer] [data-subtask-editor-row]'))
  await wait('[data-ui-drawer] header', '&& ' + element('[data-ui-drawer] header') + '.textContent.includes("返回父任务")')
  assert(await button('返回父任务', '[data-ui-drawer] header'))
  await wait('[data-ui-drawer] [data-subtasks-card]')

  // Test reminder toggle + DatePicker/TimePicker inside Drawer (Escape closes only popover, NOT drawer!)
  await evaluate(`[...${element('[data-ui-drawer]')}.querySelectorAll('label')].find(l => l.textContent === '设置提醒').querySelector('input').click()`)
  await wait('[data-ui-drawer] [data-datepicker-trigger="reminderDate"]')
  const dateTrigger = '[data-ui-drawer] [data-datepicker-trigger="reminderDate"]'
  const datePicker = '[data-datepicker-popover="reminderDate"]'
  await evaluate(`${element(dateTrigger)}.scrollIntoView({ block: 'center', behavior: 'instant' }); ${element(dateTrigger)}.focus({ preventScroll: true })`)
  key('Space')
  await wait(datePicker, '&& document.activeElement === ' + element(datePicker))
  key('Tab')
  const prevMonth = datePicker + ' button[aria-label="上个月"]'
  await wait(prevMonth, '&& document.activeElement === ' + element(prevMonth))
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await setTimeout(120)
  assert.equal(await evaluate(`document.querySelector('[data-datepicker-popover="reminderDate"]') === null`), true, 'Escape should close popover')
  assert.equal(await evaluate(`${element('[data-ui-drawer]')} !== null`), true, 'Escape closing popover must keep Drawer open')

  const timeTrigger = '[data-ui-drawer] [data-timepicker-trigger="time"]'
  const timePicker = '[data-timepicker-popover="time"]'
  await evaluate(`${element(timeTrigger)}.scrollIntoView({ block: 'center', behavior: 'instant' }); ${element(timeTrigger)}.focus({ preventScroll: true })`)
  key('Space')
  await wait(timePicker, '&& document.activeElement === ' + element(timePicker))
  key('Tab')
  const timeInput = timePicker + ' input[aria-label="输入时间"]'
  await wait(timeInput, '&& document.activeElement === ' + element(timeInput))
  await clickDoc('[data-timepicker-popover="time"] button[data-hour="15"]')
  await setTimeout(60)
  await waitDoc('[data-timepicker-popover="time"]')
  await clickDoc('[data-timepicker-popover="time"] button[data-minute="20"]')
  await setTimeout(60)
  await waitDoc('[data-timepicker-popover="time"]')
  await evaluate(`[...document.querySelector('[data-timepicker-popover="time"]').querySelectorAll('button')].find(b => b.textContent === '确定').click()`)
  await setTimeout(100)
  // Close drawer with Escape (flushes any pending text edits)
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await wait('[data-today-command-center]', '&& ' + element('[data-ui-drawer]') + ' === null')

  const savedTask = (await todoRpc('state') as Snapshot).docs.todos.todos.find(t => t.id === taskId)!
  assert.equal(savedTask.text, editedTitle)
  assert.equal(savedTask.nextStep, '先跑通本地端到端冒烟')
  assert.equal(savedTask.priority, 'p0')
  assert.equal(savedTask.energy, 'deep')
  assert.equal(savedTask.focusOrder, 1)
  assert.equal(savedTask.reminder?.time, '15:20')
  // Verify Top-3 slot #1 renders the task
  await wait('[data-focus-slot="1"]', '&& ' + element('[data-focus-slot="1"]') + '.textContent.includes("抽屉自动保存")')

  // The visible drawer traps Tab, but a kept-alive hidden drawer must not intercept Global Settings.
  const drawerText = '[data-ui-drawer] textarea[name="text"]'
  const drawerClose = '[data-ui-drawer] button[aria-label="关闭抽屉"]'
  await click(taskRow)
  await wait(drawerClose)
  await evaluate(element(drawerClose) + '.focus()')
  key('Tab', ['shift'])
  await wait('[data-ui-drawer] footer button:last-child', '&& document.activeElement === ' + element('[data-ui-drawer] footer button:last-child'))
  key('Tab')
  await wait(drawerClose, '&& document.activeElement === ' + element(drawerClose))
  await clickDoc('nav[aria-label="Toolbox 导航"] button[aria-label="全局设置"]')
  await wait('[role="radio"][aria-checked="true"]')
  await wait(drawerClose, '&& ' + element(drawerClose) + '.closest("[hidden]") !== null')
  await evaluate(element('[role="radio"][aria-checked="true"]') + '.focus()')
  key('Tab')
  const startup = 'input[aria-label="开机自启"]'
  await wait(startup, '&& document.activeElement === ' + element(startup))
  await clickDoc('nav[aria-label="Toolbox 导航"] button[title="待办与规划"]')
  await wait(drawerClose, '&& ' + element(drawerClose) + '.closest("[hidden]") === null')
  await click(drawerClose)
  await wait(workspace, '&& ' + element(drawerText) + ' === null')

  // A rejected save leaves the edit available after closing, and retry persists it.
  const retryTitle = editedTitle + '（重试）'
  const invokeBeforeRejection = manager.invoke
  manager.invoke = (id, revision, method, payload) => id === pluginId && method === 'quickPatchTodo'
    ? Promise.reject(new Error('模拟保存失败')) : invokeBeforeRejection.call(manager, id, revision, method, payload)
  try {
    await click(taskRow)
    await wait(drawerText)
    await fill(drawerText, retryTitle)
    await click(drawerClose)
    await waitDoc('[role="status"][popover]', '&& document.querySelector(\'[role="status"][popover]\').textContent.includes("模拟保存失败")')
  } finally {
    manager.invoke = invokeBeforeRejection
  }
  await click(taskRow)
  await wait(drawerText, '&& ' + element(drawerText) + '.value === ' + JSON.stringify(retryTitle))
  assert(await button('重试保存', '[data-ui-drawer] header'))
  await wait('[data-drawer-saved]')
  await click(drawerClose)
  await wait(workspace, '&& ' + element(drawerText) + ' === null')
  await withHeldWrites('quickPatchTodo', 2, async () => {
    await click(taskRow)
    await wait(drawerText)
    await fill(drawerText, editedTitle + ' B')
    await click(drawerClose)
    await wait(workspace, '&& ' + element(drawerText) + ' === null')
    await click(taskRow)
    await wait(drawerText)
    const reopened = await evaluate<string>(element(drawerText) + '.value')
    assert.equal(reopened, editedTitle + ' B', 'Reopened drawer must display the in-flight draft')
    await fill(drawerText, reopened + ' C')
    await click(drawerClose)
  })
  await wait(taskCard + ' [data-task-title]', '&& ' + element(taskCard + ' [data-task-title]') + '.textContent === ' + JSON.stringify(editedTitle + ' B C'))

  // Verify multiline preservation
  const multilineRaw = '多行待办第一行\r\n第二行详情\n第三行收尾'
  const multilineExpected = '多行待办第一行\n第二行详情\n第三行收尾'
  await todoRpc('saveTodo', { text: multilineRaw, planScope: 'day', planTarget: snapshotToday })
  await wait('[data-task-title]', `&& [...document.querySelectorAll('[data-task-title]')].some(el => el.textContent === ${JSON.stringify(multilineExpected)})`)
  const multiStyle = await evaluate<{ whiteSpace: string; lines: number }>(`(() => {
    const el = [...document.querySelectorAll('[data-task-title]')].find(n => n.textContent === ${JSON.stringify(multilineExpected)});
    const cs = getComputedStyle(el);
    return { whiteSpace: cs.whiteSpace, lines: el.getBoundingClientRect().height / parseFloat(cs.lineHeight) };
  })()`)
  assert(multiStyle.whiteSpace === 'pre-wrap' && multiStyle.lines >= 2.5, JSON.stringify(multiStyle))

  // Switch to wide desktop 1280x800 to test full layout, Pulse Rail, Priority 1-4 keys, Energy filters, Focus timer, Plan Map, Radar, Ctrl+K, Reflection, Vault live sync
  window.setSize(1280, 800)
  assertSize(1280, 800)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 168')
  await assertNoOverflow()

  // Verify sidebar drag-resize persists & double-click resets to 168px
  const resizer = '[data-sidebar-resizer]'
  await evaluate(`(() => {
    const handle = ${element(resizer)};
    const rect = handle.getBoundingClientRect();
    const startX = rect.left + rect.width / 2;
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, button: 0, clientX: startX, pointerId: 1 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: startX + 34, pointerId: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: startX + 34, pointerId: 1 }));
  })()`)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 202')
  assert.equal(await evaluate('localStorage.getItem("toolbox.todo.sidebarWidth")'), '202')
  await evaluate(`${element(resizer)}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true }))`)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 168')

  window.setSize(1120, 760)
  assertSize(1120, 760)
  await evaluate(`for (let i = 0; i < 11; i++) ${element(resizer)}.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 240')
  const focusCard = '[data-focus-slot="1"]'
  await wait(focusCard)
  assert(await evaluate(`(() => {
    const card = ${element(focusCard)};
    const bounds = card.getBoundingClientRect();
    const controls = [...card.querySelectorAll('button')].filter(btn => ['专注 25m', '完成'].includes(btn.textContent?.trim()));
    return controls.length === 2 && controls.every(btn => {
      const rect = btn.getBoundingClientRect();
      return !btn.disabled && rect.width > 0 && rect.left >= bounds.left && rect.right <= bounds.right;
    });
  })()`), 'Top 3 action buttons must fit the card at 1120px with a 240px sidebar')
  await assertNoOverflow()
  window.setSize(1280, 800)
  await evaluate(`${element(resizer)}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true }))`)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 168')

  await wait('[data-inbox-rail]', '&& ' + element('[data-inbox-rail]') + '.offsetHeight > 0')
  const topGrid = '[data-top3-zone] > div:last-child'
  const columns = (selector: string) => evaluate<number>('getComputedStyle(' + element(selector) + ').gridTemplateColumns.split(" ").length')
  assert.equal(await columns(topGrid), 3)
  assert.equal(await evaluate('Math.round(' + element('[data-pulse-rail]') + '.getBoundingClientRect().width)'), 268)
  assert(await evaluate('[...'+ element('[data-pulse-rail]') + '.querySelectorAll("section")].every(card => card.scrollWidth <= card.clientWidth + 1)'))
  await click('[data-sidebar-toggle]')
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 52')
  assert.equal(await evaluate('localStorage.getItem("toolbox.todo.sidebarCollapsed")'), 'true')
  await click('[data-sidebar-toggle]')
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 168')

  // 4. Priority 1-4 keyboard shortcut + Energy filter
  const quickWin = await todoRpc('saveTodo', { text: '顺手回复一封邮件', energy: 'quick', priority: 'p2', planScope: 'day', planTarget: snapshotToday }) as Todo
  await wait(`[data-todo-id="${quickWin.id}"] [data-task-row]`)
  await evaluate(`${element(`[data-todo-id="${quickWin.id}"] [data-task-row]`)}.focus()`)
  contents.sendInputEvent({ type: 'keyDown', keyCode: '1' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: '1' })
  await wait(`[data-todo-id="${quickWin.id}"] [data-priority-tag="p0"]`)
  assert.equal((await todoRpc('state') as Snapshot).docs.todos.todos.find(t => t.id === quickWin.id)?.priority, 'p0')

  await click('[data-energy-filter="quick"]')
  await wait('[data-task-stream]', `&& ${element(`[data-todo-id="${quickWin.id}"]`)} !== null && ${element(`[data-todo-id="${taskId}"]`)} === null`)
  await click('[data-energy-filter="deep"]')
  await wait('[data-task-stream]', `&& ${element(`[data-todo-id="${taskId}"]`)} !== null && ${element(`[data-todo-id="${quickWin.id}"]`)} === null`)
  await click('[data-energy-filter="all"]')

  // A full Top 3 always offers replacement, and an existing rank can swap with #1.
  const makeToday = (text: string) => todoRpc('saveTodo', { text, planScope: 'day', planTarget: snapshotToday }) as Promise<Todo>
  const slotTwo = await makeToday('第二重点')
  const slotThree = await makeToday('第三重点')
  const contender = await makeToday('可替换或直接完成')
  const contenderRow = '[data-row-id="' + contender.id + '"]'
  await todoRpc('setFocusSlot', { id: slotTwo.id, slot: 2 })
  await todoRpc('setFocusSlot', { id: slotThree.id, slot: 3 })
  await wait('[data-focus-slot="3"][data-focus-task="' + slotThree.id + '"]')
  await evaluate(element(contenderRow) + '.focus()')
  key('T')
  await wait(contenderRow + ' [data-focus-swap] [data-swap-slot="3"]')
  await click(contenderRow + ' [data-swap-slot="3"]')
  await wait('[data-focus-slot="3"][data-focus-task="' + contender.id + '"]')
  await click('[data-focus-slot="3"] button[aria-label="将 #3 升为 #1"]')
  await wait('[data-focus-slot="1"][data-focus-task="' + contender.id + '"]')
  await wait('[data-focus-slot="3"][data-focus-task="' + taskId + '"]')

  const longFirstStep = '打开当前任务的记录并读完最后一段，再把能够马上开始的小事写成一句话'.repeat(4)
  const firstStep = '[data-focus-slot="1"] textarea'
  await evaluate(element(firstStep) + '.focus()')
  await fill(firstStep, longFirstStep)
  assert(await evaluate(element(firstStep) + '.scrollHeight <= ' + element(firstStep) + '.clientHeight + 2'))
  key('Enter')
  await wait(contenderRow, '&& ' + element(contenderRow) + '.textContent.includes(' + JSON.stringify(longFirstStep) + ')')

  const contenderTitle = contenderRow + ' [data-task-title]'
  await evaluate(element(contenderTitle) + ".dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))")
  const inlineTitle = contenderRow + ' textarea[aria-label="编辑待办标题"]'
  await wait(inlineTitle, '&& document.activeElement === ' + element(inlineTitle))
  await fill(inlineTitle, '行内编辑已保存')
  key('Enter')
  await wait(contenderTitle, '&& ' + element(contenderTitle) + '.textContent === "行内编辑已保存"')
  key('Space')
  await wait('[data-task-stream]', '&& !' + element(contenderRow))
  assert.equal(await evaluate(element('[data-ui-drawer]') + ' === null'), true)
  await waitDoc('[role="status"][popover]', `&& document.querySelector('[role="status"][popover]').textContent.includes('已完成「行内编辑已保存」')`)
  await clickDoc('[role="status"][popover] button:not([aria-label])')
  await wait(contenderRow)
  await todoRpc('setFocusSlot', { id: taskId, slot: 1 })

  // Capture keeps its draft across views and uses Shift+Enter for Inbox.
  const captureMemo = '灵光一闪：整理年底健康体检清单'
  await fill(captureInput, captureMemo)
  await show('plans')
  key('N', ['control', 'alt'])
  await wait(captureInput, '&& document.activeElement === ' + element(captureInput))
  assert.equal(await evaluate(element(captureInput) + '.value'), captureMemo)
  const captureSubmit = '[data-capture-bar] button[type="submit"]'
  await withHeldWrites('saveMemo', 1, async () => {
    key('Enter', ['shift'])
    await wait(captureSubmit + ':disabled')
    await show('plans')
    await show('today')
    await wait(captureSubmit + ':disabled')
    await evaluate(element(captureInput) + '.focus()')
    key('Enter', ['shift'])
  })
  await wait('[data-inbox-rail]', '&& ' + element('[data-inbox-rail]') + '.textContent.includes("整理年底健康体检清单")')
  assert(await button('→ 待办', '[data-inbox-rail]'))
  await wait('[data-task-stream]', '&& ' + element('[data-task-stream]') + '.textContent.includes("灵光一闪：整理年底健康体检清单")')

  // 6. Focus Timer start + complete + points reward
  assert(await button('专注 25m', '[data-focus-slot="1"]'))
  await wait('[data-focus-bar]')
  assert(await button('完成并结算', '[data-focus-bar]'))
  await wait('[data-today-command-center]', '&& ' + element('[data-focus-bar]') + ' === null')
  const afterFocusSnap = await todoRpc('state') as Snapshot
  assert(afterFocusSnap.docs.rewards.ledger.some(e => e.pointsDelta > 0), 'completing focus should award points in ledger')

  // Deleting the focused task while the shield is enabled restores Today controls.
  await todoRpc('focusControl', { action: 'start', todoId: quickWin.id })
  await wait('[data-focus-countdown]')
  assert(await button('沉浸单焦', '[data-focus-bar]'))
  await wait('[data-focus-bar]', '&& ' + element(captureInput) + ' === null')
  assert(await button(quickWin.text, '[data-focus-bar]'))
  await wait(drawerText)
  assert(await button('删除', '[data-ui-drawer] footer'))
  await wait('dialog[open]')
  assert(await button('确认删除', 'dialog[open]'))
  await wait(captureInput, '&& ' + element('[data-focus-countdown]') + ' === null')
  assert.equal((await todoRpc('state') as Snapshot).settings.focusSession, null)
  await todoRpc('focusControl', { action: 'start', todoId: taskId })
  await wait('[data-focus-bar]', '&& ' + element(captureInput) + ' !== null')
  await todoRpc('focusControl', { action: 'stop' })

  // Reflection opens on demand before 18:00, saves on blur and can clear the selected energy.
  const reflection = '[data-quick-reflection]'
  const reflectionInput = reflection + ' input[aria-label="明天最重要的一件事"]'
  if (await evaluate(element('[data-reflection-toggle]') + '.ariaExpanded === "false"')) await click('[data-reflection-toggle]')
  await wait(reflectionInput)
  await fill(reflectionInput, '完成 v0.4.0 发布验收')
  assert(await button('保存复盘', reflection))
  await click(reflection + ' [data-reflection-mood="fulfilled"]')
  await click(reflection + ' [data-reflection-energy="4"]')
  await wait(reflection + ' [data-reflection-energy="4"][aria-pressed="true"]')
  await click(reflection + ' [data-reflection-energy="4"]')
  await wait(reflection + ' [data-reflection-energy="4"][aria-pressed="false"]')
  await evaluate(element(reflectionInput) + '.focus()')
  await fill(reflectionInput, '核对 v0.4.0 候选版')
  await evaluate(element(reflectionInput) + '.blur()')
  let todayJournals: Snapshot['docs']['journals']['entries'] = []
  for (let i = 0; i < 50; i++) {
    const journalSnap = await todoRpc('state') as Snapshot
    todayJournals = journalSnap.docs.journals.entries.filter(e => e.deletedAt === null && e.dateKey === snapshotToday)
    if (todayJournals.some(e => e.tomorrowOneThing === '核对 v0.4.0 候选版')) break
    await setTimeout(40)
  }
  assert.equal(todayJournals.length, 1)
  const [todayJournal] = todayJournals
  assert(todayJournal && todayJournal.mood === 'fulfilled' && todayJournal.energyLevel === null && todayJournal.tomorrowOneThing === '核对 v0.4.0 候选版', JSON.stringify(todayJournal))
  assert(!todayJournal.content.includes('完成 v0.4.0 发布验收') && !todayJournal.content.includes('核对 v0.4.0 候选版'))

  // A rapid double-click can only advance a recurring drawer task once.
  const tomorrow = new Date(Date.parse(snapshotToday) + 86400000).toISOString().slice(0, 10)
  const recurring = await todoRpc('saveTodo', { text: '抽屉重复待办快速完成', planScope: 'day', planTarget: snapshotToday,
    reminder: { date: tomorrow, time: '23:59', timeZone: 'UTC', repeat: { kind: 'daily' } } }) as Todo
  const recurringRow = `[data-todo-id="${recurring.id}"] [data-task-row]`
  await wait(recurringRow)
  await click(recurringRow)
  await wait('[data-todo-drawer="' + recurring.id + '"]')
  await withHeldWrites('toggleTodo', 1, async () => {
    await evaluate(`(() => {
      const button = [...document.querySelectorAll('[data-ui-drawer] footer button')].find(b => b.textContent === '完成待办');
      button.click();
      button.click();
    })()`)
  })
  const advanced = (await todoRpc('state') as Snapshot).docs.todos.todos.find(t => t.id === recurring.id)!
  assert.equal(advanced.reminder?.nextAt, recurring.reminder!.nextAt! + 86400000)
  assert.equal(advanced.done, false)
  await click(drawerClose)
  await todoRpc('deleteTodo', { id: recurring.id })

  // 8. Far-Future Radar (>14d / 2027 item isolated from Today!)
  const radarTodo = await todoRpc('saveTodo', { text: '2027 年云盘订阅续费检查', planScope: 'day', planTarget: '2027-06-15' }) as Todo
  await setTimeout(120)
  assert.equal(await evaluate(`${element('[data-task-stream]')}.textContent.includes("2027 年云盘订阅续费检查")`), false, '2027 item must be isolated from Today')
  const todayWithReminder = await todoRpc('saveTodo', { text: '今天开始，晚些再提醒', planScope: 'day', planTarget: snapshotToday,
    reminder: { date: new Date(Date.parse(snapshotToday) + 15 * 86_400_000).toISOString().slice(0, 10), time: '19:00' } }) as Todo
  await wait(`[data-task-stream] [data-todo-id="${todayWithReminder.id}"]`)
  await show('radar')
  await wait(`[data-radar-row="${radarTodo.id}"]`)
  await wait('[data-radar-month="2027-06"]')
  assert.equal(await evaluate(element(`[data-radar-row="${todayWithReminder.id}"]`) + ' === null'), true)
  const overdue = await todoRpc('saveTodo', { text: '雷达已逾期提醒', bucket: 'radar', planScope: 'day', planTarget: yesterday,
    reminder: { date: yesterday, time: '20:10', repeat: { kind: 'none' } } }) as Todo
  const overdueRadar = `[data-radar-row="${overdue.id}"]`
  await wait(overdueRadar)
  assert(await button('移到今日', overdueRadar))
  await wait(workspace, '&& ' + element(overdueRadar) + ' === null')
  assert(await button('撤销', workspace))
  await wait(overdueRadar)
  const restored = (await todoRpc('state') as Snapshot).docs.todos.todos.find(t => t.id === overdue.id)!
  assert.deepEqual(restored.reminder, overdue.reminder)
  assert(await button('移到今日', overdueRadar))
  await wait(workspace, '&& ' + element(overdueRadar) + ' === null')
  await show('today')
  await wait(`[data-task-stream] [data-todo-id="${overdue.id}"]`)
  const moved = (await todoRpc('state') as Snapshot).docs.todos.todos.find(t => t.id === overdue.id)!
  assert.equal(moved.planTarget, snapshotToday)
  assert.equal(moved.reminder?.date, snapshotToday)
  assert.equal(moved.reminder?.time, overdue.reminder?.time)
  assert.deepEqual(moved.reminder?.repeat, overdue.reminder?.repeat)

  // 9. Plan Map (Now / Next / Later columns & Domain weight)
  const mainPlan = await todoRpc('savePlan', { title: '工作主线：Toolbox 2026', weight: 'primary', stage: 'now', milestones: [
    { id: 'rc-build', title: '构建候选版', done: false },
    { id: 'rc-check', title: '验收候选版', done: false },
  ] }) as { id: string }
  await todoRpc('savePlan', { title: '近期支线：知识库迁移', weight: 'secondary', stage: 'next' })
  await todoRpc('savePlan', { title: '远期孵化：AI 自动化脚本', weight: 'maintenance', stage: 'later' })
  const railChild = await todoRpc('savePlan', { title: '子规划不应进入脉冲栏', stage: 'now', parentId: mainPlan.id }) as { id: string }
  await show('today')
  const nowRail = '[data-now-plans-rail]'
  await wait(nowRail, '&& ' + element(nowRail) + '.textContent.includes("Toolbox 2026")')
  assert.equal(await evaluate(element(nowRail) + '.textContent.includes("子规划不应进入脉冲栏")'), false)
  key('N', ['control'])
  await wait(captureInput, '&& document.activeElement === ' + element(captureInput))
  await fill(captureInput, '规划关联速记 !p0 明天 18:00 @"工作主线：Toolbox 2026"')
  await wait('[data-capture-preview]', '&& ' + element('[data-capture-preview]') + '.textContent.includes("@工作主线：Toolbox 2026")')
  key('Enter')
  await wait(captureInput, '&& ' + element(captureInput) + '.value === ""')
  const plannedCapture = (await todoRpc('state') as Snapshot).docs.todos.todos.find(item => item.text.trim() === '规划关联速记')
  assert(plannedCapture && plannedCapture.planId === mainPlan.id && plannedCapture.priority === 'p0' && plannedCapture.reminder?.time === '18:00')
  await todoRpc('deletePlan', { id: railChild.id })
  await show('plans')
  await wait('[data-horizon-column="now"]', '&& ' + element('[data-horizon-column="now"]') + '.textContent.includes("Toolbox 2026")')
  await wait('[data-horizon-column="next"]', '&& ' + element('[data-horizon-column="next"]') + '.textContent.includes("知识库迁移")')
  await wait('[data-horizon-column="later"]', '&& ' + element('[data-horizon-column="later"]') + '.textContent.includes("AI 自动化脚本")')
  await wait('[data-plan-tracks]', '&& ' + element('[data-plan-tracks]') + '.textContent.includes("主线赛道")')

  // Back-to-back milestone toggles persist both changes in the card and in the drawer.
  const planCard = '[data-plan-card][data-plan-id="' + mainPlan.id + '"]'
  const cardMilestone = planCard + ' input[aria-label="里程碑 构建候选版"]'
  await wait(cardMilestone)
  async function toggleBoth(scope: string, done: boolean) {
    await withHeldWrites('savePlan', 2, async () => {
      await evaluate(`for (const input of ${element(scope)}.querySelectorAll('input[aria-label^="里程碑 "]')) input.click()`)
    })
    const snapshot = await todoRpc('state') as Snapshot
    assert.deepEqual(snapshot.docs.todos.plans.find(p => p.id === mainPlan.id)?.milestones.map(m => m.done), [done, done])
  }
  await toggleBoth(planCard, true)
  await click(planCard + ' [data-plan-title]')
  const planDrawer = '[data-plan-drawer="' + mainPlan.id + '"]'
  await wait(planDrawer + ' input[aria-label="里程碑 构建候选版"]:checked')
  await toggleBoth(planDrawer, false)
  await click(drawerClose)
  await wait(workspace, '&& ' + element(planDrawer) + ' === null')

  // 10. Ctrl+K Command Palette search & jump
  key('K', ['control'])
  await wait('[data-command-palette]')
  await fill('[data-command-palette] input', '2027 年云盘订阅')
  await wait(`[data-palette-item="todo:${radarTodo.id}"]`)
  await click(`[data-palette-item="todo:${radarTodo.id}"]`)
  await wait('[data-ui-drawer]')
  assert.equal(await evaluate(`${element('[data-ui-drawer] textarea[name="text"]')}.value`), '2027 年云盘订阅续费检查')
  // Ctrl+K must not steal focus from a drawer input. From the drawer itself it can overlay it.
  await evaluate(element(drawerText) + '.focus()')
  key('K', ['control'])
  await wait(drawerText, '&& document.activeElement === ' + element(drawerText))
  assert.equal(await evaluate(element('[data-command-palette]') + ' === null'), true)
  await evaluate(element('[data-ui-drawer]') + '.focus()')
  key('K', ['control'])
  const paletteInput = '[data-command-palette] input'
  await wait(paletteInput, '&& document.activeElement === ' + element(paletteInput))
  const paletteClose = '[data-command-palette] button[aria-label="关闭命令搜索"]'
  key('Tab')
  await wait(paletteClose, '&& document.activeElement === ' + element(paletteClose))
  key('Tab', ['shift'])
  await wait(paletteInput, '&& document.activeElement === ' + element(paletteInput))
  key('End')
  const paletteActive = '[data-command-palette] [role="option"][aria-selected="true"]'
  await wait(paletteActive, '&& ' + element(paletteActive) + '.id === ' + element(paletteInput) + '.getAttribute("aria-activedescendant")')
  key('Home')
  await wait('[data-palette-item="act:new-todo"][aria-selected="true"]')
  await evaluate(element('[data-command-palette] [role="option"]') + '.focus()')
  key('Escape')
  await wait(drawerText, '&& ' + element('[data-command-palette]') + ' === null')
  await evaluate("window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true }))")
  assert.equal(await evaluate(element('[data-ui-drawer]') + ' !== null'), true)

  await todoRpc('saveThought', { title: '零散记录', content: '宽屏主题' })
  await todoRpc('saveThought', { title: '宽屏主题的前缀匹配', content: '用于检验搜索排序。' })
  const thought = await todoRpc('saveThought', { title: '宽屏主题', content: '在阅读区查看完整主题正文。' }) as { id: string }
  key('K', ['control'])
  await wait(paletteInput)
  await fill(paletteInput, '宽屏主题')
  const thoughtOption = '[data-palette-item="thought:' + thought.id + '"]'
  await wait(thoughtOption + '[aria-selected="true"]')
  await click(thoughtOption)
  await wait('[data-thinking-reader] article', '&& ' + element('[data-thinking-reader] article') + '.textContent.includes("在阅读区查看完整主题正文。")')
  assert.equal(await evaluate(element('[data-ui-drawer]') + ' === null'), true)

  // A palette jump to an older memo opens the collapsed rail and finds the exact row.
  window.setSize(820, 650)
  const olderMemo = await todoRpc('saveMemo', { content: '定位一条较旧的收件箱记录' }) as { id: string }
  for (let i = 0; i < 19; i++) await todoRpc('saveMemo', { content: '测试新收件箱记录 ' + i })
  await show('today')
  await wait('[data-pulse-toggle][aria-expanded="false"]')
  assert.equal(await evaluate(element('[data-inbox-rail]') + '.offsetHeight'), 0)
  key('K', ['control'])
  await wait(paletteInput)
  await fill(paletteInput, '测试新收件箱记录')
  const paletteOptions = '[data-command-palette] [role="listbox"]'
  await wait(paletteOptions, '&& ' + element(paletteOptions) + '.querySelectorAll("[data-palette-item]").length === 19')
  await wait(paletteOptions + ' [role="group"]')
  await evaluate(element(paletteInput) + '.focus()')
  key('Up')
  await wait(paletteOptions, `&& (() => {
    const list = ${element(paletteOptions)};
    const viewport = list.getBoundingClientRect();
    const active = [...list.querySelectorAll('[data-palette-item]')].at(-1);
    const rect = active.getBoundingClientRect();
    return list.scrollTop > 0 && active.getAttribute('aria-selected') === 'true' && rect.top >= viewport.top && rect.bottom <= viewport.bottom;
  })()`)
  await fill(paletteInput, '定位一条较旧')
  const memoOption = '[data-palette-item="memo:' + olderMemo.id + '"]'
  await wait(memoOption)
  await click(memoOption)
  const memoRow = '[data-memo-id="' + olderMemo.id + '"]'
  await wait(memoRow, '&& document.activeElement === ' + element(memoRow))
  await wait('[data-pulse-toggle][aria-expanded="true"]')
  window.setSize(1280, 800)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 168')

  // 11. Vault status badge & live external Markdown change reflection (isolated temp vault ONLY)
  await show('today')
  await wait('[data-vault-pill] [data-vault-dot="synced"]')
  await todoRpc('syncVault')
  const vaultFocusFile = join(initialSnap.vault.path, 'FOCUS.md')
  const rawFocus = await readFile(vaultFocusFile, 'utf8')
  const updatedFocus = rawFocus.replace('Q4 稳定交付桌面端 v0.4.0', 'Vault 外部实时编辑生效')
  await writeFile(vaultFocusFile, updatedFocus, 'utf8')
  await todoRpc('syncVault')
  await wait('[data-north-star-text]', '&& ' + element('[data-north-star-text]') + '.textContent.includes("Vault 外部实时编辑生效")')

  // 12. Thinking & Points quick verification + Settings Vault UI check
  await show('thinking')
  await wait('[data-thinking-index]')
  await wait('[data-thinking-reader] article', '&& ' + element('[data-thinking-reader] article') + '.textContent.includes("在阅读区查看完整主题正文。")')
  assert(await button('每日复盘', workspace))
  const thinkingReflection = '[data-evening-reflection-bar]'
  await wait(thinkingReflection + ' button[aria-pressed="true"]')
  await todoRpc('deleteJournal', { id: todayJournal.id })
  await wait(thinkingReflection, '&& !' + element(thinkingReflection + ' button[aria-pressed="true"]'))
  assert(await button('平静', thinkingReflection))
  await wait('[data-thinking-reader] input[aria-label="日记标题"]')
  const replacement = (await todoRpc('state') as Snapshot).docs.journals.entries.find(e => e.deletedAt === null && e.dateKey === snapshotToday)
  assert(replacement && replacement.id !== todayJournal.id && replacement.mood === 'calm')
  await show('points')
  await wait('[data-points-ledger]')
  await click(sidebar + ' button[aria-label="待办设置"]')
  await wait('dialog[open] input[name="vaultEnabled"]')
  assert(await button('取消', 'dialog[open]'))

  // 13. Hotkey quick-add focus & keep-alive navigation
  const snap = await todoRpc('state') as Snapshot
  const hotkeyState = { ...snap, revision: snap.revision + 1, quickAdd: snap.quickAdd + 1 }
  const origInvoke = manager.invoke
  manager.invoke = (id, revision, method, payload) => id === installed.id && method === 'state'
    ? Promise.resolve(hotkeyState) : origInvoke.call(manager, id, revision, method, payload)
  try {
    const quickInput = 'input[aria-label="快速添加待办"]'
    const quickFocus = `document.activeElement === ${element(quickInput)}`
    contents.send('tb:event', installed.id, 'state', hotkeyState)
    await wait(quickInput, '&& ' + quickFocus)
    const hostRail = 'nav[aria-label="Toolbox 导航"]'
    const surface = '[data-desk-todo]'
    await evaluate(`window.todoSmokeSurface = ${element(surface)}; void 0`)
    await evaluate(`document.querySelector('${hostRail} button[aria-label="全局设置"]').click()`)
    await wait(surface, `&& ${element(surface)} === window.todoSmokeSurface && ${element(surface)}.closest('[hidden]') !== null`)
    await evaluate(`document.querySelector('${hostRail} button[title="待办与规划"]').click()`)
    await wait(quickInput, `&& ${element(surface)} === window.todoSmokeSurface && ${element(surface)}.closest('[hidden]') === null`)
  } finally {
    manager.invoke = origInvoke
  }

  assert.deepEqual(errors, [])
  console.log('Electron ' + process.versions.electron + ' | v0.4.0 Command Center, North Star, Morning Reset, Top-3 & Auto-Saving Drawer, Priority 1-4, Energy Filters, Inbox Triage, Focus Timer, Plan Map, Far-Future Radar, Ctrl+K Palette, Quick Reflection & Isolated Vault Live Sync passed')
  app.quit()
}

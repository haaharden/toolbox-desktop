import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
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
  const todoRpc = (method: string, payload?: unknown) => manager.invoke(installed.id, installed.revision, method, payload)
  assert((await stat(join(data, 'plugins', 'todo', 'data', 'todos.json'))).isFile())
  const window = win.window
  window.setSize(440, 540)
  const contents = window.webContents
  const errors: string[] = []
  contents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message) })
  const root = 'document.querySelector("main")'
  const evaluate = <T>(script: string) => contents.executeJavaScript(script) as Promise<T>
  const element = (selector: string) => root + '?.querySelector(' + JSON.stringify(selector) + ')'
  async function wait(selector: string, expression = '!== null', timeout = 5000) {
    const call = element(selector)
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (await evaluate('Boolean(' + call + ') && (' + call + ' ' + expression + ')')) return
      await setTimeout(80)
    }
    throw new Error('Todo UI condition timed out: ' + selector + ' ' + expression + '\n' +
      await evaluate(root + '?.innerHTML') + '\n' + errors.join('\n'))
  }
  async function click(selector: string) { await evaluate(element(selector) + '?.click()') }
  async function button(text: string, scope: string) {
    return evaluate(`(() => {
      const button = [...(${element(scope)}?.querySelectorAll('button') ?? [])].find(value => value.textContent === ${JSON.stringify(text)});
      if (!button) return false;
      button.click();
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
  const nav = 'nav[aria-label="待办主导航"]'
  const sidebar = '[data-todo-sidebar]'
  const workspace = '[data-todo-workspace]'
  async function assertNoOverflow() {
    const widths = await evaluate<{ width: number; content: number }[]>(`[document.querySelector('main'), ${element('[data-desk-todo]')},
      ${element(workspace)}, ${element(nav)}].map(node => ({ width: node.clientWidth, content: node.scrollWidth }))`)
    assert(widths.every(({ width, content }) => width > 0 && content <= width), JSON.stringify(widths))
  }
  async function show(domain: string) {
    const trigger = nav + ' [data-domain="' + domain + '"]'
    await click(trigger)
    await wait('[data-todo-workspace="' + domain + '"]')
    await wait(trigger, '&& ' + element(trigger) + '.getAttribute("aria-current") === "page"')
    await assertNoOverflow()
  }
  await wait('input[aria-label="快速添加待办"]')
  function assertSize(width: number, height: number) {
    const { width: actualWidth, height: actualHeight } = window.getBounds()
    // Electron can round the native minimum window size up at fractional Windows scale factors.
    assert(Math.abs(actualWidth - width) <= 2 && Math.abs(actualHeight - height) <= 2, `${actualWidth}×${actualHeight}`)
  }
  assertSize(440, 540)
  assert.equal(await evaluate(`${element(sidebar)}.getBoundingClientRect().bottom <= ${element(workspace)}.getBoundingClientRect().top`), true)
  await assertNoOverflow()
  for (const theme of ['dark', 'light']) {
    await evaluate('window.toolboxHost.updateSettings({ theme: ' + JSON.stringify(theme) + ' })')
    await wait('[data-desk-todo]', '&& getComputedStyle(' + element('[data-desk-todo]') + ').colorScheme === ' + JSON.stringify(theme))
  }
  const draftTitle = '验证可自然换行的窄窗待办：' + 'LongUnbrokenText'.repeat(6)
  const task = draftTitle + '（已编辑）'
  await fill('input[aria-label="快速添加待办"]', draftTitle)
  await click('form button[type="submit"]')
  await wait('[data-task-title]', '&& ' + element('[data-task-title]') + '.textContent === ' + JSON.stringify(draftTitle))
  const taskId = ((await todoRpc('state') as Snapshot).docs.todos.todos.find(item => item.text === draftTitle))!.id
  assert(await button('全部', workspace))
  const visibleCard = '[role="tabpanel"]:not([hidden]) [data-todo-card]'
  const visibleRow = visibleCard + ' [data-task-row]'
  assert.equal(await evaluate(`${element(visibleRow)}.querySelector('button[aria-label="添加子任务"]') === null`), true)
  assert.equal(await evaluate(`${element(visibleRow)}.querySelector('button[aria-label^="编辑 "]') === null`), true)
  await click(visibleRow)
  await wait('dialog[open] textarea[name="text"]')
  const textareaHeight = await evaluate<number>(`${element('dialog[open] textarea[name="text"]')}.offsetHeight`)
  assert(textareaHeight >= 40, `autoGrow textarea must not collapse inside dialog, got ${textareaHeight}px`)
  const savedReminder = { date: '2099-01-01', time: '09:00', timeZone: 'UTC' }
  // Deliver the same state event a sync publishes while the user is editing the title.
  await todoRpc('saveTodo', { id: taskId, reminder: savedReminder, strongAlert: true, pinned: true })
  await wait(visibleCard, '&& ' + element(visibleCard) + '.textContent.includes("强提醒")')
  assert.equal(await evaluate(element('dialog[open] input[name="hasReminder"]') + ' === null'), true)
  await fill('dialog textarea[name="text"]', task)
  await click('dialog[open] button[type="submit"]')
  const visibleTitle = visibleCard + ' [data-task-title]'
  await wait(visibleTitle, '&& ' + element(visibleTitle) + '.textContent === ' + JSON.stringify(task))
  const currentTask = async (): Promise<Todo | undefined> => (await todoRpc('state') as Snapshot).docs.todos.todos.find(item => item.id === taskId)
  const edited = await currentTask()
  assert(edited?.reminder)
  assert.equal(edited.reminder.date, savedReminder.date)
  assert.equal(edited.reminder.time, savedReminder.time)
  assert(edited.strongAlert && edited.pinned)
  await click(visibleRow)
  await wait('dialog[open] input[name="hasReminder"]')
  assert.equal(await evaluate(`${element('dialog[open]')}.textContent.includes('提醒时区')`), false)
  const snapshotToday = (await todoRpc('state') as Snapshot).today
  const snapshotTomorrow = new Date(Date.parse(snapshotToday) + 86_400_000).toISOString().slice(0, 10)
  const schedule = 'dialog[open] [aria-label="排期"]'
  const reminderDate = 'dialog[open] input[name="reminderDate"]'
  assert(await button('今天', schedule))
  await wait(reminderDate, '&& ' + element(reminderDate) + '.value === ' + JSON.stringify(snapshotToday))
  assert(await button('明天', schedule))
  await wait(reminderDate, '&& ' + element(reminderDate) + '.value === ' + JSON.stringify(snapshotTomorrow))
  assert(await button('指定日期', schedule))
  const custom = '2099-03-11'
  await fill('dialog[open] input[type="date"][name="planTarget"]', custom)
  await wait(reminderDate, '&& ' + element(reminderDate) + '.value === ' + JSON.stringify(custom))
  assert(await button('不限日期', schedule))
  assert.equal(await evaluate(element(reminderDate) + ' === null'), true)
  await click('dialog[open] button[type="submit"]')
  await wait(visibleCard, '&& !' + element(visibleCard) + '.textContent.includes("强提醒")')
  assert.equal((await currentTask())?.reminder, null)
  assert.equal((await currentTask())?.planScope, 'backlog')
  assert.equal((await currentTask())?.planTarget, null)

  await todoRpc('saveTodo', { id: taskId, planScope: 'day', planTarget: custom })
  await click(visibleRow)
  const planTarget = 'dialog[open] input[type="date"][name="planTarget"]'
  await wait(planTarget, '&& ' + element(planTarget) + '.value === ' + JSON.stringify(custom))
  const toggleReminder = () => evaluate(`
    [...${element('dialog[open]')}.querySelectorAll('label')].find(label => label.textContent === '设置提醒').querySelector('input').click()
  `)
  await toggleReminder()
  await wait(reminderDate, '&& ' + element(reminderDate) + '.value === ' + JSON.stringify(custom))
  await toggleReminder()
  assert(await button('明天', schedule))
  assert.equal(await evaluate(element(reminderDate) + ' === null'), true)
  await toggleReminder()
  await wait(reminderDate, '&& ' + element(reminderDate) + '.value === ' + JSON.stringify(snapshotTomorrow))
  await toggleReminder()
  assert(await button('指定日期', schedule))
  const uncheckedCustom = '2099-03-12'
  await fill(planTarget, uncheckedCustom)
  await toggleReminder()
  await wait(reminderDate, '&& ' + element(reminderDate) + '.value === ' + JSON.stringify(uncheckedCustom))
  // Verify custom DatePicker popover opens in Top Layer, selects a date, and Escape closes only the popover.
  await click('dialog[open] [data-datepicker-trigger="reminderDate"]')
  await wait('dialog[open] [data-datepicker-popover="reminderDate"]')
  const pickedDate = '2099-03-18'
  await click(`dialog[open] [data-datepicker-popover="reminderDate"] button[data-date="${pickedDate}"]`)
  await wait(reminderDate, '&& ' + element(reminderDate) + '.value === ' + JSON.stringify(pickedDate))
  await click('dialog[open] [data-datepicker-trigger="reminderDate"]')
  await wait('dialog[open] [data-datepicker-popover="reminderDate"]')
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  await wait('dialog[open]', '&& ' + element('dialog[open] [data-datepicker-popover="reminderDate"]') + ' === null')
  await click('dialog[open] [data-datepicker-trigger="reminderDate"]')
  await wait('dialog[open] [data-datepicker-popover="reminderDate"]')
  // Clicking the dialog backdrop while a popover is open must close ONLY the popover and keep dialog open.
  await evaluate(`(() => {
    const dialog = ${element('dialog[open]')};
    dialog.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, clientX: 2, clientY: 2, pointerId: 1 }));
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, clientX: 2, clientY: 2 }));
  })()`)
  await wait('dialog[open]', '&& ' + element('dialog[open] [data-datepicker-popover="reminderDate"]') + ' === null')
  // Verify custom TimePicker popover stays strictly inside the 440×540 viewport and allows picking hour/minute then 确定.
  await click('dialog[open] [data-timepicker-trigger="time"]')
  await wait('dialog[open] [data-timepicker-popover="time"]')
  await setTimeout(50)
  const timePopoverBounds = await evaluate<{ top: number; bottom: number; confirmBottom: number; viewportH: number }>(`(() => {
    const pop = ${element('dialog[open] [data-timepicker-popover="time"]')};
    const confirm = [...pop.querySelectorAll('button')].find(b => b.textContent === '确定');
    const r = pop.getBoundingClientRect();
    const cr = confirm.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, confirmBottom: cr.bottom, viewportH: window.innerHeight };
  })()`)
  assert(timePopoverBounds.top >= 0 && timePopoverBounds.bottom <= timePopoverBounds.viewportH
    && timePopoverBounds.confirmBottom <= timePopoverBounds.viewportH, JSON.stringify(timePopoverBounds))
  await click('dialog[open] [data-timepicker-popover="time"] button[data-hour="14"]')
  await wait('dialog[open] [data-timepicker-popover="time"]')
  await click('dialog[open] [data-timepicker-popover="time"] button[data-minute="35"]')
  assert(await button('确定', 'dialog[open] [data-timepicker-popover="time"]'))
  await wait('dialog[open] input[name="time"]', '&& ' + element('dialog[open] input[name="time"]') + '.value === "14:35"')
  // Switching to 不限日期 clears reminder; re-enabling 设置提醒 switches off 不限日期 cleanly.
  assert(await button('不限日期', schedule))
  assert.equal(await evaluate(element(reminderDate) + ' === null'), true)
  await toggleReminder()
  await wait(reminderDate)
  assert.equal(await evaluate(`[...${element(schedule)}.querySelectorAll('button')].find(b => b.textContent === '不限日期').getAttribute('aria-pressed')`), 'false')
  assert(await button('取消', 'dialog[open]'))

  // Verify multiline todos normalize CRLF->LF and render with preserved line breaks.
  const multilineRaw = '多行待办第一行\r\n第二行详情\n第三行收尾'
  const multilineExpected = '多行待办第一行\n第二行详情\n第三行收尾'
  await todoRpc('saveTodo', { text: multilineRaw, planScope: 'day', planTarget: snapshotToday })
  const savedMultiline = (await todoRpc('state') as Snapshot).docs.todos.todos.find(item => item.text === multilineExpected)
  assert(savedMultiline && !savedMultiline.text.includes('\r'), 'multiline todo must normalize CRLF to LF')
  assert(await button('今日', workspace))
  await wait('[data-task-title]', `&& [...document.querySelectorAll('[data-task-title]')].some(el => el.textContent === ${JSON.stringify(multilineExpected)})`)
  const multilineStyle = await evaluate<{ whiteSpace: string; lines: number }>(`(() => {
    const el = [...document.querySelectorAll('[data-task-title]')].find(node => node.textContent === ${JSON.stringify(multilineExpected)});
    const cs = getComputedStyle(el);
    return { whiteSpace: cs.whiteSpace, lines: el.getBoundingClientRect().height / parseFloat(cs.lineHeight) };
  })()`)
  assert(multilineStyle.whiteSpace === 'pre-wrap' && multilineStyle.lines >= 2.5, JSON.stringify(multilineStyle))
  await todoRpc('deleteTodo', { id: savedMultiline.id })

  await todoRpc('saveTodo', { id: taskId, planScope: 'day', planTarget: snapshotToday })
  assert(await button('今日', workspace))
  await wait(visibleTitle, '&& ' + element(visibleTitle) + '.textContent === ' + JSON.stringify(task))
  await click(visibleRow)
  await wait('dialog[open] [data-subtasks-card] input[aria-label="添加子任务"]')
  await fill('dialog[open] [data-subtasks-card] input[aria-label="添加子任务"]', '子任务同样左对齐')
  assert(await button('添加', 'dialog[open] [data-subtasks-card]'))
  await wait('dialog[open] [data-subtask-editor-row]', '&& ' + element('dialog[open] [data-subtask-editor-row]') + '.textContent.includes("子任务同样左对齐")')
  assert(await button('子任务同样左对齐', 'dialog[open] [data-subtask-editor-row]'))
  await wait('dialog[open] header button', '&& ' + element('dialog[open] header') + '.textContent.includes("返回父任务")')
  assert(await button('返回父任务', 'dialog[open] header'))
  await wait('dialog[open] [data-subtasks-card]')
  assert(await button('取消', 'dialog[open]'))
  await wait('[data-todo-card] [data-todo-card]')
  const taskGeometry = await evaluate<{ card: number; row: number; check: number; title: number; overlap: boolean; wrapped: boolean }>(`(() => {
    const card = ${element('[data-todo-card]')};
    const row = card.querySelector('[data-task-row]');
    const check = row.querySelector('input').getBoundingClientRect();
    const title = row.querySelector('[data-task-title]');
    const rect = title.getBoundingClientRect();
    return { card: card.clientWidth, row: row.scrollWidth, check: check.width, title: rect.width,
      overlap: check.right > rect.left || rect.right > card.getBoundingClientRect().right,
      wrapped: rect.height > 1.8 * parseFloat(getComputedStyle(title).lineHeight) };
  })()`)
  assert(taskGeometry.check >= 15 && taskGeometry.wrapped && !taskGeometry.overlap && taskGeometry.row <= taskGeometry.card, JSON.stringify(taskGeometry))
  await assertNoOverflow()
  await show('plans')
  assert(await button('新建规划', sidebar))
  await wait('dialog[open] input[name="title"]')
  // Verify custom Select popover & Plan horizon reactivity (custom horizon reveals DatePicker for periodKey).
  assert.equal(await evaluate(element('dialog[open] [data-datepicker-trigger="periodKey"]') + ' === null'), true)
  await click('dialog[open] [data-select-trigger="horizonType"]')
  await wait('dialog[open] [data-select-popover="horizonType"]')
  await click('dialog[open] [data-select-popover="horizonType"] button[data-value="custom"]')
  await wait('dialog[open] [data-datepicker-trigger="periodKey"]')
  await click('dialog[open] [data-select-trigger="horizonType"]')
  await wait('dialog[open] [data-select-popover="horizonType"]')
  await click('dialog[open] [data-select-popover="horizonType"] button[data-value="open"]')
  await wait('dialog[open]', '&& ' + element('dialog[open] [data-datepicker-trigger="periodKey"]') + ' === null')
  const plan = '明确并持续跟进本阶段目标'.repeat(5)
  await fill('dialog input[name="title"]', plan)
  await click('dialog[open] button[type="submit"]')
  await wait('[data-plan-title]', '&& ' + element('[data-plan-title]') + '.textContent === ' + JSON.stringify(plan))
  const planGeometry = await evaluate<{ barWidth: number; buttonWidths: number[]; overlap: boolean; sameRow: boolean }>(`(() => {
    const card = ${element('[data-plan-card]')};
    const box = card.getBoundingClientRect();
    const row = card.querySelector('[data-plan-row]');
    const check = row.querySelector('input').getBoundingClientRect();
    const title = row.querySelector('[data-plan-title]').getBoundingClientRect();
    const tags = row.querySelector('[data-plan-tags]').getBoundingClientRect();
    const actions = card.querySelector('[data-plan-actions]');
    const buttons = [...actions.querySelectorAll('button')].map(button => button.getBoundingClientRect());
    return { barWidth: actions.clientWidth, buttonWidths: buttons.map(b => b.width),
      overlap: check.right > title.left || title.right > tags.left || tags.right > box.right || buttons.at(-1).right > box.right
        || buttons.some((value, index) => index > 0 && buttons[index - 1].right > value.left),
      sameRow: buttons.every(value => value.top === buttons[0].top) };
  })()`)
  assert(!planGeometry.overlap && planGeometry.sameRow, JSON.stringify(planGeometry))
  await assertNoOverflow()
  await show('thinking')
  await wait('button[role="tab"][aria-selected="true"]', '&& ' + element('button[role="tab"][aria-selected="true"]') + '.textContent === "主题思考"')
  assert(await button('日记', workspace))
  await wait(workspace + ' [role="tabpanel"] button')
  assert(await button('周报', workspace))
  await wait('dialog[open] input[name="title"]', '&& ' + element('dialog[open] input[name="title"]') + '.value === "周报"')
  assert(await button('取消', 'dialog[open]'))
  await assertNoOverflow()
  await show('points')
  assert(await button('载入默认规则与奖励', workspace))
  await wait(workspace + ' input[aria-label="启用 今日学习 25 分钟"]')
  await click(sidebar + ' button[aria-label="待办设置"]')
  await wait('dialog[open] input[name="showDone"]')
  assert.equal(await evaluate(`${element('dialog[open]')}.textContent.includes('提醒时区')`), false)
  assert(await button('取消', 'dialog[open]'))
  const saveDirectory = join(data, 'plugins', 'todo', 'data')
  const saved = JSON.parse(await readFile(join(saveDirectory, 'todos.json'), 'utf8'))
  const savedParent = saved.todos.find((value: { text: string }) => value.text === task)
  assert(savedParent)
  assert(saved.todos.some((value: { parentId: string }) => value.parentId === savedParent.id))
  assert(saved.plans.some((value: { title: string }) => value.title === plan))
  await win.load()
  await wait('[data-task-title]', '&& ' + element('[data-task-title]') + '.textContent === ' + JSON.stringify(task))
  window.setSize(1280, 800)
  assertSize(1280, 800)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 164')
  assert.equal(await evaluate(`[...${element(sidebar)}.querySelectorAll('button[aria-label="同步"]')].filter(button => {
    const { width, height } = button.getBoundingClientRect()
    return width === 28 && height === 28 && parseFloat(getComputedStyle(button).borderRadius) >= 14
  }).length`), 1, 'desktop sync control should stay circular and 28px square')
  async function assertColumns(leftSelector: string, rightSelector: string, fixedWidth: number, fixedSide: 'left' | 'right' = 'right') {
    await wait(rightSelector)
    const geometry = await evaluate<{ gap: number; top: number; width: number; left: number; right: number }>(`(() => {
      const left = ${element(leftSelector)}.getBoundingClientRect();
      const right = ${element(rightSelector)}.getBoundingClientRect();
      return { gap: right.left - left.right, top: right.top - left.top, width: ${fixedSide}.width, left: left.width, right: right.width };
    })()`)
    assert(geometry.gap >= 0 && Math.abs(geometry.top) < 2 && Math.abs(geometry.width - fixedWidth) < 2, JSON.stringify(geometry))
    await assertNoOverflow()
    return geometry
  }
  // Verify drag-resizing sidebar persists across reload and double-click resets to 164px.
  const resizer = '[data-sidebar-resizer]'
  await wait(resizer)
  await evaluate(`(() => {
    const handle = ${element(resizer)};
    const rect = handle.getBoundingClientRect();
    const startX = rect.left + rect.width / 2;
    handle.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, button: 0, clientX: startX, pointerId: 1 }));
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: startX + 36, pointerId: 1 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: startX + 36, pointerId: 1 }));
  })()`)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 200')
  assert.equal(await evaluate('localStorage.getItem("toolbox.todo.sidebarWidth")'), '200')
  await win.load()
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 200')
  await evaluate(`${element(resizer)}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, composed: true }))`)
  await wait(sidebar, '&& ' + element(sidebar) + '.offsetWidth === 164')
  assert.equal(await evaluate('localStorage.getItem("toolbox.todo.sidebarWidth")'), '164')

  const desktop = await assertColumns(sidebar, workspace, 164, 'left')
  assert(desktop.right > 960, JSON.stringify(desktop))
  await assertColumns('[data-task-stream]', '[data-task-context]', 252)
  await click('[data-todo-card] [data-todo-card] [data-task-row]')
  await wait('dialog[open] textarea[name="text"]', '&& ' + element('dialog[open] textarea[name="text"]') + '.value === "子任务同样左对齐"')
  assert(await evaluate(`${element('dialog[open] header')}.textContent.includes('返回父任务')`))
  assert(await button('取消', 'dialog[open]'))
  await assertNoOverflow()

  // Verify typing "1735" into a blank Habit TimePicker and directly clicking Save persists "17:35".
  assert(await button('新建习惯', '[data-task-context]'))
  await wait('dialog[open] input[name="name"]')
  await fill('dialog[open] input[name="name"]', '晚间拉伸')
  await click('dialog[open] [data-timepicker-trigger="reminderTime"]')
  await wait('dialog[open] [data-timepicker-popover="reminderTime"] input[aria-label="输入时间"]')
  await fill('dialog[open] [data-timepicker-popover="reminderTime"] input[aria-label="输入时间"]', '1735')
  await evaluate(`(() => {
    const submit = ${element('dialog[open] button[type="submit"]')};
    submit.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, pointerId: 1 }));
    submit.click();
  })()`)
  await wait('[data-task-context]', '&& ' + element('[data-task-context]') + '.textContent.includes("晚间拉伸")')
  const savedHabit = (await todoRpc('state') as Snapshot).docs.todos.habits.find(item => item.name === '晚间拉伸')
  assert.equal(savedHabit?.reminderTime, '17:35')

  const secondPlan = '宽屏第二张规划纸'
  await todoRpc('savePlan', { title: secondPlan })
  await show('plans')
  const cards = '[data-plan-grid] > [data-plan-card]'
  await wait(cards + ':nth-child(2)')
  const gridWidth = await evaluate<number>(`(${element('[data-plan-grid]')}.clientWidth - 12) / 2`)
  await assertColumns(cards + ':first-child', cards + ':nth-child(2)', gridWidth)
  const secondCard = await evaluate<number>(`[...${element('[data-plan-grid]')}.children].findIndex(card => card.textContent.includes(${JSON.stringify(secondPlan)})) + 1`)
  assert(await button('编辑', cards + ':nth-child(' + secondCard + ')'))
  await wait('dialog[open] form')
  assert(await button('删除', 'dialog[open] form'))
  const confirm = 'dialog[open]:not(:has(form))'
  await wait(confirm)
  assert(await button('取消', confirm))
  await wait('dialog[open] form')
  assert(await button('删除', 'dialog[open] form'))
  await wait(confirm)
  assert(await button('确认删除', confirm))
  await wait('[data-plan-title]', '&& ' + element('[data-plan-title]') + '.textContent === ' + JSON.stringify(plan))
  const currentPlans = (await todoRpc('state') as Snapshot).docs.todos.plans
  assert(currentPlans.some(value => value.title === secondPlan && value.deletedAt !== null))

  const thought = await todoRpc('saveThought', { title: '宽屏主题', content: '在阅读区查看完整主题正文。' }) as { id: string }
  await show('thinking')
  await assertColumns('[data-thinking-index]', '[data-thinking-reader]', 264, 'left')
  await click('[data-thinking-index] button[aria-pressed="false"]:not([aria-label])')
  await wait('[data-thinking-reader] article', '&& ' + element('[data-thinking-reader] article') + '.textContent.includes("在阅读区查看完整主题正文。")')
  // Clicking the already-selected item in wide split-pane mode keeps it selected.
  await click('[data-thinking-index] button[aria-pressed="true"]:not([aria-label])')
  await wait('[data-thinking-reader] article', '&& ' + element('[data-thinking-reader] article') + '.textContent.includes("在阅读区查看完整主题正文。")')
  await click('[data-thinking-reader] button[aria-label="星标"]')
  await wait('[data-thinking-reader] button[aria-label="取消星标"]')
  assert((await todoRpc('state') as Snapshot).docs.thoughts.thoughts.some(item => item.id === thought.id && item.pinned))
  await show('points')
  await assertColumns('[data-points-summary]', '[data-points-ledger]', 320)

  // Supply the state event a global hotkey would publish without taking OS focus.
  const snapshot = await todoRpc('state') as Snapshot
  const hotkeyState = { ...snapshot, revision: snapshot.revision + 1, quickAdd: snapshot.quickAdd + 1 }
  const invoke = manager.invoke
  manager.invoke = (id, revision, method, payload) => id === installed.id && method === 'state'
    ? Promise.resolve(hotkeyState) : invoke.call(manager, id, revision, method, payload)
  try {
    const quickInput = 'input[aria-label="快速添加待办"]'
    const quickFocus = `document.activeElement === ${element(quickInput)}`
    contents.send('tb:event', installed.id, 'state', hotkeyState)
    await wait(quickInput, '&& ' + quickFocus)
    const hostRail = 'nav[aria-label="Toolbox 导航"]'
    const surface = '[data-desk-todo]'
    const sameSurface = `${element(surface)} === window.todoSmokeSurface`
    const hiddenWrapper = `${element(surface)}.closest('[hidden]')`
    const visible = `${element(surface)}.getClientRects().length > 0`
    await evaluate(`window.todoSmokeSurface = ${element(surface)}; void 0`)
    await evaluate(`document.querySelector('${hostRail} button[aria-label="全局设置"]').click()`)
    await wait(surface, `&& ${sameSurface} && ${hiddenWrapper} !== null && !(${visible})
      && document.querySelector('main #settings-heading')?.getClientRects().length > 0`)
    assert.equal(await evaluate(`document.querySelectorAll('main [role="radiogroup"] [role="radio"]').length`), 3)
    assert.equal(await evaluate(`[...document.querySelectorAll('main button')].some(b => b.textContent.includes('复制路径'))`), true)
    // Pressing Ctrl+N while Todo is parked in the hidden keep-alive wrapper must NOT open a Todo dialog.
    await evaluate('document.activeElement?.blur?.()')
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'N', modifiers: ['control'] })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'N', modifiers: ['control'] })
    await setTimeout(120)
    assert.equal(await evaluate(`document.querySelector('dialog[open]') === null`), true, 'Ctrl+N while Todo is hidden must not open Todo dialog')
    await evaluate(`document.querySelector('${hostRail} button[title="待办与规划"]').click()`)
    await wait(quickInput, `&& ${sameSurface} && ${hiddenWrapper} === null && ${visible}`)
    assert.equal(await evaluate(quickFocus), false, 'returning to Todo must not replay quick-add focus')
  } finally {
    manager.invoke = invoke
  }
  assert.deepEqual(errors, [])
  console.log('Electron ' + process.versions.electron + ' | Built-in Todo autostart, four domains, real RPC and disk persistence, concurrent reminder edits, local-time editors, confirmed deletion, quick-add focus and keep-alive navigation, 440×540 and 1280×800 layouts passed')
  app.quit()
}

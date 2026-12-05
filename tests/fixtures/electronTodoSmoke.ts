import assert from 'node:assert/strict'
import { mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { app } from 'electron'
import { launch } from '../../apps/host/src/main/host'
import type { Snapshot, Todo } from '../../plugins/todo/src/model'

export async function todoSmoke(key: string) {
  const data = join(import.meta.dirname, 'todo-userdata')
  await mkdir(data)
  app.setPath('userData', data)
  const host = await launch(key)
  assert(host)
  const { manager, win } = host
  const installed = manager.list().find(item => item.id === 'todo')
  assert.equal(installed?.status, 'active')
  const todoRpc = (method: string, payload?: unknown) => manager.invoke(installed.id, installed.revision, method, payload)
  assert((await stat(join(data, 'installed_plugins', 'todo', 'current', '.bundle.tbdx'))).isFile())
  const window = win.window
  window.setSize(440, 540)
  const contents = window.webContents
  const errors: string[] = []
  contents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message) })
  const root = 'document.querySelector("main [class~=min-h-full]")?.shadowRoot'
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
  async function show(title: string, domain: string) {
    assert(await button(title, nav))
    await wait('[data-domain="' + domain + '"]')
  }
  await wait('input[aria-label="快速添加待办"]')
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
  assert(await button('全部', '[data-domain="todo"]'))
  const editor = '[role="tabpanel"]:not([hidden]) button[aria-label=' + JSON.stringify('编辑 ' + draftTitle) + ']'
  await click(editor)
  await wait('dialog[open] textarea[name="text"]')
  const savedReminder = { date: '2099-01-01', time: '09:00', timeZone: 'UTC' }
  // Deliver the same state event a sync publishes while the user is editing the title.
  await todoRpc('saveTodo', { id: taskId, reminder: savedReminder, strongAlert: true, pinned: true })
  const visibleCard = '[role="tabpanel"]:not([hidden]) [data-todo-card]'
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
  await click(visibleCard + ' button[aria-label=' + JSON.stringify('编辑 ' + task) + ']')
  await wait('dialog[open] input[name="hasReminder"]')
  await evaluate(`(() => {
    const label = [...${element('dialog[open]')}.querySelectorAll('label')].find(label => label.textContent === '设置提醒');
    label.querySelector('input').click();
  })()`)
  await click('dialog[open] button[type="submit"]')
  await wait(visibleCard, '&& !' + element(visibleCard) + '.textContent.includes("强提醒")')
  assert.equal((await currentTask())?.reminder, null)
  assert(await button('今日', '[data-domain="todo"]'))
  await wait(visibleTitle, '&& ' + element(visibleTitle) + '.textContent === ' + JSON.stringify(task))
  assert(await button('添加子任务', visibleCard))
  await wait('dialog[open] textarea[name="text"]')
  await fill('dialog textarea[name="text"]', '子任务同样左对齐')
  await click('dialog[open] button[type="submit"]')
  await wait('[data-todo-card] [data-todo-card]')
  const taskGeometry = await evaluate<{ card: number; row: number; check: number; title: number; action: number; overlap: boolean; wrapped: boolean }>(`(() => {
    const card = ${element('[data-todo-card]')};
    const row = card.querySelector('[data-task-row]');
    const check = row.querySelector('input').getBoundingClientRect();
    const title = row.querySelector('[data-task-title]');
    const action = row.querySelector('button').getBoundingClientRect();
    const rect = title.getBoundingClientRect();
    return { card: card.clientWidth, row: row.scrollWidth, check: check.width, title: rect.width, action: action.width,
      overlap: check.right > rect.left || rect.right > action.left || action.right > card.getBoundingClientRect().right,
      wrapped: rect.height > 1.8 * parseFloat(getComputedStyle(title).lineHeight) };
  })()`)
  assert(taskGeometry.check >= 15 && taskGeometry.wrapped && !taskGeometry.overlap && taskGeometry.row <= taskGeometry.card, JSON.stringify(taskGeometry))
  await show('规划', 'plan')
  assert(await button('新建规划', '[data-domain="plan"]'))
  await wait('dialog[open] input[name="title"]')
  const plan = '明确并持续跟进本阶段目标'.repeat(5)
  await fill('dialog input[name="title"]', plan)
  await click('dialog[open] button[type="submit"]')
  await wait('[data-plan-title]', '&& ' + element('[data-plan-title]') + '.textContent === ' + JSON.stringify(plan))
  const planGeometry = await evaluate<{ barWidth: number; buttonWidths: number[]; overlap: boolean; sameRow: boolean; navFits: boolean }>(`(() => {
    const card = ${element('[data-plan-card]')};
    const box = card.getBoundingClientRect();
    const nav = ${element(nav)}.getBoundingClientRect();
    const row = card.querySelector('[data-plan-row]');
    const check = row.querySelector('input').getBoundingClientRect();
    const title = row.querySelector('[data-plan-title]').getBoundingClientRect();
    const tags = row.querySelector('[data-plan-tags]').getBoundingClientRect();
    const actions = card.querySelector('[data-plan-actions]');
    const buttons = [...actions.querySelectorAll('button')].map(button => button.getBoundingClientRect());
    return { barWidth: actions.clientWidth, buttonWidths: buttons.map(b => b.width),
      overlap: check.right > title.left || title.right > tags.left || tags.right > box.right || buttons.at(-1).right > box.right
        || buttons.some((value, index) => index > 0 && buttons[index - 1].right > value.left),
      sameRow: buttons.every(value => value.top === buttons[0].top),
      navFits: nav.left > box.left && nav.right <= box.right && document.querySelector('main').scrollWidth === document.querySelector('main').clientWidth };
  })()`)
  assert(!planGeometry.overlap && planGeometry.sameRow && planGeometry.navFits, JSON.stringify(planGeometry))
  await show('思考', 'thinking')
  await wait('button[role="tab"][aria-selected="true"]', '&& ' + element('button[role="tab"][aria-selected="true"]') + '.textContent === "主题思考"')
  assert(await button('日记', '[data-domain="thinking"]'))
  await wait('[data-domain="thinking"] [role="tabpanel"]:not([hidden]) button')
  await show('积分', 'points')
  assert(await button('载入默认规则与奖励', '[data-domain="points"]'))
  await wait('[data-domain="points"] input[aria-label="启用 今日学习 25 分钟"]')
  const saveDirectory = join(data, 'plugins', 'todo', 'data')
  const saved = JSON.parse(await readFile(join(saveDirectory, 'todos.json'), 'utf8'))
  const savedParent = saved.todos.find((value: { text: string }) => value.text === task)
  assert(savedParent)
  assert(saved.todos.some((value: { parentId: string }) => value.parentId === savedParent.id))
  assert(saved.plans.some((value: { title: string }) => value.title === plan))
  await win.load()
  await wait('[data-task-title]', '&& ' + element('[data-task-title]') + '.textContent === ' + JSON.stringify(task))
  await show('规划', 'plan')
  await wait('[data-plan-title]', '&& ' + element('[data-plan-title]') + '.textContent === ' + JSON.stringify(plan))
  assert.deepEqual(errors, [])
  console.log('Electron ' + process.versions.electron + ' | Todo baseline signature and autostart, four domains, real RPC and disk persistence, concurrent reminder edits, 440px task and plan layout passed')
  app.quit()
}

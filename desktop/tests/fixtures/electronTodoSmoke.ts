import dietExample from '../../contract/drive/diet.json'
import focusExample from '../../contract/drive/focus.json'
import { addDays, dayKey } from '../../plugins/todo/src/dates'
import { createTestPlans, testFocus } from './testPlans'
import { planGestures } from './planGestures'
import { assertSilent } from './silentWindows'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { app } from 'electron'
import { launch } from '../../apps/host/src/main/host'
import type { Snapshot } from '../../plugins/todo/src/model'

const domains = ['tasks', 'plans', 'focus', 'meals', 'reflections', 'thinking', 'articles', 'points'] as const

export async function todoSmoke() {
  process.env.TOOLBOX_DISABLE_OS_NOTIFICATIONS = '1'
  const gestures = process.argv.includes('--plan-gestures')
  if (gestures) assert(!process.argv.includes('--native-windows'))
  const data = join(import.meta.dirname, gestures ? 'plan-userdata' : 'todo-userdata')
  const pluginData = join(data, 'plugins', 'todo', 'data')
  mkdirSync(pluginData, { recursive: true })
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ accelerator: 'Ctrl+Alt+Shift+F9', theme: 'dark' }))
  const relaunch = process.argv.find(arg => arg.startsWith('--relaunch='))?.split('=')[1]
  if (relaunch === 'legacy') {
    const file = join(pluginData, 'settings.json')
    const settings = JSON.parse(readFileSync(file, 'utf8'))
    delete settings.lifeOnly
    settings.tasksFolded = true
    writeFileSync(file, JSON.stringify(settings))
  }
  if (!relaunch && !gestures) {
    const example = structuredClone(dietExample)
    example.notices[0]!.frequency = 'daily'
    example.items.find(i => i.id === 's1')!.safety = 'avoid'
    if (process.platform === 'win32') example.manuals = [] // provided by the Node CLI staging fixture
    else example.manuals[0]!.markdown = '1. [示例](https://example.org/)\n<img src=x onerror=alert(1)>'
    mkdirSync(join(pluginData,'diet'),{recursive:true})
    writeFileSync(join(pluginData,'diet','diet-guide.json'),JSON.stringify(example))
    const sample = focusExample.data.days[0]!
    const day = addDays(dayKey(Date.now()),-1)
    writeFileSync(join(pluginData,'focus.json'),JSON.stringify({version:1,sessions:[],days:[{...sample,day,updatedAt:Date.now()}]}))
  }
  app.setPath('userData', data)
  app.setPath('sessionData', data)
  assert.equal(app.getPath('userData'), data)

  const host = await launch()
  assert(host)
  const { manager, win: { window } } = host
  const activeTodo = () => {
    const plugin = manager.list().find(item => item.id === 'todo' && item.status === 'active')
    assert(plugin)
    return plugin
  }
  activeTodo()
  const todoRpc = <T = unknown>(method: string, payload?: unknown) => {
    const plugin = activeTodo()
    return manager.invoke(plugin.id, plugin.revision, method, payload) as Promise<T>
  }
  const snapshot = () => todoRpc<Snapshot>('state')
  assert((await stat(join(pluginData, 'todos.json'))).isFile())

  const contents = window.webContents
  contents.setBackgroundThrottling(false)
  const errors: string[] = []
  contents.on('console-message', ({ level, message }) => { if (level === 'error') errors.push(message) })
  const evaluate = <T>(script: string) => (contents.executeJavaScript(script) as Promise<T>).catch(err => {
    throw new Error(`executeJavaScript failed for: ${script}\n${err instanceof Error ? err.message : String(err)}`)
  })
  const query = (selector: string) => 'document.querySelector(' + JSON.stringify(selector) + ')'
  async function until(script: string, label = script) {
    const start = Date.now()
    while (Date.now() - start < 5000) {
      if (await evaluate(script)) return
      await setTimeout(35)
    }
    assert.fail('Todo UI timed out: ' + label + '\n' + await evaluate('document.body.innerText') + '\n' + errors.join('\n'))
  }
  const wait = (selector: string) => until('!!' + query(selector), selector)
  const click = async (selector: string) => { await wait(selector); await evaluate(query(selector) + '.click()') }
  async function fill(selector: string, value: string) {
    await wait(selector)
    await evaluate(`(() => {
      const field = ${query(selector)};
      field.focus();
      const type = field.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(type.prototype, 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    })()`)
  }
  const painted = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  async function assertNoOverflow() {
    const widths = await evaluate<{ name: string; excess: number }[]>(
      `['html', 'main', '[data-desk-todo]', '[data-todo-sidebar]', '[data-todo-workspace]']
        .flatMap(name => [...document.querySelectorAll(name)].map(node => ({ name, excess: node.scrollWidth - node.clientWidth })));`,
    )
    assert(widths.every(({ excess }) => excess === 0), JSON.stringify(widths))
  }

  // Keep both stacked periods out of the drag auto-scroll zones for precise drop tests.
  window.setSize(1280, gestures ? 900 : 760)
  await wait('[data-desk-todo]')
  await painted()

  const screenshot = async (filename: string) => {
    const out = process.env.TOOLBOX_SMOKE_SCREENSHOT_DIR
    if (!out) return
    mkdirSync(out, { recursive: true })
    await painted()
    await setTimeout(240)
    const image = await contents.capturePage()
    assert(!image.isEmpty(), filename)
    writeFileSync(join(out, filename + '.png'), image.toPNG())
    console.log('Captured', filename, image.getSize())
  }
  if (gestures) {
    assertSilent(window)
    await planGestures({ window, todoRpc, evaluate, wait, until, painted, screenshot, assertNoOverflow })
    assertSilent(window)
    assert.deepEqual(errors, [])
    console.log('Offscreen plan gesture, search, scrolling and privacy checks passed')
    app.quit()
    return
  }

  const focus = '[data-period-focus=now]'
  const editor = '[data-focus-editor]'
  const savedFocus = '每周安排两次散步 —— 日落前出门'
  const futureSection = '[data-plan-period=later]'
  const addedFuture = futureSection + ' [data-plan-title][title="核对下期交付日"]'
  async function noMainline() {
    const forbidden = /主线|最重要的一件事|检查主线隔离|两次散步|日落前出门|编辑中草稿|未来备注/
    assert(!forbidden.test(await evaluate<string>('document.body.innerHTML')))
    assert(await evaluate('!document.querySelector("[data-period-focus], [data-focus-editor]")'))
    assert.deepEqual((await snapshot()).docs.todos.stageFocus, { text: '', guardrails: [], updatedAt: 0 })
    contents.debugger.attach('1.3')
    try {
      const { nodes } = await contents.debugger.sendCommand('Accessibility.getFullAXTree')
      assert(!forbidden.test(JSON.stringify(nodes)), 'work accessibility tree contains mainline')
    } finally { contents.debugger.detach() }
    await assert.rejects(todoRpc('saveFocus', { text: '不可覆盖' }))
  }
  async function checkFocus(text: string) {
    await wait(focus + ' button')
    await until(query(focus) + '.innerText.includes(' + JSON.stringify(text.split(' —— ')[0]) + ')')
    assert.equal(await evaluate('document.querySelectorAll("[data-period-focus]").length'), 2)
    assert(await evaluate('document.querySelector("[data-period-focus=future]") !== null'))
    assert(await evaluate('document.querySelector("[data-plan-period=now] [data-plan-group]") !== null'))
    assert.equal((await snapshot()).docs.todos.stageFocus.text, text)
  }

  if (relaunch) {
    const mode = relaunch === 'legacy' ? 'work' : relaunch
    await wait('[data-mode=' + mode + '][aria-checked=true]')
    await click('[data-domain=plans]')
    await wait('[data-plans-view]')
    if (mode === 'work') await noMainline()
    else await checkFocus(savedFocus)
    if (mode === 'life') assert(await evaluate('!' + query(addedFuture)))
    else await wait(addedFuture)
    await click('[data-domain=tasks]')
    if (mode === 'work') {
      assert.deepEqual(await evaluate('document.body.innerHTML.match(/.{0,30}(相机测试项|旅行|SIBO|反思|腹部咕噜声|快速记分|计分测试项|当前余额).{0,30}/g)'), null)
      await assert.rejects(todoRpc('listSymptoms'))
      await assert.rejects(todoRpc('listMeals'))
      await click('[data-mode=life]')
      await wait('[data-mode=life][aria-checked=true]')
    } else if (mode === 'life') {
      assert.equal(await evaluate('document.body.innerText.includes("工作评审测试项")'), false)
      await click('[data-domain=meals]')
      await wait('[data-symptom]')
      assert.equal(await evaluate('document.querySelectorAll("[data-symptom]").length'), 1)
      await click('[data-mode=both]')
      await wait('[data-mode=both][aria-checked=true]')
    } else {
      await until('document.body.innerText.includes("工作评审测试项") && document.body.innerText.includes("旅行关联测试项")')
    }
    const persisted = JSON.parse(readFileSync(join(pluginData,'diet','diet-guide.json'),'utf8'))
    assert.equal(persisted.noticeOrder.ids[1], 'n1')
    assert(persisted.items.find((r: {id:string}) => r.id === 'i2').deletedAt)
    console.log('Diet | order and expired deletion survived restart',mode)
    assert.deepEqual(errors, [])
    // Let the newly mounted mode finish its initial renderer requests before teardown.
    await painted()
    await snapshot()
    await painted()
    console.log('Reopened ' + relaunch + ' profile with mode ' + mode)
    app.quit()
    return
  }

  // All domain tabs render cleanly with zero horizontal overflow.
  for (const domain of domains) {
    await click('[data-domain="' + domain + '"]')
    await wait('[data-todo-workspace="' + domain + '"]')
    await painted()
    await assertNoOverflow()
  }
  await click('[data-domain=focus]')
  await wait('[data-focus-view]')
  await click('[data-focus-period="0"]')
  await wait('[aria-label="开始日期"]')
  await fill('[aria-label="开始日期"]',addDays(dayKey(Date.now()),1))
  await wait('[data-focus-view] [role=alert]')
  await click('[data-focus-period="7"]')
  await click('[data-focus-rules] summary')
  await wait('[data-focus-rules][open]')
  await click('[data-guard-config] summary')
  await wait('[data-guard-config][open]')
  assert.equal(await evaluate('!!document.querySelector("[data-guard-config] input[name=guardEntertainment]")'), true)
  assert.equal(await evaluate('!!document.querySelector("[data-guard-config] input[name=guardX]")'), false)
  assert.equal(await evaluate('!!document.querySelector("[data-guard-config] input[name=guardBilibili]")'), false)
  assert.equal(await evaluate('document.querySelectorAll("[data-guard-redeem-peace-minutes]").length'), 4)
  const focusVisible = await evaluate<string>('document.querySelector("[data-focus-view]").innerText')
  for (const hidden of [
    '仅本机空闲计时，不同步云端。',
    '仅检查活动窗口标题与进程名，命中后 2 分钟复提醒。',
    '应用限制与排行需在手机端单独开启。',
    '按北京时间每日累计：每 25 分钟 +3',
    '收齐完整数据后可选填目标',
    '仅提供汇总统计，不含应用名与反思正文；关闭后停止请求。',
  ]) {
    assert.equal(focusVisible.includes(hidden), false, `unexpected visible focus copy: ${hidden}`)
  }
  assert.equal(await evaluate('!!document.querySelector("[data-sedentary-card]")'), false)
  assert.equal(await evaluate('document.querySelector("[data-guard-config] summary").getAttribute("title")'), '仅检查活动窗口标题与进程名，命中后 2 分钟复提醒。')
  assert.equal(await evaluate('document.querySelector("[data-guard-config] summary").getAttribute("aria-description")'), '仅检查活动窗口标题与进程名，命中后 2 分钟复提醒。')
  assert.equal(await evaluate('[...document.querySelectorAll("[data-focus-rules] button")].find(b=>b.textContent.includes("打开同步设置"))?.getAttribute("title")'), '应用限制与排行需在手机端单独开启。')
  assert.equal(await evaluate('[...document.querySelectorAll("[data-focus-rules] button")].find(b=>b.textContent.includes("打开同步设置"))?.getAttribute("aria-description")'), '应用限制与排行需在手机端单独开启。')
  assert.equal(await evaluate('document.querySelector("[data-focus-rules] input[name=enabled]").getAttribute("title")'), '按北京时间每日累计：每 25 分钟 +3，满 2 小时 +5，满 4 小时 +10；完整日目标各 +5。')
  assert.equal(await evaluate('document.querySelector("[data-focus-rules] input[name=enabled]").getAttribute("aria-description")'), '按北京时间每日累计：每 25 分钟 +3，满 2 小时 +5，满 4 小时 +10；完整日目标各 +5。')
  assert.equal(await evaluate('document.querySelector("[data-focus-rules] input[name=ai]").getAttribute("title")'), '仅提供汇总统计，不含应用名与反思正文；关闭后停止请求。')
  assert.equal(await evaluate('document.querySelector("[data-focus-rules] input[name=ai]").getAttribute("aria-description")'), '仅提供汇总统计，不含应用名与反思正文；关闭后停止请求。')
  assert.match(await evaluate<string>('document.querySelector("[data-focus-baseline]").innerText.trim()'), /^基准观察 \d\/7 天$/)
  window.setSize(640, 740)
  await painted()
  await assertNoOverflow()
  await screenshot('focus-narrow')
  await until(query('[data-focus-view]') + '.innerText.includes("示例应用")')
  window.setSize(440,640)
  await painted()
  await assertNoOverflow()
  await screenshot('focus-440')
  await evaluate("document.querySelector('[aria-label=按小时累计]').scrollIntoView({block:'center',behavior:'instant'})")
  await screenshot('focus-chart')
  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="light"')
  await evaluate("document.querySelector('[data-global-guard]').scrollIntoView({block:'start',behavior:'instant'})")
  await assertNoOverflow()
  await screenshot('focus-440-light')
  await evaluate('window.toolboxHost.updateSettings({theme:"dark"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="dark"')
  window.setSize(640,740)
  await click('[data-domain="tasks"]')
  await wait('[data-todo-workspace="tasks"]')
  await click('[data-focus-toggle]')
  await wait('[data-focus-minutes="25"]')
  await fill('[aria-label=自定义分钟]','721')
  await wait('[aria-label=自定义分钟][aria-invalid=true]')
  assert(await evaluate('document.querySelector("dialog[open] form button[type=submit]").disabled'))
  await screenshot('focus-options')
  await click('[data-focus-minutes="25"]')
  await wait('[data-focus-toggle] [role=timer]')
  await click('[data-focus-toggle]')
  await wait('[data-focus-end]')
  await screenshot('focus-running')
  await evaluate("Array.from(document.querySelectorAll('dialog[open] button')).find(b=>b.textContent.includes('延长 15')).click()")
  await until('!document.querySelector("dialog[open]")')
  const round = (await snapshot()).docs.focus.sessions[0]!
  assert.equal(round.endsAt - round.startedAt,40*60000)
  await click('[data-focus-toggle]')
  await click('[data-focus-end]')
  await wait('[data-focus-result]')
  await click('[data-focus-result] button[aria-label=收起本轮结果]')
  window.setSize(440,640)
  await click('[data-focus-toggle]:enabled')
  await wait('[data-focus-minutes=up]')
  await evaluate("document.querySelector('dialog[open] input[type=checkbox]:not(:checked)')?.click()")
  await until('document.querySelector("dialog[open] input[type=checkbox]").checked')
  const focusOptionsText = await evaluate<string>('document.querySelector("dialog[open]").innerText')
  assert.equal(focusOptionsText.includes('12 小时自动解除'), false)
  assert.equal(focusOptionsText.includes('不限时为手动结束'), false)
  assert.match(await evaluate<string>('document.querySelector("dialog[open] input[type=checkbox]").getAttribute("title")'), /12 小时自动解除/)
  assert.match(await evaluate<string>('document.querySelector("dialog[open] input[type=checkbox]").getAttribute("aria-description")'), /12 小时自动解除/)
  assert.equal(await evaluate('document.querySelector("dialog[open] [data-focus-minutes=up]").getAttribute("title")'), '不限时为手动结束的正向计时。')
  assert.equal(await evaluate('document.querySelector("dialog[open] [data-focus-minutes=up]").getAttribute("aria-description")'), '不限时为手动结束的正向计时。')
  await click('[data-focus-minutes=up]')
  await wait('[data-focus-toggle] [role=timer]')
  await click('[data-focus-toggle]:enabled')
  await wait('[data-focus-end]')
  const countUpText = await evaluate<string>('document.querySelector("dialog[open]").innerText')
  assert.match(countUpText,/不限时 · 正向计时/)
  assert.match(countUpText,/本轮手机保护最晚至/)
  assert.doesNotMatch(countUpText,/剩余|延长|提前结束/)
  await assertNoOverflow()
  await screenshot('focus-count-up-440')
  const up = (await snapshot()).docs.focus.sessions.find(s => s.minutes === null && s.endedAt === null)!
  // Advance only this disposable renderer. The host clock and system time never change.
  await evaluate(`window.realNow = Date.now; Date.now = () => ${up.endsAt + 3600000}; true`)
  try {
    await until('document.querySelector("dialog[open]").innerText.includes("本轮保护已到期")')
    const after = await evaluate<string>('document.querySelector("dialog[open]").innerText')
    assert.match(after,/已用 13:00:00/)
    assert.doesNotMatch(after,/已生效|提前结束|延长|剩余/)
    await assertNoOverflow()
    await screenshot('focus-count-up-after-440')
  } finally {
    await evaluate('Date.now = window.realNow; delete window.realNow')
  }
  await until('document.querySelector("dialog[open]").innerText.includes("本轮手机保护最晚至")')
  await click('[data-focus-end]')
  await wait('[data-focus-result]')
  await click('[data-focus-result] button[aria-label=收起本轮结果]')
  window.setSize(1280, 760)
  await painted()
  await assertNoOverflow()

  await click('[data-domain=plans]')
  await checkFocus('')
  assert(await evaluate(query(focus) + '.innerText.includes("写下现在最重要的一件事")'))
  await click('[data-mode=work]')
  await wait('[data-mode=work][aria-checked=true]')
  await click('[data-domain=focus]')
  await wait('[data-focus-view]')
  assert(!await evaluate('document.querySelector("[data-focus-view]").innerText.match(/积分|应用排行|AI|今日|示例应用|工作档仅显示/)'))
  assert.equal(await evaluate('!!document.querySelector("[data-sedentary-card]")'), false)
  await click('[data-domain=plans]')
  await wait('[data-plans-view]')
  await noMainline()
  await click('[data-mode=both]')
  await checkFocus('')
  await click('[data-domain=tasks]')
  await todoRpc('saveFocus', { text: '', guardrails: ['later:未来备注'] })

  // Use the real plugin and renderer with disposable data, including v6 stages.
  const task = (text: string, fields: Record<string, unknown> = {}) =>
    todoRpc<{ id: string }>('saveTodo', { text, ...fields })
  const { work, privatePlan, research, invitation, feedback } = await createTestPlans(todoRpc)
  await task('工作关联测试项', { planId: work.id })
  const marked = await task('相机测试项')
  await task('相机测试子项', { parentId: marked.id })
  await task('旅行关联测试项', { planId: privatePlan.id })
  await task('工作评审测试项')
  const hiddenDone = await task('相机已完成测试项', { hideable: true, rewardPoints: 3 })
  await todoRpc('toggleTodo', { id: hiddenDone.id })
  const marker = '[data-todo-id="' + marked.id + '"] [data-todo-hideable]'
  await click(marker)
  await until(query(marker) + '?.matches("[aria-pressed=true]:enabled")')
  const rule = await todoRpc<{ id: string }>('saveRule', { name: '计分测试项', points: 7, triggerKind: 'manual_action' })
  await todoRpc('earn', { id: rule.id })
  const scoring = async () => {
    await wait('[data-quick-rule="' + rule.id + '"]')
    await wait('[data-quick-custom]')
    await wait('[data-quick-points] a[href="#points"]')
    await until(query('[data-quick-balance]') + '.textContent.includes("10 分")')
  }
  const noScoring = async () => {
    await wait('[data-standalone-focus]')
    await painted()
    assert.equal(await evaluate(query('[data-quick-points],[data-quick-balance],[data-quick-rule],[data-quick-custom],[href="#points"],[data-domain=points],[aria-label="快捷分值"]') + ' === null'), true)
    assert.equal(await evaluate('/快速记分|当前余额|计分测试项|自定义加分|测试积分事由/.test(document.body.innerHTML)'), false)
    const { docs: { rewards } } = await snapshot()
    assert.deepEqual(rewards.rules, [])
    assert.deepEqual(rewards.ledger, [])
    contents.debugger.attach('1.3')
    try {
      const { nodes } = await contents.debugger.sendCommand('Accessibility.getFullAXTree')
      assert(!nodes.some((n: { name?: { value?: string } }) => /快速记分|当前余额|计分测试项|自定义加分|测试积分事由/.test(n.name?.value ?? '')))
    } finally { contents.debugger.detach() }
    console.log('Quick scoring absent from work DOM, accessibility tree and snapshot. Focus retained.')
  }
  await scoring()
  await screenshot('01-todos-open')
  const groupDay = (await snapshot()).today
  const examples = []
  for (const [offset, title] of ['整理书架', '准备周会提纲', '归档项目记录'].entries()) {
    examples.push(await task(title, { planScope: 'day', planTarget: addDays(groupDay, offset) }))
  }
  await click('[data-task-range=future]')
  await until("document.querySelector('[data-task-sections]')?.textContent.includes('明天')")
  await painted()
  const headers = await evaluate<string[][]>(`[...document.querySelectorAll('[data-task-sections] h3')].map(h => {
    const css = getComputedStyle(h.parentElement)
    return [h.innerText, css.borderTopWidth, css.borderLeftWidth, css.borderRightWidth, css.borderBottomWidth, css.borderTopLeftRadius]
  })`)
  console.log('Day group edges', JSON.stringify(headers))
  for (const label of ['今天', '明天', '近七日']) {
    const header = headers.find(row => row[0] === label)!
    assert.deepEqual(header.slice(1, 5), ['0px', '0px', '0px', '1px'])
    assert(parseFloat(header[5]!) > 0)
  }
  await screenshot('groups-dark')
  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await screenshot('groups-light')
  await click('[data-task-range=week]')
  await wait('[data-week-day]')
  await screenshot('groups-week')
  await evaluate('window.toolboxHost.updateSettings({theme:"dark"})')
  await click('[data-task-range=today]')
  await click('[data-tasks-view=today] details summary')
  await screenshot('groups-expanded')
  assert(await evaluate('!!document.querySelector("[data-tasks-view=today] details[open] summary")'))
  await click('[data-tasks-view=today] details summary')
  await screenshot('groups-folded')
  assert(await evaluate('!!document.querySelector("[data-tasks-view=today] details:not([open]) summary")'))
  for (const example of examples) await todoRpc('deleteTodo', { id: example.id })
  await click('[data-quick-custom]')
  await fill('input[name=title]', '测试积分事由')
  await todoRpc('configure', { tasksFolded: true, lifeOnly: false })
  await wait('[data-mode=work][aria-checked=true]')
  await noScoring()
  await click('[data-mode=both]')
  await scoring()
  await click('[data-domain="plans"]')
  await wait('[data-plan-group="personal"] [data-plan-id="' + privatePlan.id + '"]')
  assert.equal(await evaluate('document.querySelectorAll("[data-plan-period]").length'), 2)
  // Future is one unlabelled tree with one set of root actions.
  assert.equal(await evaluate(query(futureSection) + '.querySelectorAll("[data-plan-root=start]").length'), 1)
  assert.doesNotMatch(await evaluate<string>(query(futureSection) + '.innerText'), /公司|个人/)
  // Both legacy "next" and "later" company plans, plus the personal one.
  assert.deepEqual(await evaluate(`[...document.querySelectorAll("[data-plan-stage=later][data-plan-id]:has(input[type=checkbox])")]
    .map(row => [row.dataset.planGroup, row.querySelector("[data-plan-title]").title]).sort()`),
    [['company', '指南测试项'], ['company', '远期测试项'], ['personal', '旅行远期测试项']])
  assert(await evaluate('Math.abs(document.querySelector("[data-plan-period=now]").offsetWidth - document.querySelector("[data-plan-period=later]").offsetWidth) < 4'))
  assert(await evaluate('document.querySelector("[data-plan-period=now]").getBoundingClientRect().top < document.querySelector("[data-plan-period=later]").getBoundingClientRect().top'))
  await wait('[data-plan-draft-pool]')
  await assertNoOverflow()

  const clickByLabel = async (container: string, label: string) => {
    const target = '[...' + query(container) + '.querySelectorAll("button")].find(b => b.textContent.trim() === ' + JSON.stringify(label) + ')'
    await until('!!' + target)
    await evaluate(target + '.click()')
  }
  const dialog = 'dialog[open]'
  await clickByLabel('[data-plans-view] > header', '管理主题')
  await wait(dialog)
  await clickByLabel(dialog, '未来')
  await wait('dialog[open] [title="旅行测试主题"]')
  await wait('dialog[open] [title="交付测试主题"]')
  assert.doesNotMatch(await evaluate<string>(query(dialog) + '.innerText'), /公司|个人/)
  await click('dialog[open] [aria-label="关闭"]')
  await until('!' + query(dialog))

  await clickByLabel('[data-plans-view] > header', '规划')
  await wait('[data-select-trigger=planGroup]')
  await click('[data-select-trigger=stage]')
  await click('[data-select-popover=stage] [data-value=later]')
  await until('!' + query('[data-select-trigger=planGroup]'))
  await fill('dialog[open] input[name=title]', '旅行准备清单')
  await click('dialog[open] [data-plan-parent-picker] [aria-haspopup=tree]')
  await wait('[data-plan-choice] button[title="交付测试主题"]')
  await click('[data-plan-choice] button[title="旅行测试主题"]')
  await click('dialog[open] button[type=submit]')
  await wait(futureSection + ' [data-plan-group=personal] [data-plan-title][title="旅行准备清单"]')
  await assertNoOverflow()
  await click(focus + ' button')
  await fill(editor, testFocus)
  await evaluate(query(editor) + '.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true}))')
  await checkFocus(testFocus)
  await click(focus + ' button')
  await fill(editor, '编辑中草稿')
  await evaluate(query(editor) + '.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,bubbles:true}))')
  await painted()
  await wait(editor)
  await evaluate(query(editor) + '.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))')
  await checkFocus(testFocus)
  const row = (id: string) => '[data-plan-stage=now][data-plan-id="' + id + '"]'
  const branchButton = row(research.id) + ' button[aria-expanded]'
  await click(branchButton)
  await until('!' + query(row(feedback.id)))
  await click(branchButton)
  await wait(row(feedback.id))
  const toggle = row(invitation.id) + ' input[type=checkbox]'
  await click(toggle)
  await until(query(toggle) + '.checked')
  await click(toggle + ':enabled')
  await until('!' + query(toggle) + '.checked')
  // Coordinate-based sibling insertion is covered in the isolated gesture profile.
  await screenshot('02-plans-open')
  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="light"')
  await screenshot('09-plans-light')
  await evaluate('window.toolboxHost.updateSettings({theme:"dark"})')
  window.setSize(440, 760)
  await until('innerWidth <= 442')
  await painted()
  await assertNoOverflow()
  assert(await evaluate('document.querySelector("[data-plan-period=later]").getBoundingClientRect().top >= document.querySelector("[data-plan-period=now]").getBoundingClientRect().bottom'))
  await screenshot('10-plans-narrow')
  const longTitle = '评审测试项二' + '与跨部门检查清单'.repeat(7)
  await todoRpc('savePlan', { id: invitation.id, title: longTitle })
  await until(query(row(invitation.id)) + '.innerText.includes("跨部门")')
  await painted()
  assert(await evaluate(query(row(invitation.id)) + '.getBoundingClientRect().height > 40'))
  await assertNoOverflow()
  await todoRpc('savePlan', { id: invitation.id, title: '评审测试项二' })
  window.setSize(1280, 760)
  await until('innerWidth > 1200')
  await click(focus + ' button')
  await fill(editor, '编辑中草稿')
  await todoRpc('configure', { tasksFolded: true })
  await wait('[data-mode=work][aria-checked=true]')
  await noMainline()
  assert(!await evaluate('document.body.innerText.includes("旅行准备清单")'))
  await click(futureSection + ' [data-plan-root=start] [data-plan-add=plan]')
  const futureInput = futureSection + ' input[placeholder]'
  await fill(futureInput, '核对下期交付日')
  await evaluate(query(futureInput) + '.dispatchEvent(new KeyboardEvent("keydown", {key:"Enter", bubbles:true}))')
  await wait(addedFuture)
  await click('[data-mode=both]')
  await checkFocus(testFocus)
  await wait(addedFuture)
  assert(!await evaluate('!!document.querySelector("[data-focus-editor]")'))
  await click('[data-domain="tasks"]')
  const fold = '[data-mode=work]'
  const all = '[data-mode=both]'
  const life = '[data-mode=life]'
  await evaluate(query(all) + '.dispatchEvent(new KeyboardEvent("keydown", {key:"ArrowRight", bubbles:true}))')
  await wait(life + '[aria-checked="true"]')
  await until('document.body.innerText.includes("相机测试项")')
  assert.equal(await evaluate('/评审|工作关联测试项/.test(document.body.innerHTML)'), false)
  await scoring()
  await screenshot('05-life')
  await click('[data-domain=plans]')
  await wait('[data-plan-group=personal]')
  assert.equal(await evaluate('/交付|评审|指南/.test(document.body.innerHTML)'), false)
  await checkFocus(testFocus)
  assert.deepEqual((await snapshot()).docs.todos.stageFocus.guardrails, ['later:未来备注'])
  await screenshot('06-life-plans')
  await click(focus + ' button')
  await fill(editor, savedFocus)
  await evaluate(`(() => {
    window.unmaskedFrames = []
    const root = document.querySelector('[data-desk-todo]')
    window.privacyWatch = new MutationObserver(() => {
      if (root.querySelector('[data-period-focus],[data-plan-group=personal],[data-focus-editor]') ||
          !root.querySelector('[data-plan-period=now]')) window.unmaskedFrames.push(root.innerText)
    })
    window.privacyWatch.observe(root,{childList:true,subtree:true})
    document.querySelector('[data-mode=work]').click()
  })()`)
  await wait(fold + '[aria-checked=true]')
  await noMainline()
  assert.deepEqual(await evaluate('window.privacyWatch.disconnect(); window.unmaskedFrames'), [])
  await click(all)
  await checkFocus(savedFocus)
  assert.deepEqual((await snapshot()).docs.todos.stageFocus.guardrails, ['later:未来备注'])
  await click(life)
  await checkFocus(savedFocus)
  console.log('Mainline | empty, edit, work DOM/AX, life restore, guardrails, collapse, completion, narrow and light passed')
  await click('[data-domain=meals]')
  await wait('[data-add-symptom]')
  assert(await evaluate('document.querySelector("[aria-label=前一天]").offsetTop === document.querySelector("[aria-label=后一天]").offsetTop'))
  const day = (await snapshot()).today
  const chooseButton = async (text: string) => {
    const button = '[...document.querySelectorAll("dialog button")].find(b=>b.textContent.trim()===' + JSON.stringify(text) + ')'
    await until('!!' + button)
    await evaluate(button + '.click()')
  }
  await click('[data-add-meal]')
  const photo = 'dialog input[type=file]'
  await wait(photo)
  await evaluate(`(async () => {
    const canvas = document.createElement('canvas'); canvas.width=320;canvas.height=240
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#a9885a'; ctx.fillRect(0,0,320,240)
    ctx.fillStyle = '#fffdf5'; ctx.font='bold 48px sans-serif'; ctx.fillText('示例餐照',64,140)
    const blob = await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg'))
    const files = new DataTransfer()
    files.items.add(new File([blob], 'fixture.jpg', { type: 'image/jpeg' }))
    const el = document.querySelector('dialog input[type=file]')
    el.files = files.files; el.dispatchEvent(new Event('change',{bubbles:true}))
  })()`)
  await fill('dialog input[type=datetime-local]', day + 'T08:15')
  await fill('dialog textarea', '小米粥、鸡蛋')
  await chooseButton('早餐')
  await until('[...document.querySelectorAll("dialog button")].some(b => b.textContent==="保存" && !b.disabled)')
  await chooseButton('保存')
  await wait('[data-meal]')
  await until('document.querySelector("[data-meal-thumb] img")?.naturalWidth > 0')
  const mealUrl = await evaluate<string>('document.querySelector("[data-meal-thumb] img").src')
  await click('[data-meal]')
  await click('[aria-label="查看大图"]')
  await wait('[aria-label="查看餐照"]')
  await click('[aria-label="关闭大图"]')
  await chooseButton('编辑')
  await fill('dialog textarea', '小米粥、鸡蛋和青菜')
  await chooseButton('保存')
  await until('document.querySelector("[data-meal]").innerText.includes("青菜")')
  const time = 'dialog input[type=time]'
  await click('[data-add-symptom]')
  await wait(time)
  assert.match(await evaluate<string>(query(time) + '.value'), /^\d\d:\d\d$/)
  assert(await evaluate('Math.abs(document.querySelector("[aria-label=发生日期]").getBoundingClientRect().top - document.querySelector("[aria-label=发生时刻]").getBoundingClientRect().top) < 8'))
  await fill(time, '09:40')
  await chooseButton('腹胀')
  await chooseButton('排气')
  await chooseButton('轻')
  await fill('dialog textarea','散步时记录')
  await screenshot('08-editor')
  await click('[data-save-symptom]')
  await wait('[data-symptom]')
  await click('[data-add-symptom]')
  await fill(time, '09:40')
  await fill('dialog input[aria-label=自定义症状]', '腹部咕噜声')
  await click('[data-save-symptom]')
  await until('document.querySelectorAll("[data-symptom]").length===2')
  await click('[data-symptom]')
  await fill('dialog textarea', '散步时记录，持续约十分钟')
  await click('[data-save-symptom]')
  await until('document.body.innerText.includes("十分钟")')
  assert.equal(await evaluate('document.body.innerText.split("09:40").length'), 3)
  await screenshot('07-sibo')
  await click('[aria-label=记录类型] button:last-child')
  await until('!document.querySelector("[data-meal]")')
  await click('[aria-label=前一天]')
  await until('!document.querySelector("[data-symptom]")')
  await click('[data-add-symptom]')
  await wait(time)
  const yesterday = new Date(day + 'T00:00:00Z')
  yesterday.setUTCDate(yesterday.getUTCDate() - 1)
  await until(query('[aria-label=发生日期]') + '.textContent.includes("' + yesterday.toISOString().slice(0, 10) + '")')
  await fill(time, '23:59')
  await chooseButton('腹痛')
  await evaluate('const saveSymptomButton = document.querySelector("[data-save-symptom]"); saveSymptomButton.click(); saveSymptomButton.click()')
  await wait('[data-symptom]')
  assert.equal(await evaluate('document.querySelectorAll("[data-symptom]").length'), 1)
  await click('[data-meal-all]')
  await until('document.querySelectorAll("[data-symptom]").length === 3')
  assert(await evaluate('document.querySelectorAll("[data-symptom]")[2].innerText.includes("腹痛")'))
  await click('[data-meal-today]')
  await wait('[data-symptom]')
  await click('[data-symptom]')
  await chooseButton('删除')
  await chooseButton('确认删除')
  await until('document.querySelectorAll("[data-symptom]").length===1')
  await click('[data-diet-tab=ingredient]')
  await wait('[data-item=i1]')
  const keyPress = async (keyCode:string) => {
    contents.sendInputEvent({type:'keyDown',keyCode})
    contents.sendInputEvent({type:'keyUp',keyCode})
    await painted()
  }
  const add = '[data-diet-form=add] '
  await fill(add + '[data-diet-name]','合成小豆')
  await fill(add + '[data-diet-amount]','17.5')
  await click(add + '[data-diet-save]')
  await until('document.querySelector("[data-meals-view]").innerText.includes("17.5克")')
  assert(await evaluate('document.activeElement === document.querySelector("[data-diet-form=add] [data-diet-name]")'))
  assert(await evaluate('[...document.querySelectorAll("[data-diet-form=add] input")].every(i=>!i.value)'))
  await fill('[aria-label=搜索食材]','小豆')
  await until('document.querySelectorAll("[data-item]").length === 1')
  await fill('[aria-label=搜索食材]','')
  await click('[data-item=i1] button')
  const editing = '[data-diet-form=i1] '
  await fill(editing + '[data-diet-name]','删星豆')
  await evaluate('document.querySelector("[data-diet-form=i1] input").setSelectionRange(0,0)')
  await keyPress('Delete')
  await until('document.querySelector("[data-diet-form=i1] input")?.value==="星豆"')
  await fill(editing + '[data-diet-amount]','生重 25–30 克')
  await click(editing + '[data-diet-save]')
  await until('document.querySelector("[data-item=i1]")?.innerText.includes("生重 25–30 克")')
  const revised = (await todoRpc<typeof dietExample>('getDietGuide')).items.find(i => i.id==='i1')!
  assert.deepEqual(revised.extra,dietExample.items[0]!.extra)
  assert.equal(revised.category,dietExample.items[0]!.category)
  assert(!await evaluate('/待确认|分类标签|参考量/.test(document.querySelector("[data-meals-view]").innerText)'))
  await screenshot('diet-amounts')
  await evaluate('document.querySelector("[data-item=i1] button").focus()')
  await keyPress('Delete')
  await wait('[data-undo=i1]')
  const started = Date.now()
  await click('[data-item=i2] [data-remove]')
  await wait('[data-undo=i2]')
  assert.equal(await evaluate('document.querySelectorAll("[data-undo]").length'),2)
  await screenshot('diet-undo')
  await click('[data-undo=i1]')
  await wait('[data-item=i1]')
  await setTimeout(Math.max(0,4500 - (Date.now()-started)))
  assert(await evaluate('!!document.querySelector("[data-undo=i2]")'))
  await until('!document.querySelector("[data-undo=i2]")')
  const elapsed = Date.now() - started
  assert(elapsed >= 4850 && elapsed < 7000)
  const disk = JSON.parse(readFileSync(join(pluginData,'diet','diet-guide.json'),'utf8'))
  assert(disk.items.find((i:{id:string}) => i.id === 'i2').deletedAt)
  assert.equal(disk.items.find((i:{id:string}) => i.id === 'i1').deletedAt,null)
  console.log('Diet | Enter-ready, Delete edits input, row Delete, two queued, one undone, expiry ms',elapsed)
  await click('[data-diet-tab=recipe]')
  await click('[data-recipe=r1]')
  await wait('[data-recipe-detail]')
  assert.equal(await evaluate('document.querySelectorAll("[data-recipe-detail] input[type=checkbox]").length'), 2)
  assert(await evaluate('!document.querySelector("[aria-label=备好月豆]")'))
  await click('[aria-label=备好星豆]')
  assert(await evaluate('document.querySelector("[aria-label=备好星豆]").checked'))
  assert.equal((await todoRpc<typeof dietExample>('getDietGuide')).checks.length,1)
  assert(await evaluate('!document.querySelector("dialog [data-meal-notes], [data-diet-deck]")'))
  assert(await evaluate('document.querySelector("[data-recipe-detail]").innerText.includes("月豆")'))
  await screenshot('diet-recipe')
  await click('[data-record-recipe]')
  await until('document.querySelector("dialog textarea")?.value.includes("星豆 15 克")')
  assert(await evaluate('!document.querySelector("dialog textarea").value.includes("月豆")'))
  assert.equal((await todoRpc<unknown[]>('listMeals')).length,1)
  await chooseButton('取消')
  await click('[data-diet-tab=seasoning]')
  await click('[data-item=s1] button')
  await fill('[data-diet-form=s1] [data-diet-amount]','少许')
  await click('[data-diet-form=s1] [data-diet-save]')
  await until('document.querySelector("[data-item=s1]")?.innerText.includes("少许")')
  assert.equal((await todoRpc<typeof dietExample>('getDietGuide')).items.find(i => i.id==='s1')?.safety,'avoid')
  await click('[data-diet-tab=recipe]')
  await wait('[data-recipe=r1]')
  assert(await evaluate('document.querySelector("[data-random-recipe]").disabled'))
  await click('[data-read-manual]')
  await wait('[data-manual]')
  assert(await evaluate('document.querySelector("[data-manual]").innerText.includes("1. [示例](https://example.org/)")'))
  assert(await evaluate('document.querySelector("dialog summary").innerText.includes("参考链接 · 1")'))
  assert(await evaluate('!document.querySelector("[data-manual] img") && document.querySelector("[data-manual]").innerText.includes("<img")'))
  await chooseButton('关闭')
  window.setSize(440,760)
  await painted()
  await assertNoOverflow()
  await screenshot('diet-narrow')
  await click('[data-recipe=r1]')
  await click('[data-record-recipe]')
  await fill('dialog textarea','星豆小碗，星豆 10 克')
  await evaluate('document.querySelector("[data-meal-submit]").click();document.querySelector("[data-meal-submit]")?.click()')
  await until('document.querySelectorAll("[data-meal]").length === 2')
  const meals = await todoRpc<{fileStem:string;note:string;hash:string}[]>('listMeals')
  assert.deepEqual(meals.filter(r => r.fileStem.startsWith('card-')).map(r => r.note), ['星豆小碗，星豆 10 克'])
  if (process.env.TOOLBOX_DIET_EXCHANGE) {
    const dir = process.env.TOOLBOX_DIET_EXCHANGE
    const card = meals.find(m => m.fileStem.startsWith('card-'))!
    writeFileSync(join(dir,'desktop-card.json'),JSON.stringify({version:1,records:[card]},null,2))
    writeFileSync(join(dir,'desktop-card.jpg'),Buffer.from(await todoRpc<string>('mealPhoto',card.hash),'base64'))
  }
  await click('[data-diet-tab=notices]')
  await fill(add + '[data-diet-name]','示例场景检查')
  await click(add + '[data-diet-save]')
  await until('document.querySelectorAll("[data-notice]").length === 2')
  await assertNoOverflow()
  const [gx,gy,endY] = await evaluate<number[]>(`(() => {
    const handles = [...document.querySelectorAll('[data-grip]')].map(el=>el.getBoundingClientRect())
    return [handles[1].left+12,handles[1].top+12,handles[0].top+12].map(Math.round)
  })()`) as [number,number,number]
  contents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,x:gx,y:gy})
  await painted()
  contents.sendInputEvent({type:'mouseMove',modifiers:['leftbuttondown'],x:gx,y:endY})
  await painted()
  contents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,x:gx,y:endY})
  await until('document.querySelector("[data-notice]")?.innerText.includes("示例场景检查")')
  await click('[data-notice=n1] [data-remove]')
  await wait('[data-undo=n1]')
  await click('[data-undo=n1]')
  await wait('[data-notice=n1]')
  assert(!await evaluate('/场景选择|频率|逐条|今日确认|本机通知|确认提醒/.test(document.querySelector("[data-meals-view]").innerText)'))
  await screenshot('diet-notices')
  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="light"')
  await click('[data-diet-tab=ingredient]')
  await assertNoOverflow()
  await screenshot('diet-narrow-light')
  await evaluate('window.toolboxHost.updateSettings({theme:"dark"})')
  await click('[data-diet-tab=log]')
  const beforeCard = (await todoRpc<import('../../plugins/todo/src/meals/shared').Meal[]>('listMeals')).find(m=>m.fileStem.startsWith('card-'))!
  const due = await todoRpc<{due?:{cards:unknown[]}}>('mealPrompt')
  if (due?.due?.cards.length === 1) {
    await wait('[data-meal-prompt]')
    assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-meal-notes] li")].map(el=>el.textContent)'),['示例场景检查','示例提醒'])
    await screenshot('diet-prompt')
    await evaluate(`(async () => {
      const canvas = document.createElement('canvas')
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg'))
      const files = new DataTransfer()
      files.items.add(new File([blob],'proof.jpg',{type:'image/jpeg'}))
      const input = document.querySelector('[data-meal-prompt] input[type=file]')
      input.files = files.files; input.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
  } else {
    await click('[data-add-meal]')
    await wait('dialog input[type=file]')
    await evaluate(`(async () => {
      const blob = await new Promise(resolve => document.createElement('canvas').toBlob(resolve,'image/jpeg'))
      const files = new DataTransfer()
      files.items.add(new File([blob],'proof.jpg',{type:'image/jpeg'}))
      const input = document.querySelector('dialog input[type=file]')
      input.files = files.files; input.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
  }
  await wait('dialog img[alt=新餐照预览]')
  assert.equal(await evaluate('document.querySelector("dialog textarea").value'), beforeCard.note)
  await assertNoOverflow()
  await screenshot('diet-attach')
  await click('[data-meal-submit]')
  await until('!document.querySelector("dialog[open], [data-meal-prompt]")')
  const afterPhoto = await todoRpc<typeof beforeCard[]>('listMeals')
  assert.equal(afterPhoto.length,2)
  const attached = afterPhoto.find(m => m.id === beforeCard.id)!
  assert.equal(attached.note,beforeCard.note)
  assert.equal(attached.capturedAt,beforeCard.capturedAt)
  assert(!attached.fileStem.startsWith('card-'))
  console.log('Diet | pointer sort, undo, attach same ID and time, pending banner closed',!!due?.due)
  for(let i = 0; i < 15; i++) await todoRpc('saveDietNotice',{text:'第' + (i+3) + '条虚构餐前短句'})
  await click('[data-add-meal]')
  await until('document.querySelectorAll("dialog [data-meal-notes] li").length===17')
  assert(await evaluate('(() => {const notes = document.querySelector("dialog [data-meal-notes]");return notes.scrollHeight>notes.clientHeight && document.querySelector("[data-meal-submit]").getBoundingClientRect().bottom < innerHeight})()'))
  await screenshot('diet-scroll')
  await chooseButton('取消')
  window.setSize(1280,760)
  await painted()
  await click('[data-diet-tab=recipe]')
  await click('[data-recipe=r1]')
  await wait('[data-recipe-detail]')
  await click('[data-mode=work]')
  await wait(fold + '[aria-checked="true"]')
  assert.equal(await evaluate('/星豆|示例提醒|示例场景检查|注意事项/.test(document.body.innerHTML)'),false)
  await assert.rejects(todoRpc('getDietGuide'))
  await assert.rejects(todoRpc('mealPrompt'))
  await assert.rejects(todoRpc('skipMealPhoto','none'))
  await click(life)
  await wait('[data-mode=life][aria-checked="true"]')
  console.log('Diet | quick rows, checklist, scroll, safe manual, avoidance, meal dedup, work privacy and narrow layout passed')
  const [x, y, end] = await evaluate<[number, number, number]>(`(() => {
    const box = document.querySelector('[data-mode=life]').parentElement.getBoundingClientRect()
    return [box.right - 12, box.top + 12, box.left + 12].map(Math.round)
  })()`)
  contents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, x, y })
  contents.sendInputEvent({ type: 'mouseMove', modifiers: ['leftbuttondown'], x: end, y })
  contents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, x: end, y })
  await wait(fold + '[aria-checked="true"]')
  const noPrivate = async () => {
    await painted()
    assert.equal(await evaluate('/相机|旅行|SIBO|腹胀|反思|小米粥/.test(document.body.innerHTML)'), false)
  }
  await noPrivate()
  await until('document.body.innerText.includes("工作评审测试项")')
  assert.equal(await evaluate('fetch(' + JSON.stringify(mealUrl) + ').then(r => r.status)'), 404)
  await noScoring()
  await screenshot('03-todos-folded')
  for (const range of ['week', 'future', 'today']) {
    await click('[data-task-range="' + range + '"]')
    await wait('[data-tasks-view="' + range + '"]')
    await noPrivate()
  }
  await click('[data-domain="plans"]')
  await wait('[data-plan-group="company"]')
  await noPrivate()
  assert.equal(await evaluate('document.querySelector("[data-plan-group=personal]")'), null)
  await noMainline()
  await screenshot('04-plans-folded')
  await click('[data-palette-trigger]')
  await noMainline()
  await fill('[data-command-palette] input', '两次散步')
  await painted()
  assert.equal(await evaluate('document.querySelectorAll("[data-command-palette] [role=option]").length'), 0)
  await fill('[data-command-palette] input', '旅行')
  await painted()
  assert.equal(await evaluate('document.querySelectorAll("[data-command-palette] [role=option]").length'), 0)
  await click('[aria-label="关闭命令搜索"]')
  assert.equal(await evaluate('!!document.querySelector("[data-domain=points]")'), false)
  await noPrivate()
  await click('[data-domain="tasks"]')
  const instant = await task('立即收起')
  const instantRow = '[data-todo-id="' + instant.id + '"]'
  await click(instantRow + ' [data-todo-hideable]')
  await until('!' + query(instantRow))
  const openTask = await task('临时详情')
  await click('[data-todo-id="' + openTask.id + '"] [data-task-title]')
  await wait('[data-ui-drawer]')
  await todoRpc('quickPatchTodo', { id: openTask.id, patch: { hideable: true } })
  await until('!' + query('[data-ui-drawer]'))
  assert.equal(await evaluate('document.body.innerHTML.includes("临时详情")'), false)
  await click(all)
  await until(query(marker) + '?.matches("[aria-pressed=true]:enabled")')
  assert.equal(await evaluate('!!' + query('[data-ui-drawer]')), false)
  await click(marker)
  await until(query(marker) + '?.matches("[aria-pressed=false]:enabled")')
  // Restore the personal marker before the restart checks reuse this profile.
  await click(marker)
  await until(query(marker) + '?.matches("[aria-pressed=true]:enabled")')
  await click('[data-domain="plans"]')
  await click('[data-plan-id="' + work.id + '"] button')
  await wait('[data-plan-group-option=personal]')
  await click('[data-plan-group-option=personal]')
  await click('button[form][type=submit]')
  await wait('[data-plan-group=personal] [data-plan-id="' + work.id + '"]')
  await click('[data-domain="tasks"]')
  await click(fold)
  await wait(fold + '[aria-checked="true"]')
  assert.equal(await evaluate('document.body.innerText.includes("工作关联测试项")'), false)
  await click(all)
  await wait(all + '[aria-checked="true"]')

  // 2. Quick-add a task through UI, toggle it done, and confirm disk persistence.
  await click('[data-quick-add-trigger]')
  const quick = 'input[aria-label="添加待办"]'
  await fill(quick, 'Smoke persist task')
  await evaluate(query(quick) + '.closest("form").requestSubmit()')
  await until('document.body.innerText.includes("Smoke persist task")', 'created task rendered')
  const created = (await snapshot()).docs.todos.todos.find(row => row.text === 'Smoke persist task')
  assert(created, 'created task must exist in state')
  await click('[data-todo-id="' + created.id + '"] input[type="checkbox"]')
  for (let i = 0; i < 100; i++) {
    if ((await snapshot()).docs.todos.todos.find(row => row.id === created.id)?.done) break
    await setTimeout(35)
  }
  const stored = JSON.parse(await readFile(join(pluginData, 'todos.json'), 'utf8')) as { todos: { id: string; done: boolean }[] }
  assert.equal(stored.todos.find(row => row.id === created.id)?.done, true)
  assert.equal((await snapshot()).docs.todos.todos.find(row => row.id === marked.id)?.hideable, true)

  // 3. Unified minimal points rules, meal auto-points & custom fitness goal UI (dark & light)
  await click('[data-domain="points"]')
  await wait('[data-auto-points-card]')
  await click('[data-meal-reward-toggle]')
  await fill('[data-meal-reward-points]', '0')
  await click('[data-points-rules-save]')
  await wait('[data-meal-reward-error]')
  await fill('[data-meal-reward-points]', '6')
  await click('[data-points-rules-save]')
  await until('!document.querySelector("[data-points-rules-save]")', 'unified rules saved')
  assert.equal((await snapshot()).docs.rewards.mealReward?.enabled, true)
  assert.equal((await snapshot()).docs.rewards.mealReward?.points, 6)

  await wait('[data-exercise-unit-minutes]')
  await wait('[data-exercise-unit-points]')
  await wait('[data-anaerobic-min-minutes]')
  await wait('[data-anaerobic-points]')
  await click('[data-points-more-toggle]')
  await wait('[data-fitness-total-target]')
  await fill('[data-fitness-total-target]', '120')
  await click('[data-points-rules-save]')
  await until('!document.querySelector("[data-points-rules-save]")', 'fitness target saved')
  assert.equal((await snapshot()).docs.rewards.fitnessGoal?.weeklyAerobicMinutes, 120)
  assert.equal(await evaluate('document.querySelector("[data-auto-points-card]").innerText.includes("按餐次 ID 去重")'), false)
  assert.equal(await evaluate('document.querySelector("[data-auto-points-card]").innerText.includes("仅结算已结束周")'), false)
  assert.equal(await evaluate('document.querySelector("[data-auto-points-card]").innerText.includes("按餐去重")'), false)
  assert.equal(await evaluate('document.querySelector("[data-auto-points-card]").innerText.includes("每天 1 次")'), false)
  assert.equal(await evaluate('document.querySelector("[data-auto-points-card]").innerText.includes("上限")'), false)
  await assertNoOverflow()
  await screenshot('points-auto-dark')
  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="light"')
  await assertNoOverflow()
  await screenshot('points-auto-light')
  window.setSize(440, 760)
  await painted()
  await assertNoOverflow()
  await screenshot('points-auto-narrow-light')
  await evaluate('window.toolboxHost.updateSettings({theme:"dark"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="dark"')
  await painted()
  await assertNoOverflow()
  await screenshot('points-auto-narrow-dark')
  window.setSize(1280, 760)
  await painted()
  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="light"')

  await click('[data-domain="reflections"]')
  await wait('[data-weekly-exercise]')
  await wait('[data-weekly-total]')
  assert(await evaluate('document.querySelector("[data-weekly-total]").innerText.includes("每周运动总分钟")'))
  assert.equal(await evaluate('!!document.querySelector("[data-weekly-strength]")'), false)
  assert.equal(await evaluate('document.querySelector("[data-weekly-exercise]").innerText.includes("达标 +40 分")'), false)
  await assertNoOverflow()
  await screenshot('exercise-goal-light')
  await evaluate('window.toolboxHost.updateSettings({theme:"dark"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="dark"')
  await click('[data-open-fitness-goal]')
  await wait('dialog[open] [data-fitness-goal-form]')
  assert.equal(await evaluate('document.querySelector("dialog[open]").innerText.includes("仅结算已结束周")'), false)
  await screenshot('exercise-goal-dialog-dark')
  await evaluate('document.querySelector("dialog[open] button[aria-label]")?.click()')
  await until('!document.querySelector("dialog[open]")')

  await click('[data-domain="meals"]')
  await click('[data-diet-tab="log"]')
  await wait('[data-meal-reward-trigger]')
  await until('document.querySelector("[data-meal-reward-trigger]").innerText.includes("自动 +6")')
  await click('[data-meal-reward-trigger]')
  await wait('dialog[open] [data-meal-reward-form]')
  assert.equal(await evaluate('document.querySelector("dialog[open]").innerText.includes("按餐次 ID 去重")'), false)
  await screenshot('meals-reward-dialog-dark')
  await evaluate('document.querySelector("dialog[open] button[aria-label]")?.click()')
  await until('!document.querySelector("dialog[open]")')
  await click('[data-domain="focus"]')
  await wait('[data-focus-view]')
  await evaluate('window.toolboxHost.updateSettings({theme:"light"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="light"')
  await assertNoOverflow()
  await screenshot('focus-light')
  await evaluate('window.toolboxHost.updateSettings({theme:"dark"})')
  await until('getComputedStyle(document.documentElement).colorScheme==="dark"')
  await screenshot('focus-dark')

  const rewardsDisk = JSON.parse(await readFile(join(pluginData, 'rewards.json'), 'utf8'))
  assert.equal(rewardsDisk.mealReward.enabled, true)
  assert.equal(rewardsDisk.mealReward.points, 6)
  assert.equal(rewardsDisk.fitnessGoal.exerciseType, 'aerobic')
  assert.equal(rewardsDisk.fitnessGoal.weeklyAerobicMinutes, 120)
  assert.equal(rewardsDisk.fitnessGoal.weeklyRewardEnabled, false)
  assert.equal(rewardsDisk.fitnessGoal.weeklyRewardPoints, 0)

  // Verify settings stay hidden in workOnly mode
  await click('[data-mode="work"]')
  await wait('[data-mode="work"][aria-checked="true"]')
  assert.equal(await evaluate('!!document.querySelector("[data-auto-points-card],[data-meal-reward-trigger],[data-open-fitness-goal]")'), false)
  await click('[data-mode="both"]')
  await wait('[data-mode="both"][aria-checked="true"]')
  await click('[data-domain="tasks"]')
  await wait('[data-todo-workspace="tasks"]')
  await click('[data-todo-workspace=tasks] button[title*="完整新建待办"]')
  await wait('dialog[open] input[name=strongAlert]')
  assert.equal(await evaluate('document.querySelector("dialog[open]").innerText.includes("手机按闹钟提醒，电脑保持通知。")'), false)
  assert.equal(await evaluate('document.querySelector("dialog[open] input[name=strongAlert]").getAttribute("title")'), '手机按闹钟提醒，电脑保持通知。')
  assert.equal(await evaluate('document.querySelector("dialog[open] input[name=strongAlert]").getAttribute("aria-description")'), '手机按闹钟提醒，电脑保持通知。')
  await screenshot('todo-editor-dark')
  await evaluate('document.querySelector("dialog[open] button[aria-label]")?.click()')
  await until('!document.querySelector("dialog[open]")')

  // 4. Command palette opens via trigger and closes via Escape/button.
  await click('[data-palette-trigger]')
  await wait('[data-command-palette]')
  await click('[aria-label="关闭命令搜索"]')
  await until('!' + query('[data-command-palette]'))

  assert.deepEqual(errors, [])
  console.log('Electron ' + process.versions.electron + ' | Todo core smoke (' + domains.length + ' tabs, create/toggle/persist, command palette) passed')
  app.quit()
}

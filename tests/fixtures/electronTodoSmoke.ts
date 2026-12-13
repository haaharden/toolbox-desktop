import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { app } from 'electron'
import { launch } from '../../apps/host/src/main/host'
import { addDays, dayKey, localZone, wallParts } from '../../plugins/todo/src/dates'
import type { Habit, Plan, ReflectionTopic, RewardRule, Snapshot, Todo } from '../../plugins/todo/src/model'

const domains = ['tasks', 'plans', 'meals', 'reflections', 'thinking', 'points'] as const

export async function todoSmoke() {
  process.env.TOOLBOX_DISABLE_OS_NOTIFICATIONS = '1'
  const data = join(import.meta.dirname, 'todo-userdata')
  const pluginData = join(data, 'plugins', 'todo', 'data')
  const vault = join(data, 'vault')
  mkdirSync(pluginData, { recursive: true })
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ accelerator: 'Ctrl+Alt+Shift+F9', theme: 'dark' }))
  const today = dayKey(Date.now())
  writeFileSync(join(pluginData, 'settings.json'), JSON.stringify({ vaultPath: vault,
    focusTracker: { dayKey: today, monthKey: today.slice(0, 7), todaySeconds: 1500, monthSeconds: 15000 } }))
  app.setPath('userData', data)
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
  const initial = await snapshot()
  assert(initial.vault.enabled)
  assert.equal(relative(vault, initial.vault.path), '', 'smoke must run with an isolated Vault')
  assert.equal(initial.settings.focusTracker.pointsPerMinute, 1)

  const contents = window.webContents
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
  const has = (selector: string, text: string) => until(query(selector) + '?.textContent.includes(' + JSON.stringify(text) + ')', selector + ' contains ' + text)
  const click = async (selector: string) => { await wait(selector); await evaluate(query(selector) + '.click()') }
  const button = (text: string, scope: string) => until(`(() => {
    const node = [...(${query(scope)}?.querySelectorAll('button') ?? [])].find(btn => btn.textContent.trim() === ${JSON.stringify(text)} && !btn.disabled);
    if (!node) return false;
    node.click(); return true;
  })()`, scope + ' button ' + text)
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
  async function submit(selector: string) {
    await evaluate(query(selector) + '.closest("form").requestSubmit()')
  }
  const painted = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
  const bounds = async (width: number, height: number) => { window.setSize(width, height); await painted() }
  const workspace = '[data-todo-workspace]'
  async function assertNoOverflow() {
    const widths = await evaluate<{ name: string; excess: number }[]>(`['html', 'main', '[data-desk-todo]', '[data-todo-sidebar]', '${workspace}', '[data-quick-add]', '[data-quick-points]', '[data-quick-points] button']
      .flatMap(name => [...document.querySelectorAll(name)].map(node => ({ name, excess: node.scrollWidth - node.clientWidth })));`)
    assert(widths.every(({ excess }) => excess === 0), JSON.stringify(widths))
  }
  async function show(domain: typeof domains[number]) {
    await click('[data-domain="' + domain + '"]')
    await wait('[data-todo-workspace="' + domain + '"]')
    await assertNoOverflow()
  }
  async function theme(mode: 'dark' | 'light') {
    await evaluate('window.toolboxHost.updateSettings({ theme: ' + JSON.stringify(mode) + ' })')
    await until('getComputedStyle(' + query('[data-desk-todo]') + ').colorScheme === ' + JSON.stringify(mode))
  }
  const shotDir = process.env.TOOLBOX_SMOKE_SCREENSHOT_DIR?.trim()
  async function shot(name: string, sidebarHeader = false) {
    if (!shotDir) return
    const target = resolve(shotDir)
    await mkdir(target, { recursive: true })
    await evaluate("document.querySelectorAll('[popover][role=status] button').forEach(node => node.click())")
    if (!sidebarHeader) contents.sendInputEvent({ type: 'mouseMove', x: 950, y: 765 })
    await setTimeout(240)
    await painted()
    const region = sidebarHeader ? await evaluate<Electron.Rectangle>(`(() => {
      const { x, y, width } = document.querySelector('[data-todo-sidebar]').getBoundingClientRect()
      const { bottom } = document.querySelector('[data-domain="tasks"]').getBoundingClientRect()
      return { x, y, width, height: Math.ceil(bottom - y) + 4 }
    })()`) : undefined
    const frame = await contents.capturePage(region)
    assert(!frame.isEmpty())
    await writeFile(join(target, name + '.png'), frame.toPNG())
  }
  async function shotBoth(name: string) {
    if (!shotDir) return
    await theme('dark')
    await shot(name + '-dark')
    await theme('light')
    await shot(name + '-light')
    await theme('dark')
  }
  const task = (row: Todo) => '[data-todo-id="' + row.id + '"]'
  const field = (topic: ReflectionTopic) => '[data-reflection-topic="' + topic.id + '"] textarea'
  const quick = 'input[aria-label="添加待办"]'
  const quickBar = '[data-quick-add]'
  const quickDate = '[data-datepicker-trigger="quickReminderDate"]'
  const quickTime = '[data-timepicker-trigger="quickReminderTime"]'
  const datePopover = '[data-datepicker-popover="quickReminderDate"]'
  const timePopover = '[data-timepicker-popover="quickReminderTime"]'
  const readReminder = (date: string, time: string) => evaluate<{ date: string; time: string }>(
    '({ date: ' + query(date) + '.value, time: ' + query(time) + '.value })')
  const quickReminder = () => readReminder('input[name="quickReminderDate"]', 'input[name="quickReminderTime"]')
  const assertNearDefault = (actual: { date: string; time: string }, days: number, start: number) => {
    const expected = [start, Date.now()].map(at => {
      const wall = wallParts(at + 30 * 60_000, localZone)
      return days ? { ...wall, date: addDays(dayKey(at), days) } : wall
    })
    assert(expected.some(value => value.date === actual.date && value.time === actual.time), JSON.stringify({ actual, expected }))
  }
  const enter = async (selector: string) => {
    contents.focus()
    await until('document.activeElement === ' + query(selector))
    contents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
    contents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
  }
  const saved = async (text: string) => (await snapshot()).docs.todos.todos.find(row => row.text === text)

  const quickTrigger = '[data-quick-add-trigger]'
  const openQuick = async () => {
    if (!await evaluate('!!' + query(quick))) await click(quickTrigger)
    await wait(quick)
  }

  await bounds(440, 540)
  await wait(quickTrigger)
  assert.equal(await evaluate('!!' + query(quickBar)), false, 'quick-add composer should be collapsed by default to save space')
  assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-domain]")].map(node => [node.dataset.domain,node.textContent.trim()])'), [
    ['tasks', '待办'], ['plans', '规划'], ['meals', '饮食'], ['reflections', '反思'], ['thinking', '思考'], ['points', '积分'],
  ])
  await assertNoOverflow()
  assert.equal(await evaluate(`!!document.querySelector('[data-north-star], [data-domain="radar"], [data-evening-reflection-bar]')`), false)

  await click('[data-domain="meals"]')
  await wait('[data-meals-view] [data-add-meal]')
  await assertNoOverflow()
  const jpeg = await evaluate<string>('document.createElement("canvas").toDataURL("image/jpeg").split(",")[1]')
  await todoRpc('saveMeal', { mealType: 'lunch', note: '午饭', jpeg })
  const firstMeal = async () => (await todoRpc<{ id: string; updatedAt: number }[]>('listMeals'))[0]!
  await wait('[data-meal-thumb] img')
  await click('[data-meal]')
  await has('dialog[open]', '午饭')
  await click('[aria-label="查看大图"]')
  await wait('dialog[open] img[alt="餐照原图"]')
  await click('[aria-label="关闭大图"]')
  await todoRpc('saveMeal', { ...await firstMeal(), note: '手机更新' })
  await has('dialog[open]', '手机更新')
  await button('编辑', 'dialog[open]')
  await fill('dialog[open] textarea', '电脑草稿')
  await todoRpc('saveMeal', { ...await firstMeal(), note: '手机再次更新' })
  await has('[data-meal]', '手机再次更新')
  assert.equal(await evaluate(query('dialog[open] textarea') + '.value'), '电脑草稿')
  await button('保存', 'dialog[open]')
  await has('dialog[open]', '已更改')
  await button('取消', 'dialog[open]')
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  yesterday.setHours(8, 30, 0, 0)
  await todoRpc('saveMeal', { mealType: 'breakfast', note: '燕麦、牛奶和水果', capturedAt: yesterday.getTime(), jpeg })
  yesterday.setHours(12, 30)
  await todoRpc('saveMeal', { mealType: 'lunch', note: '青菜配米饭', capturedAt: yesterday.getTime(), jpeg })
  yesterday.setHours(18, 30)
  await todoRpc('saveMeal', { mealType: 'dinner', note: '番茄鸡蛋面', capturedAt: yesterday.getTime(), jpeg })
  await until('document.querySelectorAll("[data-meal-day]").length === 2')
  await click('[data-meal-today]')
  await until('document.querySelectorAll("[data-meal]").length === 1')
  await click('[data-meal-all]')
  await until('document.querySelectorAll("[data-meal]").length === 4')
  await until('document.querySelectorAll("[data-meal-thumb] img").length === 4')
  const search = '[data-palette-trigger]'
  const toggle = '[data-sidebar-toggle]'
  for (const width of [440, 840, 1240]) {
    await bounds(width, 700)
    await assertNoOverflow()
    assert.equal(await evaluate(`(() => {
      const btn = ${query(search)}, toggle = ${query(toggle)}
      const label = btn.querySelector('span')
      if (btn.textContent.trim() !== '搜索' || !btn.title.includes('Ctrl+K') ||
          label.scrollWidth > label.clientWidth || label.clientWidth < 20) return false
      if (innerWidth < 840) return !toggle.offsetWidth
      const item = document.querySelector('[data-domain="tasks"]')
      const left = (el, selector) => el.querySelector(selector).getBoundingClientRect().left
      return ['svg', 'span'].every(selector => left(btn, selector) === left(item, selector)) &&
        toggle.offsetWidth >= 32 && toggle.getBoundingClientRect().right < left(document, '[data-sidebar-resizer]')
    })()`), true, 'Search should align with navigation and leave the resize handle clear at width ' + width)
    assert.equal(await evaluate(`[...document.querySelectorAll('[data-meal-thumb]')].every(thumb => {
      const img = thumb.querySelector('img')
      return img && img.width > 0 && img.width <= 96 && img.height > 0 && img.height <= 80 &&
        thumb.closest('[data-meal]').getBoundingClientRect().height < 135
    })`), true, 'Meal thumbnails must remain bounded at width ' + width)
    const yesterdayTiles = await evaluate<{ left: number; top: number }[]>(`Array.from(document.querySelectorAll('[data-meal-day]')[1].querySelectorAll('[data-meal]'), tile => {
      const { left, top } = tile.getBoundingClientRect()
      return { left, top }
    })`)
    assert.equal(yesterdayTiles[0]!.top, yesterdayTiles[1]!.top, 'same-day meals should line up horizontally at ' + width)
    assert(yesterdayTiles[0]!.left < yesterdayTiles[1]!.left)
    if (width >= 840) {
      assert.equal(yesterdayTiles[0]!.top, yesterdayTiles[2]!.top, 'dinner must fit the same row at ' + width)
      assert(yesterdayTiles[1]!.left < yesterdayTiles[2]!.left)
    }
    await shot('meal-' + width)
  }
  const toggleOpacity = 'getComputedStyle(' + query(toggle) + ').opacity'
  contents.focus()
  contents.sendInputEvent({ type: 'mouseMove', x: 600, y: 380 })
  if (await evaluate('matchMedia("(hover:hover) and (pointer:fine)").matches')) {
    await until(toggleOpacity + ' === "0"', 'idle collapse arrow hidden')
    await shot('sidebar-idle', true)
    const point = await evaluate<{ x: number; y: number }>(`(() => {
      const { left, top } = ${query(search)}.getBoundingClientRect()
      return { x: Math.round(left + 20), y: Math.round(top + 16) }
    })()`)
    contents.sendInputEvent({ type: 'mouseMove', ...point })
    await until(toggleOpacity + ' === "1"', 'hovering search reveals the collapse arrow')
    await shot('sidebar-hover', true)
    contents.sendInputEvent({ type: 'mouseMove', x: 600, y: 380 })
    await until(toggleOpacity + ' === "0"')
  } else {
    await until(toggleOpacity + ' === "1"', 'touch devices always show the collapse arrow')
  }
  await evaluate(query(search) + '.focus()')
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' })
  await until(toggleOpacity + ' === "1"', 'keyboard focus reveals the collapse arrow')
  await until('document.activeElement === ' + query(toggle))
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' })
  await wait('[data-sidebar-collapsed="true"]')
  assert.equal(await evaluate(toggleOpacity), '1')
  assert.equal(await evaluate(query(toggle) + '.ariaLabel'), '展开侧栏')
  await assertNoOverflow()
  await shot('meal-rail')
  await click(toggle)
  await wait('[data-sidebar-collapsed="false"]')
  await bounds(440, 540)
  await click('[data-domain="tasks"]')
  await wait(quickTrigger)

  // Verify +30m across a local midnight, including a year change.
  await openQuick()
  await evaluate(
    'window.smokeDateNow = Date.now; Date.now = () => new Date(2030, 11, 31, 23, 45).getTime(); window.dispatchEvent(new Event("focus"))')
  await has(quickDate, '明天')
  assert.deepEqual(await quickReminder(), { date: '2031-01-01', time: '00:15' })
  await evaluate('Date.now = window.smokeDateNow; delete window.smokeDateNow; window.dispatchEvent(new Event("focus"))')
  await click('[aria-label="收起添加栏"]')
  await until('!' + query(quickBar))

  const category = await todoRpc<Plan>('savePlan', { title: '工作室', note: '把想法变成能交付的作品。' })
  const project = await todoRpc<Plan>('savePlan', { title: '整理工作室作品集', parentId: category.id, rewardPoints: 25,
    note: '先精选三件作品，再写出各自的背景和过程。\n周五前发给同伴看看。', milestones: [{ id: 'm1', title: '选出三个项目', done: true }] })
  await todoRpc('savePlan', { title: '之后学个驾照', parentId: category.id })
  await todoRpc('savePlan', { title: '做一次可用性走查', parentId: category.id, note: '记下阅读路线和实际卡住的地方。' })
  await todoRpc('savePlan', { title: '更新年度个人主页', parentId: category.id, rewardPoints: 10 })
  const health = await todoRpc<Plan>('savePlan', { title: '健康与生活', note: '让身体慢慢找到节奏。' })
  await todoRpc('savePlan', { title: '每周走两次自然步道', parentId: health.id })
  const habit = await todoRpc<Habit>('saveHabit', { name: '清水两杯', rewardPoints: 3 })
  const walk = await todoRpc<Habit>('saveHabit', { name: '午间散步', reminderTime: '12:30' })
  await todoRpc('checkHabit', { id: walk.id })
  const readBook = await todoRpc<Habit>('saveHabit', { name: '读十页书', rewardPoints: 5, reminderTime: '23:55' })
  const food = await todoRpc<ReflectionTopic>('saveReflectionTopic', { name: 'KC / 饮食', prompt: '今天怎么吃？留一个可回顾的小细节。', points: 10 })
  const mood = await todoRpc<ReflectionTopic>('saveReflectionTopic', { name: '今日一想', prompt: '今天哪一刻值得记住？', points: 5 })
  await todoRpc('saveReflectionEntry', { dateKey: addDays(today, -1), topicId: food.id, content: '午饭有一份清炒时蔬，吃完去走了一圈。' })
  await todoRpc('saveReflectionEntry', { dateKey: today, topicId: food.id, content: '午饭多加了一份青菜。先慢下来，再决定要不要添饭。' })
  await todoRpc('saveThought', {
    title: '给自己留半页空白',
    pinned: true,
    content: [
      '## 核心定位',
      '- 日程不必塞满，真正困难的是给**重要但不紧急**的事情留出完整时段，并减少无意义的切换成本。',
      '- 长笔记应当铺满阅读与编辑面板宽度，让一段完整的判断与推演尽量在两三行内读完，而不是被过窄的居中列强行折断。',
      '',
      '## 工作节奏与边界',
      '- **先做减法**：每次只推进最核心的一两个目标，避免并行开启过多支线导致注意力碎片化。',
      '- **留出复盘窗口**：把踩过的坑、关键取舍和验证结论沉淀到 `Markdown` 笔记中，方便下一次直接复用。',
      '> 好的工具界面应当安静退居幕后，把空间还给文字与思考本身。',
      '',
      '## 后续迭代备忘',
      '- 持续检查高频界面的空间利用率与视觉对齐，保持编辑态与预览态一致的排版节奏。',
    ].join('\n'),
  })
  const carry = await todoRpc<Todo>('saveTodo', { text: '整理桌面草稿', planScope: 'day', planTarget: addDays(today, -1) })
  const parent = await todoRpc<Todo>('saveTodo', { text: '完成作品集的开场页', planScope: 'day', planTarget: today,
    rewardPoints: 20, planId: project.id, reminder: { date: today, time: '23:59' } })
  const child = await todoRpc<Todo>('saveTodo', { text: '挑选开场页的一张图', parentId: parent.id, rewardPoints: 4 })
  await todoRpc('saveTodo', { text: '给合作伙伴回一封邮件', planScope: 'day', planTarget: today })
  const done = await todoRpc<Todo>('saveTodo', { text: '核对本周素材', planScope: 'day', planTarget: today })
  await todoRpc('toggleTodo', { id: done.id, done: true })
  const later = await todoRpc<Todo>('saveTodo', { text: '整理周末的采访提纲', planScope: 'day', planTarget: addDays(today, 1) })
  const future = await todoRpc<Todo>('saveTodo', { text: '回顾长期项目', planScope: 'day', planTarget: today < '2027-11-30' ? '2027-12-20' : addDays(today, 370), bucket: 'radar' })
  const futureChild = await todoRpc<Todo>('saveTodo', { text: '整理项目进展', parentId: future.id })
  const backlog = await todoRpc<Todo>('saveTodo', { text: '试一个长标题 ' + 'unbroken'.repeat(40), planScope: 'backlog' })
  const initialPoints = await todoRpc<{ id: string }>('saveRule', { name: '手动记录进展', points: 280, triggerKind: 'manual_action' })
  await todoRpc('earn', { id: initialPoints.id })
  await todoRpc('saveReward', { name: '喜欢的咖啡', cost: 30, note: '找个舒服的位置，慢慢喝。' })
  await todoRpc('saveReward', { name: '周末一部电影', cost: 80 })
  await todoRpc('syncVault')
  assert.match(await readFile(join(vault, 'reflections', today + '.md'), 'utf8'), /## KC \/ 饮食/)
  await assert.rejects(stat(join(vault, 'FOCUS.md')), { code: 'ENOENT' })
  await assert.rejects(stat(join(vault, 'tasks', 'radar.md')), { code: 'ENOENT' })

  await bounds(1320, 840)
  await wait(task(parent) + ' ' + task(child))
  await has(task(parent), '+20分')
  await has('[data-standalone-focus]', '今日 25m · 本月 4h 10m')

  // Verify sidebar does not render a persistent Vault pill, while settings dialog retains Vault controls.
  assert.equal(await evaluate('!!document.querySelector("[data-vault-pill]")'), false,
    'sidebar should not render a persistent Vault pill')
  await click('button[aria-label="待办设置"]')
  await wait('dialog[open] input[name="vaultPath"]')
  assert.equal(await evaluate('document.querySelector("dialog[open]").textContent.includes("双向同步中") && document.querySelector("dialog[open]").textContent.includes("打开明文目录")'), true,
    'settings dialog should retain Vault status and open directory entry')
  await button('云同步设置', 'dialog[open]')
  await wait('[data-cloud-settings]')
  await until('!' + query('dialog[open]'))
  await click('[data-settings-back]')
  await wait('[data-todo-workspace="tasks"]')

  // Verify setting evening reflection reminder via compact right-column TimePicker control.
  const todayReflectionReminder = '[data-today-reflections] [data-reflection-reminder]'
  await wait('[data-today-reflections] [data-reflection-reminder="unset"]')
  await click(todayReflectionReminder)
  await wait('[data-timepicker-popover="reflectionReminderTime"] [data-quick-time="21:30"]')
  await click('[data-timepicker-popover="reflectionReminderTime"] [data-quick-time="21:30"]')
  await until('!' + query('[data-timepicker-popover="reflectionReminderTime"]'))
  await wait('[data-today-reflections] [data-reflection-reminder="21:30"]')
  assert.equal((await snapshot()).docs.journals.reflectionReminderTime, '21:30')
  assert((await snapshot()).docs.journals.reflectionReminderUpdatedAt > 0)
  if ((await snapshot()).dueAlerts.reflection) await todoRpc('dismissAlert', { kind: 'reflection' })

  await theme('dark')
  await shot('today-dark')
  await theme('light')
  await shot('today-light')
  await theme('dark')

  // Verify habit editor TimePicker + inline habit reminder capsule + check-in inside Plans -> 每日习惯表.
  await show('plans')
  await wait('[data-plan-subtab="tree"][aria-selected="true"]')
  await click('[data-plan-subtab="daily"]')
  await wait('[data-rhythm-view="daily"]')
  await wait('[data-habit-reminder="' + readBook.id + '"]')
  await has('[data-habit-reminder="' + readBook.id + '"]', '23:55')
  await has('[data-habit-reminder="' + walk.id + '"]', '12:30')
  await click('[data-habit-id="' + habit.id + '"] [aria-label="编辑 清水两杯"]')
  await wait('dialog[open] [data-timepicker-trigger="reminderTime"]')
  await shotBoth('habit-editor')
  await click('dialog[open] [data-timepicker-trigger="reminderTime"]')
  await wait('[data-timepicker-popover="reminderTime"] [data-quick-time="20:00"]')
  await click('[data-timepicker-popover="reminderTime"] [data-quick-time="20:00"]')
  await until('!' + query('[data-timepicker-popover="reminderTime"]'))
  await button('保存', 'dialog[open]')
  await until('!document.querySelector("dialog[open]")')
  await has('[data-habit-reminder="' + habit.id + '"]', '20:00')
  assert.equal((await snapshot()).docs.todos.habits.find(row => row.id === habit.id)?.reminderTime, '20:00')

  // Adjust & clear habit reminder time directly via the inline clock capsule.
  const habitPill = '[data-habit-reminder="' + habit.id + '"]'
  const habitPopover = '[data-timepicker-popover="rhythmReminder:' + habit.id + '"]'
  await click(habitPill)
  await wait(habitPopover + ' [data-quick-time="18:00"]')
  await click(habitPopover + ' [data-quick-time="18:00"]')
  await until('!' + query(habitPopover))
  await has(habitPill, '18:00')
  assert.equal((await snapshot()).docs.todos.habits.find(row => row.id === habit.id)?.reminderTime, '18:00')
  await click(habitPill)
  await wait(habitPopover)
  await button('清除', habitPopover)
  await until('!' + query(habitPopover))
  await has(habitPill, '设提醒')
  assert.equal((await snapshot()).docs.todos.habits.find(row => row.id === habit.id)?.reminderTime, null)
  await click('[data-habit-id="' + habit.id + '"] button[aria-label*=" ' + today + ' "]')
  await until(query('[data-habit-id="' + habit.id + '"] button[aria-label*=" ' + today + ' 已完成"]') + ' !== null')
  await click('[data-plan-subtab="tree"]')
  await show('tasks')

  await click('[data-focus-toggle]')
  await has('[data-focus-toggle]', '停止专注')
  await shot('today-focus-running-dark')
  assert((await snapshot()).settings.focusTracker.runningStartedAt !== null)
  await click('[data-focus-toggle]')
  await has('[data-focus-toggle]', '开始专注')
  assert.equal((await snapshot()).settings.focusTracker.runningStartedAt, null)
  await click('[data-focus-rate]')
  await fill('dialog[open] input[name="pointsPerMinute"]', '2')
  await button('保存', 'dialog[open]')
  await until('!document.querySelector("dialog[open]")')
  assert.equal((await snapshot()).settings.focusTracker.pointsPerMinute, 2)
  await button('顺延今日', workspace)
  await until('!document.querySelector("[data-tasks-view]").textContent.includes("项待顺延")')
  assert.equal((await snapshot()).docs.todos.todos.find(row => row.id === carry.id)?.planTarget, today)
  await fill(field(mood), '写下来的那一刻。')
  await until(query('[data-reflection-topic="' + mood.id + '"] svg') + ' !== null')

  await evaluate(query(task(parent) + ' [data-task-title]') + `.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
  await fill('input[name="inlineTitle"]', '完成作品集开场页')
  await submit('input[name="inlineTitle"]')
  await has(task(parent) + ' [data-task-title]', '完成作品集开场页')
  await click(task(parent) + ' [data-task-title]')
  await wait('[data-ui-drawer] input[name="rewardPoints"]')
  const normalReminder = task(parent) + ' [data-reminder-kind="normal"]'
  await has(normalReminder, '23:59')
  assert.equal(await evaluate(query(normalReminder) + '.textContent.trim()'), '23:59')
  assert.equal(await evaluate(`getComputedStyle(${query(normalReminder + ' svg')}).color !== getComputedStyle(${query(normalReminder)}).color`), true,
    'the normal reminder clock should be subtler than its time')
  await click('[data-ui-drawer] input[name="strongAlert"]')
  await fill('[data-ui-drawer] input[name="rewardPoints"]', '21')
  await button('保存', '[data-ui-drawer]')
  await has(task(parent), '+21分')
  await has(task(parent) + ' [data-reminder-kind="alarm"]', '强提醒')
  assert.equal((await snapshot()).docs.todos.todos.find(t => t.id === parent.id)?.strongAlert, true)
  assert.equal(await evaluate('!!document.querySelector("[data-ui-drawer]")'), false)
  await click('details summary')
  await has('details', done.text)

  const quickEmpty = () => until(query(quick) + '.value === ""')
  await openQuick()
  for (const [range, value, delta] of [['today', '今日快记 !p0', 0], ['future', '未来快记', 1]] as const) {
    const start = Date.now()
    await click('[data-task-range="' + range + '"]')
    await painted()
    assertNearDefault(await quickReminder(), delta, start)
    await fill(quick, value)
    await enter(quick)
    await quickEmpty()
    const row = await saved(value)
    assert(row?.reminder)
    assertNearDefault(row.reminder, delta, start)
    assert.equal(row.planTarget, row.reminder.date)
  }
  await has(task(future), future.text)
  await has(task(later), later.text)
  await has(task(backlog), backlog.text)
  await has(workspace, '未定日期')
  await has(workspace, '明天')
  await wait(task(future) + ' ' + task(futureChild))
  const hasTodayShortcut = () => evaluate<boolean>(`[...document.querySelectorAll('[data-todo-row] button')].some(node => node.textContent.trim() === '→ 今日')`)
  assert.equal(await hasTodayShortcut(), false, 'future tasks and nested subtasks have no move-to-today button')
  await click(task(future) + ' [data-task-title]')
  await click('[data-ui-drawer] [data-datepicker-trigger="planTarget"]')
  await button('今天', '[data-datepicker-popover="planTarget"]')
  await button('保存', '[data-ui-drawer]')
  await until('!' + query(task(future)))
  assert.equal((await snapshot()).docs.todos.todos.find(row => row.id === future.id)?.planTarget, today)
  await assertNoOverflow()

  const custom = '快记：自选日期与时间'
  await fill(quick, custom)
  await click(quickDate)
  const customDate = addDays(today, 2)
  await click(datePopover + ' [data-date="' + customDate + '"]')
  await click(quickTime)
  const typedTime = timePopover + ' input[aria-label="输入时间"]'
  await wait(typedTime)
  await painted()
  await fill(typedTime, '08:37')
  await enter(typedTime)
  await until('!' + query(timePopover))
  assert.equal(await saved(custom), undefined, 'Enter in the time picker should not submit the task')
  await show('thinking')
  await show('tasks')
  assert.equal(await evaluate(query(quick) + '.value'), custom)
  assert.deepEqual(await quickReminder(), { date: customDate, time: '08:37' })
  const customSubmit = Date.now()
  await button('添加', quickBar)
  await quickEmpty()
  const customSaved = await saved(custom)
  assert.equal(customSaved?.planTarget, customDate)
  assert.equal(customSaved?.reminder?.date, customDate)
  assert.equal(customSaved?.reminder?.time, '08:37')
  assertNearDefault(await quickReminder(), 1, customSubmit)

  const clearReminder = quickBar + ' [aria-label="清除提醒"]'
  await click('[data-task-range="today"]')
  await click(clearReminder)
  await until('!' + query(quickTime))
  const restore = Date.now()
  await button('+30 分钟提醒', quickBar)
  await wait(quickTime)
  assertNearDefault(await quickReminder(), 0, restore)
  await click(clearReminder)
  const unreminded = '快记：不设提醒'
  await fill(quick, unreminded)
  await button('添加', quickBar)
  await quickEmpty()
  assert.equal((await saved(unreminded))?.reminder, null)
  await wait(quickTime)

  await click('[aria-label="收起添加栏"]')
  await until('!' + query(quickBar))

  await click('[data-task-range="future"]')
  await wait('[data-tasks-view="future"] [data-task-sections]')
  const futureColumns = await evaluate<string>('getComputedStyle(document.querySelector("[data-task-sections]")).gridTemplateColumns')
  assert.equal(futureColumns.trim().split(/\s+/).length, 1, 'future range must render as a single column: ' + futureColumns)
  await shotBoth('future')
  await click('[data-task-range="today"]')
  await wait('[data-tasks-view="today"]')

  const newTodo = Date.now()
  await click('[data-tasks-view] [aria-label="完整新建待办"]')
  await wait('dialog[open] input[name="reminderTime"]')
  assertNearDefault(await readReminder('dialog[open] input[name="planTarget"]', 'dialog[open] input[name="reminderTime"]'), 0, newTodo)
  await button('取消', 'dialog[open]')
  await until('!' + query('dialog[open]'))

  await show('plans')
  await wait('[data-plan-all][aria-pressed="true"]')
  await click('[data-plan-category="' + category.id + '"]')
  await wait('[data-plan-category="' + category.id + '"][aria-pressed="true"]')
  await has('[data-plan-id="' + project.id + '"]', '+25分')
  assert.equal(await evaluate(`${query(workspace)}.textContent.includes('全部方向') || ${query(workspace)}.textContent.includes('近期排期')`), false)
  const planTopDelta = await evaluate<number>('Math.abs(document.querySelector("[data-plans-view] aside").getBoundingClientRect().top - document.querySelector("[data-plans-view] section").getBoundingClientRect().top)')
  assert(planTopDelta <= 1, 'plans left rail and right sheet top edges should align: ' + planTopDelta)
  await shotBoth('plans')
  await click('[data-plan-id="' + project.id + '"] button')
  await wait('[data-ui-drawer] input[aria-label="里程碑 1"]')
  await button('保存', '[data-ui-drawer]')
  await until('!' + query('[data-ui-drawer]'))

  await show('reflections')
  await until(query(field(mood)) + '.value === "写下来的那一刻。"')
  await has('[data-reflection-total]', '+15分')
  await wait('[data-reflections-view] [data-reflection-reminder="21:30"]')
  const reflectionTopDelta = await evaluate<number>('Math.abs(document.querySelector("[data-reflections-view] > aside").getBoundingClientRect().top - document.querySelector("[data-reflections-view] > section").getBoundingClientRect().top)')
  assert(reflectionTopDelta <= 1, 'reflections left rail and right sheet top edges should align: ' + reflectionTopDelta)
  await shotBoth('reflections')
  await click('[data-reflections-view] [data-reflection-reminder]')
  await wait('[data-timepicker-popover="reflectionReminderTime"] [data-quick-time="22:00"]')
  await click('[data-timepicker-popover="reflectionReminderTime"] [data-quick-time="22:00"]')
  await until('!' + query('[data-timepicker-popover="reflectionReminderTime"]'))
  await wait('[data-reflections-view] [data-reflection-reminder="22:00"]')
  assert.equal((await snapshot()).docs.journals.reflectionReminderTime, '22:00')
  await click('[data-reflections-view] [data-reflection-reminder]')
  await wait('[data-timepicker-popover="reflectionReminderTime"]')
  await button('清除', '[data-timepicker-popover="reflectionReminderTime"]')
  await until('!' + query('[data-timepicker-popover="reflectionReminderTime"]'))
  await wait('[data-reflections-view] [data-reflection-reminder="unset"]')
  assert.equal((await snapshot()).docs.journals.reflectionReminderTime, null)
  await click('[data-reflection-date="' + addDays(today, -1) + '"]')
  await until(query(field(food)) + '.value.includes("清炒时蔬")')
  await click('[data-reflection-date="' + today + '"]')
  await fill(field(mood), '')
  await until(query('[data-reflection-total]') + '.textContent.includes("+10分")')

  // Trigger real due alerts for a due todo, evening reflection (mood is now empty), and unchecked habit (readBook).
  const dueTodo = await todoRpc<Todo>('saveTodo', { text: '到期不弹页内横幅', planScope: 'day', planTarget: today,
    reminder: { date: today, time: '23:59' } })
  await manager.setEnabled('todo', false)
  const todosFile = join(pluginData, 'todos.json')
  const rawTodos = JSON.parse(await readFile(todosFile, 'utf8')) as { todos: Todo[] }
  const dueRow = rawTodos.todos.find(row => row.id === dueTodo.id)
  assert(dueRow?.reminder)
  dueRow.reminder.nextAt = Date.now() - 60_000
  dueRow.reminder.lastFiredAt = null
  await writeFile(todosFile, JSON.stringify(rawTodos))
  // The earlier 21:30 picker exercise can already have fired in an evening run.
  // Start the independent due-alert scenario with no reflection delivered today.
  const settingsFile = join(pluginData, 'settings.json')
  const settings = JSON.parse(await readFile(settingsFile, 'utf8'))
  await writeFile(settingsFile, JSON.stringify({ ...settings, reflectionRemindedOn: null }))
  await manager.setEnabled('todo', true)
  await wait('[data-todo-workspace="tasks"]')
  await click('[data-task-range="today"]')
  await todoRpc('configure', { reflectionReminderTime: '00:00' })
  await todoRpc('saveHabit', { id: readBook.id, reminderTime: '00:00' })
  {
    const start = Date.now()
    while (true) {
      const snap = await snapshot()
      const hasTodo = snap.dueAlerts.todos.some(alert => alert.id === dueTodo.id)
      const hasReflection = snap.dueAlerts.reflection?.date === today
      const hasHabit = snap.dueAlerts.habits.some(alert => alert.id === readBook.id)
      if (hasTodo && hasReflection && hasHabit) break
      if (Date.now() - start > 5000) {
        assert.fail('due alerts did not all fire in main process: ' + JSON.stringify(snap.dueAlerts))
      }
      await setTimeout(35)
    }
  }
  await painted()
  // Main process reminder scheduling & dueAlerts tracking stay active, while no in-app top alert banner ever renders.
  for (const domain of domains) {
    await show(domain)
    await painted()
    assert.equal(await evaluate('!!document.querySelector("[data-due-alerts], [data-due-alert]")'), false,
      `no in-app due alert banner may render on ${domain} domain`)
    await assertNoOverflow()
  }
  await show('tasks')
  // Verify main-process navigate event switches directly to reflections and back to tasks/today.
  contents.send('tb:event', 'todo', 'navigate', { domain: 'reflections' })
  await wait('[data-todo-workspace="reflections"]')
  contents.send('tb:event', 'todo', 'navigate', { domain: 'tasks', range: 'today' })
  await wait('[data-todo-workspace="tasks"]')
  await wait('[data-tasks-view="today"]')

  await todoRpc('dismissAlert', { kind: 'reflection' })
  await todoRpc('dismissAlert', { kind: 'habit', id: readBook.id })
  await todoRpc('deleteTodo', { id: dueTodo.id })
  await todoRpc('configure', { reflectionReminderTime: '21:30' })
  await todoRpc('saveHabit', { id: readBook.id, reminderTime: '23:55' })

  await show('thinking')
  await wait('textarea[aria-label="思考正文"]')
  assert.equal(await evaluate(`${query(workspace)}.textContent.includes('每日复盘')`), false)
  const editMetrics = await evaluate<{ articleWidth: number; textareaWidth: number; headerPadLeft: string; bodyPadLeft: string; bodyPadRight: string }>(`(() => {
    const article = document.querySelector('[data-thought-detail]');
    const header = article.querySelector('header');
    const textarea = article.querySelector('textarea[aria-label="思考正文"]');
    return {
      articleWidth: article.clientWidth,
      textareaWidth: textarea.clientWidth,
      headerPadLeft: getComputedStyle(header).paddingLeft,
      bodyPadLeft: getComputedStyle(textarea).paddingLeft,
      bodyPadRight: getComputedStyle(textarea).paddingRight,
    };
  })()`)
  assert(Math.abs(editMetrics.articleWidth - editMetrics.textareaWidth) <= 2 && editMetrics.bodyPadLeft === editMetrics.headerPadLeft && editMetrics.bodyPadLeft === editMetrics.bodyPadRight,
    'thinking editor should fill the right article card width with matching padding: ' + JSON.stringify(editMetrics))
  await shotBoth('thinking')
  await button('预览', '[data-thought-detail]')
  await wait('[data-thought-preview]')
  const previewMetrics = await evaluate<{ articleWidth: number; previewWidth: number; previewPadLeft: string; previewPadRight: string }>(`(() => {
    const article = document.querySelector('[data-thought-detail]');
    const preview = article.querySelector('[data-thought-preview]');
    return {
      articleWidth: article.clientWidth,
      previewWidth: preview.clientWidth,
      previewPadLeft: getComputedStyle(preview).paddingLeft,
      previewPadRight: getComputedStyle(preview).paddingRight,
    };
  })()`)
  assert(Math.abs(previewMetrics.articleWidth - previewMetrics.previewWidth) <= 2 && previewMetrics.previewPadLeft === editMetrics.bodyPadLeft && previewMetrics.previewPadRight === editMetrics.bodyPadRight,
    'thinking preview should match editor full width and padding: ' + JSON.stringify({ editMetrics, previewMetrics }))
  await assertNoOverflow()
  await shotBoth('thinking-preview')
  await button('编辑', '[data-thought-detail]')
  await wait('textarea[aria-label="思考正文"]')
  await fill('textarea[aria-label="思考正文"]', '保留为长文。')
  await has('[data-thinking-view]', '已保存')

  await show('points')
  await has('[data-points-view]', '咬手指')
  await has('[data-points-view]', '二郎腿')
  assert.equal(await evaluate(`${query(workspace)}.textContent.includes('每日习惯')`), false)
  const penalty = (await snapshot()).docs.rewards.rules.find(row => row.name === '咬手指')!
  await button('扣 5 分', '[data-point-rule="' + penalty.id + '"]')
  await until(`${query('[data-points-ledger]')}.textContent.includes('咬手指')`)
  await shotBoth('points')
  const applied = (await snapshot()).docs.rewards.ledger.find(row => row.ruleId === penalty.id && row.revokedAt === null)!
  const entry = '[data-ledger-id="' + applied.id + '"]'
  const visibleCount = await evaluate<number>('document.querySelectorAll("[data-ledger-id]").length')
  await button('撤销', entry)
  await until('!' + query(entry))
  assert.equal(await evaluate(query('[data-points-ledger]') + '.textContent.includes("已撤销")'), false)
  assert.equal(await evaluate(query('[data-ledger-count]') + '.textContent'), (visibleCount - 1) + ' 条')
  await has('[popover][role="status"]', '已撤销')
  assert.equal(await evaluate('!!document.querySelector("dialog[open], [role=alertdialog]")'), false)
  assert((await snapshot()).docs.rewards.ledger.find(row => row.id === applied.id)?.revokedAt)

  const balance = Number(await evaluate(query('[data-point-balance]') + '.textContent'))
  const review = await todoRpc<RewardRule>('saveRule', { name: '认真复盘', points: 10, triggerKind: 'manual_action' })
  await todoRpc('saveRule', { name: '已停用', points: 3, triggerKind: 'manual_action', enabled: false })
  await todoRpc('saveRule', { name: '手机使用', points: 3, triggerKind: 'phone_usage' })
  const removed = await todoRpc<RewardRule>('saveRule', { name: '已删除', points: 3, triggerKind: 'manual_action' })
  await todoRpc('deleteRule', { id: removed.id })
  await show('tasks')
  await click('[data-task-range="today"]')
  const quickPoints = '[data-quick-points]'
  const quickRule = (id: string) => '[data-quick-rule="' + id + '"]'
  const quickBalance = (amount: number) => until(query('[data-quick-balance]') + '?.textContent === ' + JSON.stringify('当前余额 ' + amount + ' 分'))
  await wait(quickRule(review.id))
  assert.equal(await evaluate(query(quickPoints) + '.previousElementSibling?.hasAttribute("data-standalone-focus")'), true)
  assert.equal(await evaluate(query(quickPoints + ' [data-quick-custom]') + '.textContent.trim()'), '自定义')
  const quickRules = await evaluate<string[]>('[...document.querySelectorAll("[data-quick-rule]")].map(button => button.dataset.quickRule)')
  const posture = (await snapshot()).docs.rewards.rules.find(row => row.name === '二郎腿')!
  assert.deepEqual(quickRules.toSorted(), [initialPoints.id, review.id, penalty.id, posture.id,
    'rule_manual_study', 'rule_manual_start', 'rule_manual_exercise', 'rule_manual_putdown'].toSorted())
  assert(quickRules.indexOf(review.id) < quickRules.indexOf(penalty.id))
  await quickBalance(balance)
  await click(quickPoints + ' [data-quick-custom]')
  const amountField = 'dialog[open] input[name="points"]'
  await button('+10', 'dialog[open]')
  assert.equal(await evaluate(query(amountField) + '.value'), '+10')
  await fill(amountField, '+13')
  await fill('dialog[open] input[name="title"]', '整理书桌')
  await shotBoth('quick-points-editor')
  await button('记分', 'dialog[open]')
  await until('!' + query('dialog[open]'))
  await quickBalance(balance + 13)
  await has('[popover][role="status"]', '已记分 · 整理书桌 +13')
  await click(quickPoints + ' [data-quick-custom]')
  await button('-5', 'dialog[open]')
  await button('记分', 'dialog[open]')
  await quickBalance(balance + 8)
  await has('[popover][role="status"]', '已扣分 · 自定义扣分 -5')
  await evaluate(query(quickRule(review.id)) + '.click();' + query(quickRule(review.id)) + '.click()')
  await quickBalance(balance + 18)
  await has('[popover][role="status"]', '已记分 · 认真复盘 +10')
  await click(quickRule(penalty.id))
  await quickBalance(balance + 13)
  await has('[popover][role="status"]', '已扣分 · 咬手指 -5')
  assert.equal((await snapshot()).docs.rewards.ledger.filter(row => row.ruleId === review.id).length, 1)
  await click(quickPoints + ' a')
  await wait('[data-points-view]')
  assert.equal(Number(await evaluate(query('[data-point-balance]') + '.textContent')), balance + 13)
  await has('[data-points-ledger]', '整理书桌')

  await todoRpc('saveRule', { name: '长标题' + 'unbroken'.repeat(20), points: -15, triggerKind: 'manual_action' })
  window.setMinimumSize(400, window.getMinimumSize()[1]!)
  for (const width of [400, 615, 839, 840, 1090, 1320]) {
    window.setContentSize(width, 700)
    await painted()
    assert.equal(await evaluate('window.innerWidth'), width)
    for (const domain of domains) await show(domain)
    await show('tasks')
    for (const range of ['today', 'future']) {
      await click('[data-task-range="' + range + '"]')
      await wait('[data-tasks-view="' + range + '"]')
      assert.equal(await evaluate('!!' + query(quickPoints)), range === 'today')
      await assertNoOverflow()
    }
  }
  await show('tasks')
  await click('[data-task-range="today"]')
  await wait(quickPoints)
  await openQuick()
  for (const width of [1440, 1280, 440]) {
    window.setContentSize(width, 700)
    await painted()
    assert.equal(await evaluate('window.innerWidth'), width)
    await assertNoOverflow()
    assert.equal(await evaluate(query(quickDate) + '.getBoundingClientRect().top >= ' + query(quick) + '.getBoundingClientRect().bottom'), width < 640)
    for (const [trigger, popover] of [[quickDate, datePopover], [quickTime, timePopover]] as const) {
      await click(trigger)
      await wait(popover)
      await painted()
      const panel = await evaluate<{ left: number; right: number }>(query(popover) + '.getBoundingClientRect().toJSON()')
      assert(panel.left >= 0 && panel.right <= width, JSON.stringify({ width, panel }))
      await assertNoOverflow()
      await click(trigger)
      await until('!' + query(popover))
    }
    await shot('quick-add-' + width)
  }
  await click('[aria-label="收起添加栏"]')
  await bounds(1320, 700)
  await click(search)
  await wait('[data-command-palette]')
  assert.equal(await evaluate(`${query('[data-command-palette]')}.textContent.includes('雷达')`), false)
  await click('[aria-label="关闭命令搜索"]')
  await until('!' + query('[data-command-palette]'))
  await evaluate(query(search) + '.focus()')
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: ['control'] })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'K', modifiers: ['control'] })
  await wait('[data-command-palette]')
  await click('[aria-label="关闭命令搜索"]')
  assert.deepEqual(errors, [])
  console.log('Electron ' + process.versions.electron + ' | ' + domains.length + ' Todo views, meal updates and edit conflicts, Today quick scoring at 9 widths with 0px horizontal overflow, quick-add reminders, standalone focus, daily rituals, instant revoke, and isolated Vault passed')
  app.quit()
}

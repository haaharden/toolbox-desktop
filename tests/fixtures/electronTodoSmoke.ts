import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { app } from 'electron'
import { launch } from '../../apps/host/src/main/host'
import type { Snapshot } from '../../plugins/todo/src/model'

const domains = ['tasks', 'plans', 'meals', 'reflections', 'thinking', 'articles', 'points'] as const

export async function todoSmoke() {
  process.env.TOOLBOX_DISABLE_OS_NOTIFICATIONS = '1'
  const data = join(import.meta.dirname, 'todo-userdata')
  const pluginData = join(data, 'plugins', 'todo', 'data')
  mkdirSync(pluginData, { recursive: true })
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ accelerator: 'Ctrl+Alt+Shift+F9', theme: 'dark' }))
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

  window.setSize(1280, 760)
  await wait('[data-desk-todo]')
  await painted()

  // 1. All 6 domain tabs render cleanly with zero horizontal overflow.
  for (const domain of domains) {
    await click('[data-domain="' + domain + '"]')
    await wait('[data-todo-workspace="' + domain + '"]')
    await painted()
    await assertNoOverflow()
  }
  await click('[data-domain="tasks"]')
  await wait('[data-todo-workspace="tasks"]')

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

  // 3. Command palette opens via trigger and closes via Escape/button.
  await click('[data-palette-trigger]')
  await wait('[data-command-palette]')
  await click('[aria-label="关闭命令搜索"]')
  await until('!' + query('[data-command-palette]'))

  assert.deepEqual(errors, [])
  console.log('Electron ' + process.versions.electron + ' | Todo core smoke (' + domains.length + ' tabs, create/toggle/persist, command palette) passed')
  app.quit()
}

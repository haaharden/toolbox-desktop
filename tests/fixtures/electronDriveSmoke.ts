import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app } from 'electron'
import { hash } from '../../apps/host/src/main/drive'
import { launch } from '../../apps/host/src/main/host'
import { privateDrive } from './privateDrive'
async function run() {
  const root = process.env.CLOUD_EVIDENCE!
  assert(root)
  const profile = join(root, 'isolated')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'plugins-state.json'), JSON.stringify({ reader: false }))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ theme: 'light', accelerator: 'Ctrl+Alt+Shift+F8' }))
  app.setPath('userData', profile)
  let offline = false, identity = 'syntheticA', denied = true
  const files: { name: string; id: string; bytes: Buffer }[] = []
  const server=privateDrive(files)
  globalThis.fetch = async (input,options) => {
    const { pathname } = new URL(String(input))
    if (offline) throw Error('offline')
    if (pathname.endsWith('/about')) return Response.json({ user: { permissionId: identity } })
    if (denied) return Response.json({}, {status:403})
    return server.send(new URL(String(input)),options?.method??'GET',Buffer.from((options?.body as Uint8Array)??[]),new Headers(options?.headers).get('If-Match'))
  }
  const host = await launch(undefined, resolve('apps/host/dist'))
  assert(host)
  const win = host.win.window, wc = win.webContents
  const js = (s: string) => wc.executeJavaScript(s)
  const wait = async (s: string) => {
    for (let n = 0; n < 120; n++) { if (await js(s)) return; await delay(60) }
    throw Error('Timed out: ' + s)
  }
  const click = async (text: string) => {
    const selector = `[...document.querySelectorAll('button,summary')].find(b => !b.disabled && (b.innerText.trim() === '${text}' || b.getAttribute('aria-label') === '${text}'))`
    await wait(`!!(${selector})`)
    await js(`${selector}.click()`)
  }
  const shot = async (name: string) => {
    await delay(320)
    assert(await js('document.documentElement.scrollWidth <= innerWidth'))
    await writeFile(join(root, 'desktop-' + name + '.png'), (await wc.capturePage()).toPNG())
  }
  win.setSize(690, 820)
  await click('全局设置')
  await wait('document.body.innerText.includes("连接 Google Drive")')
  await shot('initial')
  await click('连接 Google Drive')
  await click('取消登录')
  await wait('document.body.innerText.includes("未完成登录")')
  const snapshot = () => js('window.toolboxHost.snapshot()')
  const revision = (await snapshot()).plugins.find((p: { id: string }) => p.id === 'todo').revision
  const todo = (method: string, args: unknown = null) => js(`window.toolboxHost.invoke('todo','${revision}','${method}',${JSON.stringify(args)})`)
  const disk = async () => JSON.parse(await readFile(join(profile, 'drive/settings.json'), 'utf8'))
  await todo('saveTodo', { text:'隔离任务', rewardPoints:1 })
  await click('连接 Google Drive')
  await wait('document.body.innerText.includes("同意并同步")')
  assert((await js('document.body.innerText')).includes(hash(identity).slice(0, 10)))
  assert.equal(files.length, 0)
  await shot('review')
  const toggle = (title: string) => js(`document.querySelector('input[aria-label="${title}"]').click()`)
  await js(`[...document.querySelectorAll('button[aria-expanded]')].find(x=>x.innerText.includes('管理范围')).click()`)
  await toggle('待办与积分')
  await click('同意并同步')
  await wait('document.body.innerText.includes("首次合并未完成")')
  assert.deepEqual((await disk()).enabled, ['todo'])
  assert.equal(files.length, 0)
  await shot('failed')
  await toggle('待办与积分')
  await wait('document.body.innerText.includes("尚未开启同步")')
  assert.deepEqual((await disk()).enabled, [])
  await shot('cancelled')
  await click('选择同步内容')
  await toggle('待办与积分')
  await toggle('习惯与反思')
  await click('同意并同步')
  await wait('document.body.innerText.includes("首次合并未完成") && !document.body.innerText.includes("正在同步")')
  denied = false
  await click('重试')
  await wait('document.body.innerText.includes("上次成功") && !document.body.innerText.includes("正在同步")')
  assert((await todo('state')).docs.todos.todos.some((r: {text:string})=>r.text==='隔离任务'))
  assert.deepEqual((await disk()).enabled.sort(), ['habits', 'todo'])
  await click('重新登录或换号')
  await wait('document.body.innerText.includes("上次成功") && !document.body.innerText.includes("正在同步")')
  assert.deepEqual((await disk()).enabled.sort(), ['habits', 'todo'])
  assert.equal(files.length, 2)
  assert(!files.some(f => f.name.startsWith('ToolboxReader')))
  await click('历史与恢复')
  await click('预览恢复')
  await shot('history')
  await click('取消')
  await js('window.toolboxHost.setEnabled("reader", true)')
  await wait(`!!document.querySelector('input[aria-label="阅读"]')`)
  await toggle('阅读')
  await shot('reader-enabled')
  await click('暂不开启')
  await js('window.toolboxHost.updateSettings({theme:"dark"})')
  win.setSize(505, 745)
  wc.setZoomFactor(1.15)
  offline = true
  await js('window.toolboxHost.cloud("sync")')
  await wait('document.body.innerText.includes("连接失败")')
  await shot('error')
  offline = false
  identity = 'syntheticB'
  await js('window.toolboxHost.cloud("sync")')
  await wait('document.body.innerText.includes("授权已失效")')
  assert.equal(files.length, 2)
  await click('重新登录或换号')
  await wait('document.body.innerText.includes("当前账号已改变")')
  assert.equal(await js('document.querySelectorAll("input:checked").length'), 0)
  assert((await js('window.toolboxHost.snapshot()')).cloud.rows.every((r: { enabled: boolean; history: unknown[] }) => !r.enabled && !r.history.length))
  await js('window.toolboxHost.cloud("sync")')
  assert.equal(files.length, 2)
  assert((await js('document.body.innerText')).includes(hash(identity).slice(0, 10)))
  assert(!(await js('document.body.innerText')).includes(identity))
  await shot('switch')
  await js('window.toolboxHost.cloud("disconnect")')
  assert(!(await js('window.toolboxHost.snapshot()')).cloud.connected)
  console.log('Drive UI, 403 and cancellation, persisted selection, retry, same-account login, reader disabled and enabled, history, offline, switch and disconnect passed')
  app.quit()
}
void run().catch(error => { console.error(error); app.exit(1) })

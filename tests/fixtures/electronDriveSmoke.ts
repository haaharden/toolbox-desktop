import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app } from 'electron'
import { launch } from '../../apps/host/src/main/host'

async function run() {
  const root = process.env.CLOUD_EVIDENCE!
  assert(root)
  const profile = join(root, 'isolated')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'plugins-state.json'), JSON.stringify({ reader: false }))
  writeFileSync(join(profile, 'settings.json'), JSON.stringify({ theme: 'light', accelerator: 'Ctrl+Alt+Shift+F8' }))
  app.setPath('userData', profile)
  let offline = false, identity = 'syntheticA'
  const files: { name: string; id: string; bytes: Buffer }[] = []
  globalThis.fetch = async (input, options) => {
    const { pathname } = new URL(String(input))
    if (offline) throw Error('offline')
    if (pathname.endsWith('/about')) return Response.json({ user: { permissionId: identity } })
    if (pathname.endsWith('/startPageToken')) return Response.json({ startPageToken: 'a' })
    if (pathname.endsWith('/changes')) return Response.json({ changes: [], newStartPageToken: 'b' })
    if (pathname === '/drive/v3/files') return Response.json({ files: [] })
    if (pathname === '/upload/drive/v3/files') {
      const body = Buffer.from(options!.body as Uint8Array)
      const { name } = JSON.parse(body.subarray(body.indexOf('\r\n\r\n') + 4, body.indexOf('\r\n--')).toString())
      const bytes = body.subarray(body.indexOf('application/octet-stream\r\n\r\n') + 28, body.lastIndexOf('\r\n--'))
      const id = String(files.length + 1)
      files.push({ name, bytes, id })
      return Response.json({ id })
    }
    if (pathname.startsWith('/drive/v3/files/')) return new Response(new Uint8Array(files[Number(pathname.split('/').at(-1)) - 1]!.bytes))
    throw Error('Unexpected request')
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
  await click('连接 Google Drive')
  await wait('document.body.innerText.includes("同意并同步")')
  assert.equal(files.length, 0)
  await shot('review')
  await click('同意并同步')
  await wait('document.body.innerText.includes("上次成功") && !document.body.innerText.includes("正在同步")')
  assert.equal(files.length, 2)
  assert(!files.some(f => f.name.startsWith('ToolboxReader')))
  await click('历史与恢复')
  await click('预览恢复')
  await shot('history')
  await click('取消')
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
  await shot('switch')
  await js('window.toolboxHost.cloud("disconnect")')
  assert(!(await js('window.toolboxHost.snapshot()')).cloud.connected)
  console.log('Drive UI, cancel, explicit consent, reader disabled, history, offline, wrong-account guard, disconnect passed')
  app.quit()
}
void run().catch(error => { console.error(error); app.exit(1) })

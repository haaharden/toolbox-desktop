import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { app, screen } from 'electron'
import { SecretStore } from '../../apps/host/src/main/storage'
import { desktopCipher, launch } from '../../apps/host/src/main/host'
import { todoSmoke } from './electronTodoSmoke'

declare const SMOKE_KEY: string

async function run() {
  const data = join(import.meta.dirname, 'userdata')
  mkdirSync(data)
  const windowFile = join(data, 'window.json')
  writeFileSync(windowFile, JSON.stringify({ x: 100_000, y: 100_000, width: 560, height: 600, maximized: false }))
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ theme: 'dark' }))
  copyFileSync(resolve('apps/host/dist/icon.png'), join(import.meta.dirname, 'icon.png'))
  app.setPath('userData', data)
  const host = await launch(SMOKE_KEY)
  assert(host)
  const { manager, win: { window } } = host
  const contents = window.webContents
  const rendererErrors: string[] = []
  contents.on('console-message', ({ level, message }) => { if (level === 'error') rendererErrors.push(message) })
  assert.equal(window.isVisible(), true)
  assert.equal(window.isAlwaysOnTop(), false)
  assert.equal(window.getBackgroundColor().toLowerCase(), '#1b1b19')
  const bounds = window.getNormalBounds()
  const { workArea } = screen.getDisplayMatching(bounds)
  const centeredX = workArea.x + Math.max(0, Math.round((workArea.width - bounds.width) / 2))
  const centeredY = workArea.y + Math.max(0, Math.round((workArea.height - bounds.height) / 2))
  assert(Math.abs(bounds.x - centeredX) <= 1 && Math.abs(bounds.y - centeredY) <= 1, 'restore bounds should be centered within one DIP of rounding')
  const savedBounds = () => JSON.parse(readFileSync(windowFile, 'utf8'))
  if (process.platform === 'win32') {
    const handle = window.getNativeWindowHandle()
    const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE()
    const script = `Add-Type -Name ToolboxSmoke -Namespace Native -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern int GetWindowLong(System.IntPtr hwnd, int index);'; [Native.ToolboxSmoke]::GetWindowLong([IntPtr] ${hwnd}, -20)`
    const extendedStyle = Number(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true }).trim())
    assert(Number.isInteger(extendedStyle))
    assert.equal(extendedStyle & 0x80, 0, 'the taskbar window must not have WS_EX_TOOLWINDOW')
    assert.equal(await desktopCipher.isEncryptionAvailable(), true)
    const secrets = new SecretStore(join(data, 'secrets'), desktopCipher).forPlugin('sample')
    await secrets.set('fixture', 'smoke-only')
    assert.equal(await secrets.get('fixture'), 'smoke-only')
    await secrets.delete('fixture')
    assert.equal(await secrets.get('fixture'), undefined)
    console.log('Windows safeStorage | DPAPI credential round trip passed')
  }
  const runJS = <T>(script: string) => contents.executeJavaScript(script) as Promise<T>
  async function until<T>(script: string) {
    for (let index = 0; index < 60; index++) {
      const value = await runJS<T>(script)
      if (value) return value
      await setTimeout(80)
    }
    throw new Error('Renderer condition timed out: ' + script + '\n' + await runJS('document.body.innerText') + '\n' + rendererErrors.join('\n'))
  }
  const button = (label: string) => 'document.querySelector(' + JSON.stringify('button[aria-label="' + label + '"]') + ')'
  const click = (label: string) => runJS(button(label) + '.click()')
  const state = () => runJS('window.toolboxHost.snapshot().then(s => s.windowState)')
  const next = (event: string) => once(window, event, { signal: AbortSignal.timeout(5000) })
  await until('document.body.innerText.includes("打开你的工具箱")')
  const topbarGeometry = await runJS<{ height: number; mainLeft: number; hasNav: boolean; hasPluginsBtn: boolean; hasSettingsBtn: boolean }>(`(() => {
    const bar = document.querySelector('header[data-toolbox-topbar]');
    const nav = bar?.querySelector('nav[aria-label="Toolbox 导航"]');
    const main = document.querySelector('main');
    return {
      height: bar?.getBoundingClientRect().height ?? 0,
      mainLeft: main?.getBoundingClientRect().left ?? -1,
      hasNav: Boolean(nav),
      hasPluginsBtn: Boolean(nav?.querySelector('button[aria-label="插件管理"]')),
      hasSettingsBtn: Boolean(nav?.querySelector('button[aria-label="全局设置"]')),
    };
  })()`)
  assert(topbarGeometry.height > 0 && topbarGeometry.height <= 36 && topbarGeometry.mainLeft === 0
    && topbarGeometry.hasNav && topbarGeometry.hasPluginsBtn && topbarGeometry.hasSettingsBtn, JSON.stringify(topbarGeometry))
  assert.equal(await runJS('typeof window.require === "undefined" && typeof window.toolboxHost.ipcRenderer === "undefined"'), true)
  assert.equal(window.isMinimized(), false)
  await Promise.all([next('minimize'), click('最小化')])
  assert.equal(window.isMinimized(), true)
  const restored = next('restore')
  app.emit('second-instance', {}, [], process.cwd(), {})
  await restored
  assert.equal(window.isVisible(), true)
  assert.equal(window.isMinimized(), false)
  window.emit('blur')
  assert.equal(window.isVisible(), true)

  await Promise.all([next('maximize'), click('最大化')])
  await until(button('还原') + ' !== null')
  assert.deepEqual(await state(), { maximized: true, fullscreen: false })
  await setTimeout(300)
  assert.deepEqual(savedBounds(), { ...bounds, maximized: true })
  await Promise.all([next('unmaximize'), click('还原')])
  await until(button('最大化') + ' !== null')
  assert.deepEqual(window.getNormalBounds(), bounds)
  assert.deepEqual(await state(), { maximized: false, fullscreen: false })

  const activate = manager.activate.bind(manager)
  const readRendererFile = manager.readRendererFile.bind(manager)
  let uiReads = 0
  let styleReads = 0
  let finishSurfaceRequests!: () => void
  const surfaceRequests = new Promise<void>(resolve => { finishSurfaceRequests = resolve })
  manager.readRendererFile = async (id, name, revision) => {
    if (name === 'ui.mjs') uiReads++
    if (name === 'assets/toolbox-utilities.css') styleReads++
    if (uiReads && styleReads) finishSurfaceRequests()
    return readRendererFile(id, name, revision)
  }
  let allowActivation!: () => void
  const activationGate = new Promise<void>(resolve => { allowActivation = resolve })
  manager.activate = async (...args) => { await activationGate; return activate(...args) }
  await manager.installFiles(join(import.meta.dirname, 'signed', 'sample.tbdx'))
  const loading = 'document.querySelector("main [role=status]")'
  await until(loading + '?.textContent === "正在打开插件…"')
  const loadingInView = await runJS(`(() => {
    const viewport = document.querySelector('main').getBoundingClientRect()
    const status = ${loading}.getBoundingClientRect()
    return status.height > 0 && status.top >= viewport.top && status.bottom <= viewport.bottom
  })()`)
  assert.equal(loadingInView, true, 'plugin loading status must be inside the scroll viewport')
  await Promise.race([
    surfaceRequests,
    setTimeout(5000, undefined, { ref: false }).then(() => { throw new Error('Surface requests waited for activation') }),
  ])
  assert.equal(uiReads, 1, 'the plugin UI should load while activation is pending')
  assert.equal(styleReads, 1, 'plugin styles should load while activation is pending')
  allowActivation()
  manager.activate = activate
  const sample = 'document.querySelector("main [class~=min-h-full]")?.shadowRoot?.querySelector("[data-sample]")'
  await until(sample + '?.textContent.includes("Count 0")')
  assert.equal(await runJS('getComputedStyle(' + sample + ').paddingTop'), '13px')
  assert.equal(await runJS('getComputedStyle(' + sample + ').translate.split(" ")[0]'), '17px')
  const translationRegistrations = `document.adoptedStyleSheets.flatMap(sheet => Array.from(sheet.cssRules))
    .filter(rule => rule instanceof CSSPropertyRule && rule.name === '--tw-translate-y').length`
  assert.equal(await runJS(translationRegistrations), 1)
  assert.equal(await runJS('getComputedStyle(document.querySelector("main")).overflowY'), 'auto')
  await until(button('Sample Plugin 3') + ' !== null')

  await Promise.all([next('enter-full-screen'), click('全屏 (F11)')])
  await until(button('退出全屏 (F11)') + ' !== null')
  assert.equal(window.isFullScreen(), true)
  assert.deepEqual(await state(), { maximized: false, fullscreen: true })
  await setTimeout(300)
  assert.deepEqual(savedBounds(), { ...bounds, maximized: false })
  await runJS(sample + '.querySelector("button").focus()')
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' })
  assert.equal(window.isDestroyed(), false)
  const leftFullscreen = next('leave-full-screen')
  contents.sendInputEvent({ type: 'keyDown', keyCode: 'F11' })
  contents.sendInputEvent({ type: 'keyUp', keyCode: 'F11' })
  await leftFullscreen
  await until(button('全屏 (F11)') + ' !== null')
  assert.equal(window.isFullScreen(), false)
  assert.deepEqual(window.getNormalBounds(), bounds)
  assert.deepEqual(await state(), { maximized: false, fullscreen: false })

  await Promise.all([next('maximize'), click('最大化')])
  await Promise.all([next('enter-full-screen'), click('全屏 (F11)')])
  await until(button('退出全屏 (F11)') + ' !== null')
  await setTimeout(300)
  assert.deepEqual(savedBounds(), { ...bounds, maximized: true })
  await Promise.all([next('leave-full-screen'), click('退出全屏 (F11)')])
  await until(button('还原') + ' !== null && !' + button('还原') + '.disabled')
  assert.deepEqual(await state(), { maximized: true, fullscreen: false })
  await Promise.all([next('unmaximize'), click('还原')])
  assert.deepEqual(window.getNormalBounds(), bounds)

  await runJS(sample + '?.querySelector("button").click()')
  await until(sample + '?.textContent.includes(' + JSON.stringify('Count 1{"activations":1,"api":1}replyAPI 1') + ')')
  await until(button('Sample Plugin 4') + ' !== null')
  await runJS('window.toolboxHost.updateSettings({ theme: "light" })')
  await until(sample + '?.dataset.theme === "light"')
  assert.equal(await runJS('getComputedStyle(document.documentElement).colorScheme'), 'light')
  assert.equal(window.getBackgroundColor().toLowerCase(), '#faf9f6')
  await runJS(`(() => {
    const spacer = document.createElement('div');
    spacer.style.height = '1200px';
    ${sample}.append(spacer);
    document.querySelector('main').scrollTop = 180;
  })()`)
  await setTimeout(100)
  await click('全局设置')
  await until('document.querySelector("#settings-heading") !== null')
  assert.equal(await runJS('document.body.innerText.includes("更新源")'), true)
  assert.equal(await runJS(sample + '.getClientRects().length'), 0)
  await click('插件管理')
  await until('document.body.innerText.includes("1 个已安装插件")')
  assert.equal(await runJS('Boolean(document.querySelector("[data-host-version-bar]")) && document.body.innerText.includes("检查更新")'), true)
  await click('卸载 Sample Plugin')
  await until('document.querySelector("dialog")?.matches(":modal")')
  window.emit('blur')
  assert.equal(window.isVisible(), true)
  await runJS('Array.from(document.querySelectorAll("dialog button")).find(button => button.textContent === "取消").click()')
  await until('document.querySelector("dialog")?.open === false')
  await click('Sample Plugin 4')
  await until(sample + '?.getClientRects().length')
  assert.equal(await runJS(sample + '.textContent.includes("Count 1")'), true)
  assert.equal(await runJS('document.querySelector("main").scrollTop'), 180)
  assert.equal(styleReads, 1)
  assert.equal(uiReads, 1)
  assert.equal(await runJS(translationRegistrations), 1)

  await manager.setEnabled('sample', false)
  await until('!(' + sample + ')')
  await manager.setEnabled('sample', true)
  await until(sample + '?.textContent.includes("Count 0")')
  assert.equal(styleReads, 2)
  assert.equal(uiReads, 2)
  assert.deepEqual(rendererErrors, [])
  for (const path of ['main.mjs', 'plugin.json', '../state.json', '%2e%2e%2fstate.json']) {
    const url = JSON.stringify('toolbox-plugin://sample/' + path)
    assert.equal(await runJS('fetch(' + url + ').then(response => response.ok, () => false)'), false)
  }
  console.log('Electron ' + process.versions.electron + ' | taskbar window, minimize and restore, maximize, F11 fullscreen, bounds, theme, modal, plugin keep-alive, signed UI/RPC and protocol isolation passed')
  const stop = manager.stop.bind(manager)
  let stopped = false
  manager.stop = async () => { await stop(); stopped = true }
  app.once('will-quit', () => {
    try {
      assert(window.isDestroyed())
      assert(stopped)
      assert.deepEqual(savedBounds(), { ...bounds, maximized: false })
      console.log('Desktop Close | window closed and plugin teardown completed before quit')
    } catch (error) { console.error(error); app.exit(1) }
  })
  await Promise.all([next('closed'), click('关闭并退出')])
}

const smoke = process.argv.includes('--todo-smoke') ? () => todoSmoke(SMOKE_KEY) : run
void smoke().catch(error => { console.error(error); app.exit(1) })

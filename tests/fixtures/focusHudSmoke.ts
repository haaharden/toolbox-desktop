import { silent } from '../../apps/host/src/main/runMode'
import { assertSilent } from './silentWindows'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { app, BrowserWindow, screen } from 'electron'
import { hudPresets } from '../../apps/host/src/bridge'
import type { HudSize } from '../../apps/host/src/bridge'
import { launch } from '../../apps/host/src/main/host'
import { dayKey } from '../../plugins/todo/src/dates'
import type { Snapshot } from '../../plugins/todo/src/model'

async function until(check: () => unknown | Promise<unknown>, label: string) {
  const start = Date.now()
  while (Date.now() - start < 5000) {
    if (await check()) return
    await delay(30)
  }
  assert.fail('Focus HUD timed out: ' + label)
}

async function checkNativeFrame(hud: BrowserWindow) {
  if (process.platform !== 'win32') return
  const bytes = hud.getNativeWindowHandle()
  const hwnd = bytes.length === 8 ? bytes.readBigUInt64LE() : bytes.readUInt32LE()
  const script = `Add-Type -Name HudFrame -Namespace Toolbox -MemberDefinition @'
[System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
public struct Rect { public int Left, Top, Right, Bottom; }
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr wp, IntPtr lp);
public static long[] HitTest(IntPtr hwnd) {
  SetThreadDpiAwarenessContext((IntPtr)(-4));
  Rect r; GetWindowRect(hwnd, out r);
  int y = (r.Top + r.Bottom) / 2;
  int[] points = { r.Left + 1, (r.Left + r.Right) / 2, r.Right - 2 };
  return Array.ConvertAll(points, x => SendMessage(hwnd, 0x84, IntPtr.Zero, (IntPtr)((y << 16) | (x & 65535))).ToInt64());
}
'@
[Toolbox.HudFrame]::HitTest([IntPtr] ${hwnd})`
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 8000 })
  assert.deepEqual(stdout.trim().split(/\s+/).map(Number), [10, 2, 11], 'Windows should resize from the edges and drag from the timer')
}

export async function focusHudSmoke() {
  const data = join(import.meta.dirname, 'hud-userdata')
  const pluginData = join(data, 'plugins', 'todo', 'data')
  mkdirSync(pluginData, { recursive: true })
  app.setPath('userData', data)
  app.setPath('sessionData', data)
  const startedAt = Date.now() - 4345_000
  writeFileSync(join(data, 'settings.json'), JSON.stringify({ theme: 'dark', accelerator: 'Ctrl+Alt+Shift+F9' }))
  writeFileSync(join(pluginData, 'settings.json'), JSON.stringify({
    focusTracker: { runningStartedAt: startedAt, dayKey: dayKey(startedAt), monthKey: dayKey(startedAt).slice(0, 7) } }))
  const host = await launch()
  assert(host)
  const main = host.win.window
  const mainJS = (script: string) => main.webContents.executeJavaScript(script)
  const snapshot = () => host.manager.invoke('todo', host.manager.list()[0]!.revision, 'state', {}) as Promise<Snapshot>
  // HUD teardown can finish before React has applied the new snapshot and cleared pending.
  const clickFocus = async (label: '开始专注' | '停止专注') => {
    await until(() => mainJS(`(() => {
      const button = document.querySelector('[data-focus-toggle]:enabled')
      if (!button || (${JSON.stringify(label)} === '开始专注' ? !button.textContent.includes('开始专注') : !button.textContent.includes('专注中'))) return false
      button.click()
      return true
    })()`), 'enabled ' + label)
    const selector = label === '开始专注' ? '[data-focus-minutes=up]' : '[data-focus-end]'
    await until(() => mainJS(`(() => {
      const control = document.querySelector('${selector}:enabled')
      if (!control) return false
      control.click()
      return true
    })()`), 'choose ' + label)
  }
  const getHud = () => BrowserWindow.getAllWindows().find(w => w !== main && (silent ? !w.webContents.isLoading() : w.isVisible()))
  async function renderedHud() {
    await until(async () => {
      const candidate = getHud()
      return candidate && await candidate.webContents.executeJavaScript('!!document.querySelector("[role=timer]")')
    }, 'rendered HUD')
    if (silent) assertSilent(getHud()!)
    return getHud()!
  }
  let hud = await renderedHud()
  const js = (script: string) => hud.webContents.executeJavaScript(script)
  const tap = async (selector: string) => {
    // Use the button location to exercise DOM hit testing and the real preload.
    if (!silent) hud.focus()
    const rect = await js('document.querySelector(' + JSON.stringify(selector) + ').getBoundingClientRect().toJSON()')
    const point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
    hud.webContents.sendInputEvent({ type: 'mouseMove', ...point })
    hud.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...point })
    hud.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...point })
  }
  // Feed stable coordinates to the real polling loop. Moving the window under
  // a live pointer races user input and rounds its size again on scaled displays.
  const getCursor = screen.getCursorScreenPoint
  main.once('closed', () => { screen.getCursorScreenPoint = getCursor })
  const hover = async (inside: boolean) => {
    const { x, y, width, height } = hud.getBounds()
    screen.getCursorScreenPoint = () => ({ x: x + (inside ? Math.round(width / 2) : -5), y: y + Math.round(height / 2) })
    await until(() => js(`document.querySelector('.focus-hud').dataset.hovered === '${inside}' && getComputedStyle(document.querySelector('.hud-tools')).opacity === '${inside ? 1 : 0}'`), 'hover ' + inside)
    await js(`Promise.all(document.querySelector('.hud-clock').getAnimations().map(a => a.finished))`)
  }
  const sizeIs = (width: number, height: number) => js(`Math.abs(innerWidth - ${width}) <= 1 && Math.abs(innerHeight - ${height}) <= 1`)
  async function checkLayout(controls: boolean) {
    const report = await js(`(() => {
      const clock = document.querySelector('.hud-clock span').getBoundingClientRect();
      const regions = [...document.querySelectorAll('.hud-dot,.hud-clock span${controls ? ',.hud-tools button' : ''}')].map(el => el.getBoundingClientRect());
      const fits = regions.every(r => r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight);
      const buttons = [...document.querySelectorAll('.hud-tools button')];
      return { fits, separate: ${controls} ? buttons.every(el => clock.bottom <= el.getBoundingClientRect().top + 1) : true,
        hit: ${controls} ? buttons.every(el => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === el && getComputedStyle(el).webkitAppRegion === 'no-drag' }) : true,
        drag: getComputedStyle(document.querySelector('.hud-face')).webkitAppRegion, size: [innerWidth,innerHeight],
        overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight };
    })()`)
    assert(report.fits && report.separate && report.hit && report.drag === 'drag' && !report.overflow, JSON.stringify(report))
  }
  const shotDir = process.env.TOOLBOX_HUD_SCREENSHOT_DIR
  async function shot(name: string) {
    if (!shotDir) return
    await mkdir(resolve(shotDir), { recursive: true })
    const image = await hud.webContents.capturePage()
    assert(!image.isEmpty())
    await writeFile(join(resolve(shotDir), name + '.png'), image.toPNG())
  }
  assert(hud.isAlwaysOnTop() === !silent && hud.isResizable())
  assert(!hud.isFocused(), 'automatically showing the HUD must preserve focus')
  assert.equal(await js('typeof window.toolboxHost + "/" + typeof window.require'), 'undefined/undefined')
  assert.match(await js('document.querySelector("[role=timer]").textContent'), /^1:12:\d\d$/)
  await assert.rejects(js('window.focusHud.setPresetSize("XL")'), /无效/)
  await hover(false)
  if (!silent) await checkNativeFrame(hud)
  for (const theme of ['dark', 'light']) {
    await mainJS(`window.toolboxHost.updateSettings({theme: '${theme}'})`)
    await until(() => js(`getComputedStyle(document.documentElement).colorScheme === '${theme}'`), theme)
    for (const key of ['S', 'M', 'L'] as HudSize[]) {
      await hover(true)
      await checkLayout(true)
      await tap('[data-preset="' + key + '"]')
      const { width, height } = hudPresets[key]
      await until(() => sizeIs(width, height), 'preset ' + key)
      await hover(false)
      await checkLayout(false)
      await shot(theme + '-' + key)
      await hover(true)
      await checkLayout(true)
      await shot(theme + '-' + key + '-controls')
    }
  }
  for (const [width, height] of [[148, 48], [148, 140], [380, 48], [380, 140], [239, 77]] as const) {
    hud.setSize(width, height)
    await until(() => sizeIs(width, height), 'free resize ' + [width, height])
    await hover(false)
    await checkLayout(false)
    await hover(true)
    await checkLayout(true)
  }
  if (!silent) main.minimize()
  const show = host.win.show
  let recalled = false
  host.win.show = () => { recalled = true; show() }
  await tap('[aria-label="回到主窗口"]')
  await until(() => recalled, 'return to main IPC')
  host.win.show = show
  if (silent) assertSilent(main)
  else await until(() => main.isVisible() && !main.isMinimized(), 'restore main')
  await hover(true)
  const previous = hud.getBounds()
  await tap('[aria-label="隐藏浮窗"]')
  await until(() => hud.isDestroyed(), 'hide')
  assert.equal((await snapshot()).settings.focusTracker.sessionStartedAt, startedAt)
  await until(async () => {
    const saved = JSON.parse(await readFile(join(data, 'focus-hud.json'), 'utf8').catch(() => '{}'))
    return ['x', 'y', 'width', 'height'].every(key => saved[key] === previous[key as keyof typeof previous])
  }, 'saved geometry')
  await until(() => mainJS(`!![...document.querySelectorAll('[data-todo-focus-compact] button')].find(b => b.textContent.includes('显示浮窗'))`), 'recall button')
  await mainJS(`[...document.querySelectorAll('[data-todo-focus-compact] button')].find(b => b.textContent.includes('显示浮窗')).click()`)
  hud = await renderedHud()
  const restored = hud.getBounds()
  const { workArea } = screen.getDisplayMatching(previous)
  assert.equal(restored.width, previous.width)
  assert.equal(restored.height, previous.height)
  assert(Math.abs(restored.x - Math.min(Math.max(previous.x, workArea.x), workArea.x + workArea.width - previous.width)) <= 1)
  assert(Math.abs(restored.y - Math.min(Math.max(previous.y, workArea.y), workArea.y + workArea.height - previous.height)) <= 1)
  await hover(true)
  await tap('[aria-label="停止专注"]')
  await until(() => hud.isDestroyed(), 'stop in HUD')
  assert.equal((await snapshot()).settings.focusTracker.runningStartedAt, null)
  await until(() => mainJS('!document.querySelector("[data-standalone-focus]")'), 'idle timer hidden on Today')
  await mainJS('document.querySelector("[data-domain=more]").click()')
  await until(() => mainJS('!!document.querySelector("[data-domain=focus]")'), 'focus tool in More')
  await mainJS('document.querySelector("[data-domain=focus]").click()')
  await clickFocus('开始专注')
  hud = await renderedHud()
  assert.match(await js('document.querySelector("[role=timer]").textContent'), /^00:\d\d$/)
  await clickFocus('停止专注')
  await until(() => hud.isDestroyed(), 'stop in main')
  await clickFocus('开始专注')
  hud = await renderedHud()
  const closed = once(main, 'closed', { signal: AbortSignal.timeout(5000) })
  main.close()
  await closed
  assert(hud.isDestroyed(), 'closing the main window must synchronously destroy the HUD')
  console.log('Focus HUD | ' + (silent ? 'offscreen' : 'native window') + ', live themes, six preset views, free sizing, hover controls, recall, session stop and main-window teardown passed')
}

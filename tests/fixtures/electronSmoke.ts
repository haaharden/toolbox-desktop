import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { app } from 'electron'
import { SecretStore } from '../../apps/host/src/main/storage'
import { desktopCipher, launch } from '../../apps/host/src/main/host'

declare const SMOKE_KEY: string

async function run() {
  const data = join(import.meta.dirname, 'userdata')
  mkdirSync(data)
  app.setPath('userData', data)
  const host = await launch(SMOKE_KEY)
  assert(host)
  const { win, manager } = host
  const contents = win.window.webContents
  const rendererErrors: string[] = []
  contents.on('console-message', ({ level, message }) => { if (level === 'error') rendererErrors.push(message) })
  assert.equal(win.window.isVisible(), false)
  if (process.platform === 'win32') {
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
    for (let index = 0; index < 80; index++) {
      const value = await runJS<T>(script)
      if (value) return value
      await setTimeout(100)
    }
    throw new Error('Renderer condition timed out: ' + script + '\n' + await runJS('document.body.innerText') + '\n' + rendererErrors.join('\n'))
  }
  await until('document.body.innerText.includes("打开你的工具箱")')
  assert.equal(await runJS('typeof window.require === "undefined" && typeof window.toolboxHost.ipcRenderer === "undefined"'), true)
  await manager.installFiles(join(import.meta.dirname, 'signed', 'sample.tbdx'))
  const sample = 'document.querySelector("main [class~=min-h-full]")?.shadowRoot?.querySelector("[data-sample]")'
  await until(sample + '?.textContent.includes("Count 0")')
  assert.equal(await runJS('getComputedStyle(' + sample + ').paddingTop'), '13px')
  assert.equal(await runJS('getComputedStyle(document.querySelector("main")).overflowY'), 'auto')
  const button = (label: string) => 'document.querySelector(' + JSON.stringify('button[aria-label="' + label + '"]') + ')'
  await until(button('Sample Plugin 3') + ' !== null')
  await runJS(sample + '?.querySelector("button").click()')
  await until(sample + '?.textContent.includes(' + JSON.stringify('Count 1{"activations":1,"api":1}replyAPI 1') + ')')
  await until(button('Sample Plugin 4') + ' !== null')
  await runJS('window.toolboxHost.updateSettings({ theme: "dark" })')
  await until(sample + '?.dataset.theme === "dark"')
  assert.equal(await runJS('getComputedStyle(document.documentElement).colorScheme'), 'dark')
  await runJS(button('插件管理') + '.click()')
  await until('document.body.innerText.includes("1 个已安装插件")')
  await runJS(button('卸载 Sample Plugin') + '.click()')
  await until('document.querySelector("dialog")?.open')
  await runJS('Array.from(document.querySelectorAll("dialog button")).find(button => button.textContent === "取消").click()')
  await until('document.querySelector("dialog")?.open === false')
  assert.deepEqual(rendererErrors, [])
  for (const path of ['main.mjs', 'plugin.json', '../state.json', '%2e%2e%2fstate.json']) {
    const url = JSON.stringify('toolbox-plugin://sample/' + path)
    assert.equal(await runJS('fetch(' + url + ').then(response => response.ok, () => false)'), false)
  }
  console.log('Electron ' + process.versions.electron + ' | signed UI, shared React hooks/UI, isolated Tailwind, badge, RPC/events, theme, bridge and dialog passed')
  app.quit()
}

void run().catch(error => { console.error(error); app.exit(1) })

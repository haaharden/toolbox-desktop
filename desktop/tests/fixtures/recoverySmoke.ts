import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { app, BrowserWindow } from 'electron'
import { launch } from '../../apps/host/src/main/host'
import { isolated, silent } from '../../apps/host/src/main/runMode'
import { assertSilent } from './silentWindows'

export async function recoverySmoke() {
  assert(isolated && silent && process.argv.includes('--toolbox-recovery'))
  const profile = join(import.meta.dirname, 'recovery-userdata')
  mkdirSync(profile)
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)
  const data = join(profile, 'plugins', 'todo', 'data')
  mkdirSync(data, { recursive: true })
  const file = join(data, 'todos.json')
  const original = JSON.stringify({ todos: [], extension: 'original' })
  const changed = JSON.stringify({ todos: [], extension: 'changed' })
  writeFileSync(file, original)
  mkdirSync(join(data, 'symptoms'))
  const symptomFile = join(data, 'symptoms', 'symptoms.json')
  const symptomBytes = JSON.stringify({ version: 1, records: [{
    id: '00000000-0000-4000-8000-000000000001', occurredAt: '2024-02-29T11:11',
    labels: ['标签'], severity: '', note: 'offline-only', createdAt: 1, updatedAt: 2, deletedAt: 2,
  }] })
  writeFileSync(symptomFile, symptomBytes)
  const pause = join(profile, 'sync-paused-after-recovery')
  assert.equal(await launch(), undefined)
  assert.equal(readFileSync(join(profile, 'local-recovery-mode'), 'utf8'), '1')
  const windows = BrowserWindow.getAllWindows()
  assert.equal(windows.length, 1)
  const window = windows[0]!
  assertSilent(window)
  const js = (script: string) => window.webContents.executeJavaScript(script)
  async function until(script: string) {
    for (let i = 0; i < 100; i++) {
      if (await js(script)) return
      await setTimeout(50)
    }
    assert.fail(`Recovery timeout: ${script}; ${await js('document.body.innerText')}`)
  }
  const manual = '[data-recovery-point="manual"]'
  const button = (label: string, scope = '') =>
    `[...document.querySelectorAll('${scope} button')].find(b => b.textContent.trim() === '${label}')`
  async function click(label: string, scope = '') {
    const target = button(label, scope)
    await until(`${target}?.disabled === false`)
    await js(`${target}.click()`)
  }
  await click('立即备份')
  await until(`${button('恢复…', manual)}?.disabled === true`)
  writeFileSync(file, changed)
  await click('核验', manual)
  await until(`!!${button('已核验', manual)}`)
  await until(`document.querySelector('${manual}').textContent.includes('新增 0，替换 1，移出 0')`)
  await until(`document.querySelector('${manual}').textContent.includes('1 条（含删除标记）通过 SQLite 读写比对')`)
  assert(!(await js("document.body.innerText.includes('offline-only')")))
  assert.equal(readFileSync(symptomFile, 'utf8'), symptomBytes)
  await click('恢复…', manual)
  await until(`!!document.querySelector('${manual} [role="alert"]')`)
  assert.equal(readFileSync(file, 'utf8'), changed)
  assert(!existsSync(pause))
  await click('确认恢复到本机', `${manual} [role="alert"]`)
  await until(`!!document.querySelector('[data-recovery-point="before-restore"]')`)
  assert.equal(readFileSync(file, 'utf8'), original)
  assert.equal(readFileSync(pause, 'utf8'), '1')
  const points = join(profile, 'local-recovery')
  const previous = readdirSync(points).find(id =>
    JSON.parse(readFileSync(join(points, id, 'manifest.json'), 'utf8')).kind === 'before-restore')
  assert(previous)
  assert.equal(readFileSync(join(points, previous, 'data', 'todos.json'), 'utf8'), changed)
  console.log('Recovery | backup, verification, confirmed restore, before-restore copy and sync pause passed')
  app.quit()
}

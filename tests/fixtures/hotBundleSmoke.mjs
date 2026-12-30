import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { app, BrowserWindow } from 'electron'

const errors = []
const created = new Promise(resolve => app.once('browser-window-created', (_event, window) => {
  window.webContents.on('console-message', detail => {
    if (detail.level === 'error') errors.push(detail.message)
  })
  window.webContents.once('did-finish-load', () => resolve(window))
}))

async function verify() {
  const expectVersion = process.env.TOOLBOX_EXPECT_VERSION
  const expectSource = process.env.TOOLBOX_EXPECT_SOURCE
  assert.ok(expectVersion && expectSource, 'Missing expected version/source env')

  await import('../../apps/host/dist/main.mjs')
  const window = await created
  const js = source => window.webContents.executeJavaScript(source)
  for (let i = 0; i < 100; i++) {
    if (await js('document.querySelector("#startup")?.hidden === true')) break
    await sleep(60)
  }
  assert.equal(BrowserWindow.getAllWindows().length, 1)
  const status = await js('window.toolbox.invoke("status")')
  assert.equal(status.platform, 'windows')
  assert.equal(status.version, expectVersion)
  assert.equal(status.bundleSource, expectSource)
  assert.deepEqual(errors, [])
  console.log(`HotBundleSmoke OK: version=${status.version} source=${status.bundleSource}`)
  window.close()
}

verify().catch(error => {
  console.error(error, errors)
  app.exit(1)
})

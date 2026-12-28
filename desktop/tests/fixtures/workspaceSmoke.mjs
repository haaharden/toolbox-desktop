import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { app, BrowserWindow } from 'electron'

const errors = []
const created = new Promise(resolve => app.once('browser-window-created', (_event,window) => {
  window.webContents.on('console-message',detail => {
    if (detail.level === 'error') errors.push(detail.message)
  })
  window.webContents.once('did-finish-load',() => resolve(window))
}))

async function verify() {
  await import('../../apps/host/dist/main.mjs')
  const window = await created
  const js = source => window.webContents.executeJavaScript(source)
  const until = async source => {
    for (let i=0;i<100;i++) {
      if (await js(source)) return
      await sleep(60)
    }
    throw Error('Timeout: ' + source + ' / ' + errors.join(', '))
  }
  await until('!document.querySelector("#todos").hidden')
  assert.equal(BrowserWindow.getAllWindows().length,1)
  if (!process.argv.includes('--native-windows')) {
    assert.equal(window.isVisible(),false)
    assert.equal(window.webContents.isOffscreen(),true)
  }
  assert.equal(await js('typeof require'), 'undefined')
  assert.equal(await js('typeof process'), 'undefined')
  assert.deepEqual(await js('Object.keys(window.toolbox)'),['invoke'])
  assert.equal(await js('window.toolbox.invoke("status").then(s=>s.platform)'), 'windows')
  assert.equal(await js('document.querySelector("#window-tools").hidden'),false)
  assert.equal(await js('document.querySelector("#notes").hidden'),true)
  assert.equal(await js('window.toolbox.invoke("pull",{scope:"todos",account:"unauthorized"}).then(()=>false,()=>true)'),true)
  await js('document.querySelector("#capture").value = "离屏待办";document.querySelector("#quick").requestSubmit()')
  await until('window.toolbox.invoke("load").then(x=>x?.todos?.some(t=>t.text==="离屏待办"))')
  await js('document.querySelector("#brand").click()')
  await until('!document.querySelector("#switch").hidden')
  assert.deepEqual(await js('Array.from(document.querySelectorAll("#switch button"),x=>x.innerText.trim().slice(0,2))'),['待办','笔记'])
  await js('document.querySelector("#switch [data-act=notes]").click()')
  await until('!document.querySelector("#notes").hidden && document.querySelector("#todos").hidden')
  await js('document.querySelector("#rail [data-act=new]").click()')
  await until('document.querySelector("#page [contenteditable=true]")!==null')
  await js('(()=>{const el=Array.from(document.querySelectorAll("#page [contenteditable=true]")).at(-1);el.focus();el.innerHTML="<p>离屏笔记</p>";el.dispatchEvent(new Event("input",{bubbles:true}))})()')
  await until('window.toolbox.invoke("load").then(x=>x?.notes?.some(n=>n.html.includes("离屏笔记")))')
  const library = JSON.parse(await readFile(join(app.getPath('userData'),'workspace-v2','library.json'),'utf8'))
  assert.equal(library.todos[0].text,'离屏待办')
  assert.equal(library.notes.length,1)
  assert.deepEqual(errors,[])
  console.log('Toolbox workspace verified | two isolated surfaces, IPC, local persistence')
  window.close() // must complete the renderer's final-save handshake
}
verify().catch(error => {
  console.error(error,errors)
  app.exit(1)
})

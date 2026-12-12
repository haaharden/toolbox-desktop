import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { app } from 'electron'
import { launch } from '../../apps/host/src/main/host'
import { sampleEpub } from './readerSamples'

async function run() {
  const root = process.env.READER_EVIDENCE!
  assert(root)
  const first = process.argv.includes('--import-books')
  const profile = join(root, 'electron-profile')
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  process.env.TOOLBOX_DISABLE_OS_NOTIFICATIONS = '1'
  process.env.TOOLBOX_DISABLE_DEFAULT_VAULT = '1'
  if (first) {
    writeFileSync(join(profile, 'plugins-state.json'), JSON.stringify({ todo: false, reader: false, meals: false }))
    writeFileSync(
      join(profile, 'settings.json'),
      JSON.stringify({ accelerator: 'Ctrl+Alt+Shift+F9', theme: 'light' }),
    )
  }
  const host = await launch(undefined, resolve('apps/host/dist'))
  if (process.argv.includes('--import-library')) return
  assert(host)
  const wc = host.win.window.webContents
  const js = <T>(s: string) =>
    wc.executeJavaScript(s).catch(async (e) => {
      throw Error(String(e) + ' ' + (await wc.executeJavaScript('document.body.innerText')))
    }) as Promise<T>
  const log = () => js<string>('document.body.innerText')
  const until = async (s: string) => {
    for (let i = 0; i < 100; i++) {
      if (await js(s)) return
      await wait(120)
    }
    throw Error('UI timeout ' + s + ' ' + (await log()))
  }
  const has = (s: string) => until(`document.body.innerText.includes(${JSON.stringify(s)})`)
  const click = async (s: string) => {
    const q = `[...document.querySelectorAll('button')].find(b=>!b.disabled && (b.textContent.trim()===${JSON.stringify(s)} || b.getAttribute('aria-label')===${JSON.stringify(s)}))`
    await until(`!!${q}`)
    await js(`${q}.click()`)
  }
  const screen = async (name: string) => {
    await wait(400)
    await writeFile(join(root, name + '.png'), (await wc.capturePage()).toPNG())
  }
  const field = async (label: string, v: string) => {
    const q = `[...document.querySelectorAll('label')].find(l=>l.textContent.includes(${JSON.stringify(label)}))?.querySelector('input,select')`
    await until(`!!${q}`)
    await js(
      `(()=>{const el=${q}; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))})()`,
    )
  }
  if (first) {
    const source = await readFile(join(import.meta.dirname, 'document-fixtures.js'), 'utf8')
    console.log(
      await wc.executeJavaScript(
        source + '; ReaderFixtures.checkReaderDocuments().catch(e=>Promise.reject(e.message))',
      ),
    )
    await click('插件管理')
    await until(`!!document.querySelector('[aria-label="启用 阅读"]')`)
    await js(`document.querySelector('[aria-label="启用 阅读"]').click()`)
  }
  await click('阅读')
  await has('书架')
  if (first) {
    const epub = sampleEpub()
    const file = join(root, '山间来信.epub')
    await writeFile(file, epub)
    wc.debugger.attach('1.3')
    await wc.debugger.sendCommand('DOM.enable')
    await wc.debugger.sendCommand('Page.enable')
    await wc.debugger.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true })
    await click('导入书籍')
    const { root: node } = await wc.debugger.sendCommand('DOM.getDocument')
    const { nodeId } = await wc.debugger.sendCommand('DOM.querySelector', {
      nodeId: node.nodeId,
      selector: 'input[type=file]',
    })
    await wc.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [file] })
    wc.debugger.detach()
    await has('已加入书架')
    await click('开始阅读')
    await has('墨点插图')
    await until('document.querySelector("article img")?.naturalWidth>0')
    assert.equal(await js('window.readerUntrusted'), undefined)
    await click('阅读菜单')
    await click('目录')
    await click('渡口')
    await screen('windows-epub')
    await click('返回书架')
    await has('书架')
    const text =
      '\ufeff第一章 江面\n' +
      Array.from({ length: 55 }, (_, i) => `第 ${i + 1} 段　清晨的风吹过河岸，柳树的倒影落在水面。`).join(
        '\n',
      )
    await writeFile(join(root, '江面.txt'), text)
    await js(
      `(()=>{const d=new DataTransfer();d.items.add(new File([${JSON.stringify(text)}],'江面.txt',{type:'text/plain'}));document.querySelector('section').dispatchEvent(new DragEvent('drop',{dataTransfer:d,bubbles:true,cancelable:true}))})()`,
    )
    await has('已加入书架')
    await click('关闭')
    await screen('windows-shelf')
    await click('管理《江面》')
    await field('分类','小说')
    await wait(350)
    await click('关闭')
    await click('小说')
    await has('江面')
    await screen('windows-novel')
    const markdown = '# 候鸟与潮汐\n## 原文\n天亮时分，鸟群在岸边聚集。\n## 整理版\n观察笔记\n```js\nconst tide = 3\n```'
    await js(`(()=>{const d=new DataTransfer();d.items.add(new File([${JSON.stringify(markdown)}],'候鸟与潮汐.md',{type:'text/markdown'}));document.querySelector('section').dispatchEvent(new DragEvent('drop',{dataTransfer:d,bubbles:true,cancelable:true}))})()`)
    await has('已加入书架')
    await click('关闭')
    await click('书籍')
    await click('管理《候鸟与潮汐》')
    await field('分类','文章')
    await wait(350)
    await click('关闭')
    await click('文章')
    await has('候鸟与潮汐')
    await js('window.toolboxHost.updateSettings({theme:"dark"})')
    host.win.window.setContentSize(520,720)
    wc.setZoomFactor(1.25)
    wc.sendInputEvent({type:'keyDown',keyCode:'Tab'})
    await screen('windows-dark-articles')
    await click('阅读《候鸟与潮汐》')
    await has('const tide')
    await screen('windows-markdown')
  } else {
    await click('文章')
    await has('候鸟与潮汐')
    await click('阅读《候鸟与潮汐》')
    await has('const tide')
    await screen('windows-restart')
    await click('返回书架')
    await click('书籍')
    await click('管理《山间来信》')
    await click('从本机删除')
    await screen('windows-delete')
    await click('取消')
    await click('从本机删除')
    await click('确认删除')
    await until('!document.body.innerText.includes("山间来信")')
    await js(`(()=>{const d=new DataTransfer();d.items.add(new File(['invalid'],'损坏.epub'));document.querySelector('section').dispatchEvent(new DragEvent('drop',{dataTransfer:d,bubbles:true,cancelable:true}))})()`)
    await until('!!document.querySelector("[role=alert]")')
    await screen('windows-failure')
  }
  console.log('reader isolation, keyboard, offline and import checks complete')
  app.quit()
}
run().catch((e) => {
  console.error(e)
  app.exit(1)
})

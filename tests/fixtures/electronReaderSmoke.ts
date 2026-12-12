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
  const first = process.argv.includes('--import-books'),
    final = process.argv.includes('--offline-article')
  const profile = join(root, 'electron-profile')
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  process.env.TOOLBOX_DISABLE_OS_NOTIFICATIONS = '1'
  process.env.TOOLBOX_DISABLE_DEFAULT_VAULT = '1'
  if (first) {
    writeFileSync(join(profile, 'plugins-state.json'), JSON.stringify({ todo: false, reader: false }))
    writeFileSync(
      join(profile, 'settings.json'),
      JSON.stringify({ accelerator: 'Ctrl+Alt+Shift+F9', theme: 'light' }),
    )
  }
  const host = await launch(undefined, resolve('apps/host/dist'))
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
  const sync = async () => {
    await click('同步设置')
    await click('立即同步')
    await until(
      '!!document.querySelector("dialog") && document.querySelector("dialog").textContent.includes("已同步")',
    )
    await click('关闭')
  }
  if (process.argv.includes('--dav-forbidden')) {
    await click('同步设置')
    await click('WebDAV')
    await field('WebDAV 地址', 'http://127.0.0.1:18762/readonly/')
    await field('用户名', 'reader')
    await field('应用密码', process.env.READER_DAV_PASSWORD ?? '')
    await click('连接并同步')
    await has('403')
    console.log('WebDAV read-only collection returned actionable 403')
    app.quit()
    return
  }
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
    await click('同步设置')
    await click('WebDAV')
    await field('WebDAV 地址', 'http://127.0.0.1:18762/')
    if (process.env.READER_DAV_PASSWORD) {
      await field('用户名', 'reader')
      await field('应用密码', process.env.READER_DAV_PASSWORD)
    }
    await click('连接并同步')
    await until('document.querySelector("dialog")?.textContent.includes("已同步")')
    await until('document.querySelector("dialog")?.textContent.includes("立即同步")')
  } else if (final || process.argv.includes('--cache-article')) {
    if (!final) await sync()
    const title = process.env.READER_ARTICLE_TITLE || '生命周期钩子'
    const q = `[...document.querySelectorAll('button')].find(b=>b.querySelector('strong')?.textContent.startsWith(${JSON.stringify(title)}))`
    await until(`!!${q}`)
    await js(`${q}.click()`)
    await until(
      '!!document.querySelector("article img") && document.querySelector("article img").naturalWidth>0',
    )
    await js(`document.querySelector('article img').scrollIntoView({block:'center'})`)
    await screen(final ? 'windows-offline-article' : 'windows-cached-article')
  } else {
    await sync()
    await js(
      `Array.from(document.querySelectorAll('button')).find(b=>b.querySelector('strong')?.textContent==='山间来信').click()`,
    )
    await until('!!document.querySelector("article")')
    await screen('windows-resumed')
    await writeFile(
      join(root, 'desktop-resume-visible.json'),
      JSON.stringify(
        await js(
          `Array.from(document.querySelector('article').children).filter(el=>el.getBoundingClientRect().bottom>el.closest('[tabindex]').getBoundingClientRect().top).slice(0,2).map(el=>el.textContent)`,
        ),
      ),
    )
    await click('返回书架')
    await sync()
    await click('管理《山间来信》')
    await click('从本机删除')
    await screen('windows-delete')
    await click('取消')
    await click('从本机删除')
    await click('确认删除')
    await until('!document.querySelector("dialog")')
    await sync()
    assert.equal(await js('document.body.innerText.includes("山间来信")'), false)
    assert((await readFile(join(root, '山间来信.epub'))).length > 0)
    await click('同步设置')
    await js('document.querySelector("dialog details").open = true')
    await click('从云端找回全部')
    await has('山间来信')
  }
  console.log('Reader UI passed', process.argv.slice(2).join(' '))
  app.quit()
}
run().catch((e) => {
  console.error(e)
  app.exit(1)
})

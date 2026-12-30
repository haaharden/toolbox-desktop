// Run with Electron and an empty temporary directory argument. No application
// data directory, native UI, account or file picker is used.
const { app, BrowserWindow, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

const home = process.argv[2]
if (!home || !path.isAbsolute(home) || !fs.existsSync(home) || fs.readdirSync(home).length) {
  throw Error('Pass an absolute, empty test directory as the first argument.')
}
app.setPath('userData',home)
app.setPath('sessionData',home)
app.disableHardwareAcceleration()

async function exercise() {
  const assert = (condition,label) => { if (!condition) throw new Error(label) }
  const {mount,clean,markdown,fromMarkdown,exportHTML,text} = ToolboxEditor
  const bad = '<script>window.bad=true</script><p id="root" onclick="evil()">安全' +
    '<b style="background:url(https://unsafe.invalid/b)">正文</b>' +
    '<img src="https://unsafe.invalid/i" onerror="alert(1)"></p><form name="evil">' +
    '<input value="secret"></form><svg onload="evil()"><script>x()</script></svg>' +
    '<a href="java&#115;cript:alert(1)">脚本</a><a href="file:///tmp/">本地</a>' +
    '<iframe src="https://unsafe.invalid/"></iframe>'
  assert(clean(bad) === '<p>安全<strong>正文</strong></p>脚本本地', 'reject active HTML and remote images')
  assert(!exportHTML('</title><img onerror="evil()">',bad).includes('<img'), 'escape document title')
  assert(text('<p> A  B </p><p>C<br>D</p>') === 'A B C D','plain preview')
  const picture = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const md = '# 标题\n\n**文字** 和 *斜体* 与 ==重点==\n\n' +
    '> 引用\n\n1. 章节\n    - 子项\n2. 结束\n\n' +
    '| 小节 | 数量 |\n| --- | --- |\n| 甲 | 3 |\n\n' +
    '```html\n<script>1</script>\n```\n\n[来源](https://example.test/a)\n\n![照片](' + picture + ')'
  const largeImage = 'data:image/webp;base64,' + 'A'.repeat(50000)
  assert(fromMarkdown('![图](' + largeImage + ')**文**').includes('src="' + largeImage + '" alt="图"><strong>文</strong>'), 'large inline image')
  assert(!clean('<form><input name="childNodes"><button>提交</button></form>').includes('input'), 'form controls')
  assert(markdown('<pre>一\n\n\n二</pre>').includes('一\n\n\n二'), 'preserve code whitespace')
  const original = fromMarkdown(md)
  const again = fromMarkdown(markdown(original))
  for (const html of [original,again]) {
    for (const expected of ['<h1>标题','<strong>文字','<em>斜体','<mark>重点','<blockquote>引用','<ol>','<ul><li>子项','<td>甲','<pre data-lang="html">&lt;script&gt;1','href="https://example.test/a"',picture]) {
      assert(html.includes(expected),'Markdown roundtrip ' + expected + ' in ' + html)
    }
    assert(clean(html) === html,'idempotent sanitization')
  }
  const host = document.querySelector('#host')
  const calls = []
  const editor = mount(host,{html:'<p>手记</p>',onChange:html => calls.push(html)})
  const field = editor.element
  const click = id => host.querySelector('[data-tool="' + id + '"]').click()
  const next = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  editor.focus()
  getSelection().selectAllChildren(field.firstChild)
  await next()
  click('bold')
  assert(editor.getHTML().includes('<strong>手记</strong>'), 'format selection ' + editor.getHTML())
  click('undo')
  assert(!editor.getHTML().includes('strong'),'undo')
  click('redo')
  assert(editor.getHTML().includes('strong'),'redo')
  getSelection().collapse(field.firstChild, field.firstChild.childNodes.length)
  const data = new DataTransfer()
  data.setData('text/html',bad)
  field.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}))
  assert(!field.querySelector('script,img,iframe,form,svg,[onclick],a') && field.textContent.includes('安全'), 'sanitize paste before insertion')
  const before = calls.length
  field.dispatchEvent(new CompositionEvent('compositionstart'))
  document.execCommand('insertText',false,'中文')
  assert(calls.length === before,'defer composition')
  field.dispatchEvent(new CompositionEvent('compositionend'))
  assert(calls.length === before + 1 && calls.at(-1).includes('中文'),'commit composition once')
  getSelection().collapse(field, field.childNodes.length)
  await next()
  click('link')
  let dialog = host.querySelector('dialog[open]')
  const address = dialog.querySelector('input')
  address.value = 'javascript:alert(1)'
  dialog.querySelector('form').requestSubmit()
  assert(dialog.open && dialog.querySelector('[role=alert]').textContent,'reject invalid links')
  address.value = 'https://example.test/'
  dialog.querySelector('form').requestSubmit()
  await next()
  assert(field.querySelector('a')?.href === 'https://example.test/', 'insert URL ' + editor.getHTML())
  const old = field.querySelector('a')
  getSelection().collapse(old.firstChild,2)
  old.click()
  dialog = host.querySelector('dialog[open]')
  dialog.querySelector('input').value = 'https://updated.test/'
  dialog.querySelectorAll('input')[1].value = '来源'
  dialog.querySelector('form').requestSubmit()
  await next()
  assert(field.querySelectorAll('a').length === 1 && field.querySelector('a').href === 'https://updated.test/' && field.querySelector('a').textContent === '来源', 'edit existing link ' + editor.getHTML())
  field.querySelector('a').click()
  host.querySelector('dialog[open] .te-actions button').click()
  await next()
  assert(!field.querySelector('a') && field.textContent.includes('来源'),'remove link only ' + editor.getHTML())
  getSelection().collapse(field, field.childNodes.length)
  await next()
  click('table')
  dialog = host.querySelector('dialog[open]')
  dialog.querySelector('form').requestSubmit()
  await next()
  assert(field.querySelectorAll('th').length === 3 && field.querySelectorAll('td').length === 6,'table dimensions')
  assert(calls.at(-1) === editor.getHTML(), 'autosave matches document')
  for (const width of [710,435,336,265,215]) {
    host.style.width = width + 'px'
    await next()
    const tools = host.querySelector('.te-tools')
    assert(tools.scrollWidth <= width + 1 && tools.offsetHeight < 60, 'compact toolbar ' + width)
    if (width < 400) {
      click('more')
      assert(host.querySelector('[data-tool=redo]').getBoundingClientRect().height > 0, 'overflow actions reachable')
      click('more')
    }
  }
  editor.destroy()
  assert(!host.children.length, 'release editor')
  const cleanEditor = mount(host,{html:''})
  cleanEditor.focus()
  document.execCommand('insertText',false,'新文档')
  click('undo')
  click('undo')
  assert(!cleanEditor.element.textContent.includes('手记'),'do not undo into previous note')
  document.execCommand('insertText',false,'短句')
  const pickAll = async () => { getSelection().selectAllChildren(cleanEditor.element); await next() }
  await pickAll()
  click('highlight')
  await next()
  assert(cleanEditor.getHTML().includes('<mark>短句</mark>'),'highlight ' + cleanEditor.getHTML())
  click('highlight')
  await next()
  assert(!cleanEditor.getHTML().includes('<mark>'),'unhighlight ' + cleanEditor.getHTML())
  const style = host.querySelector('select')
  style.value = 'h2'
  style.dispatchEvent(new Event('change'))
  assert(cleanEditor.getHTML().includes('<h2>短句</h2>'),'heading ' + cleanEditor.getHTML())
  await pickAll()
  click('pre')
  assert(cleanEditor.getHTML().includes('<pre>') && cleanEditor.getHTML().includes('短句'),'code ' + cleanEditor.getHTML())
  await pickAll()
  click('pre')
  await pickAll()
  click('blockquote')
  assert(cleanEditor.getHTML().includes('<blockquote>') && cleanEditor.getHTML().includes('短句'),'quote ' + cleanEditor.getHTML())
  await pickAll()
  click('blockquote')
  await pickAll()
  click('insertUnorderedList')
  assert(cleanEditor.getHTML().includes('<ul>') && cleanEditor.getHTML().includes('<li>'),'list ' + cleanEditor.getHTML())
  // Pasting an image while inside a bullet list attaches cleanly inside that <li>
  // (left-aligned, no extra bullet, right-side caret active immediately!).
  const liBeforePaste = cleanEditor.element.querySelectorAll('li').length
  const imageData = new DataTransfer()
  const png = Uint8Array.from(atob(picture.split(',')[1]), c => c.charCodeAt(0))
  imageData.items.add(new File([png],'图.png',{type:'image/png'}))
  cleanEditor.element.dispatchEvent(new ClipboardEvent('paste',{cancelable:true,clipboardData:imageData}))
  for (let i = 0; i < 15 && !cleanEditor.getHTML().includes(picture); i++) await next()
  const afterImgHtml = cleanEditor.getHTML()
  assert(afterImgHtml.includes('<figure') && afterImgHtml.includes(picture),'image figure from clipboard ' + afterImgHtml)
  const attachedFig = cleanEditor.element.querySelector('li [data-figure-block]')
  assert(Boolean(attachedFig), 'image attached cleanly inside list item ' + afterImgHtml)
  assert(cleanEditor.element.querySelectorAll('li').length === liBeforePaste, 'no orphan extra bullet created ' + afterImgHtml)
  assert(attachedFig.dataset.caret === 'right', 'right-side image caret active after paste: ' + attachedFig.dataset.caret)
  assert(Boolean(cleanEditor.element.querySelector('.te-fig-after-hit')), 'post-image clickable hit strip present')
  // Pressing Enter on image right-caret creates a clean next sibling bullet item
  cleanEditor.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
  await next()
  assert(cleanEditor.element.querySelectorAll('li').length === liBeforePaste + 1, 'Enter on right-caret creates sibling list item ' + cleanEditor.getHTML())
  // Delete the attached image cleanly via right-caret Backspace before formatting checks below
  attachedFig.querySelector('.te-fig-side-r').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  await next()
  assert(attachedFig.dataset.caret === 'right', 'clicking right side of image activates right caret')
  cleanEditor.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', bubbles: true, cancelable: true }))
  await next()
  assert(!cleanEditor.getHTML().includes('<figure'), 'Backspace on image right-caret deletes image ' + cleanEditor.getHTML())
  // Test Callout & TaskList & multi-color highlight & WikiLink & Tag sanitization roundtrip
  const richMd = '> [!tip] 诊断\n> 检查栈水位\n\n- [x] 已完成\n- [ ] 待完成'
  const richHtml = fromMarkdown(richMd)
  assert(richHtml.includes('data-callout="tip"') && richHtml.includes('data-type="taskList"') && richHtml.includes('data-checked="true"'), 'rich markdown import ' + richHtml)
  const backMd = markdown(richHtml)
  assert(backMd.includes('[!tip]') && backMd.includes('- [x] 已完成') && backMd.includes('- [ ] 待完成'), 'rich markdown export ' + backMd)
  assert(clean('<mark data-color="green">绿</mark><span data-color="blue">蓝</span><p data-align="center">居中</p><a data-note-id="n1" class="te-wikilink">链接</a><span data-tag="Zephyr" class="te-tag">#Zephyr</span>').includes('data-color="blue"'), 'preserve safe semantic attrs & text color')
  // Test inline code, text color, alignment, ordered list, task list, superscript/subscript, smart markdown paste
  await pickAll()
  click('insertOrderedList')
  assert(cleanEditor.getHTML().includes('<ol>'), 'ordered list ' + cleanEditor.getHTML())
  click('taskList')
  assert(cleanEditor.getHTML().includes('data-type="taskList"'), 'task list ' + cleanEditor.getHTML())
  click('taskList')
  click('colorPalette')
  host.querySelector('.te-tool-pop [data-text-swatch="red"]').click()
  await next()
  assert(cleanEditor.getHTML().includes('data-color="red"'), 'text color ' + cleanEditor.getHTML())
  click('align')
  host.querySelector('.te-align-pop [data-align-choice="center"]').click()
  await next()
  assert(cleanEditor.getHTML().includes('data-align="center"'), 'text alignment ' + cleanEditor.getHTML())
  click('superscript')
  assert(cleanEditor.getHTML().includes('<sup>'), 'superscript ' + cleanEditor.getHTML())
  click('subscript')
  assert(cleanEditor.getHTML().includes('<sub>') && !cleanEditor.getHTML().includes('<sup>'), 'subscript ' + cleanEditor.getHTML())
  // Smart Markdown paste
  const mdPaste = new DataTransfer()
  mdPaste.setData('text/plain', '### 架构\n\n- 要点一\n- 要点二\n\n1. 步骤A\n2. 步骤B')
  cleanEditor.element.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: mdPaste }))
  await next()
  const afterMdPaste = cleanEditor.getHTML()
  assert(afterMdPaste.includes('<h3>架构</h3>') && afterMdPaste.includes('<ul>') && afterMdPaste.includes('<ol>'), 'smart markdown paste ' + afterMdPaste)
  cleanEditor.destroy()
  const restored = mount(host,{html:'<p><mark>旧标记</mark></p>'})
  restored.focus()
  getSelection().selectAllChildren(restored.element.querySelector('span,mark'))
  await next()
  click('highlight')
  await next()
  assert(!restored.getHTML().includes('<mark>'), 'remove restored highlight ' + restored.getHTML())
  restored.destroy()

  // Legacy nested list+image normalization: orphan nested bullet attaches cleanly to parent <li>,
  // left/right image carets work, and Enter / Backspace never deadlock.
  const legacyListImg = mount(host, {
    html: '<ul><li>防止启动</li><li>Zephyr<ul><li><img src="' + picture + '" alt="diag"></li></ul></li></ul>',
  })
  assert(!legacyListImg.element.querySelector('ul ul'), 'legacy orphan nested bullet removed ' + legacyListImg.getHTML())
  assert(legacyListImg.element.querySelectorAll('li').length === 2, 'legacy list keeps 2 clean items ' + legacyListImg.getHTML())
  const legFig = legacyListImg.element.querySelector('li [data-figure-block]')
  assert(Boolean(legFig) && legacyListImg.getHTML().includes('Zephyr'), 'legacy image attached to Zephyr item ' + legacyListImg.getHTML())
  // Test left/right caret toggle + Enter continuation from right caret
  legFig.querySelector('.te-fig-side-r').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  await next()
  assert(legFig.dataset.caret === 'right', 'right caret active on click')
  legacyListImg.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', bubbles: true, cancelable: true }))
  await next()
  assert(legFig.dataset.caret === 'left', 'ArrowLeft toggles to left caret')
  legacyListImg.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, cancelable: true }))
  await next()
  assert(legFig.dataset.caret === 'right', 'ArrowRight toggles back to right caret')
  legacyListImg.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
  await next()
  assert(legacyListImg.element.querySelectorAll('li').length === 3, 'Enter on right caret creates 3rd sibling list item')
  legacyListImg.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', code: 'Backspace', bubbles: true, cancelable: true }))
  await next()
  assert(legacyListImg.element.querySelectorAll('li').length === 2, 'Backspace exits empty list item cleanly')
  // Right-click on image opens image context menu
  legFig.querySelector('img').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }))
  await next()
  const imgCtx = document.querySelector('.te-ctx-menu')
  assert(imgCtx && !imgCtx.hidden && imgCtx.textContent.includes('放大预览') && imgCtx.textContent.includes('删除图片'), 'image right-click context menu')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await next()
  assert(imgCtx.hidden, 'Escape closes context menu')
  legacyListImg.destroy()

  // Phase 1+2 UX checks: per-row <li> handle (+ & ⋮⋮), single list-item Alt+Up move,
  // text context menu, Chinese InputRules, and Title <-> Body focus callback.
  let focusedTitle = 0
  const uxEd = mount(host, {
    html: '<ul><li><p>第一项</p></li><li><p>第二项</p></li><li><p>第三项</p></li></ul>',
    onFocusTitle: () => { focusedTitle++ },
  })
  const items = uxEd.element.querySelectorAll('li')
  const firstRect = items[0].getBoundingClientRect()
  const thirdRect = items[2].getBoundingClientRect()
  items[2].dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: thirdRect.left + 12, clientY: thirdRect.top + 8 }))
  await next()
  const gutter = host.querySelector('.te-gutter-controls')
  assert(gutter && !gutter.hidden && gutter.querySelector('.te-block-add') && gutter.querySelector('.te-block-handle'), 'per-row gutter controls visible with + and ⋮⋮')
  assert(gutter.getBoundingClientRect().top > firstRect.bottom, 'gutter aligns with hovered 3rd list item, not 1st item')
  // Alt+ArrowUp moves ONLY the 3rd list item up to position 2
  uxEd.focus()
  getSelection().collapse(items[2].querySelector('p').firstChild, 1)
  await next()
  uxEd.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }))
  await next()
  const reordered = Array.from(uxEd.element.querySelectorAll('li')).map(li => li.textContent.trim())
  assert(reordered.join(',') === '第一项,第三项,第二项', 'Alt+ArrowUp moves single list item: ' + reordered.join(','))
  // Clicking + inserts a sibling item and opens slash menu immediately
  gutter.querySelector('.te-block-add').click()
  await next()
  assert(uxEd.element.querySelectorAll('li').length === 4, 'clicking + inserts new list item')
  const slashMenu = host.querySelector('.te-slash')
  assert(slashMenu && !slashMenu.hidden, 'clicking + opens slash block picker')
  uxEd.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await next()
  assert(slashMenu.hidden, 'Escape closes + slash picker cleanly')
  // ArrowUp at document start triggers onFocusTitle
  uxEd.focusStart()
  await next()
  uxEd.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
  await next()
  assert(focusedTitle === 1, 'ArrowUp at body start triggers onFocusTitle')
  // Right-click on paragraph opens text context menu
  uxEd.element.querySelector('li p').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 160 }))
  await next()
  const txtCtx = document.querySelector('.te-ctx-menu')
  assert(txtCtx && !txtCtx.hidden && txtCtx.textContent.includes('插入块'), 'text right-click context menu opens')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  uxEd.destroy()

  // Chinese Markdown InputRules (1、 -> <ol>, 》  -> blockquote, 【】  -> taskList)
  const cnEd = mount(host, { html: '<p></p>' })
  cnEd.focusStart()
  await next()
  document.execCommand('insertText', false, '1、')
  await next()
  assert(cnEd.getHTML().includes('<ol>'), 'Chinese 1、 triggers ordered list: ' + cnEd.getHTML())
  cnEd.setHTML('<p></p>')
  cnEd.focusStart()
  await next()
  document.execCommand('insertText', false, '》 ')
  await next()
  assert(cnEd.getHTML().includes('<blockquote>'), 'Chinese 》  triggers blockquote: ' + cnEd.getHTML())
  cnEd.setHTML('<p></p>')
  cnEd.focusStart()
  await next()
  document.execCommand('insertText', false, '【】 ')
  await next()
  assert(cnEd.getHTML().includes('data-type="taskList"'), 'Chinese 【】  triggers taskList: ' + cnEd.getHTML())
  cnEd.destroy()
}

app.whenReady().then(async () => {
  let network = 0
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,done) => {
    network++
    done({cancel:true})
  })
  const win = new BrowserWindow({show:false,width:920,height:820,webPreferences:{
    offscreen:true,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false
  }})
  const wc = win.webContents
  await win.loadURL('data:text/html;charset=UTF-8,' + encodeURIComponent('<!doctype html><html><meta charset="utf-8"><body><main id="host"></main></body></html>'))
  const read = file => fs.readFileSync(path.join(__dirname,'..',file),'utf8')
  await wc.insertCSS(read('workspace.css') + '\n' + read('editor.css'))
  await wc.executeJavaScript(read('editor.js'))
  await wc.executeJavaScript('(' + exercise + ')()',true)
  if (network) throw Error('Editor attempted external fetch')
  console.log('Editor | isolated rich text, import, export, IME, sanitization, responsive controls and undo passed')
  win.destroy()
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })

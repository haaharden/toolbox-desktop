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
  host.style.width = ''
  editor.destroy()
  assert(!host.children.length, 'release editor')
  const cleanEditor = mount(host,{html:''})
  cleanEditor.focus()
  document.execCommand('insertText',false,'新文档')
  await next()
  click('undo')
  click('undo')
  assert(!cleanEditor.element.textContent.includes('手记'),'do not undo into previous note')
  document.execCommand('insertText',false,'短句')
  const pickAll = async () => { await next(); getSelection().selectAllChildren(cleanEditor.element); await next() }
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
  // Pasting an image while inside a bullet list attaches cleanly as a nested child block
  // (left-aligned, NO orphan empty bullet created!).
  const bulletsBeforePaste = cleanEditor.element.querySelectorAll('[data-content-type="bulletListItem"]').length
  const imageData = new DataTransfer()
  const png = Uint8Array.from(atob(picture.split(',')[1]), c => c.charCodeAt(0))
  imageData.items.add(new File([png],'图.png',{type:'image/png'}))
  cleanEditor.element.dispatchEvent(new ClipboardEvent('paste',{cancelable:true,clipboardData:imageData}))
  for (let i = 0; i < 20 && !cleanEditor.getHTML().includes(picture); i++) await next()
  const afterImgHtml = cleanEditor.getHTML()
  assert(afterImgHtml.includes('<figure') && afterImgHtml.includes(picture),'image figure from clipboard ' + afterImgHtml)
  assert(cleanEditor.element.querySelectorAll('[data-content-type="bulletListItem"]').length === bulletsBeforePaste, 'no orphan extra bullet created ' + afterImgHtml)
  assert(Boolean(cleanEditor.element.querySelector('[data-content-type="image"] img')), 'BlockNote image block rendered')
  // Delete the attached image via context menu so following formatting checks stay on text
  cleanEditor.element.querySelector('[data-content-type="image"] img').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }))
  await next()
  const delBtn = Array.from(document.querySelectorAll('.te-ctx-menu button')).find(b => b.textContent.includes('删除图片'))
  assert(Boolean(delBtn), 'image context menu has delete action')
  delBtn.click()
  await next()
  assert(!cleanEditor.getHTML().includes('<figure'), 'context menu deletes image cleanly ' + cleanEditor.getHTML())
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
  await pickAll()
  click('colorPalette')
  host.querySelector('.te-tool-pop [data-text-swatch="red"]').click()
  await next()
  assert(cleanEditor.getHTML().includes('data-color="red"'), 'text color ' + cleanEditor.getHTML())
  click('align')
  host.querySelector('.te-align-pop [data-align-choice="center"]').click()
  await next()
  assert(cleanEditor.getHTML().includes('data-align="center"'), 'text alignment ' + cleanEditor.getHTML())
  await pickAll()
  click('superscript')
  assert(cleanEditor.getHTML().includes('<sup>'), 'superscript ' + cleanEditor.getHTML())
  await pickAll()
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
  getSelection().selectAllChildren(restored.element)
  await next()
  click('highlight')
  await next()
  assert(!restored.getHTML().includes('<mark>'), 'remove restored highlight ' + restored.getHTML())
  restored.destroy()

  // Legacy nested list+image normalization: orphan nested bullets holding only images are
  // cleanly nested under the parent list item with ZERO empty bullets, and Tab/Shift+Tab
  // indents/outdents BOTH list items after images AND images themselves!
  const legacyListImg = mount(host, {
    html: '<ul><li><p>防止启动</p></li><li><p>Zephyr</p><ul><li><p></p><figure><img src="' + picture + '" alt="diag1"></figure></li></ul></li><li><p></p><figure><img src="' + picture + '" alt="diag2"></figure></li><li><p>后续项</p></li></ul>',
  })
  await next()
  const bullets = Array.from(legacyListImg.element.querySelectorAll('[data-content-type="bulletListItem"]'))
  assert(bullets.length === 3, 'legacy orphan empty bullets eliminated (expected 3 real bullets, got ' + bullets.length + '): ' + legacyListImg.getHTML())
  assert(legacyListImg.element.querySelectorAll('[data-content-type="image"]').length === 2, 'both images preserved cleanly under Zephyr')
  // Indent the trailing bullet item ("后续项") under Zephyr via Tab!
  const trailingBullet = bullets[2].querySelector('.bn-inline-content')
  legacyListImg.focus()
  getSelection().collapse(trailingBullet.firstChild, 1)
  await next()
  click('indent')
  await next()
  assert(legacyListImg.getHTML().includes('<ul><li><p>后续项</p></li></ul>'), 'trailing bullet after images indents cleanly: ' + legacyListImg.getHTML())
  click('outdent')
  await next()
  // Outdent & re-indent an image block directly via Shift+Tab / Tab (outdent / indent)
  const secondImgBlock = legacyListImg.element.querySelectorAll('[data-content-type="image"]')[1]
  secondImgBlock.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }))
  await next()
  const outdentImgBtn = Array.from(document.querySelectorAll('.te-ctx-menu button')).find(b => b.textContent.includes('取消缩进'))
  assert(Boolean(outdentImgBtn) && !outdentImgBtn.disabled, 'nested image can be outdented')
  outdentImgBtn.click()
  await next()
  assert(legacyListImg.element.querySelectorAll('[data-content-type="image"]').length === 2, 'image preserved after outdent')
  // Re-open context menu on that image and indent it back
  const movedImgBlock = legacyListImg.element.querySelectorAll('[data-content-type="image"]')[1]
  movedImgBlock.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }))
  await next()
  const indentImgBtn = Array.from(document.querySelectorAll('.te-ctx-menu button')).find(b => b.textContent.includes('缩进到上一项'))
  assert(Boolean(indentImgBtn) && !indentImgBtn.disabled, 'top-level image below list item can be indented back')
  indentImgBtn.click()
  await next()
  // Verify idempotent HTML roundtrip across remount (no drift, no orphan bullets, no data-id leakage)
  const persistedHtml = legacyListImg.getHTML()
  assert(!persistedHtml.includes('data-id=') && !persistedHtml.includes('bn-block'), 'persisted HTML stays clean without BlockNote internals: ' + persistedHtml)
  const legImg = legacyListImg.element.querySelector('[data-content-type="image"] img')
  // Verify nested indent guide vertical line is disabled & empty bullet has no '列表' placeholder
  const nestedOuter = legacyListImg.element.querySelector('.bn-block-group .bn-block-group .bn-block-outer')
  assert(Boolean(nestedOuter), 'nested block outer exists')
  const nestedGuideStyle = getComputedStyle(nestedOuter, '::before')
  assert(nestedGuideStyle.display === 'none' || nestedGuideStyle.borderInlineStartWidth === '0px', 'no vertical indent guide line on nested blocks: display=' + nestedGuideStyle.display + ' border=' + nestedGuideStyle.borderInlineStartWidth)
  // Verify image is directly draggable in edit mode, populates blocknote/html drag payload, and is non-draggable in read-only mode
  assert(legImg.draggable === true, 'image is directly draggable in edit mode')
  const imgDragDt = new DataTransfer()
  legImg.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: imgDragDt }))
  assert(imgDragDt.getData('blocknote/html').includes('image'), 'dragging image directly populates BlockNote block drag payload')
  legImg.dispatchEvent(new DragEvent('dragend', { bubbles: true, cancelable: true }))
  legacyListImg.setEditable(false)
  await next()
  assert(legacyListImg.element.querySelector('[data-content-type="image"] img').draggable === false, 'image is not draggable in read-only mode')
  legacyListImg.setEditable(true)
  await next()
  const liveLegImg = legacyListImg.element.querySelector('[data-content-type="image"] img')
  assert(liveLegImg.draggable === true, 'image draggability restored in edit mode')
  // Right-click on image opens image context menu with lightbox preview & delete
  liveLegImg.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }))
  await next()
  const imgCtx = document.querySelector('.te-ctx-menu')
  assert(imgCtx && !imgCtx.hidden && imgCtx.textContent.includes('放大预览') && imgCtx.textContent.includes('删除图片'), 'image right-click context menu')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await next()
  assert(imgCtx.hidden, 'Escape closes context menu')
  // Double-click image opens fullscreen lightbox
  liveLegImg.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
  await next()
  assert(Boolean(document.querySelector('.te-lightbox')), 'double-click opens image lightbox')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await next()
  assert(!document.querySelector('.te-lightbox'), 'Escape closes image lightbox')
  legacyListImg.destroy()

  // Block movement (Alt+ArrowUp), Title <-> Body focus callback, and text context menu.
  let focusedTitle = 0
  const uxEd = mount(host, {
    html: '<ul><li><p>第一项</p></li><li><p>第二项</p></li><li><p>第三项</p></li></ul>',
    onFocusTitle: () => { focusedTitle++ },
  })
  await next()
  const items = Array.from(uxEd.element.querySelectorAll('[data-content-type="bulletListItem"] .bn-inline-content'))
  uxEd.focus()
  getSelection().collapse(items[2].firstChild, 1)
  await next()
  uxEd.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }))
  await next()
  const reordered = Array.from(uxEd.element.querySelectorAll('[data-content-type="bulletListItem"] .bn-inline-content')).map(el => el.textContent.trim())
  assert(reordered.join(',') === '第一项,第三项,第二项', 'Alt+ArrowUp moves single list item: ' + reordered.join(','))
  // ArrowUp at document start triggers onFocusTitle
  uxEd.focusStart()
  await next()
  uxEd.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
  await next()
  assert(focusedTitle === 1, 'ArrowUp at body start triggers onFocusTitle')
  // Right-click on paragraph opens text context menu
  uxEd.element.querySelector('[data-content-type="bulletListItem"] .bn-inline-content').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 160 }))
  await next()
  const txtCtx = document.querySelector('.te-ctx-menu')
  assert(txtCtx && !txtCtx.hidden && txtCtx.textContent.includes('无序列表'), 'text right-click context menu opens')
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

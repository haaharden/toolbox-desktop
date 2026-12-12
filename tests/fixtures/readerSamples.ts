import { zipSync, strToU8 } from 'fflate'
export const png =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAfklEQVR4nNXOQREAIAzAsK6m0YJbRPDYNQoy3EOZxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmcxEmc24FfD4VaAZDzZ8xjAAAAAElFTkSuQmCC'
export function sampleEpub() {
  const x = 'http://www.w3.org/1999/xhtml'
  const xml: Record<string, string> = {
    mimetype: 'application/epub+zip',
    'META-INF/container.xml':
      '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'OPS/book.opf': `<package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/" version="3.0" unique-identifier="id"><metadata><dc:title>山间来信</dc:title><dc:language>zh</dc:language><dc:identifier id="id">reader-sample</dc:identifier></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="image" href="ink.png" media-type="image/png"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>`,
    'OPS/nav.xhtml': `<html xmlns="${x}" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="a.xhtml">山路</a></li><li><a href="b.xhtml">渡口</a></li></ol></nav></body></html>`,
  }
  for (const [chapter, name] of [
    ['a', '山路'],
    ['b', '渡口'],
  ])
    xml['OPS/' + chapter + '.xhtml'] =
      `<html xmlns="${x}"><body><h1>${name}</h1><figure><img src="ink.png" alt="墨点插图"/><figcaption>墨点插图</figcaption></figure>${Array.from({ length: 24 }, (_, i) => `<p id="p${i}">${i + 1}　风从江面吹来，带着水草和泥土的气息。我们沿着石阶拾级而上，回望来时的渡船。</p>`).join('')}<script>window.readerUntrusted=true</script></body></html>`
  const files: Record<string, Uint8Array> = Object.fromEntries(
    Object.entries(xml).map(([k, v]) => [k, strToU8(v)]),
  )
  files['OPS/ink.png'] = Uint8Array.from(atob(png), (v) => v.charCodeAt(0))
  return zipSync(files, { mtime: new Date(2020, 0, 1) })
}
export const vueFixture =
  '<html><title>Vue.js</title><body><nav>Vue.js</nav><main><article><h1>生命周期钩子</h1><p>每个组件实例在创建时都要经过一系列初始化步骤。例如，它需要设置数据侦听，编译模板，将实例挂载到 DOM，以及在数据改变时更新 DOM。</p><figure><img data-src="../images/cycle.png" alt="生命周期"/><figcaption>组件生命周期图</figcaption></figure></article></main><footer>Vue.js</footer></body></html>'
export const mdnFixture =
  '<html><title>MDN Web Docs</title><article><h1>使用 Fetch API</h1><p>Fetch API 提供了一个获取资源的接口，可以异步执行请求。下面的示例说明如何读取一个响应并处理其中的文本，也可以根据数据格式解析响应。</p><pre><code>const response = await fetch(url);\nconst data = await response.text();</code></pre></article></html>'

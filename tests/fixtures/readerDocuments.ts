import { strToU8, unzipSync, zipSync } from 'fflate'
import { bookPreview } from '../../plugins/reader/src/shared/preview'
import { article, decode, openDocument } from '../../plugins/reader/src/shared/document'
import { chapterAt, locate, progress } from '../../plugins/reader/src/shared/details'
import { base64, encoder } from '../../plugins/reader/src/shared/types'
import type { Platform } from '../../plugins/reader/src/shared/types'
import { mdnFixture, png, sampleEpub, vueFixture } from './readerSamples'
export async function checkReaderDocuments() {
  const check = (condition: unknown, label: string) => {
    if (!condition) throw Error(label)
  }
  const epub = await openDocument('epub', new Uint8Array(sampleEpub()), 'fixture')
  check(epub.title === '山间来信', 'EPUB title')
  check(bookPreview(epub) === '山路', 'chapter title in import summary')
  const files = unzipSync(new Uint8Array(sampleEpub()))
  files['OPS/a.xhtml'] = strToU8(
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body epub:type="frontmatter"><p>Please read the following notices before using this edition.</p></body></html>',
  )
  const withFront = await openDocument('epub', new Uint8Array(zipSync(files)), 'test')
  check(
    bookPreview(withFront) === '渡口' &&
      withFront.blocks[0]?.text.startsWith('Please read') &&
      withFront.toc[0]?.label === '山路',
    'skip EPUB frontmatter for preview only',
  )
  check(epub.toc[1]?.label === '渡口', 'EPUB nav')
  check(
    epub.blocks.some((b) => b.image),
    'EPUB image',
  )
  check(
    epub.blocks.every((b) => b.anchor.startsWith('epubcfi(')),
    'original CFI',
  )
  check(
    epub.blocks.some((b) => b.text.startsWith('1 风从江面')),
    'original paragraph numbering retained',
  )
  check(chapterAt(epub.toc, epub.toc[1]!.paragraph) === 1, 'exact chapter boundary')
  const b = epub.blocks[4]!
  check(
    locate(epub, { anchor: b.anchor, spine: b.spine, paragraph: 0, offset: 4 }) === 4,
    'CFI before paragraph index',
  )
  check(
    locate(epub, { anchor: 'missing', spine: b.spine, paragraph: 2, offset: 4 }) === 2,
    'fallback to paragraph',
  )
  check(
    progress({ position: null } as Parameters<typeof progress>[0]) === undefined,
    'untouched books have no percentage',
  )
  const txt = await openDocument('txt', encoder.encode('\ufeff春天\r\n江岸'), '江岸')
  check(txt.blocks[1]?.text === '江岸', 'BOM')
  const chapters = await openDocument('txt', encoder.encode('第一章渡口\n风从江面来。\n第二回 夜航'), '渡口')
  check(
    chapters.toc.length === 2 && chapters.toc[1]?.paragraph === 2,
    'Chinese chapter headings with and without spaces',
  )
  check(decode(Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4)) === '中文', 'GB18030')
  let html = vueFixture,
    missing = false
  const requests: string[] = []
  const platform = {
    request: async (_: string, { url }: { url: string }) => {
      requests.push(url)
      const img = url.endsWith('.png')
      return {
        status: img && missing ? 404 : 200,
        url: img ? url : 'https://fixture.example/guide/lifecycle',
        type: img ? 'image/png' : 'text/html',
        body: img ? png : base64(encoder.encode(html)),
      }
    },
  } as Platform
  const vue = await article(platform, 'https://fixture.example/start')
  check(vue.title === '生命周期钩子', 'article H1')
  check(vue.blocks[0]?.text !== vue.title, 'article heading appears only in editable masthead')
  check(
    vue.blocks.some((b) => b.tag === 'img' && b.image?.endsWith(png)),
    'downloaded article image',
  )
  check(
    vue.blocks.some((b) => b.tag === 'figcaption' && b.text === '组件生命周期图'),
    'caption',
  )
  check(
    requests.join(',') === 'https://fixture.example/start,https://fixture.example/images/cycle.png',
    'redirect base and single resource',
  )
  missing = true
  check((await article(platform, 'https://fixture.example/start')).missing === 1, 'partial status')
  missing = false
  html =
    '<main><article><h1>示例</h1><p>只保留当前示例并完整保存其正文。长文的第一段需要足够长，以便提取算法识别主要段落。<span class="composition-api">onMounted</span><span class="options-api">mounted</span></p><div class="language-vue"><span class="lang">vue</span><pre>onMounted()</pre></div><img data-lazy-src="../images/cycle.png" alt="图示"></article></main>'
  const variants = await article(platform, 'https://fixture.example/variants')
  check(!variants.blocks.some((b) => b.text.includes('onMountedmounted')), 'mutually exclusive examples')
  check(
    variants.blocks.some((b) => b.tag === 'img' && !!b.image),
    'lazy-loaded image',
  )
  check(!variants.blocks.some((b) => b.text === 'vue'), 'exclude decorative code labels')
  html = mdnFixture
  const mdn = await article(platform, 'https://fixture.example/mdn')
  check(
    mdn.blocks.some((b) => b.tag === 'pre' && b.text.includes('\nconst data =')),
    'MDN code',
  )
  html = '<main>Access denied</main>'
  let rejected = false
  try {
    await article(platform, 'https://fixture.example/no')
  } catch {
    rejected = true
  }
  check(rejected, 'empty article')
  return 'EPUB, CFI, TXT encoding, Vue H1, image, caption, partial failure, MDN code and empty body passed'
}

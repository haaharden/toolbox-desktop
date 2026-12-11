import { article, decode, openDocument } from '../../plugins/reader/src/shared/document'
import { base64, encoder } from '../../plugins/reader/src/shared/types'
import type { Platform } from '../../plugins/reader/src/shared/types'
import { mdnFixture, png, sampleEpub, vueFixture } from './readerSamples'
export async function checkReaderDocuments() {
  const check = (condition: unknown, label: string) => {
    if (!condition) throw Error(label)
  }
  const epub = await openDocument('epub', new Uint8Array(sampleEpub()), 'fixture')
  check(epub.title === '山间来信', 'EPUB title')
  check(epub.toc[1]?.label === '渡口', 'EPUB nav')
  check(
    epub.blocks.some((b) => b.image),
    'EPUB image',
  )
  check(
    epub.blocks.every((b) => b.anchor.startsWith('epubcfi(')),
    'original CFI',
  )
  const txt = await openDocument('txt', encoder.encode('\ufeff春天\r\n江岸'), '江岸')
  check(txt.blocks[1]?.text === '江岸', 'BOM')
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

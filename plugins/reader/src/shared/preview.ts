import type { Document } from './types'

// Use only display copies. Chapter targets, offsets and the original text stay intact.
const frontLabel =
  /^(?:(?:table of )?contents?|cover|(?:half[- ]?)?title(?: page)?|copyright(?: page)?|licen[cs]e|legal notices?|disclaimer|publication details|imprint|dedication|acknowledg(?:e)?ments|index|colophon|目\s*[录錄]|封面|扉页|扉頁|书名页|書名頁|版[权權](?:页|頁|信息|声明|聲明)?|[声聲]明|[许許]可[证證]?|索引)(?:$|[\s:：])/i
const boilerplate =
  /©|\b(?:copyright|isbn|all rights reserved|public domain|licen[cs]e|this (?:e-?)?book is for the use of|no part of this|without (?:prior )?written permission|reproduction|creative commons|terms of use|published by|printed in|produced by|project gutenberg)\b|(?:版[权權](?:所有|[声聲]明|信息)|未[经經][许許]可|不得[转轉][载載]|禁止[转轉][载載]|[仅僅]供.{0,10}(?:交流|[学學][习習])|保留所有[权權]利|[许許]可[协協][议議]|免[责責][声聲]明)|(?:https?:\/\/|www\.)/i
const metadata =
  /^(?:title|author|publisher|language|translator|release date|credits|edition|by|last updated|original publication|作者|[书書]名|出版(?:社|日期)?|[译譯]者|[语語]言)\s*[:：]/i
const listing =
  /(?:[.·…_—-]\s*){3,}|\s{2,}\d+\s*$|(?:\bchapter\s+\w+|第\S{1,6}[章回節节]).{0,48}(?:\bchapter\s+\w+|第\S{1,6}[章回節节])/i
const bareChapter = /^(?:(?:chapter|part|book|section)\s+[\w-]+|第\S{1,6}[章节節回卷部]|[\divxlcdm.]+)$/i

function usable(text: string, doc: Document) {
  return (
    text &&
    text !== doc.title &&
    text !== doc.author &&
    !frontLabel.test(text) &&
    !metadata.test(text) &&
    !boilerplate.test(text) &&
    !listing.test(text)
  )
}

export function bookPreview(doc: Document): string | undefined {
  // A table of contents can itself look like a run of chapter headings. Only use
  // a label when the corresponding section actually contains prose.
  let heading: string | undefined,
    fallback: string | undefined,
    chapter = 0
  let preliminary = false
  const limit = Math.min(800, doc.blocks.length)
  for (let i = 0; i < limit; i++) {
    const block = doc.blocks[i]!
    const text = block.text
      .slice(0, 512)
      .trim()
      .replace(/^[—_─-]{3,}\s*/, '')
    while (chapter < doc.toc.length && doc.toc[chapter]!.paragraph < i) chapter++
    const entry = doc.toc[chapter]
    const label = entry?.paragraph === i ? entry.label.trim() : undefined
    const isHeading = block.tag === 'h2' || block.tag === 'h3'
    if (label || isHeading) {
      const name = (label || text)
        .replace(/[—_─-]{3,}/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      preliminary = frontLabel.test(name)
      heading = !block.frontMatter && name.length <= 120 && usable(name, doc) ? name : undefined
    }
    if (preliminary || block.frontMatter || block.tag !== 'p' || label === text || !usable(text, doc))
      continue
    if (text.length < 12 || !/[\p{L}]/u.test(text) || !/[。！？．.!?…؛؟।]/u.test(text)) continue
    const snippet = Array.from(text.replace(/\s+/g, ' ')).slice(0, 140).join('')
    if (heading) return bareChapter.test(heading) ? snippet : heading
    fallback ??= snippet
  }
  return fallback
}

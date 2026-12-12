import { describe, expect, it } from 'vitest'
import type { Document } from '../plugins/reader/src/shared/types'
import { bookPreview } from '../plugins/reader/src/shared/preview'

function book(...lines: string[]): Document {
  const blocks = lines.map((row, index) => ({
    text: row.replace(/^#/, ''),
    tag: row.startsWith('#') ? ('h2' as const) : ('p' as const),
    spine: 'book.xhtml',
    anchor: 'p-' + index,
  }))
  return {
    title: 'Island',
    author: 'R. Stone',
    blocks,
    toc: blocks.flatMap((block, paragraph) => (block.tag === 'h2' ? [{ paragraph, label: block.text }] : [])),
  }
}

describe('book previews', () => {
  it('prefers the first actual chapter after title pages, rights and a stacked contents list', () => {
    const doc = book(
      '#Island',
      'R. Stone',
      'All rights reserved. Do not reproduce this work.',
      '#Table of Contents',
      'Chapter I ........ 1',
      'Chapter II ........ 7',
      '#Chapter I',
      '#Chapter II',
      '#Chapter I — The Bell',
      'The bell rang across the bay as the storm reached the shore.',
    )
    const before = structuredClone(doc)
    expect(bookPreview(doc)).toBe('Chapter I — The Bell')
    expect(doc).toEqual(before)
  })
  it('recognizes text separated from a Chinese heading by a horizontal rule', () => {
    const doc = book(
      'This eBook is for the use of anyone anywhere.',
      '书名：潮声',
      '#第一回 风起',
      '———————— 海上的第一盏灯亮了起来，船靠了岸。',
      '#第二回 渡口',
      '渡船过来了，灯光在水面上起伏。',
    )
    expect(bookPreview(doc)).toBe('第一回 风起')
  })
  it('uses prose for bare chapter numbers or books without a table of contents', () => {
    const line = 'On the last morning, the fishermen returned to the harbor.'
    expect(bookPreview(book('ISBN 978-1-2345-0000-0', '#Chapter 2', line))).toBe(line)
    expect(bookPreview(book('版权所有，未经授权不得转载。', '海风穿过旧码头，灯塔在晨雾里渐渐明亮。'))).toBe(
      '海风穿过旧码头，灯塔在晨雾里渐渐明亮。',
    )
    expect(bookPreview(book('La pluie cessa enfin et la lumière revint.'))).toBe(
      'La pluie cessa enfin et la lumière revint.',
    )
  })
  it('omits an uncertain preview when only front pages or a chapter list exist', () => {
    expect(
      bookPreview(
        book(
          '#Title page',
          'Island',
          'R. Stone',
          '#Copyright',
          'Reprinting this text is prohibited.',
          '#Contents',
          '1. On the road ........ 3',
          '2. A New Home ........ 5',
        ),
      ),
    ).toBeUndefined()
    expect(bookPreview(book('#Chapter I', '#Chapter II', '#Chapter III'))).toBeUndefined()
    expect(
      bookPreview(book('版权所有，未经授权不得转载。', '作者：陈元', '第一章……5', '第二章……8')),
    ).toBeUndefined()
    expect(
      bookPreview(book('Produced by a team of volunteer editors.', 'No part of this text may be copied.')),
    ).toBeUndefined()
    expect(
      bookPreview(book('本书仅供学习与交流，请在下载后删除。', '未經許可，不得擅自複印。')),
    ).toBeUndefined()
    expect(bookPreview(book())).toBeUndefined()
  })
})

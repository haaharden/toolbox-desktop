import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { EditorView } from '@tiptap/pm/view'
import type { Node as PMNode } from '@tiptap/pm/model'

export const headingFoldKey = new PluginKey<Set<number>>('toolboxHeadingFold')

interface FoldRange {
  headingPos: number
  headingEnd: number
  level: number
  hiddenBlocks: Array<{ pos: number; end: number }>
}

function computeFoldRanges(doc: PMNode): FoldRange[] {
  const top: Array<{ node: PMNode; pos: number; end: number }> = []
  doc.forEach((child, offset) => {
    top.push({ node: child, pos: offset, end: offset + child.nodeSize })
  })
  const ranges: FoldRange[] = []
  for (let i = 0; i < top.length; i++) {
    const item = top[i]!
    if (item.node.type.name !== 'heading') continue
    const level = Number(item.node.attrs.level || 1)
    const hiddenBlocks: Array<{ pos: number; end: number }> = []
    for (let j = i + 1; j < top.length; j++) {
      const next = top[j]!
      if (next.node.type.name === 'heading' && Number(next.node.attrs.level || 1) <= level) break
      hiddenBlocks.push({ pos: next.pos, end: next.end })
    }
    if (hiddenBlocks.length) {
      ranges.push({ headingPos: item.pos, headingEnd: item.end, level, hiddenBlocks })
    }
  }
  return ranges
}

export function toggleFoldAt(view: EditorView, headingPos: number) {
  view.dispatch(view.state.tr.setMeta(headingFoldKey, { type: 'toggle', pos: headingPos }))
}

export function unfoldForPos(view: EditorView, targetPos: number) {
  view.dispatch(view.state.tr.setMeta(headingFoldKey, { type: 'reveal', pos: targetPos }))
}

export function setFoldAll(view: EditorView, fold: boolean) {
  view.dispatch(view.state.tr.setMeta(headingFoldKey, { type: fold ? 'foldAll' : 'unfoldAll' }))
}

export const HeadingFold = Extension.create({
  name: 'headingFold',

  addProseMirrorPlugins() {
    return [
      new Plugin<Set<number>>({
        key: headingFoldKey,
        state: {
          init: () => new Set<number>(),
          apply(tr, folded, _oldState, newState) {
            const mapped = new Set<number>()
            for (const pos of folded) {
              const nextPos = tr.mapping.map(pos)
              const node = newState.doc.nodeAt(nextPos)
              if (node && node.type.name === 'heading') mapped.add(nextPos)
            }
            const meta = tr.getMeta(headingFoldKey) as { type: string; pos?: number } | undefined
            if (!meta) return mapped
            if (meta.type === 'toggle' && typeof meta.pos === 'number') {
              if (mapped.has(meta.pos)) mapped.delete(meta.pos)
              else mapped.add(meta.pos)
            } else if (meta.type === 'foldAll') {
              for (const r of computeFoldRanges(newState.doc)) mapped.add(r.headingPos)
            } else if (meta.type === 'unfoldAll') {
              mapped.clear()
            } else if (meta.type === 'reveal' && typeof meta.pos === 'number') {
              for (const r of computeFoldRanges(newState.doc)) {
                if (mapped.has(r.headingPos) && r.hiddenBlocks.some(b => meta.pos! >= b.pos && meta.pos! <= b.end)) {
                  mapped.delete(r.headingPos)
                }
              }
            }
            return mapped
          },
        },
        props: {
          decorations(state) {
            const folded = headingFoldKey.getState(state)
            if (!folded) return null
            const ranges = computeFoldRanges(state.doc)
            const decos: Decoration[] = []
            const hiddenSet = new Set<number>()

            for (const r of ranges) {
              const isFolded = folded.has(r.headingPos)
              decos.push(
                Decoration.widget(
                  r.headingPos + 1,
                  view => {
                    const btn = document.createElement('button')
                    btn.type = 'button'
                    btn.className = 'te-fold-btn te-ui-chrome' + (isFolded ? ' folded' : '')
                    btn.setAttribute('data-te-ui', '1')
                    btn.contentEditable = 'false'
                    btn.title = isFolded ? '展开章节' : '折叠章节'
                    btn.setAttribute('aria-label', btn.title)
                    btn.textContent = isFolded ? '▸' : '▾'
                    btn.onmousedown = e => {
                      e.preventDefault()
                      e.stopPropagation()
                    }
                    btn.onclick = e => {
                      e.preventDefault()
                      e.stopPropagation()
                      toggleFoldAt(view, r.headingPos)
                    }
                    return btn
                  },
                  { side: -1, key: `fold-${r.headingPos}-${isFolded ? 1 : 0}` },
                ),
              )

              if (isFolded) {
                decos.push(
                  Decoration.widget(
                    r.headingEnd - 1,
                    view => {
                      const pill = document.createElement('button')
                      pill.type = 'button'
                      pill.className = 'te-fold-pill te-ui-chrome'
                      pill.setAttribute('data-te-ui', '1')
                      pill.contentEditable = 'false'
                      pill.textContent = `… 已折叠 ${r.hiddenBlocks.length} 块`
                      pill.onmousedown = e => {
                        e.preventDefault()
                        e.stopPropagation()
                      }
                      pill.onclick = e => {
                        e.preventDefault()
                        e.stopPropagation()
                        toggleFoldAt(view, r.headingPos)
                      }
                      return pill
                    },
                    { side: 1, key: `fold-pill-${r.headingPos}-${r.hiddenBlocks.length}` },
                  ),
                )
                for (const b of r.hiddenBlocks) hiddenSet.add(b.pos)
              }
            }

            for (const r of ranges) {
              for (const b of r.hiddenBlocks) {
                if (hiddenSet.has(b.pos)) {
                  decos.push(Decoration.node(b.pos, b.end, { class: 'te-folded-block' }))
                }
              }
            }

            return DecorationSet.create(state.doc, decos)
          },
        },
      }),
    ]
  },
})

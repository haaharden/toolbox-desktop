import { Node, mergeAttributes } from '@tiptap/core'
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import type { EditorView } from '@tiptap/pm/view'
import { isLocalBlobRef, isLocalImageDataUri, isManagedBlobUrl, toBlobUrl, toDataUri } from '../blobPool'

export interface FigureImageOptions {
  onOpenLightbox?: (src: string, alt: string, caption: string) => void
  onToast?: (message: string) => void
}

export type FigureCaretSide = 'none' | 'left' | 'right'

interface FigureCaretState {
  pos: number | null
  side: FigureCaretSide
}

export const figureCaretKey = new PluginKey<FigureCaretState>('toolboxFigureCaret')

export function setFigureCaret(view: EditorView, pos: number, side: FigureCaretSide) {
  let tr = view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos))
  tr = tr.setMeta(figureCaretKey, { pos, side })
  view.dispatch(tr.scrollIntoView())
  view.focus()
}

export function getFigureCaret(view: EditorView): FigureCaretState {
  const st = figureCaretKey.getState(view.state)
  if (!st || st.pos === null) return { pos: null, side: 'none' }
  const sel = view.state.selection
  if (!(sel instanceof NodeSelection) || sel.from !== st.pos) return { pos: null, side: 'none' }
  return st
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    figureImage: {
      insertFigureImage: (attrs: {
        src: string
        alt?: string
        width?: string | null
        align?: 'left' | 'center' | 'full'
        caption?: string
      }) => ReturnType
    }
  }
}

function validImageSrc(src: string | null | undefined): string {
  if (!src) return ''
  if (isManagedBlobUrl(src)) return src
  if (isLocalBlobRef(src) || isLocalImageDataUri(src)) return toBlobUrl(src)
  return ''
}

function validAlign(align: string | null | undefined): 'left' | 'center' | 'full' {
  return align === 'left' || align === 'full' ? align : 'center'
}

function validWidth(width: string | null | undefined): string | null {
  if (!width) return null
  const m = /^(100|[2-9]\d)%$/.exec(width.trim())
  return m ? `${m[1]}%` : null
}

function findEnclosingListItem($pos: ReturnType<Editor['state']['doc']['resolve']>) {
  for (let d = $pos.depth; d > 0; d--) {
    const name = $pos.node(d).type.name
    if (name === 'listItem' || name === 'taskItem') return { depth: d, node: $pos.node(d) }
  }
  return null
}

function insertEditableBlockAfterFigure(editor: Editor, figPos: number, figSize: number, preferParagraphInList = false) {
  const { state, view } = editor
  const { schema, doc } = state
  const paragraphType = schema.nodes.paragraph
  if (!paragraphType) return false

  const $fig = doc.resolve(figPos)
  const itemInfo = findEnclosingListItem($fig)
  const after = figPos + figSize

  // Inside a list item: Enter naturally continues with the next sibling list item (Feishu/Notion behavior);
  // Shift+Enter (preferParagraphInList) inserts a continuation paragraph inside the same list item.
  if (itemInfo && !preferParagraphInList) {
    const itemType = itemInfo.node.type
    const itemAfter = $fig.after(itemInfo.depth)
    const attrs = itemType.name === 'taskItem' ? { checked: false } : null
    const newItem = itemType.create(attrs, paragraphType.create())
    const tr = state.tr.insert(itemAfter, newItem)
    // Inside listItem -> paragraph -> text offset is +2
    tr.setSelection(TextSelection.create(tr.doc, itemAfter + 2))
    view.dispatch(tr.scrollIntoView())
    view.focus()
    return true
  }

  const nextNode = after < doc.content.size ? doc.nodeAt(after) : null
  if (preferParagraphInList && itemInfo) {
    const tr = state.tr.insert(after, paragraphType.create())
    tr.setSelection(TextSelection.create(tr.doc, after + 1))
    view.dispatch(tr.scrollIntoView())
    view.focus()
    return true
  }

  // At top level or when followed by another figure/block: insert a fresh editable paragraph right below.
  if (nextNode && nextNode.type === paragraphType && nextNode.content.size === 0) {
    const tr = state.tr.setSelection(TextSelection.create(doc, after + 1))
    view.dispatch(tr.scrollIntoView())
    view.focus()
    return true
  }
  const tr = state.tr.insert(after, paragraphType.create())
  tr.setSelection(TextSelection.create(tr.doc, after + 1))
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

function insertEditableBlockBeforeFigure(editor: Editor, figPos: number) {
  const { state, view } = editor
  const { schema, doc } = state
  const paragraphType = schema.nodes.paragraph
  if (!paragraphType) return false

  const $fig = doc.resolve(figPos)
  const itemInfo = findEnclosingListItem($fig)
  if (itemInfo) {
    const itemBefore = $fig.before(itemInfo.depth)
    const itemType = itemInfo.node.type
    const attrs = itemType.name === 'taskItem' ? { checked: false } : null
    const newItem = itemType.create(attrs, paragraphType.create())
    const tr = state.tr.insert(itemBefore, newItem)
    tr.setSelection(TextSelection.create(tr.doc, itemBefore + 2))
    view.dispatch(tr.scrollIntoView())
    view.focus()
    return true
  }

  const tr = state.tr.insert(figPos, paragraphType.create())
  tr.setSelection(TextSelection.create(tr.doc, figPos + 1))
  view.dispatch(tr.scrollIntoView())
  view.focus()
  return true
}

export function openGlobalLightbox(src: string, alt: string, caption: string) {
  document.querySelector('.te-lightbox')?.remove()
  const overlay = document.createElement('div')
  overlay.className = 'te-lightbox te-ui-chrome'
  overlay.setAttribute('role', 'dialog')
  overlay.setAttribute('aria-modal', 'true')
  overlay.setAttribute('aria-label', caption || alt || '图片预览')

  let scale = 1
  let tx = 0
  let ty = 0
  let dragging = false
  let startX = 0
  let startY = 0

  const bar = document.createElement('div')
  bar.className = 'te-lb-bar'

  const title = document.createElement('span')
  title.className = 'te-lb-title'
  title.textContent = caption || alt || '图片预览'

  const controls = document.createElement('div')
  controls.className = 'te-lb-controls'

  const stage = document.createElement('div')
  stage.className = 'te-lb-stage'

  const img = document.createElement('img')
  img.src = src
  img.alt = alt || ''
  img.draggable = false

  const pct = document.createElement('span')
  pct.className = 'te-lb-pct'
  pct.textContent = '适应'

  const applyTransform = () => {
    img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`
    pct.textContent = scale === 1 ? '适应' : `${Math.round(scale * 100)}%`
    stage.style.cursor = scale > 1 ? (dragging ? 'grabbing' : 'grab') : 'zoom-in'
  }

  const mkBtn = (label: string, onClick: () => void) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = label
    b.onclick = e => {
      e.stopPropagation()
      onClick()
    }
    return b
  }

  const close = () => {
    window.removeEventListener('keydown', onKey, true)
    overlay.remove()
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === '+' || e.key === '=') {
      scale = Math.min(5, +(scale * 1.25).toFixed(2))
      applyTransform()
    } else if (e.key === '-') {
      scale = Math.max(0.4, +(scale / 1.25).toFixed(2))
      if (scale <= 1) {
        tx = 0
        ty = 0
      }
      applyTransform()
    } else if (e.key === '0') {
      scale = 1
      tx = 0
      ty = 0
      applyTransform()
    }
  }

  controls.append(
    mkBtn('−', () => {
      scale = Math.max(0.4, +(scale / 1.25).toFixed(2))
      if (scale <= 1) {
        tx = 0
        ty = 0
      }
      applyTransform()
    }),
    pct,
    mkBtn('＋', () => {
      scale = Math.min(5, +(scale * 1.25).toFixed(2))
      applyTransform()
    }),
    mkBtn('1:1', () => {
      if (img.naturalWidth && img.clientWidth) {
        scale = Math.max(1, Math.min(4, +(img.naturalWidth / img.clientWidth).toFixed(2)))
      } else {
        scale = 1.8
      }
      tx = 0
      ty = 0
      applyTransform()
    }),
    mkBtn('适应', () => {
      scale = 1
      tx = 0
      ty = 0
      applyTransform()
    }),
    mkBtn('关闭', close),
  )

  bar.append(title, controls)
  stage.append(img)
  overlay.append(bar, stage)

  stage.addEventListener(
    'wheel',
    e => {
      e.preventDefault()
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
      scale = Math.max(0.4, Math.min(5, +(scale * factor).toFixed(2)))
      if (scale <= 1) {
        tx = 0
        ty = 0
      }
      applyTransform()
    },
    { passive: false },
  )

  stage.addEventListener('pointerdown', e => {
    if (e.target === stage && scale <= 1) {
      close()
      return
    }
    if (scale <= 1) return
    dragging = true
    startX = e.clientX - tx
    startY = e.clientY - ty
    stage.setPointerCapture(e.pointerId)
    applyTransform()
  })

  stage.addEventListener('pointermove', e => {
    if (!dragging) return
    tx = e.clientX - startX
    ty = e.clientY - startY
    applyTransform()
  })

  stage.addEventListener('pointerup', () => {
    dragging = false
    applyTransform()
  })

  img.addEventListener('dblclick', e => {
    e.stopPropagation()
    if (scale === 1) {
      scale = 2
    } else {
      scale = 1
      tx = 0
      ty = 0
    }
    applyTransform()
  })

  window.addEventListener('keydown', onKey, true)
  document.body.append(overlay)
  applyTransform()
}

export const FigureImage = Node.create<FigureImageOptions>({
  name: 'figureImage',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  isolating: false,

  addOptions() {
    return {
      onOpenLightbox: openGlobalLightbox,
      onToast: undefined,
    }
  },

  addAttributes() {
    return {
      src: { default: '' },
      alt: { default: '' },
      width: { default: null },
      align: { default: 'center' },
      caption: { default: '' },
    }
  },

  parseHTML() {
    return [
      {
        tag: 'figure',
        getAttrs: dom => {
          if (!(dom instanceof HTMLElement)) return false
          const img = dom.querySelector('img')
          if (!img) return false
          const src = validImageSrc(img.getAttribute('src'))
          if (!src) return false
          const caption = dom.querySelector('figcaption')?.textContent?.trim() || ''
          return {
            src,
            alt: img.getAttribute('alt') || '',
            width: validWidth(dom.getAttribute('data-width') || img.getAttribute('data-width')),
            align: validAlign(dom.getAttribute('data-align')),
            caption,
          }
        },
      },
      {
        tag: 'img[src]',
        getAttrs: dom => {
          if (!(dom instanceof HTMLElement)) return false
          if (dom.closest('figure')) return false
          const src = validImageSrc(dom.getAttribute('src'))
          if (!src) return false
          return {
            src,
            alt: dom.getAttribute('alt') || '',
            width: validWidth(dom.getAttribute('data-width')),
            align: dom.closest('li') ? 'left' : 'center',
            caption: '',
          }
        },
      },
    ]
  },

  renderHTML({ HTMLAttributes }) {
    const src = toDataUri(HTMLAttributes.src) || HTMLAttributes.src || ''
    const alt = String(HTMLAttributes.alt || '')
    const align = validAlign(HTMLAttributes.align)
    const width = validWidth(HTMLAttributes.width)
    const caption = String(HTMLAttributes.caption || '').trim()

    const figAttrs: Record<string, string> = { 'data-align': align }
    if (width) figAttrs['data-width'] = width

    const children: unknown[] = [['img', mergeAttributes({ src, alt })]]
    if (caption) children.push(['figcaption', {}, caption])
    return ['figure', figAttrs, ...children] as [string, Record<string, string>, ...unknown[]]
  },

  addCommands() {
    return {
      insertFigureImage:
        attrs =>
        ({ state, dispatch }) => {
          const src = validImageSrc(attrs.src)
          if (!src) return false
          const figureType = state.schema.nodes.figureImage
          const paragraphType = state.schema.nodes.paragraph
          if (!figureType || !paragraphType) return false

          let { tr } = state
          const { selection } = state
          const { $from } = selection

          // If another figure is currently selected (e.g. right/left caret on an image), insert right next to it!
          if (selection instanceof NodeSelection && selection.node.type === figureType) {
            const caretState = figureCaretKey.getState(state)
            const inList = Boolean(findEnclosingListItem($from))
            const node = figureType.create({
              src,
              alt: attrs.alt || '图片',
              width: validWidth(attrs.width ?? null),
              align: validAlign(attrs.align ?? (inList ? 'left' : 'center')),
              caption: attrs.caption || '',
            })
            const insertAt = caretState?.side === 'left' ? selection.from : selection.to
            tr = tr.insert(insertAt, node)
            tr = tr.setSelection(NodeSelection.create(tr.doc, insertAt))
            tr = tr.setMeta(figureCaretKey, { pos: insertAt, side: 'right' })
            if (dispatch) dispatch(tr.scrollIntoView())
            return true
          }

          // First-class attached images inside lists (Feishu / Notion behavior):
          // Keep the image indented inside the current list item with NO extra bullet and NO list truncation!
          const itemInfo = findEnclosingListItem($from)
          if (itemInfo) {
            const node = figureType.create({
              src,
              alt: attrs.alt || '图片',
              width: validWidth(attrs.width ?? null),
              align: validAlign(attrs.align ?? 'left'),
              caption: attrs.caption || '',
            })
            const listDepth = itemInfo.depth - 1
            const itemIndex = $from.index(listDepth)
            const isEmptyItem = itemInfo.node.textContent.trim().length === 0 && itemInfo.node.childCount === 1

            if (isEmptyItem && itemIndex > 0) {
              // Empty bullet created right after "• Zephyr" -> attach image cleanly to previous bullet ("• Zephyr")!
              const itemStart = $from.before(itemInfo.depth)
              const itemEnd = $from.after(itemInfo.depth)
              const prevItemEnd = itemStart - 1 // end inside previous listItem
              tr = tr.delete(itemStart, itemEnd)
              tr = tr.insert(prevItemEnd, node)
              tr = tr.setSelection(NodeSelection.create(tr.doc, prevItemEnd))
              tr = tr.setMeta(figureCaretKey, { pos: prevItemEnd, side: 'right' })
            } else if (isEmptyItem && itemIndex === 0 && $from.node(listDepth).childCount === 1) {
              // Sole empty item in a 1-item list -> replace empty list with clean top-level figure + paragraph
              const listStart = $from.before(listDepth)
              const listEnd = $from.after(listDepth)
              const topNode = figureType.create({
                src,
                alt: attrs.alt || '图片',
                width: validWidth(attrs.width ?? null),
                align: validAlign(attrs.align ?? 'center'),
                caption: attrs.caption || '',
              })
              tr = tr.replaceWith(listStart, listEnd, [topNode, paragraphType.create()])
              tr = tr.setSelection(NodeSelection.create(tr.doc, listStart))
              tr = tr.setMeta(figureCaretKey, { pos: listStart, side: 'right' })
            } else {
              // Current list item has text -> attach figure cleanly right below the current paragraph inside this <li>!
              const insertAt = $from.depth > itemInfo.depth ? $from.after($from.depth) : $from.after(itemInfo.depth) - 1
              tr = tr.insert(insertAt, node)
              tr = tr.setSelection(NodeSelection.create(tr.doc, insertAt))
              tr = tr.setMeta(figureCaretKey, { pos: insertAt, side: 'right' })
            }
            if (dispatch) dispatch(tr.scrollIntoView())
            return true
          }

          // Standard top-level / container insertion: place figure + trailing paragraph if needed, land right-side caret!
          const node = figureType.create({
            src,
            alt: attrs.alt || '图片',
            width: validWidth(attrs.width ?? null),
            align: validAlign(attrs.align ?? 'center'),
            caption: attrs.caption || '',
          })
          const endOfBlock = $from.depth > 0 ? $from.after($from.depth) : $from.pos
          const emptyPara = $from.parent.type === paragraphType && $from.parent.content.size === 0
          if (emptyPara && $from.depth === 1) {
            const from = $from.before(1)
            const to = $from.after(1)
            tr = tr.replaceWith(from, to, [node, paragraphType.create()])
            tr = tr.setSelection(NodeSelection.create(tr.doc, from))
            tr = tr.setMeta(figureCaretKey, { pos: from, side: 'right' })
          } else {
            tr = tr.insert(endOfBlock, [node, paragraphType.create()])
            tr = tr.setSelection(NodeSelection.create(tr.doc, endOfBlock))
            tr = tr.setMeta(figureCaretKey, { pos: endOfBlock, side: 'right' })
          }

          if (dispatch) dispatch(tr.scrollIntoView())
          return true
        },
    }
  },

  addProseMirrorPlugins() {
    const extName = this.name
    const editorRef = this.editor
    return [
      new Plugin<FigureCaretState>({
        key: figureCaretKey,
        state: {
          init: () => ({ pos: null, side: 'none' }),
          apply(tr, prev, _oldState, newState) {
            const meta = tr.getMeta(figureCaretKey) as FigureCaretState | undefined
            if (meta) return meta
            const sel = newState.selection
            if (sel instanceof NodeSelection && sel.node.type.name === extName) {
              if (prev.pos !== null) {
                const mapped = tr.mapping.map(prev.pos)
                if (mapped === sel.from) return { pos: mapped, side: prev.side }
              }
              return { pos: sel.from, side: 'none' }
            }
            return { pos: null, side: 'none' }
          },
        },
        props: {
          handleKeyDown(view, event) {
            const sel = view.state.selection
            if (!(sel instanceof NodeSelection) || sel.node.type.name !== extName) return false
            if (!editorRef.isEditable) return false

            const caret = getFigureCaret(view)
            const side = caret.side
            const isMod = event.ctrlKey || event.metaKey || event.altKey

            // Printable character or IME composition start ("Process" / keyCode 229) on an image:
            // NEVER destroy/overwrite the image! Seamlessly create/focus the adjacent line so typing & Chinese IME flow naturally!
            if (!isMod && (event.key.length === 1 || event.key === 'Process' || event.keyCode === 229)) {
              if (side === 'left') {
                insertEditableBlockBeforeFigure(editorRef, sel.from)
              } else {
                const inList = Boolean(findEnclosingListItem(view.state.doc.resolve(sel.from)))
                insertEditableBlockAfterFigure(editorRef, sel.from, sel.node.nodeSize, inList)
              }
              // Let the browser's keystroke / IME composition land naturally in the newly focused text block!
              return false
            }
            return false
          },
        },
      }),
    ]
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const caret = getFigureCaret(editor.view)
          if (caret.side === 'left') return insertEditableBlockBeforeFigure(editor, selection.from)
          return insertEditableBlockAfterFigure(editor, selection.from, selection.node.nodeSize, false)
        }
        // Inside a listItem: if cursor is at the end of a text paragraph immediately followed by an attached figureImage,
        // keep the figure attached to this bullet and open a clean sibling bullet below the figure (or let empty-p exit cleanly).
        if (selection.empty) {
          const { $from } = selection
          const itemInfo = findEnclosingListItem($from)
          if (itemInfo && $from.depth === itemInfo.depth + 1 && $from.parent.type.name === 'paragraph') {
            const idx = $from.index(itemInfo.depth)
            const nextChild = idx + 1 < itemInfo.node.childCount ? itemInfo.node.child(idx + 1) : null
            if (nextChild && nextChild.type.name === this.name && $from.parentOffset === $from.parent.content.size) {
              const paraType = editor.state.schema.nodes.paragraph!
              const afterPara = $from.after($from.depth)
              const tr = editor.state.tr.insert(afterPara, paraType.create())
              tr.setSelection(TextSelection.create(tr.doc, afterPara + 1))
              editor.view.dispatch(tr.scrollIntoView())
              return true
            }
          }
        }
        void doc
        return false
      },
      'Shift-Enter': ({ editor }) => {
        const { selection } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          return insertEditableBlockAfterFigure(editor, selection.from, selection.node.nodeSize, true)
        }
        return false
      },
      'Mod-Enter': ({ editor }) => {
        const { selection } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          return insertEditableBlockAfterFigure(editor, selection.from, selection.node.nodeSize, false)
        }
        return false
      },
      ArrowRight: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const caret = getFigureCaret(editor.view)
          if (caret.side === 'left' || caret.side === 'none') {
            setFigureCaret(editor.view, selection.from, 'right')
            return true
          }
          // Already on right caret -> move into next block cleanly
          const after = selection.to
          if (after < doc.content.size) {
            const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(after), 1))
            editor.view.dispatch(tr.scrollIntoView())
            return true
          }
          return insertEditableBlockAfterFigure(editor, selection.from, selection.node.nodeSize, false)
        }
        // Moving right from the very end of a paragraph immediately before a figure -> land on figure's left caret!
        if (selection.empty) {
          const { $from } = selection
          if ($from.parentOffset === $from.parent.content.size && $from.depth >= 1) {
            const after = $from.after($from.depth)
            const nextNode = after < doc.content.size ? doc.nodeAt(after) : null
            if (nextNode && nextNode.type.name === this.name) {
              setFigureCaret(editor.view, after, 'left')
              return true
            }
          }
        }
        return false
      },
      ArrowLeft: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const caret = getFigureCaret(editor.view)
          if (caret.side === 'right' || caret.side === 'none') {
            setFigureCaret(editor.view, selection.from, 'left')
            return true
          }
          // Already on left caret -> move into previous block cleanly
          if (selection.from > 0) {
            const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(selection.from), -1))
            editor.view.dispatch(tr.scrollIntoView())
            return true
          }
          return true
        }
        // Moving left from the very start of a paragraph immediately after a figure -> land on figure's right caret!
        if (selection.empty) {
          const { $from } = selection
          if ($from.parentOffset === 0 && $from.depth >= 1) {
            const before = $from.before($from.depth)
            if (before > 0) {
              const prevNode = doc.resolve(before).nodeBefore
              if (prevNode && prevNode.type.name === this.name) {
                setFigureCaret(editor.view, before - prevNode.nodeSize, 'right')
                return true
              }
            }
          }
        }
        return false
      },
      ArrowDown: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const after = selection.to
          if (after < doc.content.size) {
            const nextNode = doc.nodeAt(after)
            if (nextNode && nextNode.type.name === this.name) {
              setFigureCaret(editor.view, after, 'right')
              return true
            }
            const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(after), 1))
            editor.view.dispatch(tr.scrollIntoView())
            return true
          }
          return insertEditableBlockAfterFigure(editor, selection.from, selection.node.nodeSize, false)
        }
        return false
      },
      ArrowUp: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          if (selection.from > 0) {
            const prevNode = doc.resolve(selection.from).nodeBefore
            if (prevNode && prevNode.type.name === this.name) {
              setFigureCaret(editor.view, selection.from - prevNode.nodeSize, 'right')
              return true
            }
            const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(selection.from), -1))
            editor.view.dispatch(tr.scrollIntoView())
            return true
          }
        }
        return false
      },
      Backspace: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const caret = getFigureCaret(editor.view)
          if (caret.side === 'left') {
            // Left-side Backspace moves to the line above rather than deleting the image ahead
            if (selection.from > 0) {
              const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(selection.from), -1))
              editor.view.dispatch(tr.scrollIntoView())
            }
            return true
          }
          // Selected or right-side caret -> delete the image immediately and place cursor right before it!
          const pos = selection.from
          const tr = editor.state.tr.delete(selection.from, selection.to)
          tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1))
          editor.view.dispatch(tr.scrollIntoView())
          return true
        }
        if (!selection.empty) return false
        const { $from } = selection
        // Cursor at start of a block immediately after a figureImage -> land on figure's right-side caret!
        if ($from.parentOffset === 0 && $from.depth >= 1) {
          const beforePos = $from.before($from.depth)
          if (beforePos > 0) {
            const prevNode = doc.resolve(beforePos).nodeBefore
            if (prevNode && prevNode.type.name === this.name) {
              const figPos = beforePos - prevNode.nodeSize
              // If current block is an empty paragraph and not the sole block, clean it up while landing right-side caret on image!
              if ($from.parent.type.name === 'paragraph' && $from.parent.content.size === 0 && $from.depth === 1 && doc.childCount > 2) {
                let tr = editor.state.tr.delete(beforePos, $from.after($from.depth))
                tr = tr.setSelection(NodeSelection.create(tr.doc, figPos))
                tr = tr.setMeta(figureCaretKey, { pos: figPos, side: 'right' })
                editor.view.dispatch(tr.scrollIntoView())
                return true
              }
              setFigureCaret(editor.view, figPos, 'right')
              return true
            }
          }
        }
        return false
      },
      Delete: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const caret = getFigureCaret(editor.view)
          if (caret.side === 'right') {
            // Right-side Delete moves forward into the next block
            if (selection.to < doc.content.size) {
              const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(selection.to), 1))
              editor.view.dispatch(tr.scrollIntoView())
            }
            return true
          }
          // Selected or left-side caret -> delete the image immediately!
          const pos = selection.from
          const tr = editor.state.tr.delete(selection.from, selection.to)
          tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), 1))
          editor.view.dispatch(tr.scrollIntoView())
          return true
        }
        if (!selection.empty) return false
        const { $from } = selection
        if ($from.parentOffset === $from.parent.content.size && $from.depth >= 1) {
          const afterPos = $from.after($from.depth)
          if (afterPos < doc.content.size) {
            const nextNode = doc.nodeAt(afterPos)
            if (nextNode && nextNode.type.name === this.name) {
              setFigureCaret(editor.view, afterPos, 'left')
              return true
            }
          }
        }
        return false
      },
    }
  },

  addNodeView() {
    const extOptions = this.options
    return ({ node: initialNode, view, getPos, editor }) => {
      let node = initialNode

      const dom = document.createElement('div')
      dom.className = 'te-fig-block'
      dom.setAttribute('data-figure-block', '1')

      const row = document.createElement('div')
      row.className = 'te-fig-row'

      const leftGutter = document.createElement('div')
      leftGutter.className = 'te-fig-side te-fig-side-l te-ui-chrome'
      leftGutter.setAttribute('data-te-ui', '1')
      leftGutter.title = '点击将光标放在图片左侧'

      const leftCaret = document.createElement('span')
      leftCaret.className = 'te-fig-caret te-fig-caret-l te-ui-chrome'
      leftCaret.setAttribute('data-te-ui', '1')

      const rightGutter = document.createElement('div')
      rightGutter.className = 'te-fig-side te-fig-side-r te-ui-chrome'
      rightGutter.setAttribute('data-te-ui', '1')
      rightGutter.title = '点击将光标放在图片右侧（回车换行 / 退格删图）'

      const rightCaret = document.createElement('span')
      rightCaret.className = 'te-fig-caret te-fig-caret-r te-ui-chrome'
      rightCaret.setAttribute('data-te-ui', '1')

      const figure = document.createElement('figure')
      figure.className = 'te-fig-card'

      const toolbar = document.createElement('div')
      toolbar.className = 'te-fig-toolbar te-ui-chrome'
      toolbar.setAttribute('data-te-ui', '1')
      toolbar.contentEditable = 'false'

      const imgWrap = document.createElement('div')
      imgWrap.className = 'te-fig-media'

      const img = document.createElement('img')
      img.draggable = false

      const leftHandle = document.createElement('div')
      leftHandle.className = 'te-fig-handle te-fig-handle-l te-ui-chrome'
      leftHandle.setAttribute('data-te-ui', '1')
      leftHandle.title = '拖动缩放宽度'

      const rightHandle = document.createElement('div')
      rightHandle.className = 'te-fig-handle te-fig-handle-r te-ui-chrome'
      rightHandle.setAttribute('data-te-ui', '1')
      rightHandle.title = '拖动缩放宽度'

      const badge = document.createElement('span')
      badge.className = 'te-fig-size-badge te-ui-chrome'
      badge.setAttribute('data-te-ui', '1')
      badge.hidden = true

      const caption = document.createElement('figcaption')
      caption.className = 'te-fig-caption'
      caption.setAttribute('data-placeholder', '添加图片说明…')

      // Clickable after-image strip so clicking immediately below an image ALWAYS focuses below
      const afterStrip = document.createElement('div')
      afterStrip.className = 'te-fig-after-hit te-ui-chrome'
      afterStrip.setAttribute('data-te-ui', '1')
      afterStrip.title = '点击在图片下方继续输入'

      imgWrap.append(toolbar, img, leftHandle, rightHandle, badge)
      figure.append(imgWrap, caption)
      row.append(leftGutter, leftCaret, figure, rightCaret, rightGutter)
      dom.append(row, afterStrip)

      const posOf = () => (typeof getPos === 'function' ? getPos() : undefined)

      const updateAttrs = (patch: Record<string, unknown>) => {
        const pos = posOf()
        if (typeof pos !== 'number' || !editor.isEditable) return
        const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch })
        view.dispatch(tr)
      }

      const focusAfterImage = () => {
        const pos = posOf()
        if (typeof pos !== 'number' || !editor.isEditable) return
        insertEditableBlockAfterFigure(editor, pos, node.nodeSize, false)
      }

      const syncCaretClasses = () => {
        const pos = posOf()
        const st = getFigureCaret(view)
        const activeSide = typeof pos === 'number' && st.pos === pos ? st.side : 'none'
        if (dom.dataset.caret !== activeSide) dom.dataset.caret = activeSide
      }

      // Listen to editor transactions (not only selectionUpdate!) because toggling left <-> right
      // caret keeps NodeSelection at the same pos while changing figureCaretKey plugin state.
      const onSelUpdate = () => syncCaretClasses()
      const onBlur = () => {
        dom.dataset.caret = 'none'
      }
      editor.on('transaction', onSelUpdate)
      editor.on('focus', onSelUpdate)
      editor.on('blur', onBlur)

      leftGutter.addEventListener('mousedown', e => {
        if (!editor.isEditable) return
        e.preventDefault()
        e.stopPropagation()
        const pos = posOf()
        if (typeof pos === 'number') setFigureCaret(view, pos, 'left')
      })

      rightGutter.addEventListener('mousedown', e => {
        if (!editor.isEditable) return
        e.preventDefault()
        e.stopPropagation()
        const pos = posOf()
        if (typeof pos === 'number') setFigureCaret(view, pos, 'right')
      })

      afterStrip.addEventListener('mousedown', e => {
        if (!editor.isEditable) return
        e.preventDefault()
        e.stopPropagation()
        focusAfterImage()
      })

      // Clicking row outside the card also places left/right caret accurately
      row.addEventListener('mousedown', e => {
        if (e.target !== row || !editor.isEditable) return
        e.preventDefault()
        e.stopPropagation()
        const pos = posOf()
        if (typeof pos !== 'number') return
        const rect = figure.getBoundingClientRect()
        setFigureCaret(view, pos, e.clientX >= rect.left + rect.width / 2 ? 'right' : 'left')
      })

      const selectFigure = (e: Event) => {
        if (!editor.isEditable) return
        const pos = posOf()
        if (typeof pos !== 'number') return
        e.stopPropagation()
        setFigureCaret(view, pos, 'none')
      }

      img.addEventListener('click', e => {
        if (!editor.isEditable) {
          e.stopPropagation()
          extOptions.onOpenLightbox?.(node.attrs.src, node.attrs.alt, node.attrs.caption)
          return
        }
        selectFigure(e)
      })

      img.addEventListener('dblclick', e => {
        e.preventDefault()
        e.stopPropagation()
        extOptions.onOpenLightbox?.(node.attrs.src, node.attrs.alt, node.attrs.caption)
      })

      // Resize drag handling (both left & right handles)
      const bindResize = (handle: HTMLElement, side: -1 | 1) => {
        handle.addEventListener('pointerdown', e => {
          if (!editor.isEditable || e.button !== 0) return
          e.preventDefault()
          e.stopPropagation()
          handle.setPointerCapture(e.pointerId)
          const containerW = Math.max(240, dom.clientWidth)
          const startX = e.clientX
          const startW = figure.getBoundingClientRect().width
          const factor = node.attrs.align === 'center' ? 2 : 1
          let pct = Math.round((startW / containerW) * 100)
          badge.hidden = false
          badge.textContent = pct + '%'
          figure.classList.add('te-resizing')

          const onMove = (ev: PointerEvent) => {
            const dx = (ev.clientX - startX) * side * factor
            let next = Math.round(((startW + dx) / containerW) * 100)
            next = Math.max(20, Math.min(100, next))
            for (const snap of [50, 75, 100]) {
              if (Math.abs(next - snap) <= 2) next = snap
            }
            pct = next
            figure.style.width = pct + '%'
            figure.dataset.sized = '1'
            badge.textContent = pct + '%'
          }

          const onEnd = () => {
            handle.removeEventListener('pointermove', onMove)
            handle.removeEventListener('pointerup', onEnd)
            handle.removeEventListener('pointercancel', onEnd)
            figure.classList.remove('te-resizing')
            badge.hidden = true
            updateAttrs({
              width: pct === 100 ? null : `${pct}%`,
              align: pct === 100 ? 'full' : node.attrs.align === 'full' ? 'center' : node.attrs.align,
            })
          }

          handle.addEventListener('pointermove', onMove)
          handle.addEventListener('pointerup', onEnd)
          handle.addEventListener('pointercancel', onEnd)
        })
      }
      bindResize(leftHandle, -1)
      bindResize(rightHandle, 1)

      // Inline caption editing
      caption.addEventListener('mousedown', e => e.stopPropagation())
      caption.addEventListener('click', e => e.stopPropagation())
      caption.addEventListener('keydown', e => {
        e.stopPropagation()
        if (e.key === 'Enter' && !e.isComposing) {
          e.preventDefault()
          caption.blur()
          focusAfterImage()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          caption.textContent = node.attrs.caption || ''
          caption.blur()
        }
      })
      caption.addEventListener('blur', () => {
        const next = (caption.textContent || '').trim()
        if (next !== (node.attrs.caption || '')) updateAttrs({ caption: next })
        syncCaptionVisibility()
      })

      let editingCaption = false
      const syncCaptionVisibility = () => {
        const has = Boolean((node.attrs.caption || '').trim() || editingCaption)
        caption.hidden = !has
        caption.contentEditable = editor.isEditable ? 'true' : 'false'
      }

      const copyImage = async () => {
        try {
          const dataUri = toDataUri(node.attrs.src) || node.attrs.src
          const res = await fetch(dataUri)
          const blob = await res.blob()
          if (blob.type === 'image/png' && navigator.clipboard && 'write' in navigator.clipboard) {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
            extOptions.onToast?.('已复制图片到剪贴板')
            return
          }
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth || img.width
          canvas.height = img.naturalHeight || img.height
          const ctx = canvas.getContext('2d')
          ctx?.drawImage(img, 0, 0)
          const pngBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
          if (pngBlob && navigator.clipboard && 'write' in navigator.clipboard) {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
            extOptions.onToast?.('已复制图片到剪贴板')
          } else {
            extOptions.onToast?.('当前环境不支持直接复制图片')
          }
        } catch {
          extOptions.onToast?.('复制图片失败')
        }
      }

      const buildToolbar = () => {
        toolbar.replaceChildren()
        const mk = (label: string, title: string, active: boolean, onClick: () => void, cls = '') => {
          const b = document.createElement('button')
          b.type = 'button'
          b.className = 'te-fig-btn' + (active ? ' on' : '') + (cls ? ' ' + cls : '')
          b.textContent = label
          b.title = title
          b.onmousedown = e => {
            e.preventDefault()
            e.stopPropagation()
          }
          b.onclick = e => {
            e.preventDefault()
            e.stopPropagation()
            onClick()
          }
          return b
        }

        const align = validAlign(node.attrs.align)
        const width = validWidth(node.attrs.width)

        toolbar.append(
          mk('左', '左对齐', align === 'left', () => updateAttrs({ align: 'left' })),
          mk('中', '居中对齐', align === 'center', () => updateAttrs({ align: 'center' })),
          mk('满', '铺满宽度', align === 'full', () => updateAttrs({ align: 'full', width: null })),
          mk('50%', '宽 50%', width === '50%', () => updateAttrs({ align: align === 'full' ? 'center' : align, width: '50%' })),
          mk('75%', '宽 75%', width === '75%', () => updateAttrs({ align: align === 'full' ? 'center' : align, width: '75%' })),
          mk('原宽', '恢复自然尺寸', !width && align !== 'full', () => updateAttrs({ align: align === 'full' ? 'center' : align, width: null })),
          mk('图注', '添加或编辑图片说明', Boolean(node.attrs.caption), () => {
            editingCaption = true
            caption.hidden = false
            caption.contentEditable = 'true'
            caption.focus()
          }),
          mk('放大', '全屏灯箱查看（支持滚轮缩放）', false, () => {
            extOptions.onOpenLightbox?.(node.attrs.src, node.attrs.alt, node.attrs.caption)
          }),
          mk('复制', '复制图片', false, () => void copyImage()),
          mk('删', '删除图片', false, () => {
            const pos = posOf()
            if (typeof pos !== 'number') return
            const tr = view.state.tr.delete(pos, pos + node.nodeSize)
            view.dispatch(tr)
            view.focus()
          }, 'danger'),
        )
      }

      let lastToolbarSig = ''
      let lastImgSrc = ''
      const syncDom = () => {
        const align = validAlign(node.attrs.align)
        const width = validWidth(node.attrs.width)
        const captionText = node.attrs.caption || ''
        dom.dataset.align = align
        figure.dataset.align = align
        if (align === 'full') {
          figure.style.width = '100%'
          figure.dataset.sized = '1'
        } else if (width) {
          figure.style.width = width
          figure.dataset.sized = '1'
        } else {
          figure.style.width = ''
          delete figure.dataset.sized
        }
        const nextSrc = validImageSrc(node.attrs.src) || node.attrs.src || ''
        if (nextSrc !== lastImgSrc) {
          lastImgSrc = nextSrc
          img.src = nextSrc
        }
        if (img.alt !== (node.attrs.alt || '')) img.alt = node.attrs.alt || ''
        if (document.activeElement !== caption) {
          caption.textContent = captionText
        }
        syncCaptionVisibility()
        syncCaretClasses()
        const sig = `${align}|${width || ''}|${captionText ? 1 : 0}|${editor.isEditable ? 1 : 0}`
        if (sig !== lastToolbarSig) {
          lastToolbarSig = sig
          buildToolbar()
        }
      }

      syncDom()

      return {
        dom,
        selectNode() {
          dom.classList.add('ProseMirror-selectednode')
          syncCaretClasses()
        },
        deselectNode() {
          dom.classList.remove('ProseMirror-selectednode')
          dom.dataset.caret = 'none'
          editingCaption = false
          syncCaptionVisibility()
        },
        update(updatedNode) {
          if (updatedNode.type !== node.type) return false
          node = updatedNode
          syncDom()
          return true
        },
        stopEvent(event) {
          const target = event.target as HTMLElement | null
          if (!target) return false
          if (target.closest('.te-fig-toolbar, .te-fig-caption, .te-fig-handle, .te-fig-after-hit, .te-fig-side')) return true
          return false
        },
        ignoreMutation() {
          return true
        },
        destroy() {
          editor.off('transaction', onSelUpdate)
          editor.off('focus', onSelUpdate)
          editor.off('blur', onBlur)
        },
      }
    }
  },
})

export function insertImageFilesAtSelection(editor: Editor, dataUris: Array<{ src: string; alt: string }>) {
  for (const item of dataUris) {
    editor.commands.insertFigureImage({ src: item.src, alt: item.alt })
  }
}

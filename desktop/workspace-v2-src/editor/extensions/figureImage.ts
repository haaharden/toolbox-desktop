import { Node, mergeAttributes } from '@tiptap/core'
import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { isLocalBlobRef, isLocalImageDataUri, isManagedBlobUrl, toBlobUrl, toDataUri } from '../blobPool'

export interface FigureImageOptions {
  onOpenLightbox?: (src: string, alt: string, caption: string) => void
  onToast?: (message: string) => void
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
            align: 'center',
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

          const node = figureType.create({
            src,
            alt: attrs.alt || '图片',
            width: validWidth(attrs.width ?? null),
            align: validAlign(attrs.align),
            caption: attrs.caption || '',
          })

          let { tr } = state
          const { $from } = state.selection

          // Anti-screenshot-bug: if cursor is inside a listItem or taskItem, insert the block figure
          // cleanly right after the enclosing list (or split out) so the orange bullet marker NEVER floats
          // beside the middle of a tall image, AND always ensure an editable paragraph follows.
          let listDepth = -1
          for (let d = $from.depth; d > 0; d--) {
            const name = $from.node(d).type.name
            if (name === 'bulletList' || name === 'orderedList' || name === 'taskList') {
              listDepth = d
            }
          }

          if (listDepth > 0 && $from.parent.textContent.trim().length === 0 && $from.node(listDepth).childCount > 1) {
            // Empty list item after hitting Enter on "• Zephyr" -> remove empty item, place figure after list!
            const itemDepth = listDepth + 1
            const listEnd = $from.after(listDepth)
            const itemStart = $from.before(itemDepth)
            const itemEnd = $from.after(itemDepth)
            tr = tr.delete(itemStart, itemEnd)
            const insertAt = tr.mapping.map(listEnd)
            const nextPara = paragraphType.create()
            tr = tr.insert(insertAt, [node, nextPara])
            tr = tr.setSelection(TextSelection.create(tr.doc, insertAt + node.nodeSize + 1))
          } else if (listDepth > 0) {
            // Cursor has text in the list item -> place the figure cleanly after the list, followed by a paragraph
            const insertAt = $from.after(listDepth)
            const nextPara = paragraphType.create()
            tr = tr.insert(insertAt, [node, nextPara])
            tr = tr.setSelection(TextSelection.create(tr.doc, insertAt + node.nodeSize + 1))
          } else {
            // Standard top-level / container insertion: insert figure + guaranteed paragraph after
            const endOfBlock = $from.depth > 0 ? $from.after($from.depth) : $from.pos
            const emptyPara = $from.parent.type === paragraphType && $from.parent.content.size === 0
            if (emptyPara && $from.depth === 1) {
              const from = $from.before(1)
              const to = $from.after(1)
              const nextPara = paragraphType.create()
              tr = tr.replaceWith(from, to, [node, nextPara])
              tr = tr.setSelection(TextSelection.create(tr.doc, from + node.nodeSize + 1))
            } else {
              const nextPara = paragraphType.create()
              tr = tr.insert(endOfBlock, [node, nextPara])
              tr = tr.setSelection(TextSelection.create(tr.doc, endOfBlock + node.nodeSize + 1))
            }
          }

          if (dispatch) dispatch(tr.scrollIntoView())
          return true
        },
    }
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { selection, schema } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const after = selection.to
          const tr = editor.state.tr.insert(after, schema.nodes.paragraph!.create())
          tr.setSelection(TextSelection.create(tr.doc, after + 1))
          editor.view.dispatch(tr.scrollIntoView())
          return true
        }
        return false
      },
      'Mod-Enter': ({ editor }) => {
        const { selection, schema } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const after = selection.to
          const tr = editor.state.tr.insert(after, schema.nodes.paragraph!.create())
          tr.setSelection(TextSelection.create(tr.doc, after + 1))
          editor.view.dispatch(tr.scrollIntoView())
          return true
        }
        return false
      },
      Backspace: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
          const pos = selection.from
          const tr = editor.state.tr.delete(selection.from, selection.to)
          tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(pos, tr.doc.content.size)), -1))
          editor.view.dispatch(tr.scrollIntoView())
          return true
        }
        if (!selection.empty) return false
        const { $from } = selection
        // If at the start of an empty paragraph inside a listItem that ALSO contains a figureImage,
        // lift the figureImage out cleanly instead of deadlocking Backspace!
        if ($from.parentOffset === 0 && $from.parent.content.size === 0 && $from.depth >= 2) {
          const parent = $from.node(-1)
          if (parent.type.name === 'listItem' && parent.childCount > 1) {
            const idx = $from.index(-1)
            const nextSib = idx + 1 < parent.childCount ? parent.child(idx + 1) : null
            if (nextSib && nextSib.type.name === this.name) {
              // Lift the whole listItem out of its list or remove the orphan empty paragraph
              if (editor.commands.liftListItem('listItem')) return true
              const figPos = $from.after($from.depth)
              let listDepth = -1
              for (let d = $from.depth; d > 0; d--) {
                const name = $from.node(d).type.name
                if (name === 'bulletList' || name === 'orderedList') listDepth = d
              }
              if (listDepth > 0) {
                const listEnd = $from.after(listDepth)
                const itemStart = $from.before($from.depth - 1)
                const itemEnd = $from.after($from.depth - 1)
                const figCopy = nextSib.copy(nextSib.content)
                let tr = editor.state.tr.delete(figPos, figPos + nextSib.nodeSize)
                const mItemStart = tr.mapping.map(itemStart)
                const mItemEnd = tr.mapping.map(itemEnd)
                if (parent.childCount === 2) {
                  const listNode = tr.doc.nodeAt(tr.mapping.map($from.before(listDepth)))
                  if (listNode && listNode.childCount === 1) {
                    const lStart = tr.mapping.map($from.before(listDepth))
                    const lEnd = tr.mapping.map($from.after(listDepth))
                    tr = tr.replaceWith(lStart, lEnd, [figCopy, editor.state.schema.nodes.paragraph!.create()])
                  } else {
                    tr = tr.delete(mItemStart, mItemEnd)
                    const insertAt = tr.mapping.map(listEnd)
                    tr = tr.insert(insertAt, [figCopy, editor.state.schema.nodes.paragraph!.create()])
                  }
                } else {
                  const insertAt = tr.mapping.map(listEnd)
                  tr = tr.insert(insertAt, [figCopy, editor.state.schema.nodes.paragraph!.create()])
                }
                tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(mItemStart, tr.doc.content.size)), -1))
                editor.view.dispatch(tr.scrollIntoView())
                return true
              }
            }
          }
        }
        // If cursor is at start of a textblock immediately after a figureImage, select the figure cleanly
        if ($from.parentOffset === 0 && $from.depth >= 1) {
          const beforePos = $from.before($from.depth)
          if (beforePos > 0) {
            const $before = doc.resolve(beforePos)
            const prevNode = $before.nodeBefore
            if (prevNode && prevNode.type.name === this.name) {
              const figPos = beforePos - prevNode.nodeSize
              // If current paragraph is empty and not the only block, remove empty paragraph and select figure;
              // otherwise select figure so a second Backspace deletes it.
              const tr = editor.state.tr.setSelection(NodeSelection.create(doc, figPos))
              editor.view.dispatch(tr.scrollIntoView())
              return true
            }
          }
        }
        return false
      },
      Delete: ({ editor }) => {
        const { selection, doc } = editor.state
        if (selection instanceof NodeSelection && selection.node.type.name === this.name) {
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
              const tr = editor.state.tr.setSelection(NodeSelection.create(doc, afterPos))
              editor.view.dispatch(tr.scrollIntoView())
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

      // Clickable after-image strip so clicking immediately below any image ALWAYS places cursor below!
      const afterStrip = document.createElement('div')
      afterStrip.className = 'te-fig-after-hit te-ui-chrome'
      afterStrip.setAttribute('data-te-ui', '1')
      afterStrip.title = '点击在图片后继续输入'

      imgWrap.append(img, leftHandle, rightHandle, badge)
      figure.append(toolbar, imgWrap, caption)
      dom.append(figure, afterStrip)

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
        const after = pos + node.nodeSize
        const doc = view.state.doc
        const nextNode = doc.nodeAt(after)
        if (nextNode && nextNode.type.name === 'paragraph') {
          const tr = view.state.tr.setSelection(TextSelection.create(doc, after + 1))
          view.dispatch(tr)
          view.focus()
        } else {
          const para = view.state.schema.nodes.paragraph!.create()
          const tr = view.state.tr.insert(after, para)
          tr.setSelection(TextSelection.create(tr.doc, after + 1))
          view.dispatch(tr.scrollIntoView())
          view.focus()
        }
      }

      afterStrip.addEventListener('mousedown', e => {
        e.preventDefault()
        e.stopPropagation()
        focusAfterImage()
      })

      // Clicking empty side gutters next to centered/left image focuses before/after cleanly
      dom.addEventListener('mousedown', e => {
        if (e.target !== dom || !editor.isEditable) return
        e.preventDefault()
        const rect = figure.getBoundingClientRect()
        if (e.clientX > rect.right || e.clientY > rect.bottom - 10) {
          focusAfterImage()
        } else {
          const pos = posOf()
          if (typeof pos === 'number') {
            const tr = view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos), -1))
            view.dispatch(tr)
            view.focus()
          }
        }
      })

      const selectFigure = (e: Event) => {
        if (!editor.isEditable) return
        const pos = posOf()
        if (typeof pos !== 'number') return
        e.stopPropagation()
        const tr = view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos))
        view.dispatch(tr)
        view.focus()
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
            next = Math.max(25, Math.min(100, next))
            for (const snap of [50, 75, 100]) {
              if (Math.abs(next - snap) <= 2) next = snap
            }
            pct = next
            figure.style.width = pct + '%'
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
          // Convert non-PNG to PNG via offscreen canvas for universal Windows clipboard support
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
          mk('左', '左对齐', align === 'left', () => updateAttrs({ align: 'left', width: width || '75%' })),
          mk('中', '居中对齐', align === 'center', () => updateAttrs({ align: 'center', width: width || '85%' })),
          mk('满', '铺满宽度', align === 'full', () => updateAttrs({ align: 'full', width: null })),
          mk('50%', '宽 50%', width === '50%', () => updateAttrs({ align: align === 'full' ? 'center' : align, width: '50%' })),
          mk('75%', '宽 75%', width === '75%', () => updateAttrs({ align: align === 'full' ? 'center' : align, width: '75%' })),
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
        figure.style.width = align === 'full' ? '100%' : width || ''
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
        },
        deselectNode() {
          dom.classList.remove('ProseMirror-selectednode')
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
          if (target.closest('.te-fig-toolbar, .te-fig-caption, .te-fig-handle, .te-fig-after-hit')) return true
          return false
        },
        ignoreMutation() {
          return true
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

import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { moveCurrentBlock } from './richFormat'

export interface BlockHandleController {
  hide: () => void
  destroy: () => void
}

export function attachBlockHandle(root: HTMLElement, editor: Editor): BlockHandleController {
  const handle = document.createElement('button')
  handle.type = 'button'
  handle.className = 'te-block-handle te-ui-chrome'
  handle.setAttribute('data-te-ui', '1')
  handle.setAttribute('aria-label', '拖拽移动或操作当前块')
  handle.title = '拖动排序 · 点击打开块操作'
  handle.draggable = true
  handle.hidden = true
  handle.innerHTML = '⋮⋮'

  const menu = document.createElement('div')
  menu.className = 'te-block-menu te-ui-chrome'
  menu.setAttribute('data-te-ui', '1')
  menu.hidden = true

  const dropLine = document.createElement('div')
  dropLine.className = 'te-block-drop te-ui-chrome'
  dropLine.setAttribute('data-te-ui', '1')
  dropLine.hidden = true

  root.append(handle, menu, dropLine)

  let hoveredBlockIndex = -1
  let hoveredDom: HTMLElement | null = null
  let draggingIndex = -1
  let dropTargetIndex = -1
  let rafId = 0
  let lastMouseX = 0
  let lastMouseY = 0
  let lastTarget: EventTarget | null = null

  function topLevelBlocks() {
    const blocks: Array<{ pos: number; end: number; node: ReturnType<typeof editor.state.doc.child>; dom: HTMLElement | null }> = []
    editor.state.doc.forEach((node, offset) => {
      let dom: HTMLElement | null = null
      try {
        const d = editor.view.nodeDOM(offset)
        if (d instanceof HTMLElement) dom = d
      } catch {
        dom = null
      }
      blocks.push({ pos: offset, end: offset + node.nodeSize, node, dom })
    })
    return blocks
  }

  function directBodyChild(el: Element | null): HTMLElement | null {
    const body = editor.view.dom
    let cur: Element | null = el
    while (cur && cur.parentElement !== body) cur = cur.parentElement
    return cur instanceof HTMLElement && cur.parentElement === body ? cur : null
  }

  function resolveBlockIndex(dom: HTMLElement): number {
    const body = editor.view.dom
    let idx = 0
    for (let child = body.firstElementChild; child; child = child.nextElementSibling) {
      if (child === dom) return idx
      idx++
    }
    return -1
  }

  function hide() {
    handle.hidden = true
    menu.hidden = true
    dropLine.hidden = true
    hoveredBlockIndex = -1
    hoveredDom = null
  }

  function openMenu() {
    const blocks = topLevelBlocks()
    const target = blocks[hoveredBlockIndex]
    if (!target || !editor.isEditable) return

    menu.replaceChildren()
    const addAction = (label: string, fn: () => void, cls = '') => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = cls
      b.textContent = label
      b.onmousedown = e => e.preventDefault()
      b.onclick = () => {
        menu.hidden = true
        fn()
      }
      menu.append(b)
    }

    const selectBlockText = () => {
      const doc = editor.state.doc
      const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(target.pos + 1)))
      editor.view.dispatch(tr)
      editor.view.focus()
    }

    if (!['figureImage', 'horizontalRule', 'table'].includes(target.node.type.name)) {
      addAction('转为正文', () => {
        selectBlockText()
        editor.chain().focus().setParagraph().run()
      })
      addAction('转为标题 1', () => {
        selectBlockText()
        editor.chain().focus().setHeading({ level: 1 }).run()
      })
      addAction('转为标题 2', () => {
        selectBlockText()
        editor.chain().focus().setHeading({ level: 2 }).run()
      })
      addAction('转为标题 3', () => {
        selectBlockText()
        editor.chain().focus().setHeading({ level: 3 }).run()
      })
      addAction('转为无序列表', () => {
        selectBlockText()
        editor.chain().focus().toggleBulletList().run()
      })
      addAction('转为有序列表', () => {
        selectBlockText()
        editor.chain().focus().toggleOrderedList().run()
      })
      addAction('转为任务清单', () => {
        selectBlockText()
        editor.chain().focus().toggleTaskList().run()
      })
      addAction('转为引用', () => {
        selectBlockText()
        editor.chain().focus().toggleBlockquote().run()
      })
      addAction('转为提示块', () => {
        selectBlockText()
        editor.chain().focus().setCallout({ kind: 'tip' }).run()
      })
      addAction('转为代码块', () => {
        selectBlockText()
        editor.chain().focus().toggleCodeBlock().run()
      })
    }

    if (hoveredBlockIndex > 0) {
      addAction('上移此块 (Alt+↑)', () => {
        selectBlockText()
        moveCurrentBlock(editor, -1)
      })
    }
    if (hoveredBlockIndex < blocks.length - 1) {
      addAction('下移此块 (Alt+↓)', () => {
        selectBlockText()
        moveCurrentBlock(editor, 1)
      })
    }

    addAction('在下方插入段落', () => {
      const para = editor.state.schema.nodes.paragraph!.create()
      const tr = editor.state.tr.insert(target.end, para)
      tr.setSelection(TextSelection.create(tr.doc, target.end + 1))
      editor.view.dispatch(tr.scrollIntoView())
      editor.view.focus()
    })

    addAction('复制此块', () => {
      const clone = target.node.copy(target.node.content)
      const tr = editor.state.tr.insert(target.end, clone)
      editor.view.dispatch(tr.scrollIntoView())
    })

    addAction(
      '删除此块',
      () => {
        const tr = editor.state.tr.delete(target.pos, target.end)
        editor.view.dispatch(tr)
        editor.view.focus()
        hide()
      },
      'danger',
    )

    menu.hidden = false
    const handleRect = handle.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    menu.style.left = `${Math.max(0, handleRect.left - rootRect.left)}px`
    menu.style.top = `${handleRect.bottom - rootRect.top + 4}px`
  }

  handle.addEventListener('mousedown', e => {
    e.stopPropagation()
  })

  handle.addEventListener('click', e => {
    e.preventDefault()
    e.stopPropagation()
    if (!menu.hidden) {
      menu.hidden = true
      return
    }
    openMenu()
  })

  handle.addEventListener('dragstart', e => {
    if (hoveredBlockIndex < 0 || !editor.isEditable) {
      e.preventDefault()
      return
    }
    draggingIndex = hoveredBlockIndex
    menu.hidden = true
    e.dataTransfer?.setData('application/x-toolbox-block', String(draggingIndex))
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
    const blocks = topLevelBlocks()
    const block = blocks[draggingIndex]
    if (block) {
      try {
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, block.pos)))
      } catch {
        // Non-selectable text block is fine
      }
    }
  })

  handle.addEventListener('dragend', () => {
    draggingIndex = -1
    dropTargetIndex = -1
    dropLine.hidden = true
  })

  // O(1) per-frame block hit-testing via direct DOM ancestry (no full-doc getBoundingClientRect loop).
  const flushHover = () => {
    rafId = 0
    if (!editor.isEditable || !menu.hidden || draggingIndex >= 0) return
    const target = lastTarget instanceof Element ? lastTarget : null
    if (target?.closest('.te-block-handle, .te-block-menu')) return
    let dom = directBodyChild(target)
    if (!dom) {
      const bodyRect = editor.view.dom.getBoundingClientRect()
      if (lastMouseY >= bodyRect.top && lastMouseY <= bodyRect.bottom) {
        const probe = document.elementFromPoint(Math.min(bodyRect.right - 8, bodyRect.left + 16), lastMouseY)
        dom = directBodyChild(probe)
      }
    }
    if (!dom) {
      if (hoveredDom) {
        handle.hidden = true
        hoveredDom = null
        hoveredBlockIndex = -1
      }
      return
    }
    if (dom === hoveredDom && !handle.hidden) return
    const idx = resolveBlockIndex(dom)
    if (idx < 0) return
    hoveredDom = dom
    hoveredBlockIndex = idx
    const r = dom.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    handle.hidden = false
    handle.style.top = `${r.top - rootRect.top + 2}px`
  }

  const onMouseMove = (e: MouseEvent) => {
    if (!editor.isEditable || !menu.hidden || draggingIndex >= 0) return
    if (window.matchMedia('(hover: none)').matches) return
    lastMouseX = e.clientX
    lastMouseY = e.clientY
    lastTarget = e.target
    if (!rafId) rafId = requestAnimationFrame(flushHover)
  }

  const onMouseLeave = () => {
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    if (menu.hidden && draggingIndex < 0) {
      handle.hidden = true
      hoveredBlockIndex = -1
      hoveredDom = null
    }
  }

  const onDragOver = (e: DragEvent) => {
    if (draggingIndex < 0) return
    e.preventDefault()
    e.stopPropagation()
    const blocks = topLevelBlocks()
    const rootRect = root.getBoundingClientRect()
    let targetIdx = blocks.length
    let lineY = rootRect.height - 20
    for (let i = 0; i < blocks.length; i++) {
      const dom = blocks[i]!.dom
      if (!dom) continue
      const r = dom.getBoundingClientRect()
      const mid = r.top + r.height / 2
      if (e.clientY < mid) {
        targetIdx = i
        lineY = r.top - rootRect.top - 1
        break
      }
      lineY = r.bottom - rootRect.top + 1
    }
    dropTargetIndex = targetIdx
    dropLine.hidden = false
    dropLine.style.top = `${lineY}px`
  }

  const onDrop = (e: DragEvent) => {
    if (draggingIndex < 0) return
    e.preventDefault()
    e.stopPropagation()
    const fromIdx = draggingIndex
    const toIdx = dropTargetIndex
    draggingIndex = -1
    dropTargetIndex = -1
    dropLine.hidden = true
    if (toIdx < 0 || toIdx === fromIdx || toIdx === fromIdx + 1) return

    const blocks = topLevelBlocks()
    const src = blocks[fromIdx]
    if (!src) return
    const slice = src.node.copy(src.node.content)
    const targetPos = toIdx >= blocks.length ? editor.state.doc.content.size : blocks[toIdx]!.pos
    let tr = editor.state.tr
    if (toIdx > fromIdx) {
      tr = tr.insert(targetPos, slice)
      tr = tr.delete(src.pos, src.end)
    } else {
      tr = tr.delete(src.pos, src.end)
      tr = tr.insert(targetPos, slice)
    }
    editor.view.dispatch(tr.scrollIntoView())
  }

  const onDocDown = (e: PointerEvent) => {
    if (!menu.hidden && !menu.contains(e.target as Node) && e.target !== handle) {
      menu.hidden = true
    }
  }

  root.addEventListener('mousemove', onMouseMove, { passive: true })
  root.addEventListener('mouseleave', onMouseLeave)
  root.addEventListener('dragover', onDragOver)
  root.addEventListener('drop', onDrop)
  document.addEventListener('pointerdown', onDocDown, true)

  return {
    hide,
    destroy() {
      if (rafId) cancelAnimationFrame(rafId)
      root.removeEventListener('mousemove', onMouseMove)
      root.removeEventListener('mouseleave', onMouseLeave)
      root.removeEventListener('dragover', onDragOver)
      root.removeEventListener('drop', onDrop)
      document.removeEventListener('pointerdown', onDocDown, true)
      handle.remove()
      menu.remove()
      dropLine.remove()
    },
  }
}

import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { moveCurrentBlock } from './richFormat'

export interface BlockHandleOptions {
  onQuickInsert?: () => void
}

export interface BlockHandleController {
  hide: () => void
  destroy: () => void
}

interface TargetInfo {
  pos: number
  end: number
  node: PMNode
  parentDepth: number
  parentPos: number
  parentNode: PMNode
  indexInParent: number
  isListItem: boolean
  isHeading: boolean
  dom: HTMLElement
}

interface DropCandidate {
  target: TargetInfo
  dom: HTMLElement
  rect: DOMRect
}

export function attachBlockHandle(
  root: HTMLElement,
  editor: Editor,
  opts: BlockHandleOptions = {},
): BlockHandleController {
  const gutter = document.createElement('div')
  gutter.className = 'te-gutter-controls te-ui-chrome'
  gutter.setAttribute('data-te-ui', '1')
  gutter.hidden = true

  const addBtn = document.createElement('button')
  addBtn.type = 'button'
  addBtn.className = 'te-block-add te-ui-chrome'
  addBtn.setAttribute('data-te-ui', '1')
  addBtn.setAttribute('aria-label', '在下方插入块')
  addBtn.title = '点击在下方插入块 · Alt+点击在上方插入'
  addBtn.textContent = '+'

  const handle = document.createElement('button')
  handle.type = 'button'
  handle.className = 'te-block-handle te-ui-chrome'
  handle.setAttribute('data-te-ui', '1')
  handle.setAttribute('aria-label', '拖拽移动或操作当前行')
  handle.title = '拖动排序 · 点击打开块操作'
  handle.draggable = true
  handle.textContent = '⋮⋮'

  gutter.append(addBtn, handle)

  const menu = document.createElement('div')
  menu.className = 'te-block-menu te-ui-chrome'
  menu.setAttribute('data-te-ui', '1')
  menu.hidden = true

  const dropLine = document.createElement('div')
  dropLine.className = 'te-block-drop te-ui-chrome'
  dropLine.setAttribute('data-te-ui', '1')
  dropLine.hidden = true

  root.append(gutter, menu, dropLine)

  const hoverHost: HTMLElement = (root.closest('.wb-paper') as HTMLElement | null) || root

  let hoveredDom: HTMLElement | null = null
  let draggingTarget: TargetInfo | null = null
  let dropPlan: { destPos: number; destIsList: boolean; destListType: string | null; lineY: number; lineLeft: number } | null = null
  let rafId = 0
  let lastMouseX = 0
  let lastMouseY = 0
  let lastEventTarget: EventTarget | null = null

  function isListDom(el: Element): boolean {
    return el.tagName === 'UL' || el.tagName === 'OL'
  }

  function directBodyChild(el: Element | null): HTMLElement | null {
    const body = editor.view.dom
    let cur: Element | null = el
    while (cur && cur.parentElement !== body) cur = cur.parentElement
    return cur instanceof HTMLElement && cur.parentElement === body ? cur : null
  }

  function findRowDom(el: Element | null, clientY: number): HTMLElement | null {
    const body = editor.view.dom
    if (el && body.contains(el)) {
      const li = el.closest('li')
      if (li && body.contains(li)) return li as HTMLElement
      const top = directBodyChild(el)
      if (top) {
        if (!isListDom(top)) return top
        return nearestLiInList(top, clientY)
      }
    }
    return null
  }

  function nearestLiInList(listEl: HTMLElement, clientY: number): HTMLElement | null {
    const items = Array.from(listEl.querySelectorAll('li'))
    let best: HTMLElement | null = null
    let bestDist = Infinity
    for (const li of items) {
      const r = li.getBoundingClientRect()
      if (clientY >= r.top && clientY <= r.bottom) {
        // Prefer deepest (smallest height) matching <li> when nested
        if (!best || r.height <= best.getBoundingClientRect().height) best = li
      } else if (!best) {
        const dist = Math.min(Math.abs(clientY - r.top), Math.abs(clientY - r.bottom))
        if (dist < bestDist) {
          bestDist = dist
          best = li
        }
      }
    }
    return best
  }

  function resolveTargetFromDom(dom: HTMLElement | null): TargetInfo | null {
    if (!dom || !editor.view.dom.contains(dom)) return null
    const doc = editor.state.doc

    if (dom.tagName === 'LI') {
      try {
        const inner = editor.view.posAtDOM(dom, 0)
        const $p = doc.resolve(Math.max(0, Math.min(inner, doc.content.size)))
        for (let d = $p.depth; d >= 1; d--) {
          const n = $p.node(d)
          if (n.type.name === 'listItem' || n.type.name === 'taskItem') {
            const pos = $p.before(d)
            const nodeDom = editor.view.nodeDOM(pos)
            if (nodeDom === dom || (nodeDom instanceof HTMLElement && nodeDom.contains(dom) && d === $p.depth)) {
              const parentDepth = d - 1
              return {
                pos,
                end: $p.after(d),
                node: n,
                parentDepth,
                parentPos: parentDepth > 0 ? $p.before(parentDepth) : 0,
                parentNode: $p.node(parentDepth),
                indexInParent: $p.index(parentDepth),
                isListItem: true,
                isHeading: false,
                dom,
              }
            }
          }
        }
      } catch {
        // Fallback below
      }
      // Fallback scan over doc for exact nodeDOM match
      let found: TargetInfo | null = null
      doc.descendants((node, pos) => {
        if (found) return false
        if (node.type.name === 'listItem' || node.type.name === 'taskItem') {
          if (editor.view.nodeDOM(pos) === dom) {
            const $p = doc.resolve(pos)
            const parentDepth = $p.depth
            found = {
              pos,
              end: pos + node.nodeSize,
              node,
              parentDepth,
              parentPos: parentDepth > 0 ? $p.before(parentDepth) : 0,
              parentNode: $p.node(parentDepth),
              indexInParent: $p.index(parentDepth),
              isListItem: true,
              isHeading: false,
              dom,
            }
            return false
          }
        }
        return true
      })
      return found
    }

    // Top-level direct block
    let found: TargetInfo | null = null
    doc.forEach((node, offset, index) => {
      if (found) return
      let nodeDom: Node | null = null
      try {
        nodeDom = editor.view.nodeDOM(offset)
      } catch {
        nodeDom = null
      }
      if (nodeDom === dom || (nodeDom instanceof HTMLElement && (nodeDom.contains(dom) || dom.contains(nodeDom)))) {
        found = {
          pos: offset,
          end: offset + node.nodeSize,
          node,
          parentDepth: 0,
          parentPos: 0,
          parentNode: doc,
          indexInParent: index,
          isListItem: false,
          isHeading: node.type.name === 'heading',
          dom,
        }
      }
    })
    return found
  }

  function collectDropCandidates(forListItem: boolean): DropCandidate[] {
    const doc = editor.state.doc
    const list: DropCandidate[] = []
    if (forListItem) {
      doc.descendants((node, pos) => {
        if (node.type.name === 'listItem' || node.type.name === 'taskItem') {
          const dom = editor.view.nodeDOM(pos)
          if (dom instanceof HTMLElement) {
            const $p = doc.resolve(pos)
            const parentDepth = $p.depth
            list.push({
              target: {
                pos,
                end: pos + node.nodeSize,
                node,
                parentDepth,
                parentPos: parentDepth > 0 ? $p.before(parentDepth) : 0,
                parentNode: $p.node(parentDepth),
                indexInParent: $p.index(parentDepth),
                isListItem: true,
                isHeading: false,
                dom,
              },
              dom,
              rect: dom.getBoundingClientRect(),
            })
          }
          // Don't descend into nested lists of the dragged item itself; still allow other nested lists
          return true
        }
        return true
      })
    }
    doc.forEach((node, offset, index) => {
      if (forListItem && (node.type.name === 'bulletList' || node.type.name === 'orderedList' || node.type.name === 'taskList')) {
        return
      }
      const dom = editor.view.nodeDOM(offset)
      if (dom instanceof HTMLElement) {
        list.push({
          target: {
            pos: offset,
            end: offset + node.nodeSize,
            node,
            parentDepth: 0,
            parentPos: 0,
            parentNode: doc,
            indexInParent: index,
            isListItem: false,
            isHeading: node.type.name === 'heading',
            dom,
          },
          dom,
          rect: dom.getBoundingClientRect(),
        })
      }
    })
    list.sort((a, b) => a.rect.top - b.rect.top)
    return list
  }

  function positionGutter(target: TargetInfo) {
    const rootRect = root.getBoundingClientRect()
    let anchorEl: HTMLElement = target.dom
    if (target.isListItem) {
      const firstP = target.dom.querySelector(':scope > p, :scope > div > p')
      if (firstP instanceof HTMLElement) anchorEl = firstP
    }
    const r = anchorEl.getBoundingClientRect()
    const tag = anchorEl.tagName
    const vOffset = tag === 'H1' ? 7 : tag === 'H2' ? 5 : tag === 'H3' ? 3 : 2
    gutter.classList.toggle('te-gutter-heading', target.isHeading)
    gutter.hidden = false
    gutter.style.top = `${Math.max(0, r.top - rootRect.top + vOffset)}px`
  }

  function hide() {
    gutter.hidden = true
    menu.hidden = true
    dropLine.hidden = true
    hoveredDom = null
  }

  function insertAdjacentBlock(target: TargetInfo, above: boolean) {
    const { state, view } = editor
    const paragraphType = state.schema.nodes.paragraph
    if (!paragraphType) return

    if (target.isListItem) {
      const itemType = target.node.type
      const attrs = itemType.name === 'taskItem' ? { checked: false } : null
      const newItem = itemType.create(attrs, paragraphType.create())
      const insertPos = above ? target.pos : target.end
      const tr = state.tr.insert(insertPos, newItem)
      tr.setSelection(TextSelection.create(tr.doc, insertPos + 2))
      view.dispatch(tr.scrollIntoView())
      view.focus()
    } else {
      const insertPos = above ? target.pos : target.end
      const tr = state.tr.insert(insertPos, paragraphType.create())
      tr.setSelection(TextSelection.create(tr.doc, insertPos + 1))
      view.dispatch(tr.scrollIntoView())
      view.focus()
    }
  }

  function deleteTarget(target: TargetInfo) {
    const { state, view } = editor
    let tr = state.tr
    if (target.isListItem && target.parentNode.childCount <= 1 && target.parentDepth > 0) {
      // Deleting the sole item of a list -> delete the whole empty list wrapper cleanly
      const $p = state.doc.resolve(target.pos)
      const listStart = $p.before(target.parentDepth)
      const listEnd = $p.after(target.parentDepth)
      tr = tr.delete(listStart, listEnd)
    } else {
      tr = tr.delete(target.pos, target.end)
    }
    view.dispatch(tr.scrollIntoView())
    view.focus()
    hide()
  }

  function openMenu() {
    const target = resolveTargetFromDom(hoveredDom)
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

    const selectTargetContent = () => {
      const doc = editor.state.doc
      const safePos = Math.min(target.pos + (target.isListItem ? 2 : 1), doc.content.size)
      const tr = editor.state.tr.setSelection(TextSelection.near(doc.resolve(safePos)))
      editor.view.dispatch(tr)
      editor.view.focus()
    }

    const convertible = target.isListItem || !['figureImage', 'horizontalRule', 'table'].includes(target.node.type.name)
    if (convertible) {
      addAction('转为正文', () => {
        selectTargetContent()
        if (editor.isActive('taskItem')) editor.chain().focus().liftListItem('taskItem').setParagraph().run()
        else if (editor.isActive('listItem')) editor.chain().focus().liftListItem('listItem').setParagraph().run()
        else editor.chain().focus().setParagraph().run()
      })
      addAction('转为标题 1', () => {
        selectTargetContent()
        if (editor.isActive('taskItem')) editor.chain().focus().liftListItem('taskItem').setHeading({ level: 1 }).run()
        else if (editor.isActive('listItem')) editor.chain().focus().liftListItem('listItem').setHeading({ level: 1 }).run()
        else editor.chain().focus().setHeading({ level: 1 }).run()
      })
      addAction('转为标题 2', () => {
        selectTargetContent()
        if (editor.isActive('taskItem')) editor.chain().focus().liftListItem('taskItem').setHeading({ level: 2 }).run()
        else if (editor.isActive('listItem')) editor.chain().focus().liftListItem('listItem').setHeading({ level: 2 }).run()
        else editor.chain().focus().setHeading({ level: 2 }).run()
      })
      addAction('转为标题 3', () => {
        selectTargetContent()
        if (editor.isActive('taskItem')) editor.chain().focus().liftListItem('taskItem').setHeading({ level: 3 }).run()
        else if (editor.isActive('listItem')) editor.chain().focus().liftListItem('listItem').setHeading({ level: 3 }).run()
        else editor.chain().focus().setHeading({ level: 3 }).run()
      })
      addAction('转为无序列表', () => {
        selectTargetContent()
        editor.chain().focus().toggleBulletList().run()
      })
      addAction('转为有序列表', () => {
        selectTargetContent()
        editor.chain().focus().toggleOrderedList().run()
      })
      addAction('转为任务清单', () => {
        selectTargetContent()
        editor.chain().focus().toggleTaskList().run()
      })
      addAction('转为引用', () => {
        selectTargetContent()
        editor.chain().focus().toggleBlockquote().run()
      })
      addAction('转为提示块', () => {
        selectTargetContent()
        editor.chain().focus().setCallout({ kind: 'tip' }).run()
      })
      addAction('转为代码块', () => {
        selectTargetContent()
        editor.chain().focus().toggleCodeBlock().run()
      })
    }

    const canUp = target.indexInParent > 0 || (target.isListItem && editor.state.doc.resolve(target.pos).index(0) > 0)
    const canDown =
      target.indexInParent < target.parentNode.childCount - 1 ||
      (target.isListItem && editor.state.doc.resolve(target.pos).index(0) < editor.state.doc.childCount - 1)
    const noun = target.isListItem ? '此项' : '此块'

    if (canUp) {
      addAction(`上移${noun} (Alt+↑)`, () => {
        selectTargetContent()
        moveCurrentBlock(editor, -1)
      })
    }
    if (canDown) {
      addAction(`下移${noun} (Alt+↓)`, () => {
        selectTargetContent()
        moveCurrentBlock(editor, 1)
      })
    }

    addAction(target.isListItem ? '在下方插入新项' : '在下方插入段落', () => {
      insertAdjacentBlock(target, false)
    })

    addAction(`复制${noun}`, () => {
      const clone = target.node.copy(target.node.content)
      const tr = editor.state.tr.insert(target.end, clone)
      editor.view.dispatch(tr.scrollIntoView())
    })

    addAction(`删除${noun}`, () => deleteTarget(target), 'danger')

    menu.hidden = false
    const handleRect = handle.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    const left = Math.max(-44, Math.min(handleRect.left - rootRect.left, rootRect.width - 165))
    const menuH = menu.offsetHeight || 280
    const spaceBelow = window.innerHeight - handleRect.bottom
    const top =
      spaceBelow < menuH + 12 && handleRect.top > menuH + 12
        ? handleRect.top - rootRect.top - menuH - 4
        : handleRect.bottom - rootRect.top + 4
    menu.style.left = `${left}px`
    menu.style.top = `${Math.max(4, top)}px`
  }

  addBtn.addEventListener('mousedown', e => {
    e.preventDefault()
    e.stopPropagation()
  })

  addBtn.addEventListener('click', e => {
    e.preventDefault()
    e.stopPropagation()
    menu.hidden = true
    const target = resolveTargetFromDom(hoveredDom)
    if (!target || !editor.isEditable) return
    insertAdjacentBlock(target, e.altKey)
    opts.onQuickInsert?.()
  })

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
    const target = resolveTargetFromDom(hoveredDom)
    if (!target || !editor.isEditable) {
      e.preventDefault()
      return
    }
    draggingTarget = target
    dropPlan = null
    menu.hidden = true
    e.dataTransfer?.setData('application/x-toolbox-block', String(target.pos))
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
    if (!target.isListItem) {
      try {
        editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, target.pos)))
      } catch {
        // Non-selectable text block is fine
      }
    }
  })

  handle.addEventListener('dragend', () => {
    draggingTarget = null
    dropPlan = null
    dropLine.hidden = true
  })

  // O(1) per-frame row hit-testing: resolves every individual <li> as well as every top-level block!
  const flushHover = () => {
    rafId = 0
    if (!editor.isEditable || !menu.hidden || draggingTarget) return
    const evEl = lastEventTarget instanceof Element ? lastEventTarget : null
    if (evEl?.closest('.te-gutter-controls, .te-block-menu')) return

    const bodyRect = editor.view.dom.getBoundingClientRect()
    let rowDom = findRowDom(evEl, lastMouseY)

    // Allow moving mouse smoothly leftward from the text into the gutter rail without losing hover!
    if (!rowDom && lastMouseY >= bodyRect.top - 4 && lastMouseY <= bodyRect.bottom + 4 && lastMouseX >= bodyRect.left - 80 && lastMouseX <= bodyRect.right + 12) {
      const probeXList = [
        Math.min(bodyRect.right - 12, bodyRect.left + 44),
        Math.min(bodyRect.right - 12, bodyRect.left + 16),
      ]
      for (const px of probeXList) {
        const probe = document.elementFromPoint(px, lastMouseY)
        rowDom = findRowDom(probe, lastMouseY)
        if (rowDom) break
      }
    }

    if (!rowDom) {
      if (hoveredDom) {
        gutter.hidden = true
        hoveredDom = null
      }
      return
    }
    if (rowDom === hoveredDom && !gutter.hidden) return
    const target = resolveTargetFromDom(rowDom)
    if (!target) return
    hoveredDom = rowDom
    positionGutter(target)
  }

  const onMouseMove = (e: MouseEvent) => {
    if (!editor.isEditable || !menu.hidden || draggingTarget) return
    if (window.matchMedia('(hover: none)').matches) return
    lastMouseX = e.clientX
    lastMouseY = e.clientY
    lastEventTarget = e.target
    if (!rafId) rafId = requestAnimationFrame(flushHover)
  }

  const onMouseLeave = () => {
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    if (menu.hidden && !draggingTarget) {
      gutter.hidden = true
      hoveredDom = null
    }
  }

  const onDragOver = (e: DragEvent) => {
    if (!draggingTarget) return
    e.preventDefault()
    e.stopPropagation()

    const candidates = collectDropCandidates(draggingTarget.isListItem)
    if (!candidates.length) return
    const rootRect = root.getBoundingClientRect()

    // Find closest candidate vertically (ignoring descendants of dragged item)
    let chosen: { cand: DropCandidate; before: boolean } | null = null
    for (const cand of candidates) {
      if (cand.target.pos >= draggingTarget.pos && cand.target.end <= draggingTarget.end) continue
      const mid = cand.rect.top + cand.rect.height / 2
      if (e.clientY < mid) {
        chosen = { cand, before: true }
        break
      }
      chosen = { cand, before: false }
    }
    if (!chosen) return

    const { cand, before } = chosen
    const destPos = before ? cand.target.pos : cand.target.end
    const lineY = (before ? cand.rect.top : cand.rect.bottom) - rootRect.top
    const lineLeft = Math.max(0, cand.rect.left - rootRect.left)
    dropPlan = {
      destPos,
      destIsList: cand.target.isListItem,
      destListType: cand.target.isListItem ? cand.target.parentNode.type.name : null,
      lineY,
      lineLeft,
    }
    dropLine.hidden = false
    dropLine.style.top = `${lineY}px`
    dropLine.style.left = `${lineLeft}px`
  }

  const onDrop = (e: DragEvent) => {
    if (!draggingTarget) return
    e.preventDefault()
    e.stopPropagation()
    const src = draggingTarget
    const plan = dropPlan
    draggingTarget = null
    dropPlan = null
    dropLine.hidden = true
    if (!plan) return
    if (plan.destPos >= src.pos && plan.destPos <= src.end) return

    const { state, view } = editor
    const { schema } = state

    // Build the node to insert at destPos (adapting listItem <-> taskItem or wrapping when leaving a list)
    let insertNode: PMNode
    if (src.isListItem && plan.destIsList) {
      const wantTask = plan.destListType === 'taskList'
      const targetItemType = wantTask ? schema.nodes.taskItem : schema.nodes.listItem
      if (targetItemType && targetItemType !== src.node.type) {
        const attrs = wantTask ? { checked: false } : null
        insertNode = targetItemType.create(attrs, src.node.content)
      } else {
        insertNode = src.node.copy(src.node.content)
      }
    } else if (src.isListItem && !plan.destIsList) {
      // Dropped a single list item onto top-level document: wrap in a single-item list of same type!
      const listType = src.parentNode.type
      insertNode = listType.create(null, src.node.copy(src.node.content))
    } else {
      insertNode = src.node.copy(src.node.content)
    }

    // Determine source range to remove (if sole item in list, remove empty parent list!)
    let delFrom = src.pos
    let delTo = src.end
    if (src.isListItem && src.parentNode.childCount <= 1 && src.parentDepth > 0) {
      const $src = state.doc.resolve(src.pos)
      delFrom = $src.before(src.parentDepth)
      delTo = $src.after(src.parentDepth)
      if (plan.destPos >= delFrom && plan.destPos <= delTo) return
    }

    let tr = state.tr
    if (plan.destPos > delFrom) {
      tr = tr.insert(plan.destPos, insertNode)
      tr = tr.delete(delFrom, delTo)
    } else {
      tr = tr.delete(delFrom, delTo)
      tr = tr.insert(plan.destPos, insertNode)
    }
    view.dispatch(tr.scrollIntoView())
    view.focus()
  }

  const onDocDown = (e: PointerEvent) => {
    const t = e.target as Node
    if (!menu.hidden && !menu.contains(t) && !gutter.contains(t)) {
      menu.hidden = true
    }
  }

  hoverHost.addEventListener('mousemove', onMouseMove, { passive: true })
  hoverHost.addEventListener('mouseleave', onMouseLeave)
  hoverHost.addEventListener('dragover', onDragOver)
  hoverHost.addEventListener('drop', onDrop)
  document.addEventListener('pointerdown', onDocDown, true)

  return {
    hide,
    destroy() {
      if (rafId) cancelAnimationFrame(rafId)
      hoverHost.removeEventListener('mousemove', onMouseMove)
      hoverHost.removeEventListener('mouseleave', onMouseLeave)
      hoverHost.removeEventListener('dragover', onDragOver)
      hoverHost.removeEventListener('drop', onDrop)
      document.removeEventListener('pointerdown', onDocDown, true)
      gutter.remove()
      menu.remove()
      dropLine.remove()
    },
  }
}

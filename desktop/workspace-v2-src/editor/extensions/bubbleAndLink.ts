import { NodeSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { urlOf } from '../sanitize'
import { HIGHLIGHT_COLORS, TEXT_COLORS } from './richFormat'

export interface BubbleAndLinkOptions {
  onReadLink?: (url: string) => void
  onCreateTodo?: (text: string) => void
  onOpenLinkDialog: () => void
}

export interface BubbleAndLinkHandle {
  update: () => void
  showLinkPopover: (anchor: HTMLAnchorElement) => void
  hideAll: () => void
  destroy: () => void
}

const TURN_INTO_ITEMS: Array<{ value: string; label: string }> = [
  { value: 'p', label: '正文' },
  { value: 'h1', label: '标题 1' },
  { value: 'h2', label: '标题 2' },
  { value: 'h3', label: '标题 3' },
  { value: 'bullet', label: '无序列表' },
  { value: 'ordered', label: '有序列表' },
  { value: 'task', label: '任务清单' },
  { value: 'quote', label: '引用' },
  { value: 'code', label: '代码块' },
]

export function attachBubbleAndLinkUI(
  root: HTMLElement,
  editor: Editor,
  opts: BubbleAndLinkOptions,
): BubbleAndLinkHandle {
  const bubble = document.createElement('div')
  bubble.className = 'te-bubble te-ui-chrome'
  bubble.setAttribute('data-te-ui', '1')
  bubble.hidden = true

  const colorTray = document.createElement('div')
  colorTray.className = 'te-color-tray te-ui-chrome'
  colorTray.setAttribute('data-te-ui', '1')
  colorTray.hidden = true

  const linkPop = document.createElement('div')
  linkPop.className = 'te-link-pop te-ui-chrome'
  linkPop.setAttribute('data-te-ui', '1')
  linkPop.hidden = true

  root.append(bubble, colorTray, linkPop)

  const turnSelect = document.createElement('select')
  turnSelect.className = 'te-bubble-select'
  turnSelect.setAttribute('aria-label', '转换段落类型')
  turnSelect.title = '转换段落类型'
  for (const item of TURN_INTO_ITEMS) turnSelect.add(new Option(item.label, item.value))
  turnSelect.onmousedown = e => e.stopPropagation()
  turnSelect.onchange = () => {
    const val = turnSelect.value
    const chain = editor.chain().focus()
    if (val === 'p') chain.setParagraph().run()
    else if (val === 'h1') chain.setHeading({ level: 1 }).run()
    else if (val === 'h2') chain.setHeading({ level: 2 }).run()
    else if (val === 'h3') chain.setHeading({ level: 3 }).run()
    else if (val === 'bullet') chain.toggleBulletList().run()
    else if (val === 'ordered') chain.toggleOrderedList().run()
    else if (val === 'task') chain.toggleTaskList().run()
    else if (val === 'quote') chain.toggleBlockquote().run()
    else if (val === 'code') chain.toggleCodeBlock().run()
    update()
  }

  const mkBtn = (label: string, title: string, cmd: () => void, id?: string) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'te-pop-btn'
    if (id) b.dataset.bubble = id
    b.textContent = label
    b.title = title
    b.onmousedown = e => {
      e.preventDefault()
      e.stopPropagation()
    }
    b.onclick = e => {
      e.preventDefault()
      e.stopPropagation()
      cmd()
      update()
    }
    return b
  }

  // Dual-row color tray: Text color + Background highlight
  const textLabel = document.createElement('div')
  textLabel.className = 'te-tray-label'
  textLabel.textContent = '文字颜色'
  const textRow = document.createElement('div')
  textRow.className = 'te-tray-row'
  const clearText = document.createElement('button')
  clearText.type = 'button'
  clearText.className = 'te-text-swatch te-swatch-clear'
  clearText.textContent = 'A'
  clearText.title = '默认文字颜色'
  clearText.onmousedown = e => e.preventDefault()
  clearText.onclick = e => {
    e.stopPropagation()
    editor.chain().focus().unsetTextColor().run()
    colorTray.hidden = true
    update()
  }
  textRow.append(clearText)
  for (const tc of TEXT_COLORS) {
    const dot = document.createElement('button')
    dot.type = 'button'
    dot.className = 'te-text-swatch'
    dot.dataset.textSwatch = tc.id
    dot.textContent = 'A'
    dot.title = '文字：' + tc.label
    dot.onmousedown = e => e.preventDefault()
    dot.onclick = e => {
      e.stopPropagation()
      editor.chain().focus().setTextColor(tc.id).run()
      colorTray.hidden = true
      update()
    }
    textRow.append(dot)
  }

  const hlLabel = document.createElement('div')
  hlLabel.className = 'te-tray-label'
  hlLabel.textContent = '背景高亮'
  const hlRow = document.createElement('div')
  hlRow.className = 'te-tray-row'
  for (const sw of HIGHLIGHT_COLORS) {
    const dot = document.createElement('button')
    dot.type = 'button'
    dot.className = 'te-swatch'
    dot.dataset.swatch = sw.id
    dot.title = '高亮：' + sw.label
    dot.onmousedown = e => e.preventDefault()
    dot.onclick = e => {
      e.stopPropagation()
      editor.chain().focus().setHighlight({ color: sw.id }).run()
      colorTray.hidden = true
      update()
    }
    hlRow.append(dot)
  }
  const clearHl = document.createElement('button')
  clearHl.type = 'button'
  clearHl.className = 'te-swatch te-swatch-clear'
  clearHl.textContent = '×'
  clearHl.title = '取消高亮'
  clearHl.onmousedown = e => e.preventDefault()
  clearHl.onclick = e => {
    e.stopPropagation()
    editor.chain().focus().unsetHighlight().run()
    colorTray.hidden = true
    update()
  }
  hlRow.append(clearHl)
  colorTray.append(textLabel, textRow, hlLabel, hlRow)

  const sep = () => {
    const el = document.createElement('i')
    el.className = 'te-bubble-sep'
    return el
  }

  bubble.append(
    turnSelect,
    sep(),
    mkBtn('B', '加粗 (Ctrl+B)', () => editor.chain().focus().toggleBold().run(), 'bold'),
    mkBtn('I', '斜体 (Ctrl+I)', () => editor.chain().focus().toggleItalic().run(), 'italic'),
    mkBtn('U', '下划线 (Ctrl+U)', () => editor.chain().focus().toggleUnderline().run(), 'underline'),
    mkBtn('S', '删除线 (Ctrl+Shift+X)', () => editor.chain().focus().toggleStrike().run(), 'strike'),
    mkBtn('</>', '行内代码 (Ctrl+E)', () => editor.chain().focus().toggleCode().run(), 'code'),
    mkBtn('A', '文字颜色与高亮', () => {
      colorTray.hidden = !colorTray.hidden
      if (!colorTray.hidden) {
        const bRect = bubble.getBoundingClientRect()
        const rRect = root.getBoundingClientRect()
        const trayW = colorTray.offsetWidth || 220
        const left = Math.max(0, Math.min(bRect.left - rRect.left + 120, root.clientWidth - trayW))
        colorTray.style.left = `${left}px`
        colorTray.style.top = `${bRect.bottom - rRect.top + 5}px`
      }
    }, 'highlight'),
    mkBtn('链接', '插入或编辑链接 (Ctrl+K)', () => {
      colorTray.hidden = true
      opts.onOpenLinkDialog()
    }, 'link'),
  )

  if (opts.onCreateTodo) {
    bubble.append(
      sep(),
      mkBtn('＋待办', '把选中文字转为 Toolbox 待办', () => {
        const { from, to } = editor.state.selection
        const selected = editor.state.doc.textBetween(from, to, ' ').trim()
        if (selected) opts.onCreateTodo?.(selected)
        hideAll()
      }, 'todo'),
    )
  }

  bubble.append(
    mkBtn('清除', '清除行内格式 (Ctrl+\\)', () => {
      colorTray.hidden = true
      editor.chain().focus().unsetAllMarks().run()
    }, 'clear'),
  )

  function hideAll() {
    bubble.hidden = true
    colorTray.hidden = true
    linkPop.hidden = true
  }

  function update() {
    if (!editor.isEditable || editor.isActive('codeBlock') || editor.view.composing) {
      bubble.hidden = true
      colorTray.hidden = true
      return
    }
    const { selection } = editor.state
    if (selection.empty || selection instanceof NodeSelection) {
      bubble.hidden = true
      colorTray.hidden = true
      return
    }
    const text = editor.state.doc.textBetween(selection.from, selection.to, '').trim()
    if (!text) {
      bubble.hidden = true
      colorTray.hidden = true
      return
    }

    turnSelect.value = editor.isActive('heading', { level: 1 })
      ? 'h1'
      : editor.isActive('heading', { level: 2 })
        ? 'h2'
        : editor.isActive('heading', { level: 3 })
          ? 'h3'
          : editor.isActive('taskList')
            ? 'task'
            : editor.isActive('bulletList')
              ? 'bullet'
              : editor.isActive('orderedList')
                ? 'ordered'
                : editor.isActive('blockquote')
                  ? 'quote'
                  : 'p'

    bubble.querySelector('[data-bubble="bold"]')?.classList.toggle('on', editor.isActive('bold'))
    bubble.querySelector('[data-bubble="italic"]')?.classList.toggle('on', editor.isActive('italic'))
    bubble.querySelector('[data-bubble="underline"]')?.classList.toggle('on', editor.isActive('underline'))
    bubble.querySelector('[data-bubble="strike"]')?.classList.toggle('on', editor.isActive('strike'))
    bubble.querySelector('[data-bubble="code"]')?.classList.toggle('on', editor.isActive('code'))
    bubble.querySelector('[data-bubble="highlight"]')?.classList.toggle('on', editor.isActive('highlight') || editor.isActive('textColor'))
    bubble.querySelector('[data-bubble="link"]')?.classList.toggle('on', editor.isActive('link'))

    bubble.hidden = false
    const start = editor.view.coordsAtPos(selection.from)
    const end = editor.view.coordsAtPos(selection.to)
    const rootRect = root.getBoundingClientRect()
    const midX = (start.left + end.right) / 2 - rootRect.left
    const bw = bubble.offsetWidth || 360
    const bh = bubble.offsetHeight || 36
    const left = Math.max(0, Math.min(midX - bw / 2, Math.max(0, rootRect.width - bw)))
    const scrollHost = root.closest('.wb-paper')
    const visibleTop = scrollHost ? scrollHost.getBoundingClientRect().top : 0
    const selTopVp = Math.min(start.top, end.top)
    const selBottomVp = Math.max(start.bottom, end.bottom)
    const showAbove = selTopVp - bh - 10 >= visibleTop + 4
    const top = showAbove
      ? selTopVp - rootRect.top - bh - 8
      : selBottomVp - rootRect.top + 8
    bubble.style.left = `${left}px`
    bubble.style.top = `${Math.max(4, top)}px`
  }

  function showLinkPopover(anchor: HTMLAnchorElement) {
    const href = urlOf(anchor.getAttribute('href'))
    if (!href) return
    linkPop.replaceChildren()

    const urlSpan = document.createElement('span')
    urlSpan.className = 'te-link-url'
    urlSpan.textContent = href
    urlSpan.title = href

    const openBtn = document.createElement('button')
    openBtn.type = 'button'
    openBtn.className = 'te-pop-btn on'
    openBtn.textContent = '打开'
    openBtn.onclick = e => {
      e.stopPropagation()
      linkPop.hidden = true
      opts.onReadLink?.(href)
    }

    const copyBtn = document.createElement('button')
    copyBtn.type = 'button'
    copyBtn.className = 'te-pop-btn'
    copyBtn.textContent = '复制'
    copyBtn.onclick = async e => {
      e.stopPropagation()
      try {
        await navigator.clipboard?.writeText(href)
      } catch {
        // Fallback ignored
      }
      copyBtn.textContent = '已复制'
      setTimeout(() => {
        linkPop.hidden = true
      }, 650)
    }

    const editBtn = document.createElement('button')
    editBtn.type = 'button'
    editBtn.className = 'te-pop-btn'
    editBtn.textContent = '编辑'
    editBtn.onclick = e => {
      e.stopPropagation()
      linkPop.hidden = true
      opts.onOpenLinkDialog()
    }

    const unlinkBtn = document.createElement('button')
    unlinkBtn.type = 'button'
    unlinkBtn.className = 'te-pop-btn danger'
    unlinkBtn.textContent = '移除'
    unlinkBtn.onclick = e => {
      e.stopPropagation()
      linkPop.hidden = true
      editor.chain().focus().extendMarkRange('link').unsetLink().run()
    }

    linkPop.append(urlSpan, openBtn, copyBtn)
    if (editor.isEditable) linkPop.append(editBtn, unlinkBtn)

    linkPop.hidden = false
    const rect = anchor.getBoundingClientRect()
    const rootRect = root.getBoundingClientRect()
    const left = Math.max(0, Math.min(rect.left - rootRect.left, rootRect.width - 300))
    linkPop.style.left = `${left}px`
    linkPop.style.top = `${rect.bottom - rootRect.top + 6}px`
  }

  const onDocDown = (e: PointerEvent) => {
    const t = e.target as Node
    if (!colorTray.hidden && !colorTray.contains(t) && !bubble.contains(t)) colorTray.hidden = true
    if (!linkPop.hidden && !linkPop.contains(t)) linkPop.hidden = true
  }
  document.addEventListener('pointerdown', onDocDown, true)

  return {
    update,
    showLinkPopover,
    hideAll,
    destroy() {
      document.removeEventListener('pointerdown', onDocDown, true)
      bubble.remove()
      colorTray.remove()
      linkPop.remove()
    },
  }
}

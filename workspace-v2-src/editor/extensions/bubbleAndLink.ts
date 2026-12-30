import { NodeSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import { urlOf } from '../sanitize'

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

const HIGHLIGHT_SWATCHES: Array<{ id: string; label: string }> = [
  { id: 'yellow', label: '暖黄' },
  { id: 'green', label: '苔绿' },
  { id: 'blue', label: '雾蓝' },
  { id: 'pink', label: '珊瑚' },
  { id: 'purple', label: '柔紫' },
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

  // Build color swatch popover
  for (const sw of HIGHLIGHT_SWATCHES) {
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
    colorTray.append(dot)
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
  colorTray.append(clearHl)

  bubble.append(
    mkBtn('B', '加粗 (Ctrl+B)', () => editor.chain().focus().toggleBold().run(), 'bold'),
    mkBtn('I', '斜体 (Ctrl+I)', () => editor.chain().focus().toggleItalic().run(), 'italic'),
    mkBtn('U', '下划线 (Ctrl+U)', () => editor.chain().focus().toggleUnderline().run(), 'underline'),
    mkBtn('S', '删除线', () => editor.chain().focus().toggleStrike().run(), 'strike'),
    mkBtn('</>', '行内代码', () => editor.chain().focus().toggleCode().run(), 'code'),
    mkBtn('高亮', '选择高亮颜色', () => {
      colorTray.hidden = !colorTray.hidden
      if (!colorTray.hidden) {
        const bRect = bubble.getBoundingClientRect()
        const rRect = root.getBoundingClientRect()
        colorTray.style.left = `${Math.max(0, bRect.left - rRect.left + 80)}px`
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
      mkBtn('＋待办', '把选中文字转为 Toolbox 待办', () => {
        const { from, to } = editor.state.selection
        const selected = editor.state.doc.textBetween(from, to, ' ').trim()
        if (selected) opts.onCreateTodo?.(selected)
        hideAll()
      }, 'todo'),
    )
  }

  bubble.append(
    mkBtn('清除', '清除行内格式', () => {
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

    bubble.querySelector('[data-bubble="bold"]')?.classList.toggle('on', editor.isActive('bold'))
    bubble.querySelector('[data-bubble="italic"]')?.classList.toggle('on', editor.isActive('italic'))
    bubble.querySelector('[data-bubble="underline"]')?.classList.toggle('on', editor.isActive('underline'))
    bubble.querySelector('[data-bubble="strike"]')?.classList.toggle('on', editor.isActive('strike'))
    bubble.querySelector('[data-bubble="code"]')?.classList.toggle('on', editor.isActive('code'))
    bubble.querySelector('[data-bubble="highlight"]')?.classList.toggle('on', editor.isActive('highlight'))
    bubble.querySelector('[data-bubble="link"]')?.classList.toggle('on', editor.isActive('link'))

    bubble.hidden = false
    const start = editor.view.coordsAtPos(selection.from)
    const end = editor.view.coordsAtPos(selection.to)
    const rootRect = root.getBoundingClientRect()
    const midX = (start.left + end.right) / 2 - rootRect.left
    const bw = bubble.offsetWidth || 300
    const left = Math.max(0, Math.min(midX - bw / 2, rootRect.width - bw))
    const top = Math.max(4, Math.min(start.top, end.top) - rootRect.top - (bubble.offsetHeight || 36) - 8)
    bubble.style.left = `${left}px`
    bubble.style.top = `${top}px`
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

// Context-aware right-click menu backed directly by BlockNote APIs.
import type { BlockNoteEditor } from '@blocknote/core'
import { toDataUri } from './blobPool'
import { openGlobalLightbox } from './lightbox'
import { urlOf } from './sanitize'

export interface ContextMenuOptions {
  onReadLink?: (href: string) => void
  onOpenNote?: (noteId: string, opts: { split?: boolean; newTab?: boolean }) => void
  onOpenLinkDialog: () => void
  onOpenImagePicker: () => void
  onOpenTableDialog: () => void
  onCreateTodo?: (text: string) => void
  onToast?: (message: string) => void
  onAfterMutate?: () => void
}

export interface ContextMenuController {
  hide: () => void
  destroy: () => void
}

interface MenuItemSpec {
  type?: 'item' | 'sep'
  label?: string
  shortcut?: string
  checked?: boolean
  danger?: boolean
  disabled?: boolean
  run?: () => unknown
}

export function attachBlockNoteContextMenu(
  root: HTMLElement,
  getEditor: () => BlockNoteEditor<any, any, any>,
  opts: ContextMenuOptions,
): ContextMenuController {
  const menu = document.createElement('div')
  menu.className = 'te-ctx-menu te-ui-chrome'
  menu.setAttribute('data-te-ui', '1')
  menu.setAttribute('role', 'menu')
  menu.hidden = true
  document.body.append(menu)

  function hide() {
    menu.hidden = true
  }

  async function writeTextToClipboard(str: string) {
    if (!str) return
    try {
      await navigator.clipboard.writeText(str)
    } catch {
      document.execCommand('copy')
    }
  }

  async function pastePlainText() {
    const editor = getEditor()
    if (!editor.isEditable) return
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        editor.insertInlineContent(text)
        opts.onAfterMutate?.()
      }
    } catch {
      opts.onToast?.('请使用 Ctrl+Shift+V 粘贴纯文本')
    }
  }

  async function copyImageToClipboard(rawSrc: string, imgEl: HTMLImageElement | null) {
    try {
      const dataUri = toDataUri(rawSrc) || rawSrc
      const res = await fetch(dataUri)
      const blob = await res.blob()
      if (blob.type === 'image/png' && navigator.clipboard && 'write' in navigator.clipboard) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        opts.onToast?.('已复制图片到剪贴板')
        return
      }
      if (!imgEl) throw new Error('missing img')
      const canvas = document.createElement('canvas')
      canvas.width = imgEl.naturalWidth || imgEl.width || 1
      canvas.height = imgEl.naturalHeight || imgEl.height || 1
      canvas.getContext('2d')?.drawImage(imgEl, 0, 0)
      const pngBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
      if (pngBlob && navigator.clipboard && 'write' in navigator.clipboard) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
        opts.onToast?.('已复制图片到剪贴板')
      } else {
        opts.onToast?.('当前环境不支持直接复制图片')
      }
    } catch {
      opts.onToast?.('复制图片失败')
    }
  }

  function renderMenu(items: MenuItemSpec[], clientX: number, clientY: number) {
    const cleanItems: MenuItemSpec[] = []
    for (const item of items) {
      if (item.type === 'sep') {
        if (!cleanItems.length || cleanItems[cleanItems.length - 1]!.type === 'sep') continue
      }
      cleanItems.push(item)
    }
    while (cleanItems.length && cleanItems[cleanItems.length - 1]!.type === 'sep') cleanItems.pop()
    if (!cleanItems.length) return

    menu.replaceChildren()
    for (const item of cleanItems) {
      if (item.type === 'sep') {
        const hr = document.createElement('div')
        hr.className = 'te-ctx-sep'
        hr.setAttribute('role', 'separator')
        menu.append(hr)
        continue
      }
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'te-ctx-item' + (item.danger ? ' danger' : '') + (item.checked ? ' on' : '')
      btn.setAttribute('role', 'menuitem')
      btn.disabled = Boolean(item.disabled)

      const lbl = document.createElement('span')
      lbl.className = 'te-ctx-lbl'
      lbl.textContent = (item.checked ? '✓ ' : '') + (item.label || '')
      btn.append(lbl)

      if (item.shortcut) {
        const kbd = document.createElement('span')
        kbd.className = 'te-ctx-kbd'
        kbd.textContent = item.shortcut
        btn.append(kbd)
      }

      btn.onmousedown = e => {
        e.preventDefault()
        e.stopPropagation()
      }
      btn.onclick = e => {
        e.preventDefault()
        e.stopPropagation()
        hide()
        if (!item.disabled) void item.run?.()
      }
      menu.append(btn)
    }

    menu.hidden = false
    const mw = menu.offsetWidth || 210
    const mh = menu.offsetHeight || 260
    const left = Math.max(8, Math.min(clientX, window.innerWidth - mw - 8))
    const top = Math.max(8, Math.min(clientY, window.innerHeight - mh - 8))
    menu.style.left = `${left}px`
    menu.style.top = `${top}px`
  }

  function findBlockIdFromElement(el: HTMLElement | null): string | null {
    const outer = el?.closest<HTMLElement>('.bn-block-outer[data-id], .bn-block[data-id]')
    return outer?.getAttribute('data-id') || null
  }

  function buildImageItems(blockId: string, imgEl: HTMLImageElement | null): MenuItemSpec[] {
    const editor = getEditor()
    const block = editor.getBlock(blockId) as any
    if (!block || block.type !== 'image') return []
    const src = String(block.props?.url || imgEl?.src || '')
    const alt = String(block.props?.name || imgEl?.alt || '')
    const caption = String(block.props?.caption || '')
    const align = String(block.props?.textAlignment || 'left')
    const items: MenuItemSpec[] = [
      { label: '放大预览', run: () => openGlobalLightbox(src, alt, caption) },
      { label: '复制图片', run: () => copyImageToClipboard(src, imgEl) },
    ]
    if (editor.isEditable) {
      items.push(
        { type: 'sep' },
        {
          label: '左对齐',
          checked: align === 'left',
          run: () => {
            editor.updateBlock(block, { props: { textAlignment: 'left' } })
            opts.onAfterMutate?.()
          },
        },
        {
          label: '居中对齐',
          checked: align === 'center',
          run: () => {
            editor.updateBlock(block, { props: { textAlignment: 'center' } })
            opts.onAfterMutate?.()
          },
        },
        {
          label: '右对齐',
          checked: align === 'right',
          run: () => {
            editor.updateBlock(block, { props: { textAlignment: 'right' } })
            opts.onAfterMutate?.()
          },
        },
        {
          label: '恢复原宽',
          run: () => {
            editor.updateBlock(block, { props: { previewWidth: undefined } })
            opts.onAfterMutate?.()
          },
        },
        { type: 'sep' },
        {
          label: '在下方插入新行',
          shortcut: 'Enter',
          run: () => {
            const inserted = editor.insertBlocks([{ type: 'paragraph' }], block, 'after')
            if (inserted[0]) editor.setTextCursorPosition(inserted[0], 'start')
            editor.focus()
            opts.onAfterMutate?.()
          },
        },
        {
          label: '缩进到上一项',
          shortcut: 'Tab',
          disabled: !editor.canNestBlock(),
          run: () => {
            editor.nestBlock()
            opts.onAfterMutate?.()
          },
        },
        {
          label: '取消缩进',
          shortcut: 'Shift+Tab',
          disabled: !editor.canUnnestBlock(),
          run: () => {
            editor.unnestBlock()
            opts.onAfterMutate?.()
          },
        },
        { type: 'sep' },
        {
          label: '删除图片',
          shortcut: 'Del',
          danger: true,
          run: () => {
            editor.removeBlocks([block])
            editor.focus()
            opts.onAfterMutate?.()
          },
        },
      )
    }
    return items
  }

  function buildLinkItems(anchor: HTMLAnchorElement): MenuItemSpec[] {
    const editor = getEditor()
    const noteId = anchor.getAttribute('data-note-id')
    if (noteId) {
      return [
        { label: '打开关联笔记', run: () => opts.onOpenNote?.(noteId, {}) },
        { label: '在右侧分屏打开', run: () => opts.onOpenNote?.(noteId, { split: true }) },
        { label: '在新标签页打开', run: () => opts.onOpenNote?.(noteId, { newTab: true }) },
      ]
    }
    const href = urlOf(anchor.getAttribute('href'))
    if (!href) return []
    const items: MenuItemSpec[] = [
      { label: '打开链接', run: () => opts.onReadLink?.(href) },
      {
        label: '复制链接地址',
        run: async () => {
          await writeTextToClipboard(href)
          opts.onToast?.('已复制链接地址')
        },
      },
    ]
    if (editor.isEditable) {
      items.push(
        { type: 'sep' },
        { label: '编辑链接…', run: () => opts.onOpenLinkDialog() },
        {
          label: '移除链接',
          danger: true,
          run: () => {
            editor.deleteLink()
            opts.onAfterMutate?.()
          },
        },
      )
    }
    return items
  }

  function buildTextItems(): MenuItemSpec[] {
    const editor = getEditor()
    const selectedText = editor.getSelectedText()
    const hasSel = selectedText.length > 0
    if (!editor.isEditable) {
      const ro: MenuItemSpec[] = []
      if (hasSel) ro.push({ label: '复制', shortcut: 'Ctrl+C', run: () => writeTextToClipboard(selectedText) })
      ro.push({ label: '全选', shortcut: 'Ctrl+A', run: () => editor._tiptapEditor.commands.selectAll() })
      return ro
    }

    const styles = editor.getActiveStyles() as Record<string, unknown>
    let curBlock: any = null
    try {
      curBlock = editor.getTextCursorPosition().block
    } catch {
      curBlock = null
    }

    const items: MenuItemSpec[] = [
      {
        label: '剪切',
        shortcut: 'Ctrl+X',
        disabled: !hasSel,
        run: async () => {
          await writeTextToClipboard(selectedText)
          editor._tiptapEditor.commands.deleteSelection()
          opts.onAfterMutate?.()
        },
      },
      {
        label: '复制',
        shortcut: 'Ctrl+C',
        disabled: !hasSel,
        run: () => writeTextToClipboard(selectedText),
      },
      {
        label: '粘贴为纯文本',
        shortcut: 'Ctrl+Shift+V',
        run: () => pastePlainText(),
      },
      { type: 'sep' },
    ]

    if (hasSel) {
      items.push(
        {
          label: '加粗',
          shortcut: 'Ctrl+B',
          checked: Boolean(styles.bold),
          run: () => {
            editor.toggleStyles({ bold: true })
            opts.onAfterMutate?.()
          },
        },
        {
          label: '斜体',
          shortcut: 'Ctrl+I',
          checked: Boolean(styles.italic),
          run: () => {
            editor.toggleStyles({ italic: true })
            opts.onAfterMutate?.()
          },
        },
        {
          label: '高亮',
          shortcut: 'Ctrl+Shift+H',
          checked: Boolean(styles.backgroundColor && styles.backgroundColor !== 'default'),
          run: () => {
            if (styles.backgroundColor && styles.backgroundColor !== 'default') {
              editor.removeStyles({ backgroundColor: String(styles.backgroundColor) })
            } else {
              editor.addStyles({ backgroundColor: 'yellow' })
            }
            opts.onAfterMutate?.()
          },
        },
        {
          label: '行内代码',
          shortcut: 'Ctrl+E',
          checked: Boolean(styles.code),
          run: () => {
            editor.toggleStyles({ code: true })
            opts.onAfterMutate?.()
          },
        },
        { label: '添加/编辑链接…', shortcut: 'Ctrl+K', run: () => opts.onOpenLinkDialog() },
      )
      if (opts.onCreateTodo && selectedText.trim()) {
        items.push({ label: '转为 Toolbox 待办', run: () => opts.onCreateTodo?.(selectedText.trim()) })
      }
      items.push(
        { type: 'sep' },
        {
          label: '清除格式',
          shortcut: 'Ctrl+\\',
          run: () => {
            editor._tiptapEditor.chain().focus().unsetAllMarks().run()
            opts.onAfterMutate?.()
          },
        },
      )
    } else {
      items.push(
        { label: '插入图片…', run: () => opts.onOpenImagePicker() },
        { label: '插入表格…', run: () => opts.onOpenTableDialog() },
        { type: 'sep' },
        {
          label: '无序列表',
          checked: curBlock?.type === 'bulletListItem',
          run: () => {
            if (curBlock) {
              editor.updateBlock(curBlock, { type: curBlock.type === 'bulletListItem' ? 'paragraph' : 'bulletListItem' })
              opts.onAfterMutate?.()
            }
          },
        },
        {
          label: '有序列表',
          checked: curBlock?.type === 'numberedListItem',
          run: () => {
            if (curBlock) {
              editor.updateBlock(curBlock, { type: curBlock.type === 'numberedListItem' ? 'paragraph' : 'numberedListItem' })
              opts.onAfterMutate?.()
            }
          },
        },
        {
          label: '任务清单',
          checked: curBlock?.type === 'checkListItem',
          run: () => {
            if (curBlock) {
              editor.updateBlock(curBlock, { type: curBlock.type === 'checkListItem' ? 'paragraph' : 'checkListItem' })
              opts.onAfterMutate?.()
            }
          },
        },
        {
          label: '引用',
          checked: curBlock?.type === 'quote',
          run: () => {
            if (curBlock) {
              editor.updateBlock(curBlock, { type: curBlock.type === 'quote' ? 'paragraph' : 'quote' })
              opts.onAfterMutate?.()
            }
          },
        },
        { type: 'sep' },
        {
          label: '上移当前块',
          shortcut: 'Alt+↑',
          run: () => {
            editor.moveBlocksUp()
            opts.onAfterMutate?.()
          },
        },
        {
          label: '下移当前块',
          shortcut: 'Alt+↓',
          run: () => {
            editor.moveBlocksDown()
            opts.onAfterMutate?.()
          },
        },
      )
    }

    items.push(
      { type: 'sep' },
      { label: '全选', shortcut: 'Ctrl+A', run: () => editor._tiptapEditor.commands.selectAll() },
    )
    return items
  }

  const onContextMenu = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    if (!target) return
    const editor = getEditor()
    const body = editor.domElement
    if (!body || !body.contains(target)) return
    if (target.closest('.te-ui-chrome, .bn-side-menu, .bn-toolbar, .bn-menu-dropdown')) return

    // 1. Image block right-click
    const imgBlockEl = target.closest<HTMLElement>('[data-content-type="image"]')
    if (imgBlockEl) {
      const blockId = findBlockIdFromElement(imgBlockEl)
      if (blockId) {
        if (editor.isEditable) {
          try {
            editor.setTextCursorPosition(blockId, 'start')
          } catch {
            // ignore
          }
        }
        const items = buildImageItems(blockId, imgBlockEl.querySelector('img'))
        if (items.length) {
          e.preventDefault()
          e.stopPropagation()
          renderMenu(items, e.clientX, e.clientY)
          return
        }
      }
    }

    // 2. Link / WikiLink right-click
    const anchor = target.closest<HTMLAnchorElement>('a[href], a[data-note-id]')
    if (anchor && body.contains(anchor)) {
      const items = buildLinkItems(anchor)
      if (items.length) {
        e.preventDefault()
        e.stopPropagation()
        renderMenu(items, e.clientX, e.clientY)
        return
      }
    }

    // 3. General text / block right-click
    e.preventDefault()
    e.stopPropagation()
    renderMenu(buildTextItems(), e.clientX, e.clientY)
  }

  const onDocDown = (e: PointerEvent) => {
    if (!menu.hidden && !menu.contains(e.target as Node)) hide()
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (!menu.hidden && e.key === 'Escape') {
      e.preventDefault()
      hide()
    }
  }
  const onScrollOrResize = () => {
    if (!menu.hidden) hide()
  }

  root.addEventListener('contextmenu', onContextMenu)
  document.addEventListener('pointerdown', onDocDown, true)
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('resize', onScrollOrResize)
  window.addEventListener('blur', onScrollOrResize)
  window.addEventListener('scroll', onScrollOrResize, true)

  return {
    hide,
    destroy() {
      root.removeEventListener('contextmenu', onContextMenu)
      document.removeEventListener('pointerdown', onDocDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onScrollOrResize)
      window.removeEventListener('blur', onScrollOrResize)
      window.removeEventListener('scroll', onScrollOrResize, true)
      menu.remove()
    },
  }
}

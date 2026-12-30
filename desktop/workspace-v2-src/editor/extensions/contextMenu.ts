import { NodeSelection, TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { toDataUri } from '../blobPool'
import { urlOf } from '../sanitize'
import { openGlobalLightbox } from './figureImage'
import { moveCurrentBlock } from './richFormat'

export interface ContextMenuOptions {
  onReadLink?: (href: string) => void
  onOpenNote?: (noteId: string, opts: { split?: boolean; newTab?: boolean }) => void
  onOpenLinkDialog: () => void
  onOpenImagePicker: () => void
  onOpenTableDialog: () => void
  onOpenSlash: () => void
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

export function attachContextMenu(
  root: HTMLElement,
  editor: Editor,
  opts: ContextMenuOptions,
): ContextMenuController {
  const menu = document.createElement('div')
  menu.className = 'te-ctx-menu te-ui-chrome'
  menu.setAttribute('data-te-ui', '1')
  menu.setAttribute('role', 'menu')
  menu.hidden = true
  document.body.append(menu)

  const body = editor.view.dom as HTMLElement

  function hide() {
    menu.hidden = true
  }

  function findFigureAtDom(figDom: HTMLElement): { pos: number; node: PMNode } | null {
    let found: { pos: number; node: PMNode } | null = null
    editor.state.doc.descendants((node, pos) => {
      if (found) return false
      if (node.type.name === 'figureImage') {
        const d = editor.view.nodeDOM(pos)
        if (d === figDom || (d instanceof HTMLElement && d.contains(figDom))) {
          found = { pos, node }
          return false
        }
      }
      return true
    })
    return found
  }

  async function copyFigureImage(node: PMNode, figDom: HTMLElement) {
    try {
      const dataUri = toDataUri(String(node.attrs.src || '')) || String(node.attrs.src || '')
      const res = await fetch(dataUri)
      const blob = await res.blob()
      if (blob.type === 'image/png' && navigator.clipboard && 'write' in navigator.clipboard) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        opts.onToast?.('已复制图片到剪贴板')
        return
      }
      const img = figDom.querySelector('img')
      if (!img) throw new Error('missing img')
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth || img.width || 1
      canvas.height = img.naturalHeight || img.height || 1
      canvas.getContext('2d')?.drawImage(img, 0, 0)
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

  function insertAfterFigure(pos: number, size: number) {
    const { state, view } = editor
    const { doc, schema } = state
    const paragraphType = schema.nodes.paragraph
    if (!paragraphType) return
    const $fig = doc.resolve(pos)
    for (let d = $fig.depth; d > 0; d--) {
      const n = $fig.node(d)
      if (n.type.name === 'listItem' || n.type.name === 'taskItem') {
        const afterItem = $fig.after(d)
        const attrs = n.type.name === 'taskItem' ? { checked: false } : null
        const tr = state.tr.insert(afterItem, n.type.create(attrs, paragraphType.create()))
        tr.setSelection(TextSelection.create(tr.doc, afterItem + 2))
        view.dispatch(tr.scrollIntoView())
        view.focus()
        opts.onAfterMutate?.()
        return
      }
    }
    const after = pos + size
    const tr = state.tr.insert(after, paragraphType.create())
    tr.setSelection(TextSelection.create(tr.doc, after + 1))
    view.dispatch(tr.scrollIntoView())
    view.focus()
    opts.onAfterMutate?.()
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
    if (!editor.isEditable) return
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        editor.chain().focus().insertContent(text).run()
        opts.onAfterMutate?.()
      }
    } catch {
      opts.onToast?.('请使用 Ctrl+Shift+V 粘贴纯文本')
    }
  }

  function renderMenu(items: MenuItemSpec[], clientX: number, clientY: number) {
    // Collapse leading/trailing/duplicate separators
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

  function buildImageItems(figDom: HTMLElement, hit: { pos: number; node: PMNode }): MenuItemSpec[] {
    const { pos, node } = hit
    const align = String(node.attrs.align || 'center')
    const width = node.attrs.width ? String(node.attrs.width) : null
    const patch = (attrs: Record<string, unknown>) => {
      const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...attrs })
      editor.view.dispatch(tr)
      opts.onAfterMutate?.()
    }
    const items: MenuItemSpec[] = [
      {
        label: '放大预览',
        run: () => openGlobalLightbox(String(node.attrs.src || ''), String(node.attrs.alt || ''), String(node.attrs.caption || '')),
      },
      {
        label: '复制图片',
        run: () => copyFigureImage(node, figDom),
      },
    ]
    if (editor.isEditable) {
      items.push(
        { type: 'sep' },
        {
          label: node.attrs.caption ? '编辑图片说明' : '添加图片说明',
          run: () => {
            const cap = figDom.querySelector<HTMLElement>('.te-fig-caption')
            if (cap) {
              cap.hidden = false
              cap.contentEditable = 'true'
              cap.focus()
            }
          },
        },
        {
          label: '左对齐',
          checked: align === 'left',
          run: () => patch({ align: 'left' }),
        },
        {
          label: '居中对齐',
          checked: align === 'center',
          run: () => patch({ align: 'center' }),
        },
        {
          label: '铺满宽度',
          checked: align === 'full',
          run: () => patch({ align: 'full', width: null }),
        },
        { type: 'sep' },
        {
          label: '宽度 50%',
          checked: width === '50%',
          run: () => patch({ align: align === 'full' ? 'center' : align, width: '50%' }),
        },
        {
          label: '宽度 75%',
          checked: width === '75%',
          run: () => patch({ align: align === 'full' ? 'center' : align, width: '75%' }),
        },
        {
          label: '恢复原宽',
          checked: !width && align !== 'full',
          run: () => patch({ align: align === 'full' ? 'center' : align, width: null }),
        },
        { type: 'sep' },
        {
          label: '在下方插入新行',
          shortcut: 'Enter',
          run: () => insertAfterFigure(pos, node.nodeSize),
        },
        {
          label: '删除图片',
          shortcut: 'Del',
          danger: true,
          run: () => {
            const tr = editor.state.tr.delete(pos, pos + node.nodeSize)
            editor.view.dispatch(tr)
            editor.view.focus()
            opts.onAfterMutate?.()
          },
        },
      )
    }
    return items
  }

  function buildLinkItems(anchor: HTMLAnchorElement): MenuItemSpec[] {
    const noteId = anchor.getAttribute('data-note-id')
    if (noteId) {
      const items: MenuItemSpec[] = [
        { label: '打开关联笔记', run: () => opts.onOpenNote?.(noteId, {}) },
        { label: '在右侧分屏打开', run: () => opts.onOpenNote?.(noteId, { split: true }) },
        { label: '在新标签页打开', run: () => opts.onOpenNote?.(noteId, { newTab: true }) },
      ]
      if (editor.isEditable) {
        items.push(
          { type: 'sep' },
          {
            label: '删除双向链接',
            danger: true,
            run: () => {
              try {
                const pos = editor.view.posAtDOM(anchor, 0)
                const node = editor.state.doc.nodeAt(pos)
                if (node && node.type.name === 'wikiLink') {
                  editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize))
                  opts.onAfterMutate?.()
                }
              } catch {
                // ignore
              }
            },
          },
        )
      }
      return items
    }

    const href = urlOf(anchor.getAttribute('href'))
    if (!href) return []
    const selectLink = () => {
      try {
        const pos = editor.view.posAtDOM(anchor, 0)
        if (typeof pos === 'number' && pos >= 0) {
          editor.chain().setTextSelection(pos + 1).extendMarkRange('link').run()
        }
      } catch {
        // ignore
      }
    }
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
        {
          label: '编辑链接…',
          run: () => {
            selectLink()
            opts.onOpenLinkDialog()
          },
        },
        {
          label: '移除链接',
          danger: true,
          run: () => {
            selectLink()
            editor.chain().focus().extendMarkRange('link').unsetLink().run()
            opts.onAfterMutate?.()
          },
        },
      )
    }
    return items
  }

  function buildTableItems(): MenuItemSpec[] {
    const { selection } = editor.state
    const hasSel = !selection.empty && !(selection instanceof NodeSelection)
    const selectedText = hasSel ? editor.state.doc.textBetween(selection.from, selection.to, '\n') : ''
    const items: MenuItemSpec[] = []
    if (hasSel) {
      items.push(
        {
          label: '复制',
          shortcut: 'Ctrl+C',
          run: () => writeTextToClipboard(selectedText),
        },
        {
          label: '剪切',
          shortcut: 'Ctrl+X',
          run: async () => {
            await writeTextToClipboard(selectedText)
            editor.chain().focus().deleteSelection().run()
            opts.onAfterMutate?.()
          },
        },
        { type: 'sep' },
      )
    }
    items.push(
      { label: '上方插入行', run: () => { editor.chain().focus().addRowBefore().run(); opts.onAfterMutate?.() } },
      { label: '下方插入行', run: () => { editor.chain().focus().addRowAfter().run(); opts.onAfterMutate?.() } },
      { label: '删除当前行', danger: true, run: () => { editor.chain().focus().deleteRow().run(); opts.onAfterMutate?.() } },
      { type: 'sep' },
      { label: '左侧插入列', run: () => { editor.chain().focus().addColumnBefore().run(); opts.onAfterMutate?.() } },
      { label: '右侧插入列', run: () => { editor.chain().focus().addColumnAfter().run(); opts.onAfterMutate?.() } },
      { label: '删除当前列', danger: true, run: () => { editor.chain().focus().deleteColumn().run(); opts.onAfterMutate?.() } },
      { type: 'sep' },
      { label: '切换表头行', run: () => { editor.chain().focus().toggleHeaderRow().run(); opts.onAfterMutate?.() } },
    )
    if (editor.can().mergeCells()) {
      items.push({ label: '合并单元格', run: () => { editor.chain().focus().mergeCells().run(); opts.onAfterMutate?.() } })
    }
    if (editor.can().splitCell()) {
      items.push({ label: '拆分单元格', run: () => { editor.chain().focus().splitCell().run(); opts.onAfterMutate?.() } })
    }
    items.push(
      { type: 'sep' },
      { label: '删除整个表格', danger: true, run: () => { editor.chain().focus().deleteTable().run(); opts.onAfterMutate?.() } },
    )
    return items
  }

  function buildTextItems(): MenuItemSpec[] {
    const { selection } = editor.state
    const hasSel = !selection.empty && !(selection instanceof NodeSelection)
    const selectedText = hasSel ? editor.state.doc.textBetween(selection.from, selection.to, '\n') : ''

    if (!editor.isEditable) {
      const ro: MenuItemSpec[] = []
      if (hasSel) {
        ro.push({
          label: '复制',
          shortcut: 'Ctrl+C',
          run: () => writeTextToClipboard(selectedText),
        })
      }
      ro.push({
        label: '全选',
        shortcut: 'Ctrl+A',
        run: () => editor.commands.selectAll(),
      })
      return ro
    }

    const items: MenuItemSpec[] = [
      {
        label: '剪切',
        shortcut: 'Ctrl+X',
        disabled: !hasSel,
        run: async () => {
          await writeTextToClipboard(selectedText)
          editor.chain().focus().deleteSelection().run()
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
        { label: '加粗', shortcut: 'Ctrl+B', checked: editor.isActive('bold'), run: () => { editor.chain().focus().toggleBold().run(); opts.onAfterMutate?.() } },
        { label: '斜体', shortcut: 'Ctrl+I', checked: editor.isActive('italic'), run: () => { editor.chain().focus().toggleItalic().run(); opts.onAfterMutate?.() } },
        { label: '高亮', shortcut: 'Ctrl+Shift+H', checked: editor.isActive('highlight'), run: () => { editor.chain().focus().toggleHighlight({ color: 'yellow' }).run(); opts.onAfterMutate?.() } },
        { label: '行内代码', shortcut: 'Ctrl+E', checked: editor.isActive('code'), run: () => { editor.chain().focus().toggleCode().run(); opts.onAfterMutate?.() } },
        { label: '添加/编辑链接…', shortcut: 'Ctrl+K', run: () => opts.onOpenLinkDialog() },
      )
      if (opts.onCreateTodo && selectedText.trim()) {
        items.push({
          label: '转为 Toolbox 待办',
          run: () => opts.onCreateTodo?.(selectedText.trim()),
        })
      }
      items.push(
        { type: 'sep' },
        { label: '清除格式', shortcut: 'Ctrl+\\', run: () => { editor.chain().focus().unsetAllMarks().run(); opts.onAfterMutate?.() } },
      )
    } else {
      items.push(
        { label: '插入块…', shortcut: '/', run: () => opts.onOpenSlash() },
        { label: '插入图片…', run: () => opts.onOpenImagePicker() },
        { label: '插入表格…', run: () => opts.onOpenTableDialog() },
        { type: 'sep' },
        { label: '无序列表', checked: editor.isActive('bulletList'), run: () => { editor.chain().focus().toggleBulletList().run(); opts.onAfterMutate?.() } },
        { label: '有序列表', checked: editor.isActive('orderedList'), run: () => { editor.chain().focus().toggleOrderedList().run(); opts.onAfterMutate?.() } },
        { label: '任务清单', checked: editor.isActive('taskList'), run: () => { editor.chain().focus().toggleTaskList().run(); opts.onAfterMutate?.() } },
        { label: '引用', checked: editor.isActive('blockquote'), run: () => { editor.chain().focus().toggleBlockquote().run(); opts.onAfterMutate?.() } },
        { type: 'sep' },
        { label: '上移当前项', shortcut: 'Alt+↑', run: () => { if (moveCurrentBlock(editor, -1)) opts.onAfterMutate?.() } },
        { label: '下移当前项', shortcut: 'Alt+↓', run: () => { if (moveCurrentBlock(editor, 1)) opts.onAfterMutate?.() } },
      )
    }

    items.push(
      { type: 'sep' },
      { label: '全选', shortcut: 'Ctrl+A', run: () => editor.chain().focus().selectAll().run() },
    )
    return items
  }

  const onContextMenu = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null
    if (!target) return
    if (target.closest('.te-ui-chrome') && !target.closest('[data-figure-block]')) return
    if (!body.contains(target)) return

    // 1. Figure image right-click
    const figDom = target.closest('[data-figure-block]') as HTMLElement | null
    if (figDom) {
      const hit = findFigureAtDom(figDom)
      if (hit) {
        e.preventDefault()
        e.stopPropagation()
        if (editor.isEditable) {
          try {
            editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, hit.pos)))
          } catch {
            // ignore
          }
        }
        renderMenu(buildImageItems(figDom, hit), e.clientX, e.clientY)
        return
      }
    }

    // 2. Link / WikiLink right-click
    const anchor = target.closest('a[href], a[data-note-id]') as HTMLAnchorElement | null
    if (anchor && body.contains(anchor)) {
      const items = buildLinkItems(anchor)
      if (items.length) {
        e.preventDefault()
        e.stopPropagation()
        renderMenu(items, e.clientX, e.clientY)
        return
      }
    }

    // 3. Table cell right-click (when editable)
    const cell = target.closest('td, th') as HTMLElement | null
    if (cell && body.contains(cell) && editor.isEditable) {
      if (!editor.isActive('table')) {
        const coords = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
        if (coords) {
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(coords.pos))))
        }
      }
      e.preventDefault()
      e.stopPropagation()
      renderMenu(buildTableItems(), e.clientX, e.clientY)
      return
    }

    // 4. Text / selection / block right-click
    e.preventDefault()
    e.stopPropagation()
    // If no active selection, move caret to right-click point so block actions target clicked line!
    if (editor.isEditable && editor.state.selection.empty) {
      const coords = editor.view.posAtCoords({ left: e.clientX, top: e.clientY })
      if (coords) {
        try {
          editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(coords.pos))))
        } catch {
          // ignore
        }
      }
    }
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

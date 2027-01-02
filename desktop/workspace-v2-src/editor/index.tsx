import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { BlockNoteEditor } from '@blocknote/core'
import { SideMenuExtension } from '@blocknote/core/extensions'
import { zh } from '@blocknote/core/locales'
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state'

import { blobPoolStats, dehydrateHtml, hydrateHtml, readFileAsDataUri, toBlobUrl, toDataUri } from './blobPool'
import { createToolboxInputRules, HIGHLIGHT_COLORS, looksLikeMarkdown, TEXT_COLORS } from './chineseRules'
import { attachBlockNoteContextMenu } from './contextMenu'
import { ToolboxBlockNoteView, type NotePreviewData, type NoteSearchItem } from './editorView'
import { blocksToCleanHtml, htmlToBlocks, type CodecBlock } from './htmlCodec'
import { openGlobalLightbox } from './lightbox'
import { clean, escapeHtml, exportHTML, fromMarkdown, markdown, matches, serialize, text, urlOf } from './sanitize'
import { toolboxSchema } from './schema'

const icons: Record<string, string> = {
  bold: 'M6 4h8a4 4 0 0 1 0 8H6z M6 12h9a4 4 0 0 1 0 8H6z',
  italic: 'M10 4h9M5 20h9M14.5 4l-5 16',
  underline: 'M6 4v7a6 6 0 0 0 12 0V4M4 21h16',
  strikeThrough: 'M17 6c-.8-2-3-3-5-3C5 3 5 9 10 10M15 13c5 1 4 7-3 7-3 0-5-1-6-3M3 12h18',
  code: 'm8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14',
  colorPalette: 'M6 17l6-13 6 13M8.5 12h7M4 20h16',
  highlight: 'm10 15-5-5 8-8 7 7-8 8zM6 11l-3 5h6l2-2M3 21h18',
  insertUnorderedList: 'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
  insertOrderedList: 'M10 7h11M10 17h11M3 5l2-1v6M3 10h4M3 15c0-3 5-3 4 0L3 20h4',
  taskList: 'M9 6h12M9 12h12M9 18h12M3 5l1.5 1.5L7 4M3 11l1.5 1.5L7 10M3 17h3v3H3z',
  outdent: 'M11 6h10M11 12h10M11 18h10M7 8l-4 4 4 4',
  indent: 'M11 6h10M11 12h10M11 18h10M3 8l4 4-4 4',
  align: 'M4 6h16M4 11h11M4 16h16M4 20h9',
  alignCenter: 'M4 6h16M6.5 11h11M4 16h16M7.5 20h9',
  alignRight: 'M4 6h16M9 11h11M4 16h16M11 20h9',
  blockquote: 'M4 10h6v6H4v-6c0-3 1-5 4-6M14 10h6v6h-6v-6c0-3 1-5 4-6',
  callout: 'M12 3 4 7v6c0 5 3.5 7.5 8 9 4.5-1.5 8-4 8-9V7l-8-4zM12 8v5M12 16h.01',
  pre: 'M4 5h16v14H4zM8.5 10l-2 2 2 2M15.5 10l2 2-2 2M13 9l-2 6',
  link: 'M13 5l1-1a4.5 4.5 0 0 1 6 6l-4 4a4.5 4.5 0 0 1-6 0M11 19l-1 1a4.5 4.5 0 0 1-6-6l4-4a4.5 4.5 0 0 1 6 0',
  image: 'M3 5q0-2 2-2h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2zM3 17l6-6 5 5 3-3 4 4M15 7a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3',
  table: 'M3 4h18v16H3zM3 10h18M3 15h18M9 10v10M15 10v10',
  divider: 'M3 12h18',
  superscript: 'M4 19l7-10M11 19L4 9M15 7c0-1.5 3-2 3 0s-3 3-3 4h3.5',
  subscript: 'M4 15l7-10M11 15L4 5M15 16c0-1.5 3-2 3 0s-3 3-3 4h3.5',
  removeFormat: 'M6 4h13M13 4l-5 16H4m4 0h3M15 15l6 6M15 21l6-6',
  undo: 'M3 11h11a6 6 0 0 1 0 12M9 5l-6 6 6 6',
  redo: 'M21 11H10a6 6 0 0 0 0 12M15 5l6 6-6 6',
  more: 'M4 12h1m6 0h1m6 0h1',
}

const commands: Array<[string, string, string?, boolean?]> = [
  ['bold', '加粗', 'Ctrl+B', true],
  ['italic', '斜体', 'Ctrl+I'],
  ['underline', '下划线', 'Ctrl+U'],
  ['strikeThrough', '删除线', 'Ctrl+Shift+X'],
  ['code', '行内代码', 'Ctrl+E'],
  ['colorPalette', '文字颜色与高亮'],
  ['highlight', '快速高亮', 'Ctrl+Shift+H'],
  ['insertUnorderedList', '无序列表', 'Ctrl+Shift+8', true],
  ['insertOrderedList', '有序列表', 'Ctrl+Shift+7'],
  ['taskList', '任务清单', 'Ctrl+Shift+9'],
  ['outdent', '减少缩进', 'Shift+Tab'],
  ['indent', '增加缩进', 'Tab'],
  ['align', '对齐方式', 'Ctrl+Shift+L/E/R', true],
  ['blockquote', '引用', 'Ctrl+Shift+Q', true],
  ['callout', '提示块'],
  ['pre', '代码块', 'Ctrl+Alt+C'],
  ['link', '链接', 'Ctrl+K', true],
  ['image', '图片'],
  ['table', '表格'],
  ['divider', '分隔线'],
  ['superscript', '上标', 'Ctrl+.', true],
  ['subscript', '下标', 'Ctrl+,'],
  ['removeFormat', '清除格式', 'Ctrl+\\'],
  ['undo', '撤销', 'Ctrl+Z', true],
  ['redo', '重做', 'Ctrl+Y'],
]

const styleNames: Record<string, string> = {
  p: '正文',
  h1: '标题 1',
  h2: '标题 2',
  h3: '标题 3',
  h4: '标题 4',
  blockquote: '引用',
  pre: '代码块',
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', label = ''): HTMLElementTagNameMap[K] {
  const elem = document.createElement(tag)
  if (cls) elem.className = cls
  if (label) elem.textContent = label
  return elem
}

function iconSvg(id: string, strokeWidth?: string) {
  const sw = strokeWidth ?? (id === 'bold' ? '2.6' : id === 'more' ? '3.5' : '1.85')
  return (
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="' +
    sw +
    '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    icons[id] +
    '"/></svg>'
  )
}

export interface HeadingInfo {
  level: number
  text: string
  id: string
  index: number
}

export interface MountOptions {
  html?: string
  editable?: boolean
  showToolbar?: boolean
  toolbarContainer?: HTMLElement | null
  useLinkPopover?: boolean
  placeholder?: string
  initialState?: EditorState | null
  onChange?: (html: string) => void
  onReadLink?: (href: string) => void
  onOpenNote?: (noteId: string, opts: { split?: boolean; newTab?: boolean }) => void
  onCreateNote?: (title: string) => NoteSearchItem | null
  onSearchNotes?: (query: string) => NoteSearchItem[]
  onGetNotePreview?: (noteId: string) => NotePreviewData | null
  onClickTag?: (tag: string) => void
  onCreateTodo?: (text: string) => void
  onHeadingsChange?: (headings: HeadingInfo[]) => void
  onFocus?: () => void
  onFocusTitle?: () => void
  onToast?: (message: string) => void
}

function extractInlineText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((item: any) => {
      if (!item) return ''
      if (item.type === 'text') return String(item.text || '')
      if (item.type === 'link') return extractInlineText(item.content)
      if (item.type === 'wikiLink') return String(item.props?.title || '')
      if (item.type === 'tag') return '#' + String(item.props?.tag || '')
      return ''
    })
    .join('')
}

function collectHeadings(editor: BlockNoteEditor<any, any, any>): HeadingInfo[] {
  const list: HeadingInfo[] = []
  editor.forEachBlock(block => {
    if (block.type === 'heading') {
      list.push({
        level: Number((block.props as any)?.level || 1),
        text: extractInlineText(block.content).trim() || '无标题',
        id: block.id,
        index: list.length,
      })
    }
    return true
  })
  return list
}

function mount(container: HTMLElement, options: MountOptions = {}) {
  const {
    html = '',
    editable: initialEditable = true,
    showToolbar = true,
    toolbarContainer = null,
    useLinkPopover = false,
    placeholder = '开始书写，输入 / 插入块，输入 [[ 链接笔记…',
    initialState = null,
    onChange = () => {},
    onReadLink = () => {},
    onOpenNote,
    onCreateNote,
    onSearchNotes,
    onGetNotePreview,
    onClickTag,
    onCreateTodo,
    onHeadingsChange,
    onFocus,
    onFocusTitle,
    onToast,
  } = options

  const root = el('div', 'te-root')
  const toolbar = el('div', 'te-tools')
  const moreTools = el('div', 'te-extra')
  const colorPop = el('div', 'te-tool-pop te-color-tray te-ui-chrome')
  const alignPop = el('div', 'te-tool-pop te-align-pop te-ui-chrome')
  const surface = el('div', 'te-surface')
  const picker = el('input')
  const hint = el('div', 'te-hint')
  const buttons = new Map<string, HTMLButtonElement>()
  const format = el('select', 'te-format')
  const owner = new AbortController()
  const listen = (node: EventTarget, type: string, fn: EventListenerOrEventListenerObject, capture = false) =>
    node.addEventListener(type, fn, { signal: owner.signal, capture })

  let composing = false
  let pastePlainNext = false
  let currentEditable = Boolean(initialEditable)
  let wantShowToolbar = Boolean(showToolbar)
  let alertTimer: number | undefined
  let changeTimer: number | undefined
  let scheduled = 0
  let suppressChange = false
  let last = clean(html)
  let bnEditor!: BlockNoteEditor<any, any, any>

  const active = () => !owner.signal.aborted && root.isConnected
  const externalToolbar = Boolean(toolbarContainer)

  picker.hidden = true
  picker.type = 'file'
  picker.multiple = true
  picker.accept = 'image/png,image/jpeg,image/webp,image/gif'
  hint.setAttribute('role', 'status')
  hint.hidden = true
  colorPop.setAttribute('data-te-ui', '1')
  colorPop.hidden = true
  alignPop.setAttribute('data-te-ui', '1')
  alignPop.hidden = true
  if (externalToolbar) {
    colorPop.classList.add('te-tool-pop-fixed')
    alignPop.classList.add('te-tool-pop-fixed')
  }
  toolbar.setAttribute('role', 'group')
  toolbar.setAttribute('aria-label', '正文排版')
  format.setAttribute('aria-label', '段落样式')
  for (const [value, title] of Object.entries(styleNames)) format.add(new Option(title, value))
  toolbar.append(format)

  function syncToolbarHostVisibility(canEdit: boolean) {
    root.classList.toggle('te-toolbar-hidden', !wantShowToolbar)
    root.classList.toggle('te-readonly', !canEdit)
    if (toolbarContainer) {
      toolbarContainer.hidden = !wantShowToolbar || !canEdit
    }
  }

  function closeToolPopovers() {
    colorPop.hidden = true
    alignPop.hidden = true
    buttons.get('colorPalette')?.setAttribute('aria-expanded', 'false')
    buttons.get('align')?.setAttribute('aria-expanded', 'false')
  }

  function openAnchoredPopover(anchor: HTMLElement, pop: HTMLElement) {
    const wasHidden = pop.hidden
    closeToolPopovers()
    if (!wasHidden) return
    pop.hidden = false
    anchor.setAttribute('aria-expanded', 'true')
    const btnRect = anchor.getBoundingClientRect()
    const popW = pop.offsetWidth || 220
    if (externalToolbar) {
      const left = Math.max(8, Math.min(btnRect.left, window.innerWidth - popW - 8))
      const top = Math.min(btnRect.bottom + 5, window.innerHeight - (pop.offsetHeight || 120) - 8)
      pop.style.left = `${left}px`
      pop.style.top = `${Math.max(8, top)}px`
    } else {
      const rootRect = root.getBoundingClientRect()
      const left = Math.max(0, Math.min(btnRect.left - rootRect.left, Math.max(0, rootRect.width - popW)))
      pop.style.left = `${left}px`
      pop.style.top = `${btnRect.bottom - rootRect.top + 5}px`
    }
  }

  function makeButton(id: string, label: string, shortcut?: string, groupStart?: boolean) {
    const button = el('button', 'te-btn' + (groupStart ? ' te-group-start' : ''))
    button.type = 'button'
    button.title = shortcut ? label + ' (' + shortcut + ')' : label
    button.dataset.tool = id
    button.setAttribute('aria-label', label)
    if (id === 'colorPalette' || id === 'align') button.setAttribute('aria-expanded', 'false')
    button.innerHTML = iconSvg(id)
    listen(button, 'mousedown', event => event.preventDefault())
    listen(button, 'click', () => execute(id))
    buttons.set(id, button)
    return button
  }

  for (const info of commands) toolbar.append(makeButton(...info))
  const more = makeButton('more', '更多格式')
  more.setAttribute('aria-expanded', 'false')
  toolbar.append(more, moreTools)
  syncToolbarHostVisibility(currentEditable)
  if (toolbarContainer) {
    toolbarContainer.replaceChildren(toolbar)
    document.body.append(colorPop, alignPop)
    root.append(hint, surface, picker)
  } else {
    root.append(toolbar, colorPop, alignPop, hint, surface, picker)
  }
  container.replaceChildren(root)

  // Build toolbar Color & Highlight popover
  {
    const textLbl = el('div', 'te-tray-label', '文字颜色')
    const textRow = el('div', 'te-tray-row')
    const defaultText = el('button', 'te-text-swatch te-swatch-clear', 'A')
    defaultText.type = 'button'
    defaultText.title = '默认文字颜色'
    defaultText.onmousedown = e => e.preventDefault()
    defaultText.onclick = () => {
      bnEditor.removeStyles({ textColor: 'default' })
      closeToolPopovers()
      flushChange()
    }
    textRow.append(defaultText)
    for (const tc of TEXT_COLORS) {
      const b = el('button', 'te-text-swatch', 'A')
      b.type = 'button'
      b.dataset.textSwatch = tc.id
      b.title = '文字：' + tc.label
      b.onmousedown = e => e.preventDefault()
      b.onclick = () => {
        syncDomSelection()
        bnEditor.addStyles({ textColor: tc.id })
        closeToolPopovers()
        flushChange()
      }
      textRow.append(b)
    }
    const hlLbl = el('div', 'te-tray-label', '背景高亮')
    const hlRow = el('div', 'te-tray-row')
    for (const sw of HIGHLIGHT_COLORS) {
      const b = el('button', 'te-swatch')
      b.type = 'button'
      b.dataset.swatch = sw.id
      b.title = '高亮：' + sw.label
      b.onmousedown = e => e.preventDefault()
      b.onclick = () => {
        syncDomSelection()
        bnEditor.addStyles({ backgroundColor: sw.id })
        closeToolPopovers()
        flushChange()
      }
      hlRow.append(b)
    }
    const clearHl = el('button', 'te-swatch te-swatch-clear', '×')
    clearHl.type = 'button'
    clearHl.title = '取消高亮'
    clearHl.onmousedown = e => e.preventDefault()
    clearHl.onclick = () => {
      bnEditor.removeStyles({ backgroundColor: 'default' })
      closeToolPopovers()
      flushChange()
    }
    hlRow.append(clearHl)
    colorPop.append(textLbl, textRow, hlLbl, hlRow)
  }

  // Build toolbar Alignment popover
  {
    const alignItems: Array<{ value: 'left' | 'center' | 'right'; label: string; iconId: string }> = [
      { value: 'left', label: '左对齐', iconId: 'align' },
      { value: 'center', label: '居中对齐', iconId: 'alignCenter' },
      { value: 'right', label: '右对齐', iconId: 'alignRight' },
    ]
    for (const item of alignItems) {
      const b = el('button', 'te-pop-btn te-align-item')
      b.type = 'button'
      b.dataset.alignChoice = item.value
      b.innerHTML = iconSvg(item.iconId) + '<span>' + item.label + '</span>'
      b.onmousedown = e => e.preventDefault()
      b.onclick = () => {
        setBlockAlignment(item.value)
        closeToolPopovers()
        scheduleUpdate()
        flushChange()
      }
      alignPop.append(b)
    }
  }

  function announce(message: string) {
    onToast?.(message)
    clearTimeout(alertTimer)
    hint.hidden = false
    hint.textContent = message
    alertTimer = window.setTimeout(() => {
      hint.hidden = true
    }, 4200)
  }

  function dialog(
    heading: string,
    inputs: Array<{ label: string; value: string; type?: string; max?: number; required?: boolean }>,
    apply: (...values: string[]) => string | (() => void),
    remove?: (() => void) | null,
    extraTop?: (close: () => void) => HTMLElement | null,
  ) {
    const popup = el('dialog', 'te-dialog')
    const form = el('form')
    const error = el('div', 'te-error')
    error.setAttribute('role', 'alert')
    form.append(el('h3', '', heading))
    if (extraTop) {
      const extra = extraTop(() => popup.close())
      if (extra) form.append(extra)
    }
    const fields = inputs.map(({ label, value, type = 'text', max, required }) => {
      const wrapper = el('label', '', label)
      const input = el('input')
      input.type = type
      input.required = !!required
      input.value = value
      if (type === 'number') {
        input.min = '1'
        input.max = String(max)
      }
      wrapper.append(input)
      form.append(wrapper)
      return input
    })
    const actions = el('div', 'te-actions')
    const cancel = el('button', '', '取消')
    cancel.type = 'button'
    cancel.onclick = () => popup.close()
    if (remove) {
      const unlink = el('button', '', '移除链接')
      unlink.type = 'button'
      unlink.onclick = () => {
        popup.close()
        remove()
        flushChange()
      }
      actions.append(unlink)
    }
    actions.append(cancel, el('button', 'te-apply', '确定'))
    form.append(error, actions)
    popup.append(form)
    root.append(popup)
    popup.setAttribute('aria-label', heading)
    popup.onclose = () => {
      popup.remove()
      if (active()) bnEditor.focus()
    }
    form.onsubmit = event => {
      event.preventDefault()
      const submit = apply(...fields.map(input => input.value.trim()))
      if (typeof submit === 'string') {
        error.textContent = submit
        return
      }
      popup.close()
      submit()
      flushChange()
    }
    popup.onkeydown = event => event.stopPropagation()
    popup.showModal()
    fields[0]!.focus()
    fields[0]!.select()
  }

  function openLinkDialog() {
    const existingHref = bnEditor.getSelectedLinkUrl() || ''
    const selectedText = bnEditor.getSelectedText()
    const initialHref = existingHref || urlOf(selectedText)
    dialog(
      '链接',
      [
        { label: '网址或邮件地址', value: initialHref, required: true },
        { label: '显示文字', value: selectedText },
      ],
      (address, label) => {
        const url = urlOf(address)
        if (!url) return '请输入以 https://、http:// 或 mailto: 开头的地址。'
        return () => {
          const textLabel = label || url
          if (existingHref) bnEditor.editLink(url, textLabel)
          else bnEditor.createLink(url, textLabel)
        }
      },
      existingHref ? () => bnEditor.deleteLink() : null,
    )
  }

  function insertTableWithSize(rows: number, cols: number) {
    const makeCell = () => ({
      type: 'tableCell' as const,
      content: [],
      props: {
        colspan: 1,
        rowspan: 1,
        textAlignment: 'left' as const,
        backgroundColor: 'default',
        textColor: 'default',
      },
    })
    const tableBlock = {
      type: 'table' as const,
      content: {
        type: 'tableContent' as const,
        columnWidths: Array(cols).fill(undefined),
        headerRows: 1,
        rows: Array.from({ length: rows }, () => ({ cells: Array.from({ length: cols }, makeCell) })),
      },
    }
    const cur = bnEditor.getTextCursorPosition().block
    const isEmptyPara = cur.type === 'paragraph' && extractInlineText(cur.content).trim().length === 0
    if (isEmptyPara) {
      bnEditor.updateBlock(cur, tableBlock as any)
    } else {
      bnEditor.insertBlocks([tableBlock as any], cur, 'after')
    }
    bnEditor.focus()
  }

  function openTableDialog() {
    dialog(
      '插入表格',
      [
        { label: '行数（含表头）', type: 'number', value: '3', max: 60, required: true },
        { label: '列数', type: 'number', value: '3', max: 10, required: true },
      ],
      (height, width) => () => {
        const rows = Math.max(1, Math.min(60, Number(height) || 3))
        const cols = Math.max(1, Math.min(10, Number(width) || 3))
        insertTableWithSize(rows, cols)
      },
      null,
      close => {
        const wrap = el('div', 'te-table-grid-wrap')
        const cap = el('div', 'te-table-grid-cap', '快捷点选：3 × 3 表格')
        const grid = el('div', 'te-table-grid')
        const cells: HTMLButtonElement[] = []
        const maxR = 6
        const maxC = 6
        const highlight = (r: number, c: number) => {
          cap.textContent = `快捷点选：${r} × ${c} 表格`
          for (const cell of cells) {
            const cr = Number(cell.dataset.r)
            const cc = Number(cell.dataset.c)
            cell.classList.toggle('on', cr <= r && cc <= c)
          }
        }
        for (let r = 1; r <= maxR; r++) {
          for (let c = 1; c <= maxC; c++) {
            const cell = el('button', 'te-table-cell')
            cell.type = 'button'
            cell.dataset.r = String(r)
            cell.dataset.c = String(c)
            cell.setAttribute('aria-label', `${r} 行 ${c} 列`)
            cell.onmouseenter = () => highlight(r, c)
            cell.onfocus = () => highlight(r, c)
            cell.onclick = () => {
              close()
              insertTableWithSize(r, c)
              flushChange()
            }
            cells.push(cell)
            grid.append(cell)
          }
        }
        highlight(3, 3)
        wrap.append(cap, grid)
        return wrap
      },
    )
  }

  async function insertImageFiles(files: File[]) {
    const imgs = files.filter(f => /^image\//i.test(f.type))
    if (!imgs.length || !active()) return
    for (const file of imgs) {
      try {
        const dataUri = await readFileAsDataUri(file)
        if (!active()) return
        const url = toBlobUrl(dataUri)
        let cur: any
        try {
          cur = bnEditor.getTextCursorPosition().block
        } catch {
          cur = bnEditor.document[bnEditor.document.length - 1]
        }
        if (!cur) continue
        const isList = cur.type === 'bulletListItem' || cur.type === 'numberedListItem' || cur.type === 'checkListItem'
        const isEmptyText = extractInlineText(cur.content).trim().length === 0
        const imgBlock = {
          type: 'image',
          props: {
            url,
            name: file.name || '图片',
            caption: '',
            textAlignment: isList ? 'left' : 'center',
          },
        }
        if (cur.type === 'paragraph' && isEmptyText && (!cur.children || !cur.children.length)) {
          const updated = bnEditor.updateBlock(cur, imgBlock as any)
          bnEditor.setTextCursorPosition(updated, 'end')
        } else if (isList && !isEmptyText) {
          // Attach cleanly as nested child of this list item (no extra bullet, no list break!)
          const inserted = bnEditor.insertBlocks([imgBlock as any], cur, 'first-child')
          if (inserted[0]) bnEditor.setTextCursorPosition(inserted[0], 'end')
        } else if (isList && isEmptyText) {
          // Empty list item -> replace directly with image block at the same indentation level!
          const updated = bnEditor.updateBlock(cur, imgBlock as any)
          bnEditor.setTextCursorPosition(updated, 'end')
        } else {
          const inserted = bnEditor.insertBlocks([imgBlock as any], cur, 'after')
          if (inserted[0]) bnEditor.setTextCursorPosition(inserted[0], 'end')
        }
        flushChange()
      } catch (err) {
        announce(err instanceof Error ? err.message : '图片插入失败。')
      }
    }
  }

  function insertBlocksAtCursor(blocks: CodecBlock[]) {
    if (!blocks.length) return
    const cur = bnEditor.getTextCursorPosition().block
    const isEmptyPara = cur.type === 'paragraph' && extractInlineText(cur.content).trim().length === 0
    if (isEmptyPara && blocks.length === 1 && (!cur.children || !cur.children.length)) {
      bnEditor.updateBlock(cur, blocks[0] as any)
    } else if (isEmptyPara && (!cur.children || !cur.children.length)) {
      bnEditor.replaceBlocks([cur], blocks as any)
    } else {
      bnEditor.insertBlocks(blocks as any, cur, 'after')
    }
  }

  let directImageDragging = false

  const KeyboardBridge = Extension.create({
    name: 'toolboxKeyboardBridge',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey('toolboxKeyboardPlugin'),
          props: {
            handleDOMEvents: {
              dragstart: (_view, event) => {
                // Keep ProseMirror's default dragstart from overwriting BlockNote's
                // blocknote/html drag payload when dragging an image directly.
                if (directImageDragging || event.dataTransfer?.types.includes('blocknote/html')) {
                  return true
                }
                return false
              },
            },
            handleKeyDown: (view, event) => {
              if (event.key === 'Escape' && (!colorPop.hidden || !alignPop.hidden)) {
                event.preventDefault()
                closeToolPopovers()
                return true
              }

              // Seamless body start -> title navigation via ArrowUp / ArrowLeft
              if (
                onFocusTitle &&
                (event.key === 'ArrowUp' || event.key === 'ArrowLeft') &&
                !event.shiftKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey
              ) {
                const { selection } = view.state
                if (selection.empty) {
                  try {
                    const firstBlock = bnEditor.document[0]
                    const curBlock = bnEditor.getTextCursorPosition().block
                    if (firstBlock && curBlock && curBlock.id === firstBlock.id) {
                      const hit =
                        event.key === 'ArrowLeft'
                          ? selection.$from.parentOffset === 0
                          : view.endOfTextblock('up')
                      if (hit) {
                        event.preventDefault()
                        onFocusTitle()
                        return true
                      }
                    }
                  } catch {
                    // ignore
                  }
                }
              }

              // Alt+ArrowUp / Alt+ArrowDown to move block up/down
              if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  bnEditor.moveBlocksUp()
                  flushChange()
                  return true
                }
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  bnEditor.moveBlocksDown()
                  flushChange()
                  return true
                }
              }

              if ((event.ctrlKey || event.metaKey) && !event.altKey) {
                const k = event.key.toLowerCase()
                if (event.shiftKey && k === 'v') {
                  pastePlainNext = true
                  setTimeout(() => {
                    pastePlainNext = false
                  }, 200)
                  return false
                }
                if (k === 'k') {
                  event.preventDefault()
                  openLinkDialog()
                  return true
                }
                if (!event.shiftKey && k === '\\') {
                  event.preventDefault()
                  execute('removeFormat')
                  return true
                }
                if (event.shiftKey && k === 'h') {
                  event.preventDefault()
                  execute('highlight')
                  return true
                }
                if (event.shiftKey && k === 'q') {
                  event.preventDefault()
                  execute('blockquote')
                  return true
                }
                if (!event.shiftKey && k === '.') {
                  event.preventDefault()
                  execute('superscript')
                  return true
                }
                if (!event.shiftKey && k === ',') {
                  event.preventDefault()
                  execute('subscript')
                  return true
                }
              }
              return false
            },
          },
        }),
      ]
    },
  })

  const dictionary = {
    ...zh,
    placeholders: {
      ...zh.placeholders,
      default: placeholder,
      emptyDocument: placeholder,
      bulletListItem: '',
      numberedListItem: '',
      checkListItem: '',
    },
  }

  const initialBlocks = htmlToBlocks(last)

  bnEditor = BlockNoteEditor.create({
    schema: toolboxSchema,
    initialContent: initialBlocks as any,
    dictionary,
    tabBehavior: 'prefer-indent',
    trailingBlock: true,
    sideMenu: {
      hoverMargin: 64,
      dropMargin: 250,
    },
    tables: {
      splitCells: true,
      cellBackgroundColor: true,
      cellTextColor: true,
      headers: true,
    },
    domAttributes: {
      editor: {
        class: 'te-body',
        role: 'textbox',
        'aria-label': '笔记正文',
        'aria-multiline': 'true',
      },
    },
    uploadFile: async (file: File) => {
      const dataUri = await readFileAsDataUri(file)
      return toBlobUrl(dataUri)
    },
    links: {
      HTMLAttributes: { rel: 'noopener noreferrer' },
      isValidLink: (href: string) => Boolean(urlOf(href)),
      onClick: (event: MouseEvent) => {
        const anchor = (event.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]')
        if (!anchor || anchor.hasAttribute('data-note-id')) return false
        const href = urlOf(anchor.getAttribute('href'))
        if (!href) return true
        event.preventDefault()
        if (!bnEditor.isEditable || event.ctrlKey || event.metaKey) {
          onReadLink(href)
          return true
        }
        return false
      },
    },
    pasteHandler: ({ event, defaultPasteHandler }) => {
      if (!bnEditor.isEditable) return true
      const data = event.clipboardData
      if (!data) return false
      const files = Array.from(data.files || []).filter(f => /^image\//i.test(f.type))
      const htmlData = data.getData('text/html')
      const plain = data.getData('text/plain')
      const forcePlain = pastePlainNext
      pastePlainNext = false

      let curType = ''
      try {
        curType = bnEditor.getTextCursorPosition().block.type
      } catch {
        curType = ''
      }

      if ((curType === 'codeBlock' || forcePlain) && plain) {
        event.preventDefault()
        bnEditor.insertInlineContent(plain)
        flushChange()
        return true
      }
      if (files.length) {
        event.preventDefault()
        void insertImageFiles(files)
        return true
      }
      if (htmlData) {
        event.preventDefault()
        const sanitized = clean(htmlData)
        if (sanitized) {
          const parsed = htmlToBlocks(hydrateHtml(sanitized))
          // If pasting single inline paragraph inside an existing non-empty block, insert inline content naturally!
          if (parsed.length === 1 && parsed[0]!.type === 'paragraph' && (!parsed[0]!.children || !parsed[0]!.children.length)) {
            bnEditor.insertInlineContent((parsed[0]!.content as any) || [])
          } else {
            insertBlocksAtCursor(parsed)
          }
          flushChange()
        } else if (plain) {
          bnEditor.insertInlineContent(plain)
          flushChange()
        }
        return true
      }
      if (plain && looksLikeMarkdown(plain)) {
        event.preventDefault()
        const converted = clean(fromMarkdown(plain))
        if (converted) {
          insertBlocksAtCursor(htmlToBlocks(hydrateHtml(converted)))
          flushChange()
          return true
        }
      }
      return defaultPasteHandler({ prioritizeMarkdownOverHTML: false, plainTextAsMarkdown: false })
    },
    _tiptapOptions: {
      extensions: [createToolboxInputRules(() => bnEditor), KeyboardBridge],
    },
  })

  // Mount React BlockNoteView synchronously so `element`, `getWordCount`, `getHeadings` are ready immediately!
  let reactRoot: Root | null = createRoot(surface)

  function renderReactView() {
    if (!reactRoot) return
    flushSync(() => {
      reactRoot!.render(
        <ToolboxBlockNoteView
          editor={bnEditor}
          editable={currentEditable}
          onChange={() => {
            syncImageDraggability()
            scheduleUpdate()
            scheduleChange()
          }}
          onSelectionChange={() => scheduleUpdate()}
          onOpenNote={onOpenNote}
          onCreateNote={onCreateNote}
          onSearchNotes={onSearchNotes}
          onGetNotePreview={onGetNotePreview}
          onClickTag={onClickTag}
          onOpenImagePicker={() => picker.click()}
          portalRoot={root}
        />,
      )
    })
  }

  renderReactView()

  if (initialState) {
    try {
      suppressChange = true
      bnEditor.prosemirrorView.updateState(initialState)
      last = getHTML()
    } catch {
      // Ignore incompatible state across schema changes
    } finally {
      suppressChange = false
    }
  }

  const body = (bnEditor.domElement || surface.querySelector('.te-body') || surface) as HTMLElement

  function syncImageDraggability() {
    const canDrag = currentEditable
    body.querySelectorAll<HTMLImageElement>('[data-content-type="image"] img.bn-visual-media').forEach(img => {
      if (img.draggable !== canDrag) img.draggable = canDrag
    })
  }

  syncImageDraggability()

  const contextMenu = attachBlockNoteContextMenu(root, () => bnEditor, {
    onReadLink,
    onOpenNote,
    onOpenLinkDialog: openLinkDialog,
    onOpenImagePicker: () => picker.click(),
    onOpenTableDialog: openTableDialog,
    onCreateTodo,
    onToast: announce,
    onAfterMutate: flushChange,
  })

  bnEditor.onFocusChange((_ed, ctx) => {
    if (ctx.focused) {
      onFocus?.()
      scheduleUpdate()
    } else {
      composing = false
      flushChange()
    }
  })

  function getHTML(): string {
    return dehydrateHtml(blocksToCleanHtml(bnEditor.document as unknown as CodecBlock[]))
  }

  function emitHeadings() {
    if (!onHeadingsChange) return
    onHeadingsChange(collectHeadings(bnEditor))
  }

  function flushChange() {
    clearTimeout(changeTimer)
    changeTimer = undefined
    if (!active() || composing || suppressChange) return
    const value = getHTML()
    if (last !== value) {
      last = value
      onChange(value)
      emitHeadings()
    }
  }

  function scheduleChange() {
    if (!active() || composing || suppressChange) return
    clearTimeout(changeTimer)
    changeTimer = window.setTimeout(flushChange, 260)
  }

  function currentBlock(): any {
    try {
      return bnEditor.getTextCursorPosition().block
    } catch {
      return null
    }
  }

  function selectedBlocks(): any[] {
    const sel = bnEditor.getSelection()
    if (sel?.blocks?.length) return sel.blocks
    const cur = currentBlock()
    return cur ? [cur] : []
  }

  function setBlockAlignment(align: 'left' | 'center' | 'right') {
    for (const b of selectedBlocks()) {
      if (b.props && 'textAlignment' in b.props) {
        bnEditor.updateBlock(b, { props: { textAlignment: align } } as any)
      }
    }
  }

  function currentAlign(): 'left' | 'center' | 'right' {
    const b = currentBlock()
    const a = String(b?.props?.textAlignment || 'left')
    return a === 'center' ? 'center' : a === 'right' ? 'right' : 'left'
  }

  function updateToolbar() {
    scheduled = 0
    if (!active()) return
    const b = currentBlock()
    let blockVal = 'p'
    if (b?.type === 'heading') {
      const lv = Math.min(4, Math.max(1, Number(b.props?.level || 1)))
      blockVal = 'h' + lv
    } else if (b?.type === 'quote') {
      blockVal = 'blockquote'
    } else if (b?.type === 'codeBlock') {
      blockVal = 'pre'
    }
    format.value = blockVal

    const styles = bnEditor.getActiveStyles() as Record<string, unknown>
    const activeColor = styles.textColor && styles.textColor !== 'default' ? String(styles.textColor) : ''
    const activeBg = styles.backgroundColor && styles.backgroundColor !== 'default' ? String(styles.backgroundColor) : ''
    const activeAlign = currentAlign()

    const colorBtn = buttons.get('colorPalette')
    if (colorBtn) {
      if (activeColor) colorBtn.dataset.activeColor = activeColor
      else delete colorBtn.dataset.activeColor
    }
    const alignBtn = buttons.get('align')
    if (alignBtn) {
      const wantIcon = activeAlign === 'center' ? 'alignCenter' : activeAlign === 'right' ? 'alignRight' : 'align'
      if (alignBtn.dataset.alignIcon !== wantIcon) {
        alignBtn.dataset.alignIcon = wantIcon
        alignBtn.innerHTML = iconSvg(wantIcon)
      }
      for (const item of alignPop.querySelectorAll<HTMLButtonElement>('[data-align-choice]')) {
        item.classList.toggle('on', item.dataset.alignChoice === activeAlign)
      }
    }

    const states: Record<string, boolean> = {
      bold: Boolean(styles.bold),
      italic: Boolean(styles.italic),
      underline: Boolean(styles.underline),
      strikeThrough: Boolean(styles.strike),
      code: Boolean(styles.code),
      colorPalette: Boolean(activeColor || activeBg),
      highlight: Boolean(activeBg),
      insertUnorderedList: b?.type === 'bulletListItem',
      insertOrderedList: b?.type === 'numberedListItem',
      taskList: b?.type === 'checkListItem',
      align: activeAlign !== 'left',
      blockquote: b?.type === 'quote',
      callout: b?.type === 'callout',
      pre: b?.type === 'codeBlock',
      link: Boolean(bnEditor.getSelectedLinkUrl()),
      table: b?.type === 'table',
      superscript: Boolean(styles.superscript),
      subscript: Boolean(styles.subscript),
    }
    for (const [id, pressed] of Object.entries(states)) {
      buttons.get(id)?.setAttribute('aria-pressed', String(pressed))
    }

    const indentBtn = buttons.get('indent')
    const outdentBtn = buttons.get('outdent')
    if (indentBtn) indentBtn.disabled = !bnEditor.canNestBlock() && b?.type !== 'codeBlock'
    if (outdentBtn) outdentBtn.disabled = !bnEditor.canUnnestBlock()
  }

  function scheduleUpdate() {
    if (!scheduled) scheduled = requestAnimationFrame(updateToolbar)
  }

  function arrange() {
    if (!active() || root.classList.contains('te-toolbar-hidden') || root.classList.contains('te-readonly')) return
    const width = toolbar.clientWidth
    if (width <= 0) return
    const sampleBtn = buttons.get('bold')
    const btnW = Math.ceil(sampleBtn?.getBoundingClientRect().width || 29)
    const gap = 2
    const formatW = Math.ceil(format.getBoundingClientRect().width || 76)
    const moreW = btnW + gap
    const available = width - formatW - 10

    let used = 0
    let fitAll = 0
    const widths: number[] = []
    for (let i = 0; i < commands.length; i++) {
      const w = btnW + gap + (commands[i]![3] ? 9 : 0)
      widths.push(w)
      if (used + w <= available) {
        used += w
        fitAll = i + 1
      } else {
        break
      }
    }
    let count = fitAll
    if (count < commands.length) {
      used = 0
      count = 0
      for (let i = 0; i < commands.length; i++) {
        const w = widths[i] ?? (btnW + gap + (commands[i]![3] ? 9 : 0))
        if (used + w + moreW <= available) {
          used += w
          count = i + 1
        } else {
          break
        }
      }
    }

    if (toolbar.dataset.count === String(count)) return
    toolbar.dataset.count = String(count)
    for (const [i, [id]] of commands.entries()) {
      const button = buttons.get(id)!
      if (i < count) {
        button.classList.remove('te-in-extra')
        toolbar.insertBefore(button, more)
      } else {
        button.classList.add('te-in-extra')
        moreTools.append(button)
      }
    }
    more.hidden = count === commands.length
    expand(false)
  }

  function expand(show: boolean) {
    moreTools.hidden = !show
    more.setAttribute('aria-expanded', String(show))
    if (!show) closeToolPopovers()
  }

  const resize = new ResizeObserver(arrange)
  resize.observe(toolbar)
  arrange()

  function toggleBlockType(targetType: string, props?: Record<string, unknown>) {
    const blocks = selectedBlocks()
    if (!blocks.length) return
    const allMatch = blocks.every(
      b =>
        b.type === targetType &&
        (!props || Object.entries(props).every(([k, v]) => b.props?.[k] === v)),
    )
    for (const b of blocks) {
      if (allMatch) bnEditor.updateBlock(b, { type: 'paragraph' } as any)
      else bnEditor.updateBlock(b, { type: targetType, ...(props ? { props } : {}) } as any)
    }
  }

  function syncDomSelection() {
    const sel = document.getSelection()
    if (!sel || !sel.rangeCount || !sel.anchorNode || !sel.focusNode) return
    if (!body.contains(sel.anchorNode) || !body.contains(sel.focusNode)) return
    const doc = bnEditor.prosemirrorState.doc
    if (sel.anchorNode === body && sel.focusNode === body && sel.anchorOffset === 0 && sel.focusOffset > 0) {
      bnEditor._tiptapEditor.commands.selectAll()
      return
    }
    try {
      const anchor = bnEditor.prosemirrorView.posAtDOM(sel.anchorNode, sel.anchorOffset)
      const head = bnEditor.prosemirrorView.posAtDOM(sel.focusNode, sel.focusOffset)
      if (typeof anchor === 'number' && typeof head === 'number') {
        const $a = doc.resolve(Math.max(0, Math.min(anchor, doc.content.size)))
        const $h = doc.resolve(Math.max(0, Math.min(head, doc.content.size)))
        const nextSel = TextSelection.between($a, $h)
        if (
          nextSel.anchor !== bnEditor.prosemirrorState.selection.anchor ||
          nextSel.head !== bnEditor.prosemirrorState.selection.head
        ) {
          bnEditor.prosemirrorView.dispatch(bnEditor.prosemirrorState.tr.setSelection(nextSel))
        }
      }
    } catch {
      if (sel.toString().length > 0 && bnEditor.prosemirrorState.selection.empty) {
        bnEditor._tiptapEditor.commands.selectAll()
      }
    }
  }

  function execute(id: string) {
    if (id === 'more') {
      expand(moreTools.hidden)
      return
    }
    if (id === 'colorPalette') {
      const btn = buttons.get('colorPalette')
      if (btn) openAnchoredPopover(btn, colorPop)
      return
    }
    if (id === 'align') {
      const btn = buttons.get('align')
      if (btn) openAnchoredPopover(btn, alignPop)
      return
    }
    closeToolPopovers()
    expand(false)
    ;(bnEditor.prosemirrorView as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.()
    syncDomSelection()

    switch (id) {
      case 'bold':
        bnEditor.toggleStyles({ bold: true })
        break
      case 'italic':
        bnEditor.toggleStyles({ italic: true })
        break
      case 'underline':
        bnEditor.toggleStyles({ underline: true })
        break
      case 'strikeThrough':
        bnEditor.toggleStyles({ strike: true })
        break
      case 'code':
        bnEditor.toggleStyles({ code: true })
        break
      case 'highlight': {
        const styles = bnEditor.getActiveStyles() as Record<string, unknown>
        const hasBg = Boolean(styles.backgroundColor && styles.backgroundColor !== 'default')
        if (!hasBg && !bnEditor.getSelectedText()) {
          announce('请先选中文字，或点击左侧「文字颜色与高亮」选择预设色。')
          return
        }
        if (hasBg) bnEditor.removeStyles({ backgroundColor: String(styles.backgroundColor) })
        else bnEditor.addStyles({ backgroundColor: 'yellow' })
        break
      }
      case 'insertUnorderedList':
        toggleBlockType('bulletListItem')
        break
      case 'insertOrderedList':
        toggleBlockType('numberedListItem')
        break
      case 'taskList':
        toggleBlockType('checkListItem', { checked: false })
        break
      case 'indent':
        if (bnEditor.canNestBlock()) bnEditor.nestBlock()
        else if (currentBlock()?.type === 'codeBlock') bnEditor.insertInlineContent('  ')
        break
      case 'outdent':
        if (bnEditor.canUnnestBlock()) bnEditor.unnestBlock()
        break
      case 'blockquote':
        toggleBlockType('quote')
        break
      case 'callout':
        toggleBlockType('callout', { kind: 'tip', title: '' })
        break
      case 'pre':
        toggleBlockType('codeBlock', { language: 'text' })
        break
      case 'link':
        openLinkDialog()
        return
      case 'image':
        picker.click()
        return
      case 'table':
        openTableDialog()
        return
      case 'divider': {
        const cur = currentBlock()
        if (cur) {
          const inserted = bnEditor.insertBlocks([{ type: 'divider' } as any, { type: 'paragraph' } as any], cur, 'after')
          if (inserted[1]) bnEditor.setTextCursorPosition(inserted[1], 'start')
        }
        break
      }
      case 'superscript':
        bnEditor.removeStyles({ subscript: true })
        bnEditor.toggleStyles({ superscript: true })
        break
      case 'subscript':
        bnEditor.removeStyles({ superscript: true })
        bnEditor.toggleStyles({ subscript: true })
        break
      case 'removeFormat':
        bnEditor._tiptapEditor.chain().focus().unsetAllMarks().run()
        for (const b of selectedBlocks()) {
          if (b.type !== 'paragraph' && b.type !== 'image' && b.type !== 'table' && b.type !== 'divider') {
            bnEditor.updateBlock(b, { type: 'paragraph', props: { textAlignment: 'left' } } as any)
          } else if (b.props && 'textAlignment' in b.props) {
            bnEditor.updateBlock(b, { props: { textAlignment: 'left' } } as any)
          }
        }
        break
      case 'undo':
        bnEditor.undo()
        break
      case 'redo':
        bnEditor.redo()
        break
    }
    bnEditor.focus()
    scheduleUpdate()
    flushChange()
  }

  listen(format, 'change', () => {
    closeToolPopovers()
    syncDomSelection()
    const val = format.value
    if (val === 'p') {
      for (const b of selectedBlocks()) bnEditor.updateBlock(b, { type: 'paragraph' } as any)
    } else if (val === 'h1' || val === 'h2' || val === 'h3' || val === 'h4') {
      const level = Number(val[1]) as 1 | 2 | 3 | 4
      for (const b of selectedBlocks()) bnEditor.updateBlock(b, { type: 'heading', props: { level } } as any)
    } else if (val === 'blockquote') {
      toggleBlockType('quote')
    } else if (val === 'pre') {
      toggleBlockType('codeBlock', { language: 'text' })
    }
    bnEditor.focus()
    scheduleUpdate()
    flushChange()
  })

  listen(picker, 'change', () => {
    const files = Array.from(picker.files || [])
    picker.value = ''
    void insertImageFiles(files)
  })

  listen(document, 'pointerdown', event => {
    const target = event.target as Node
    if (!toolbar.contains(target) && !colorPop.contains(target) && !alignPop.contains(target)) {
      expand(false)
      closeToolPopovers()
    }
  })

  listen(body, 'compositionstart', () => {
    composing = true
  })
  listen(body, 'compositionend', () => {
    composing = false
    if (!active()) return
    ;(bnEditor.prosemirrorView as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.()
    flushChange()
  })

  // Synthetic innerHTML + new Event('input') compatibility bridge (used by smoke tests).
  listen(body, 'input', event => {
    if (composing) return
    if (event instanceof InputEvent) return
    const pmHtml = getHTML()
    const domHtml = clean(dehydrateHtml(serialize(body)))
    if (domHtml !== pmHtml && !bnEditor.prosemirrorView.composing) {
      const pmText = text(pmHtml)
      const domText = text(domHtml)
      if (domText !== pmText) {
        suppressChange = true
        try {
          bnEditor.replaceBlocks(bnEditor.document, htmlToBlocks(domHtml) as any)
        } finally {
          suppressChange = false
        }
      }
    }
    flushChange()
  })

  // External link click handling across read mode, Ctrl+Click, and standalone dialog mode.
  listen(body, 'click', event => {
    const mouse = event as MouseEvent
    const anchor = (mouse.target as HTMLElement | null)?.closest<HTMLAnchorElement>('a[href]')
    if (!anchor || anchor.hasAttribute('data-note-id')) return
    mouse.preventDefault()
    const href = urlOf(anchor.getAttribute('href'))
    if (!href) return
    if (!bnEditor.isEditable || mouse.ctrlKey || mouse.metaKey) {
      onReadLink(href)
      return
    }
    if (!useLinkPopover) {
      try {
        const pos = bnEditor.prosemirrorView.posAtDOM(anchor, 0)
        if (typeof pos === 'number' && pos >= 0) {
          const doc = bnEditor.prosemirrorState.doc
          const tr = bnEditor.prosemirrorState.tr.setSelection(TextSelection.near(doc.resolve(Math.min(pos + 1, doc.content.size))))
          bnEditor.prosemirrorView.dispatch(tr)
        }
      } catch {
        // ignore
      }
      openLinkDialog()
    }
  })

  listen(body, 'auxclick', event => event.preventDefault())

  // Enable direct dragging on image elements via BlockNote's native block drag pipeline.
  listen(
    body,
    'pointerdown',
    event => {
      if (!currentEditable) return
      const target = event.target as HTMLElement | null
      if (!target || target.closest('.bn-resize-handle')) return
      const img = target.closest<HTMLImageElement>('[data-content-type="image"] img.bn-visual-media')
      if (img && !img.draggable) img.draggable = true
    },
    true,
  )

  listen(
    body,
    'dragstart',
    event => {
      const drag = event as DragEvent
      if (!bnEditor.isEditable) return
      const target = drag.target as HTMLElement | null
      if (!target || target.closest('.bn-resize-handle') || target.closest('.bn-file-caption')) return
      const img = target.closest<HTMLImageElement>('[data-content-type="image"] img.bn-visual-media')
      if (!img) return
      const blockEl = img.closest<HTMLElement>('.bn-block[data-id], .bn-block-outer[data-id]')
      const blockId = blockEl?.getAttribute('data-id')
      if (!blockId) return
      const sideMenuExt = bnEditor.getExtension(SideMenuExtension)
      if (!sideMenuExt) return
      directImageDragging = true
      sideMenuExt.blockDragStart(drag, blockId)
    },
    true,
  )

  const finishDirectImageDrag = () => {
    if (!directImageDragging) return
    directImageDragging = false
    bnEditor.getExtension(SideMenuExtension)?.blockDragEnd()
    syncImageDraggability()
    scheduleChange()
  }
  listen(body, 'dragend', finishDirectImageDrag)
  listen(window, 'dragend', finishDirectImageDrag)

  // Drag-drop local image files from OS directly onto editor
  listen(body, 'drop', event => {
    const drag = event as DragEvent
    const dt = drag.dataTransfer
    if (!dt) return
    if (
      dt.types.includes('application/x-toolbox-row') ||
      dt.types.includes('application/x-toolbox-tab')
    ) {
      return
    }
    const files = Array.from(dt.files || []).filter(f => /^image\//i.test(f.type))
    if (!files.length) return
    drag.preventDefault()
    drag.stopPropagation()
    if (!bnEditor.isEditable) return
    const coords = bnEditor.prosemirrorView.posAtCoords({ left: drag.clientX, top: drag.clientY })
    if (coords) {
      const tr = bnEditor.prosemirrorState.tr.setSelection(
        TextSelection.near(bnEditor.prosemirrorState.doc.resolve(coords.pos)),
      )
      bnEditor.prosemirrorView.dispatch(tr)
    }
    void insertImageFiles(files)
  })

  // Sync editability if caller mutates contentEditable attribute directly
  const attrObserver = new MutationObserver(() => {
    if (!active()) return
    const want = body.contentEditable !== 'false'
    if (want !== currentEditable) {
      setEditable(want)
    }
  })
  attrObserver.observe(body, { attributes: true, attributeFilter: ['contenteditable'] })

  function bookmark() {
    const { from, to } = bnEditor.prosemirrorState.selection
    return { from, to }
  }

  function resume(cursor: { from?: number; to?: number } | null | undefined, activate = false) {
    if (!cursor || !Number.isInteger(cursor.from)) return
    const doc = bnEditor.prosemirrorState.doc
    const max = doc.content.size
    const from = Math.max(0, Math.min(cursor.from!, max))
    const to = Number.isInteger(cursor.to) ? Math.max(0, Math.min(cursor.to!, max)) : from
    try {
      const tr = bnEditor.prosemirrorState.tr.setSelection(TextSelection.create(doc, from, to))
      bnEditor.prosemirrorView.dispatch(tr)
      if (activate && bnEditor.isEditable) bnEditor.focus()
    } catch {
      // Ignore stale cursor offsets
    }
  }

  function setHTML(nextHtml: string) {
    const cleaned = clean(nextHtml)
    if (cleaned === last && cleaned === getHTML()) return
    const prevSel = bookmark()
    suppressChange = true
    try {
      last = cleaned
      bnEditor.replaceBlocks(bnEditor.document, htmlToBlocks(cleaned) as any)
      syncImageDraggability()
      resume(prevSel, false)
      emitHeadings()
    } finally {
      suppressChange = false
    }
  }

  function setEditable(canEdit: boolean) {
    currentEditable = Boolean(canEdit)
    bnEditor.isEditable = currentEditable
    syncToolbarHostVisibility(currentEditable)
    renderReactView()
    syncImageDraggability()
    queueMicrotask(() => {
      if (active()) syncImageDraggability()
    })
    if (!currentEditable) {
      closeToolPopovers()
      contextMenu.hide()
    } else {
      arrange()
    }
  }

  function setShowToolbar(show: boolean) {
    wantShowToolbar = Boolean(show)
    syncToolbarHostVisibility(currentEditable)
    if (wantShowToolbar && currentEditable) arrange()
    else closeToolPopovers()
  }

  function getHeadings(): HeadingInfo[] {
    return collectHeadings(bnEditor)
  }

  function scrollToHeading(indexOrId: number | string) {
    const headings = getHeadings()
    const target =
      typeof indexOrId === 'string'
        ? headings.find(h => h.id === indexOrId)
        : headings[indexOrId]
    if (!target) return
    // Reveal if folded
    const blockEl = body.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(target.id)}"]`)
    if (blockEl) {
      blockEl.classList.remove('te-folded-block')
      blockEl.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  // Simple, reliable heading section fold/unfold for outline controls
  function setAllFolded(fold: boolean) {
    const topBlocks = Array.from(body.querySelectorAll<HTMLElement>(':scope > .bn-block-group > .bn-block-outer'))
    let inSection = false
    for (const blockEl of topBlocks) {
      const isHeading = Boolean(blockEl.querySelector(':scope > .bn-block > .bn-block-content[data-content-type="heading"]'))
      if (isHeading) {
        inSection = true
        blockEl.classList.remove('te-folded-block')
      } else if (inSection) {
        blockEl.classList.toggle('te-folded-block', fold)
      }
    }
  }

  function focusStart() {
    if (!active()) return
    const first = bnEditor.document[0]
    if (first) {
      try {
        bnEditor.setTextCursorPosition(first, 'start')
      } catch {
        // ignore
      }
    }
    bnEditor.focus()
  }

  function focusEnd() {
    if (!active()) return
    const docs = bnEditor.document
    const lastBlock = docs[docs.length - 1]
    if (lastBlock) {
      if (lastBlock.type === 'image' || lastBlock.type === 'table' || lastBlock.type === 'divider') {
        const inserted = bnEditor.insertBlocks([{ type: 'paragraph' } as any], lastBlock, 'after')
        if (inserted[0]) bnEditor.setTextCursorPosition(inserted[0], 'start')
      } else {
        try {
          bnEditor.setTextCursorPosition(lastBlock, 'end')
        } catch {
          // ignore
        }
      }
    }
    bnEditor.focus()
  }

  emitHeadings()
  updateToolbar()

  return {
    element: body,
    root,
    focus: () => {
      if (active()) bnEditor.focus()
    },
    focusStart,
    focusEnd,
    blur: () => bnEditor.blur(),
    getHTML,
    getWordCount: () => bnEditor.prosemirrorState.doc.textContent.replace(/\s/g, '').length,
    flush: flushChange,
    setHTML,
    setEditable,
    setShowToolbar,
    bookmark,
    resume,
    getState: () => {
      flushChange()
      return bnEditor.prosemirrorState
    },
    restoreState: (state: EditorState) => {
      suppressChange = true
      try {
        bnEditor.prosemirrorView.updateState(state)
        syncImageDraggability()
        last = getHTML()
        emitHeadings()
        scheduleUpdate()
      } catch {
        // ignore
      } finally {
        suppressChange = false
      }
    },
    getHeadings,
    scrollToHeading,
    foldAll: () => setAllFolded(true),
    unfoldAll: () => setAllFolded(false),
    insertImageFiles,
    execute,
    openLightbox: openGlobalLightbox,
    destroy() {
      flushChange()
      owner.abort()
      attrObserver.disconnect()
      resize.disconnect()
      clearTimeout(alertTimer)
      clearTimeout(changeTimer)
      if (scheduled) cancelAnimationFrame(scheduled)
      contextMenu.destroy()
      if (reactRoot) {
        const r = reactRoot
        reactRoot = null
        r.unmount()
      }
      if (toolbarContainer) {
        toolbar.remove()
        toolbarContainer.hidden = true
        colorPop.remove()
        alignPop.remove()
      }
      root.remove()
    },
  }
}

;(globalThis as Record<string, unknown>).ToolboxEditor = Object.freeze({
  mount,
  clean,
  text,
  markdown,
  fromMarkdown,
  exportHTML,
  matches,
  openLightbox: openGlobalLightbox,
  blobPool: Object.freeze({
    toBlobUrl,
    toDataUri,
    hydrateHtml,
    dehydrateHtml,
    readFileAsDataUri,
    stats: blobPoolStats,
  }),
})

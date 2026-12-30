import { Editor, Extension, InputRule } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Underline from '@tiptap/extension-underline'
import Highlight from '@tiptap/extension-highlight'
import Link from '@tiptap/extension-link'
import Table from '@tiptap/extension-table'
import TableRow from '@tiptap/extension-table-row'
import TableHeader from '@tiptap/extension-table-header'
import TableCell from '@tiptap/extension-table-cell'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Placeholder from '@tiptap/extension-placeholder'
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import type { Node as PMNode } from '@tiptap/pm/model'

import { blobPoolStats, dehydrateHtml, hydrateHtml, readFileAsDataUri, toBlobUrl, toDataUri } from './blobPool'
import { clean, escapeHtml, exportHTML, fromMarkdown, liftOrphanListFigures, markdown, matches, serialize, text, urlOf } from './sanitize'
import { FigureImage, openGlobalLightbox } from './extensions/figureImage'
import { Callout } from './extensions/callout'
import { CodeBlockEnhanced } from './extensions/codeBlock'
import { HeadingFold, setFoldAll, unfoldForPos } from './extensions/headingFold'
import { TrailingNode } from './extensions/trailingNode'
import {
  ChineseMarkdownRules,
  HIGHLIGHT_COLORS,
  indentCurrent,
  looksLikeMarkdown,
  moveCurrentBlock,
  outdentCurrent,
  SubscriptMark,
  SuperscriptMark,
  TEXT_COLORS,
  TextAlign,
  TextColor,
} from './extensions/richFormat'
import {
  TagNode,
  WikiLink,
  attachWikiLinkUI,
  createWikiEscPlugin,
  type NotePreviewData,
  type NoteSearchItem,
  type WikiLinkController,
} from './extensions/wikiLinkAndTag'
import { attachSlashCommand, type SlashController } from './extensions/slashCommand'
import { attachBlockHandle } from './extensions/blockHandle'
import { attachTableControls } from './extensions/tableControls'
import { attachBubbleAndLinkUI } from './extensions/bubbleAndLink'
import { attachContextMenu } from './extensions/contextMenu'

const CustomHighlight = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: 'yellow',
        parseHTML: element => {
          const explicit = element.getAttribute('data-color')
          if (explicit && ['yellow', 'green', 'blue', 'pink', 'purple'].includes(explicit)) return explicit
          return 'yellow'
        },
        renderHTML: attributes => {
          const c = attributes.color
          if (!c || c === 'yellow') return {}
          return { 'data-color': c }
        },
      },
    }
  },
  addInputRules() {
    return [
      new InputRule({
        find: /(?:^|\s)==([^=\n]+)==$/,
        handler: ({ state, range, match }) => {
          const content = match[1]
          if (!content) return null
          const full = match[0] || ''
          const lead = full.startsWith(' ') || full.startsWith('\t') ? 1 : 0
          const from = range.from + lead
          const mark = this.type.create({ color: 'yellow' })
          state.tr.replaceWith(from, range.to, state.schema.text(content, [mark]))
        },
      }),
    ]
  },
}).configure({ multicolor: true })

const CustomTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      align: {
        default: null,
        parseHTML: el => el.getAttribute('data-align'),
        renderHTML: attrs => (attrs.align ? { 'data-align': attrs.align } : {}),
      },
    }
  },
})

const CustomTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      align: {
        default: null,
        parseHTML: el => el.getAttribute('data-align'),
        renderHTML: attrs => (attrs.align ? { 'data-align': attrs.align } : {}),
      },
    }
  },
})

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
  pos: number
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

function extractHeadings(doc: PMNode): HeadingInfo[] {
  const list: HeadingInfo[] = []
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      list.push({
        level: Number(node.attrs.level || 1),
        text: (node.textContent || '').trim() || '无标题',
        pos,
        index: list.length,
      })
    }
  })
  return list
}

function mount(container: HTMLElement, options: MountOptions = {}) {
  const {
    html = '',
    editable = true,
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
  const listen = (node: EventTarget, type: string, fn: EventListenerOrEventListenerObject) =>
    node.addEventListener(type, fn, { signal: owner.signal })

  let composing = false
  let pastePlainNext = false
  let wantShowToolbar = Boolean(showToolbar)
  let alertTimer: number | undefined
  let changeTimer: number | undefined
  let scheduled = 0
  let suppressChange = false
  let last = liftOrphanListFigures(clean(html))
  let slashCtrl: SlashController | null = null
  let wikiCtrl: WikiLinkController | null = null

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
  syncToolbarHostVisibility(editable)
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
      editor.chain().focus().unsetTextColor().run()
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
        editor.chain().focus().setTextColor(tc.id).run()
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
        editor.chain().focus().setHighlight({ color: sw.id }).run()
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
      editor.chain().focus().unsetHighlight().run()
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
        editor.chain().focus().setTextAlign(item.value).run()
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
      if (active()) body.focus({ preventScroll: true })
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
    const isLink = editor.isActive('link')
    const existingHref = isLink ? String(editor.getAttributes('link').href || '') : ''
    const { from, to } = editor.state.selection
    let selectedText = editor.state.doc.textBetween(from, to, '')
    if (isLink && !selectedText) {
      editor.chain().extendMarkRange('link').run()
      const sel = editor.state.selection
      selectedText = editor.state.doc.textBetween(sel.from, sel.to, '')
    }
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
          if (isLink) {
            editor
              .chain()
              .focus()
              .extendMarkRange('link')
              .insertContent({
                type: 'text',
                text: textLabel,
                marks: [{ type: 'link', attrs: { href: url } }],
              })
              .run()
          } else {
            editor
              .chain()
              .focus()
              .insertContent({
                type: 'text',
                text: textLabel,
                marks: [{ type: 'link', attrs: { href: url } }],
              })
              .run()
          }
        }
      },
      isLink ? () => editor.chain().focus().extendMarkRange('link').unsetLink().run() : null,
    )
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
        editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run()
      },
      null,
      close => {
        const wrap = el('div', 'te-table-grid-wrap')
        const cap = el('div', 'te-table-grid-cap', '快捷点选：3 × 3 表格')
        const grid = el('div', 'te-table-grid')
        const cells: HTMLButtonElement[] = []
        const maxR = 6, maxC = 6
        const highlight = (r: number, c: number) => {
          cap.textContent = `快捷点选：${r} × ${c} 表格`
          for (const cell of cells) {
            const cr = Number(cell.dataset.r), cc = Number(cell.dataset.c)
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
              editor.chain().focus().insertTable({ rows: r, cols: c, withHeaderRow: true }).run()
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
        editor.commands.insertFigureImage({ src: dataUri, alt: file.name || '图片' })
        flushChange()
      } catch (err) {
        announce(err instanceof Error ? err.message : '图片插入失败。')
      }
    }
  }

  const KeyboardBridge = Extension.create({
    name: 'toolboxKeyboard',
    addProseMirrorPlugins() {
      return [
        createWikiEscPlugin(() => wikiCtrl),
        new Plugin({
          key: new PluginKey('toolboxSlashAndPaste'),
          props: {
            handleKeyDown: (_view, event) => {
              if (event.key === 'Escape' && (!colorPop.hidden || !alignPop.hidden)) {
                event.preventDefault()
                closeToolPopovers()
                return true
              }
              if (slashCtrl?.handleKeyDown(event)) return true

              // Seamless body start -> title navigation via ArrowUp / ArrowLeft
              if (
                onFocusTitle &&
                (event.key === 'ArrowUp' || event.key === 'ArrowLeft') &&
                !event.shiftKey &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey
              ) {
                const { selection } = editor.state
                if (selection.empty && !(selection instanceof NodeSelection)) {
                  const { $from } = selection
                  let atFirstBranch = true
                  for (let d = 0; d < $from.depth; d++) {
                    if ($from.index(d) !== 0) {
                      atFirstBranch = false
                      break
                    }
                  }
                  if (atFirstBranch) {
                    const hit =
                      event.key === 'ArrowLeft'
                        ? $from.parentOffset === 0
                        : editor.view.endOfTextblock('up')
                    if (hit) {
                      event.preventDefault()
                      onFocusTitle()
                      return true
                    }
                  }
                }
              }

              // Tab / Shift+Tab list indentation (keep Tab in tables for cell navigation)
              if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey && !editor.isActive('table')) {
                if (editor.isActive('listItem') || editor.isActive('taskItem')) {
                  event.preventDefault()
                  if (event.shiftKey) outdentCurrent(editor)
                  else indentCurrent(editor)
                  return true
                }
              }

              // Alt+ArrowUp / Alt+ArrowDown to move top-level block up/down
              if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                if (event.key === 'ArrowUp') {
                  event.preventDefault()
                  if (moveCurrentBlock(editor, -1)) flushChange()
                  return true
                }
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  if (moveCurrentBlock(editor, 1)) flushChange()
                  return true
                }
              }

              if ((event.ctrlKey || event.metaKey) && !event.altKey) {
                const k = event.key.toLowerCase()
                if (event.shiftKey && k === 'v') {
                  pastePlainNext = true
                  setTimeout(() => { pastePlainNext = false }, 200)
                  return false
                }
                if (k === 'k') {
                  event.preventDefault()
                  openLinkDialog()
                  return true
                }
                if (!event.shiftKey && k === 'e') {
                  event.preventDefault()
                  editor.chain().focus().toggleCode().run()
                  return true
                }
                if (!event.shiftKey && k === '\\') {
                  event.preventDefault()
                  editor.chain().focus().unsetAllMarks().clearNodes().run()
                  return true
                }
                if (event.shiftKey && k === 'x') {
                  event.preventDefault()
                  editor.chain().focus().toggleStrike().run()
                  return true
                }
                if (event.shiftKey && k === 'h') {
                  event.preventDefault()
                  editor.chain().focus().toggleHighlight({ color: 'yellow' }).run()
                  return true
                }
                if (event.shiftKey && k === 'q') {
                  event.preventDefault()
                  editor.chain().focus().toggleBlockquote().run()
                  return true
                }
                if (event.shiftKey && event.code === 'Digit7') {
                  event.preventDefault()
                  editor.chain().focus().toggleOrderedList().run()
                  return true
                }
                if (event.shiftKey && event.code === 'Digit8') {
                  event.preventDefault()
                  editor.chain().focus().toggleBulletList().run()
                  return true
                }
                if (event.shiftKey && event.code === 'Digit9') {
                  event.preventDefault()
                  editor.chain().focus().toggleTaskList().run()
                  return true
                }
                if (!event.shiftKey && /^Digit[0-4]$/.test(event.code)) {
                  event.preventDefault()
                  const lv = Number(event.code.slice(-1))
                  if (lv === 0) editor.chain().focus().setParagraph().run()
                  else editor.chain().focus().setHeading({ level: lv as 1 | 2 | 3 | 4 }).run()
                  return true
                }
                if (event.key === 'Enter' && (editor.isActive('table') || editor.isActive('blockquote') || editor.isActive('callout'))) {
                  event.preventDefault()
                  const { $from } = editor.state.selection
                  for (let d = $from.depth; d > 0; d--) {
                    const name = $from.node(d).type.name
                    if (name === 'table' || name === 'blockquote' || name === 'callout') {
                      const after = $from.after(d)
                      const tr = editor.state.tr.insert(after, editor.state.schema.nodes.paragraph!.create())
                      tr.setSelection(TextSelection.create(tr.doc, after + 1))
                      editor.view.dispatch(tr.scrollIntoView())
                      return true
                    }
                  }
                }
              }
              if ((event.ctrlKey || event.metaKey) && event.altKey && event.key.toLowerCase() === 'c') {
                event.preventDefault()
                editor.chain().focus().toggleCodeBlock().run()
                return true
              }
              return false
            },
            handlePaste: (_view, event) => {
              if (!editor.isEditable) return true
              const data = event.clipboardData
              if (!data) return false
              const files = Array.from(data.files || []).filter(f => /^image\//i.test(f.type))
              const htmlData = data.getData('text/html')
              const plain = data.getData('text/plain')
              const forcePlain = pastePlainNext
              pastePlainNext = false

              if (editor.isActive('codeBlock') && plain) {
                event.preventDefault()
                editor.commands.insertContent(plain)
                return true
              }
              if (forcePlain && plain) {
                event.preventDefault()
                editor.commands.insertContent(plain)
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
                if (sanitized) editor.commands.insertContent(hydrateHtml(sanitized))
                else if (plain) editor.commands.insertContent(plain)
                return true
              }
              // Smart Markdown paste when copying plain Markdown text (headings, lists, code fences, tables)
              if (plain && looksLikeMarkdown(plain)) {
                event.preventDefault()
                const converted = clean(fromMarkdown(plain))
                if (converted) editor.commands.insertContent(hydrateHtml(converted))
                else editor.commands.insertContent(plain)
                return true
              }
              return false
            },
            handleDrop: (view, event) => {
              const dt = event.dataTransfer
              if (!dt) return false
              // Let workbench drag-to-split & block handle handle internal drags
              if (
                dt.types.includes('application/x-toolbox-row') ||
                dt.types.includes('application/x-toolbox-tab') ||
                dt.types.includes('application/x-toolbox-block')
              ) {
                return false
              }
              const files = Array.from(dt.files || []).filter(f => /^image\//i.test(f.type))
              if (files.length) {
                event.preventDefault()
                event.stopPropagation()
                if (!editor.isEditable) return true
                const coords = view.posAtCoords({ left: event.clientX, top: event.clientY })
                if (coords) {
                  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(coords.pos))))
                }
                void insertImageFiles(files)
                return true
              }
              return false
            },
          },
        }),
      ]
    },
  })

  const editor = new Editor({
    element: surface,
    editable,
    content: hydrateHtml(last),
    editorProps: {
      attributes: {
        class: 'te-body',
        role: 'textbox',
        'aria-label': '笔记正文',
        'aria-multiline': 'true',
      },
    },
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        bulletList: { keepMarks: true, keepAttributes: false },
        orderedList: { keepMarks: true, keepAttributes: false },
        dropcursor: { width: 2, color: 'var(--te-accent, #e18767)' },
      }),
      Underline,
      CustomHighlight,
      TextColor,
      SubscriptMark,
      SuperscriptMark,
      TextAlign,
      ChineseMarkdownRules,
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: { rel: 'noopener noreferrer' },
        validate: href => Boolean(urlOf(href)),
      }),
      Table.configure({ resizable: true }),
      TableRow,
      CustomTableHeader,
      CustomTableCell,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder }),
      CodeBlockEnhanced,
      FigureImage.configure({
        onOpenLightbox: openGlobalLightbox,
        onToast: announce,
      }),
      Callout,
      HeadingFold,
      TrailingNode,
      WikiLink.configure({
        onOpenNote,
        onCreateNote,
        onSearchNotes,
        onGetNotePreview,
      }),
      TagNode.configure({ onClickTag }),
      KeyboardBridge,
    ],
    onFocus() {
      onFocus?.()
      scheduleUpdate()
    },
    onBlur() {
      composing = false
      flushChange()
    },
    onSelectionUpdate() {
      scheduleUpdate()
    },
    onUpdate() {
      scheduleUpdate()
      scheduleChange()
    },
  })

  if (initialState) {
    try {
      suppressChange = true
      editor.view.updateState(initialState)
      last = getHTML()
    } finally {
      suppressChange = false
    }
  }

  const body = editor.view.dom as HTMLElement

  // Attach floating interactive overlays
  wikiCtrl = attachWikiLinkUI(root, editor, {
    onOpenNote,
    onCreateNote,
    onSearchNotes,
    onGetNotePreview,
    onClickTag,
  })
  slashCtrl = attachSlashCommand(root, editor, {
    openImagePicker: () => picker.click(),
    openTableDialog,
    triggerWikiLink: () => {
      editor.chain().focus().insertContent('[[').run()
      wikiCtrl?.update()
    },
  })
  const blockHandle = attachBlockHandle(root, editor, {
    onQuickInsert: () => slashCtrl?.openAtSelection(),
  })
  const tableControls = attachTableControls(root, editor)
  const bubbleAndLink = attachBubbleAndLinkUI(root, editor, {
    onReadLink,
    onCreateTodo,
    onOpenLinkDialog: openLinkDialog,
  })
  const contextMenu = attachContextMenu(root, editor, {
    onReadLink,
    onOpenNote,
    onOpenLinkDialog: openLinkDialog,
    onOpenImagePicker: () => picker.click(),
    onOpenTableDialog: openTableDialog,
    onOpenSlash: () => slashCtrl?.openAtSelection(),
    onCreateTodo,
    onToast: announce,
    onAfterMutate: flushChange,
  })

  function getHTML(): string {
    const raw = editor.getHTML()
    const restored = dehydrateHtml(raw)
    // Trim redundant trailing empty <p></p> appended by TrailingNode when preceded by content
    const cleaned = clean(restored).replace(/(?:<p><\/p>)+$/, '')
    return cleaned
  }

  function emitHeadings() {
    if (!onHeadingsChange) return
    onHeadingsChange(extractHeadings(editor.state.doc))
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

  function currentAlign(): 'left' | 'center' | 'right' {
    const attrs = editor.isActive('heading') ? editor.getAttributes('heading') : editor.getAttributes('paragraph')
    return attrs?.align === 'center' ? 'center' : attrs?.align === 'right' ? 'right' : 'left'
  }

  function updateToolbar() {
    scheduled = 0
    if (!active()) return
    const blockVal = editor.isActive('heading', { level: 1 })
      ? 'h1'
      : editor.isActive('heading', { level: 2 })
        ? 'h2'
        : editor.isActive('heading', { level: 3 })
          ? 'h3'
          : editor.isActive('heading', { level: 4 })
            ? 'h4'
            : editor.isActive('blockquote')
              ? 'blockquote'
              : editor.isActive('codeBlock')
                ? 'pre'
                : 'p'
    format.value = blockVal

    const activeColor = String(editor.getAttributes('textColor')?.color || '')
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
      bold: editor.isActive('bold'),
      italic: editor.isActive('italic'),
      underline: editor.isActive('underline'),
      strikeThrough: editor.isActive('strike'),
      code: editor.isActive('code'),
      colorPalette: Boolean(activeColor) || editor.isActive('highlight'),
      highlight: editor.isActive('highlight'),
      insertUnorderedList: editor.isActive('bulletList'),
      insertOrderedList: editor.isActive('orderedList'),
      taskList: editor.isActive('taskList'),
      align: activeAlign !== 'left',
      blockquote: editor.isActive('blockquote'),
      callout: editor.isActive('callout'),
      pre: editor.isActive('codeBlock'),
      link: editor.isActive('link'),
      table: editor.isActive('table'),
      superscript: editor.isActive('superscript'),
      subscript: editor.isActive('subscript'),
    }
    for (const [id, pressed] of Object.entries(states)) {
      buttons.get(id)?.setAttribute('aria-pressed', String(pressed))
    }

    const inList = editor.isActive('listItem') || editor.isActive('taskItem')
    const indentBtn = buttons.get('indent')
    const outdentBtn = buttons.get('outdent')
    if (indentBtn) indentBtn.disabled = !inList && !editor.isActive('codeBlock')
    if (outdentBtn) outdentBtn.disabled = !inList

    wikiCtrl?.update()
    slashCtrl?.update()
    tableControls.update()
    bubbleAndLink.update()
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

  function syncDomSelection() {
    if (editor.state.selection instanceof NodeSelection) return
    const sel = document.getSelection()
    if (!sel || !sel.rangeCount || !sel.anchorNode || !sel.focusNode) return
    if (!body.contains(sel.anchorNode) || !body.contains(sel.focusNode)) return
    if (sel.anchorNode instanceof HTMLElement && sel.anchorNode.closest('[data-figure-block]')) return
    try {
      let anchor: number
      let head: number
      if (sel.anchorNode === body && sel.focusNode === body && sel.anchorOffset === 0 && sel.focusOffset === body.childNodes.length) {
        anchor = 0
        head = editor.state.doc.content.size
      } else {
        anchor = editor.view.posAtDOM(sel.anchorNode, sel.anchorOffset)
        head = editor.view.posAtDOM(sel.focusNode, sel.focusOffset)
      }
      if (typeof anchor === 'number' && typeof head === 'number') {
        const $a = editor.state.doc.resolve(Math.max(0, Math.min(anchor, editor.state.doc.content.size)))
        const $h = editor.state.doc.resolve(Math.max(0, Math.min(head, editor.state.doc.content.size)))
        const nextSel = TextSelection.between($a, $h)
        if (nextSel.anchor !== editor.state.selection.anchor || nextSel.head !== editor.state.selection.head) {
          editor.view.dispatch(editor.state.tr.setSelection(nextSel))
        }
      }
    } catch {
      // Ignore unmapped DOM selection positions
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
    ;(editor.view as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.()
    syncDomSelection()
    switch (id) {
      case 'bold':
        editor.chain().toggleBold().run()
        break
      case 'italic':
        editor.chain().toggleItalic().run()
        break
      case 'underline':
        editor.chain().toggleUnderline().run()
        break
      case 'strikeThrough':
        editor.chain().toggleStrike().run()
        break
      case 'code':
        editor.chain().toggleCode().run()
        break
      case 'highlight':
        if (editor.state.selection.empty && !editor.isActive('highlight')) {
          announce('请先选中文字，或点击左侧「文字颜色与高亮」选择预设色。')
          return
        }
        editor.chain().toggleHighlight({ color: 'yellow' }).run()
        break
      case 'insertUnorderedList':
        editor.chain().toggleBulletList().run()
        break
      case 'insertOrderedList':
        editor.chain().toggleOrderedList().run()
        break
      case 'taskList':
        editor.chain().toggleTaskList().run()
        break
      case 'indent':
        indentCurrent(editor)
        break
      case 'outdent':
        outdentCurrent(editor)
        break
      case 'blockquote':
        editor.chain().toggleBlockquote().run()
        break
      case 'callout':
        editor.chain().toggleCallout({ kind: 'tip' }).run()
        break
      case 'pre':
        editor.chain().toggleCodeBlock().run()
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
      case 'divider':
        editor.chain().setHorizontalRule().run()
        break
      case 'superscript':
        editor.chain().toggleSuperscript().run()
        break
      case 'subscript':
        editor.chain().toggleSubscript().run()
        break
      case 'removeFormat':
        editor.chain().unsetAllMarks().clearNodes().unsetTextAlign().run()
        break
      case 'undo':
        editor.chain().undo().run()
        break
      case 'redo':
        editor.chain().redo().run()
        break
    }
    body.focus({ preventScroll: true })
    scheduleUpdate()
    flushChange()
  }

  listen(format, 'change', () => {
    closeToolPopovers()
    syncDomSelection()
    const val = format.value
    if (val === 'p') editor.chain().setParagraph().run()
    else if (val === 'h1' || val === 'h2' || val === 'h3' || val === 'h4') {
      editor.chain().setHeading({ level: Number(val[1]) as 1 | 2 | 3 | 4 }).run()
    } else if (val === 'blockquote') editor.chain().toggleBlockquote().run()
    else if (val === 'pre') editor.chain().toggleCodeBlock().run()
    body.focus({ preventScroll: true })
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
    if (!root.contains(target)) {
      slashCtrl?.hide()
      wikiCtrl?.hide()
    }
  })

  // IME composition deferral: flush ProseMirror's native DOMObserver incrementally (O(1), no full setContent rebuild!).
  listen(body, 'compositionstart', () => {
    composing = true
  })
  listen(body, 'compositionend', () => {
    composing = false
    if (!active()) return
    ;(editor.view as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.()
    flushChange()
  })

  // Synthetic innerHTML + new Event('input') bridge (real typing InputEvents are handled natively by ProseMirror)
  listen(body, 'input', event => {
    if (composing) return
    ;(editor.view as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.()
    if (event instanceof InputEvent) return
    const pmHtml = getHTML()
    const domHtml = clean(dehydrateHtml(serialize(body)))
    if (domHtml !== pmHtml && !editor.view.composing) {
      const pmText = text(pmHtml)
      const domText = text(domHtml)
      if (domText !== pmText) {
        editor.commands.setContent(hydrateHtml(domHtml), false)
      }
    }
    flushChange()
  })

  // External link click behavior: Ctrl/Cmd+Click always opens, read mode opens,
  // edit mode opens LinkPopover (workspace) or LinkDialog (standalone tests)
  listen(body, 'click', event => {
    const mouse = event as MouseEvent
    const anchor = (mouse.target as HTMLElement | null)?.closest('a[href]') as HTMLAnchorElement | null
    if (!anchor || anchor.hasAttribute('data-note-id')) return
    mouse.preventDefault()
    const href = urlOf(anchor.getAttribute('href'))
    if (!href) return
    if (!editor.isEditable || mouse.ctrlKey || mouse.metaKey) {
      onReadLink(href)
      return
    }
    // Select link range so editing/unlinking operates on this anchor
    const pos = editor.view.posAtDOM(anchor, 0)
    if (typeof pos === 'number' && pos >= 0) {
      editor.chain().setTextSelection(pos + 1).extendMarkRange('link').run()
    }
    if (useLinkPopover) bubbleAndLink.showLinkPopover(anchor)
    else openLinkDialog()
  })

  listen(body, 'auxclick', event => event.preventDefault())

  // Keep editor.setEditable synced even if caller toggles body.contentEditable directly
  const attrObserver = new MutationObserver(() => {
    if (!active()) return
    const want = body.contentEditable !== 'false'
    if (want !== editor.isEditable) {
      editor.setEditable(want, false)
      syncToolbarHostVisibility(want)
      if (!want) {
        closeToolPopovers()
        bubbleAndLink.hideAll()
        blockHandle.hide()
        contextMenu.hide()
        slashCtrl?.hide()
        wikiCtrl?.hide()
        tableControls.update()
      } else {
        arrange()
      }
    }
  })
  attrObserver.observe(body, { attributes: true, attributeFilter: ['contenteditable'] })

  function bookmark() {
    const { from, to } = editor.state.selection
    return { from, to }
  }

  function resume(cursor: { from?: number; to?: number } | null | undefined, activate = false) {
    if (!cursor || !Number.isInteger(cursor.from)) return
    const max = editor.state.doc.content.size
    const from = Math.max(0, Math.min(cursor.from!, max))
    const to = Number.isInteger(cursor.to) ? Math.max(0, Math.min(cursor.to!, max)) : from
    try {
      const tr = editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to))
      editor.view.dispatch(tr)
      if (activate && editor.isEditable) editor.commands.focus()
    } catch {
      // Ignore stale cursor offsets after remote merge
    }
  }

  function setHTML(nextHtml: string) {
    const cleaned = clean(nextHtml)
    if (cleaned === last && cleaned === getHTML()) return
    const prevSel = bookmark()
    suppressChange = true
    try {
      last = cleaned
      editor.commands.setContent(hydrateHtml(cleaned), false)
      resume(prevSel, false)
      emitHeadings()
    } finally {
      suppressChange = false
    }
  }

  function setEditable(canEdit: boolean) {
    editor.setEditable(canEdit, false)
    body.contentEditable = String(canEdit)
    syncToolbarHostVisibility(canEdit)
    if (!canEdit) {
      closeToolPopovers()
      bubbleAndLink.hideAll()
      blockHandle.hide()
      slashCtrl?.hide()
      wikiCtrl?.hide()
      tableControls.update()
    } else {
      arrange()
    }
  }

  function setShowToolbar(show: boolean) {
    wantShowToolbar = Boolean(show)
    syncToolbarHostVisibility(editor.isEditable)
    if (wantShowToolbar && editor.isEditable) arrange()
    else closeToolPopovers()
  }

  function getHeadings(): HeadingInfo[] {
    return extractHeadings(editor.state.doc)
  }

  function scrollToHeading(indexOrPos: number, byPos = false) {
    const headings = getHeadings()
    const target = byPos ? headings.find(h => h.pos === indexOrPos) : headings[indexOrPos]
    if (!target) return
    unfoldForPos(editor.view, target.pos)
    requestAnimationFrame(() => {
      try {
        const dom = editor.view.nodeDOM(target.pos)
        if (dom instanceof HTMLElement) {
          dom.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
      } catch {
        // Fallback ignored
      }
    })
  }

  function focusStart() {
    if (!active()) return
    const { state, view } = editor
    const tr = state.tr.setSelection(TextSelection.near(state.doc.resolve(0), 1))
    view.dispatch(tr.scrollIntoView())
    view.focus()
  }

  function focusEnd() {
    if (!active()) return
    const { state, view } = editor
    const lastChild = state.doc.lastChild
    const endPos = state.doc.content.size
    if (lastChild && ['figureImage', 'table', 'horizontalRule'].includes(lastChild.type.name) && state.schema.nodes.paragraph) {
      const tr = state.tr.insert(endPos, state.schema.nodes.paragraph.create())
      tr.setSelection(TextSelection.create(tr.doc, endPos + 1))
      view.dispatch(tr.scrollIntoView())
      view.focus()
      return
    }
    const tr = state.tr.setSelection(TextSelection.near(state.doc.resolve(endPos), -1))
    view.dispatch(tr.scrollIntoView())
    view.focus()
  }

  emitHeadings()
  updateToolbar()

  return {
    element: body,
    root,
    focus: () => {
      if (active()) body.focus({ preventScroll: true })
    },
    focusStart,
    focusEnd,
    blur: () => body.blur(),
    getHTML,
    getWordCount: () => editor.state.doc.textContent.replace(/\s/g, '').length,
    flush: flushChange,
    setHTML,
    setEditable,
    setShowToolbar,
    bookmark,
    resume,
    getState: () => {
      flushChange()
      return editor.state
    },
    restoreState: (state: EditorState) => {
      suppressChange = true
      try {
        editor.view.updateState(state)
        last = getHTML()
        emitHeadings()
        scheduleUpdate()
      } finally {
        suppressChange = false
      }
    },
    getHeadings,
    scrollToHeading,
    foldAll: () => setFoldAll(editor.view, true),
    unfoldAll: () => setFoldAll(editor.view, false),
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
      cancelAnimationFrame(scheduled)
      wikiCtrl?.destroy()
      slashCtrl?.destroy()
      blockHandle.destroy()
      tableControls.destroy()
      bubbleAndLink.destroy()
      contextMenu.destroy()
      editor.destroy()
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
    stats: blobPoolStats,
  }),
})

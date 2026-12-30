import { Extension, InputRule, Mark, wrappingInputRule } from '@tiptap/core'
import { TextSelection } from '@tiptap/pm/state'
import type { Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'

export const TEXT_COLORS: Array<{ id: string; label: string }> = [
  { id: 'gray', label: '暖灰' },
  { id: 'red', label: '砖红' },
  { id: 'orange', label: '琥珀橙' },
  { id: 'green', label: '苔绿' },
  { id: 'blue', label: '雾蓝' },
  { id: 'purple', label: '靛紫' },
  { id: 'pink', label: '玫粉' },
]

export const HIGHLIGHT_COLORS: Array<{ id: string; label: string }> = [
  { id: 'yellow', label: '暖黄' },
  { id: 'green', label: '苔绿' },
  { id: 'blue', label: '雾蓝' },
  { id: 'pink', label: '珊瑚' },
  { id: 'purple', label: '柔紫' },
]

const ALLOWED_TEXT_COLORS = new Set(TEXT_COLORS.map(c => c.id))
const ALLOWED_ALIGNS = new Set(['left', 'center', 'right'])

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    textColor: {
      setTextColor: (color: string) => ReturnType
      unsetTextColor: () => ReturnType
    }
    subscript: {
      toggleSubscript: () => ReturnType
    }
    superscript: {
      toggleSuperscript: () => ReturnType
    }
    textAlign: {
      setTextAlign: (align: 'left' | 'center' | 'right') => ReturnType
      unsetTextAlign: () => ReturnType
    }
  }
}

export const TextColor = Mark.create({
  name: 'textColor',
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: el => {
          const c = el.getAttribute('data-color')
          return c && ALLOWED_TEXT_COLORS.has(c) ? c : null
        },
        renderHTML: attrs => {
          const c = String(attrs.color || '')
          return ALLOWED_TEXT_COLORS.has(c) ? { 'data-color': c } : {}
        },
      },
    }
  },
  parseHTML() {
    return [{ tag: 'span[data-color]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', HTMLAttributes, 0]
  },
  addCommands() {
    return {
      setTextColor:
        color =>
        ({ commands }) => {
          if (!ALLOWED_TEXT_COLORS.has(color)) return commands.unsetMark(this.name)
          return commands.setMark(this.name, { color })
        },
      unsetTextColor:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    }
  },
})

export const SubscriptMark = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML() {
    return [{ tag: 'sub' }]
  },
  renderHTML() {
    return ['sub', 0]
  },
  addCommands() {
    return {
      toggleSubscript:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    }
  },
  addKeyboardShortcuts() {
    return {
      'Mod-,': () => this.editor.commands.toggleSubscript(),
    }
  },
})

export const SuperscriptMark = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML() {
    return [{ tag: 'sup' }]
  },
  renderHTML() {
    return ['sup', 0]
  },
  addCommands() {
    return {
      toggleSuperscript:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
    }
  },
  addKeyboardShortcuts() {
    return {
      'Mod-.': () => this.editor.commands.toggleSuperscript(),
    }
  },
})

export const TextAlign = Extension.create({
  name: 'textAlign',
  addGlobalAttributes() {
    return [
      {
        types: ['heading', 'paragraph'],
        attributes: {
          align: {
            default: null,
            parseHTML: el => {
              const explicit = el.getAttribute('data-align')
              if (explicit && ALLOWED_ALIGNS.has(explicit) && explicit !== 'left') return explicit
              const css = el.style?.textAlign
              if (css === 'center' || css === 'right') return css
              return null
            },
            renderHTML: attrs => {
              const a = String(attrs.align || '')
              return a === 'center' || a === 'right' ? { 'data-align': a } : {}
            },
          },
        },
      },
    ]
  },
  addCommands() {
    return {
      setTextAlign:
        align =>
        ({ commands }) => {
          const val = align === 'center' || align === 'right' ? align : null
          return ['paragraph', 'heading'].some(type => commands.updateAttributes(type, { align: val }))
        },
      unsetTextAlign:
        () =>
        ({ commands }) =>
          ['paragraph', 'heading'].some(type => commands.updateAttributes(type, { align: null })),
    }
  },
  addKeyboardShortcuts() {
    return {
      'Mod-Shift-l': () => this.editor.commands.setTextAlign('left'),
      'Mod-Shift-e': () => this.editor.commands.setTextAlign('center'),
      'Mod-Shift-r': () => this.editor.commands.setTextAlign('right'),
    }
  },
})

// Chinese-IME-friendly live Markdown InputRules (Feishu / Typora / Yuque style):
// `1、` -> ordered list, `》 ` / `＞ ` -> quote, `【】 ` / `[] ` -> task list,
// `· ` / `• ` -> bullet list, `———` / `——-` -> horizontal rule, `＃ ` -> heading.
export const ChineseMarkdownRules = Extension.create({
  name: 'chineseMarkdownRules',
  addInputRules() {
    const schema = this.editor.schema
    const rules: InputRule[] = []

    if (schema.nodes.orderedList) {
      rules.push(
        wrappingInputRule({
          find: /^(\d+)[、．]\s?$/,
          type: schema.nodes.orderedList,
          getAttributes: match => ({ start: Number(match[1]) || 1 }),
          joinPredicate: (match, node) => node.childCount + Number(node.attrs.start || 1) === Number(match[1]),
        }),
      )
    }

    if (schema.nodes.bulletList) {
      rules.push(
        wrappingInputRule({
          find: /^[·•▪▫]\s$/,
          type: schema.nodes.bulletList,
        }),
      )
    }

    if (schema.nodes.blockquote) {
      rules.push(
        wrappingInputRule({
          find: /^[》＞]\s$/,
          type: schema.nodes.blockquote,
        }),
      )
    }

    if (schema.nodes.taskList && schema.nodes.taskItem) {
      const taskListType = schema.nodes.taskList
      const taskItemType = schema.nodes.taskItem
      const paragraphType = schema.nodes.paragraph!
      rules.push(
        new InputRule({
          find: /^(?:【】|\[\]|\[ \]|\[[xX]\])\s$/,
          handler: ({ state, range, match }) => {
            const $from = state.doc.resolve(range.from)
            if ($from.parent.type.spec.code || $from.depth < 1) return null
            // Avoid double-wrapping if already inside taskItem
            for (let d = $from.depth; d > 0; d--) {
              if ($from.node(d).type === taskItemType) return null
            }
            const checked = /^\[[xX]\]/.test(match[0] || '')
            const item = taskItemType.create({ checked }, paragraphType.create())
            const list = taskListType.create(null, item)
            const blockStart = $from.before($from.depth)
            const blockEnd = $from.after($from.depth)
            state.tr.replaceWith(blockStart, blockEnd, list)
            state.tr.setSelection(TextSelection.create(state.tr.doc, blockStart + 3))
          },
        }),
      )
    }

    if (schema.nodes.horizontalRule && schema.nodes.paragraph) {
      const hrType = schema.nodes.horizontalRule
      const paragraphType = schema.nodes.paragraph
      rules.push(
        new InputRule({
          find: /^(?:———|——-)$/,
          handler: ({ state, range }) => {
            const $from = state.doc.resolve(range.from)
            if ($from.parent.type.spec.code || $from.depth !== 1) return null
            const from = $from.before(1)
            const to = $from.after(1)
            state.tr.replaceWith(from, to, [hrType.create(), paragraphType.create()])
            state.tr.setSelection(TextSelection.create(state.tr.doc, from + 2))
          },
        }),
      )
    }

    if (schema.nodes.heading) {
      const headingType = schema.nodes.heading
      rules.push(
        new InputRule({
          find: /^(＃{1,4})\s$/,
          handler: ({ state, range, match }) => {
            const $from = state.doc.resolve(range.from)
            if ($from.parent.type.spec.code) return null
            const level = Math.min(4, (match[1] || '＃').length)
            state.tr.delete(range.from, range.to)
            const $pos = state.tr.doc.resolve(range.from)
            state.tr.setBlockType($pos.before($pos.depth), $pos.after($pos.depth), headingType, { level })
          },
        }),
      )
    }

    return rules
  },
})

export function indentCurrent(editor: Editor): boolean {
  if (editor.isActive('taskItem')) return editor.chain().focus().sinkListItem('taskItem').run()
  if (editor.isActive('listItem')) return editor.chain().focus().sinkListItem('listItem').run()
  if (editor.isActive('codeBlock')) return editor.chain().focus().insertContent('  ').run()
  return false
}

export function outdentCurrent(editor: Editor): boolean {
  if (editor.isActive('taskItem')) return editor.chain().focus().liftListItem('taskItem').run()
  if (editor.isActive('listItem')) return editor.chain().focus().liftListItem('listItem').run()
  return false
}

function moveChildWithinParent(
  editor: Editor,
  parentNode: PMNode,
  parentContentStart: number,
  childIndex: number,
  direction: -1 | 1,
): boolean {
  const targetIndex = childIndex + direction
  if (targetIndex < 0 || targetIndex >= parentNode.childCount) return false

  const offsets: Array<{ pos: number; end: number; node: PMNode }> = []
  parentNode.forEach((node, offset) => {
    const abs = parentContentStart + offset
    offsets.push({ pos: abs, end: abs + node.nodeSize, node })
  })
  const src = offsets[childIndex]
  const dst = offsets[targetIndex]
  if (!src || !dst) return false

  const { state, view } = editor
  const relOffset = Math.max(1, Math.min(state.selection.from - src.pos, src.node.nodeSize - 1))
  const copy = src.node.copy(src.node.content)
  let tr = state.tr
  let nextBlockStart: number
  if (direction < 0) {
    tr = tr.delete(src.pos, src.end)
    tr = tr.insert(dst.pos, copy)
    nextBlockStart = dst.pos
  } else {
    const insertAt = dst.end
    tr = tr.insert(insertAt, copy)
    tr = tr.delete(src.pos, src.end)
    nextBlockStart = insertAt - src.node.nodeSize
  }
  const caretPos = Math.max(1, Math.min(nextBlockStart + relOffset, tr.doc.content.size))
  tr.setSelection(TextSelection.near(tr.doc.resolve(caretPos)))
  view.dispatch(tr.scrollIntoView())
  return true
}

// Moves the current individual list item up/down inside its list when possible;
// otherwise moves the enclosing top-level block up/down in the document.
export function moveCurrentBlock(editor: Editor, direction: -1 | 1): boolean {
  const { $from } = editor.state.selection
  if ($from.depth < 1) return false

  // First try single list-item movement (Notion / Feishu / Obsidian Alt+↑/↓ behavior)
  for (let d = $from.depth; d >= 2; d--) {
    const name = $from.node(d).type.name
    if (name === 'listItem' || name === 'taskItem') {
      const parentDepth = d - 1
      const parentNode = $from.node(parentDepth)
      const parentContentStart = $from.start(parentDepth)
      const itemIndex = $from.index(parentDepth)
      if (moveChildWithinParent(editor, parentNode, parentContentStart, itemIndex, direction)) {
        return true
      }
      break
    }
  }

  return moveChildWithinParent(editor, editor.state.doc, 0, $from.index(0), direction)
}

export function looksLikeMarkdown(plain: string): boolean {
  const trimmed = plain.trim()
  if (trimmed.length < 3 || !trimmed.includes('\n') && !/^(?:#{1,6}\s|[-+*]\s(?:\[[ xX]\]\s)?|\d+[.)]\s|>\s|\*\*[^*\n]+\*\*|`[^`\n]+`)/.test(trimmed)) {
    return false
  }
  let signals = 0
  for (const line of trimmed.split(/\r?\n/)) {
    if (/^#{1,6}\s+\S/.test(line)) signals += 2
    else if (/^\s*[-+*]\s+\[[ xX]\]\s+\S/.test(line)) signals += 2
    else if (/^\s*(?:[-+*]|\d+[.)])\s+\S/.test(line)) signals += 1
    else if (/^\s*```/.test(line)) signals += 2
    else if (/^\s*>\s+\S/.test(line)) signals += 1
    else if (/^\s*\|.*\|\s*$/.test(line)) signals += 1
    if (signals >= 2) return true
  }
  return /\*\*[^*\n]+\*\*|~~[^~\n]+~~|==[^=\n]+==|\[[^\]\n]+\]\(https?:\/\/[^)\n]+\)/.test(trimmed)
}

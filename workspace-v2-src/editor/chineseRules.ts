// Chinese-IME-friendly input triggers & Markdown detection for BlockNote.
import { Extension, InputRule } from '@tiptap/core'
import type { BlockNoteEditor } from '@blocknote/core'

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

export function looksLikeMarkdown(plain: string): boolean {
  const trimmed = plain.trim()
  if (
    trimmed.length < 3 ||
    (!trimmed.includes('\n') &&
      !/^(?:#{1,6}\s|[-+*]\s(?:\[[ xX]\]\s)?|\d+[.)]\s|>\s|\*\*[^*\n]+\*\*|`[^`\n]+`)/.test(trimmed))
  ) {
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

export function createToolboxInputRules(getBnEditor: () => BlockNoteEditor<any, any, any> | null) {
  return Extension.create({
    name: 'toolboxChineseAndTagRules',
    addInputRules() {
      const swapCurrentBlock = (type: string, props?: Record<string, unknown>) => {
        const bn = getBnEditor()
        if (!bn) return
        queueMicrotask(() => {
          try {
            const cur = bn.getTextCursorPosition().block
            if (cur && cur.type !== 'codeBlock') {
              bn.updateBlock(cur, { type, ...(props ? { props } : {}) } as any)
            }
          } catch {
            // ignore
          }
        })
      }

      return [
        // Chinese ordered list: `1、` or `1．`
        new InputRule({
          find: /^(\d+)[、．]\s?$/,
          handler: ({ state, range, match }) => {
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            const start = Number(match[1]) || 1
            state.tr.delete(range.from, range.to)
            swapCurrentBlock('numberedListItem', start !== 1 ? { start } : undefined)
          },
        }),
        // Chinese bullet list: `· ` / `• `
        new InputRule({
          find: /^[·•▪▫]\s$/,
          handler: ({ state, range }) => {
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            state.tr.delete(range.from, range.to)
            swapCurrentBlock('bulletListItem')
          },
        }),
        // Chinese quote: `》 ` / `＞ `
        new InputRule({
          find: /^[》＞]\s$/,
          handler: ({ state, range }) => {
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            state.tr.delete(range.from, range.to)
            swapCurrentBlock('quote')
          },
        }),
        // Chinese / ASCII task item: `【】 ` / `[] ` / `[x] `
        new InputRule({
          find: /^(?:【】|\[\]|\[ \]|\[[xX]\])\s$/,
          handler: ({ state, range, match }) => {
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            const checked = /^\[[xX]\]/.test(match[0] || '')
            state.tr.delete(range.from, range.to)
            swapCurrentBlock('checkListItem', { checked })
          },
        }),
        // Chinese heading: `＃ ` .. `＃＃＃＃ `
        new InputRule({
          find: /^(＃{1,4})\s$/,
          handler: ({ state, range, match }) => {
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            const level = Math.min(4, (match[1] || '＃').length)
            state.tr.delete(range.from, range.to)
            swapCurrentBlock('heading', { level })
          },
        }),
        // Chinese divider: `———` or `——-`
        new InputRule({
          find: /^(?:———|——-)$/,
          handler: ({ state, range }) => {
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            state.tr.delete(range.from, range.to)
            const bn = getBnEditor()
            if (!bn) return
            queueMicrotask(() => {
              try {
                const cur = bn.getTextCursorPosition().block
                if (cur) {
                  bn.updateBlock(cur, { type: 'divider' } as any)
                  const inserted = bn.insertBlocks([{ type: 'paragraph' } as any], cur, 'after')
                  if (inserted[0]) bn.setTextCursorPosition(inserted[0], 'start')
                }
              } catch {
                // ignore
              }
            })
          },
        }),
        // Callout shortcut: `> [!tip] `
        new InputRule({
          find: /^>\s*\[!(note|tip|warning|danger|quote)\]\s$/i,
          handler: ({ state, range, match }) => {
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            const kind = (match[1] || 'tip').toLowerCase()
            state.tr.delete(range.from, range.to)
            swapCurrentBlock('callout', { kind, title: '' })
          },
        }),
        // Inline highlight: `==text==`
        new InputRule({
          find: /(?:^|\s)==([^=\n]+)==$/,
          handler: ({ state, range, match }) => {
            const content = match[1]
            if (!content) return null
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            const full = match[0] || ''
            const lead = full.startsWith(' ') || full.startsWith('\t') ? 1 : 0
            const markType = state.schema.marks.backgroundColor
            if (!markType) return null
            state.tr.replaceWith(range.from + lead, range.to, state.schema.text(content, [markType.create({ stringValue: 'yellow' })]))
          },
        }),
        // Inline #tag conversion on trailing space
        new InputRule({
          find: /(?:^|\s)#([\p{L}\p{N}_/-]{1,40})\s$/u,
          handler: ({ state, range, match }) => {
            const tag = match[1]
            if (!tag || /^[0-9a-f]{3,8}$/i.test(tag) || /^\d+$/.test(tag)) return null
            if (state.doc.resolve(range.from).parent.type.spec.code) return null
            const full = match[0] || ''
            const lead = full.startsWith(' ') || full.startsWith('\t') ? 1 : 0
            const tagNodeType = state.schema.nodes.tag
            if (!tagNodeType) return null
            state.tr.replaceWith(range.from + lead, range.to, [tagNodeType.create({ tag }), state.schema.text(' ')])
          },
        }),
      ]
    },
  })
}

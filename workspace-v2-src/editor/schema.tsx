import {
  BlockNoteSchema,
  createStyleSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from '@blocknote/core'
import { createReactBlockSpec, createReactInlineContentSpec } from '@blocknote/react'

export type CalloutKind = 'note' | 'tip' | 'warning' | 'danger' | 'quote'

export const CALLOUT_META: Record<CalloutKind, { label: string; icon: string }> = {
  note: { label: '说明', icon: 'ℹ' },
  tip: { label: '提示', icon: '✦' },
  warning: { label: '注意', icon: '⚠' },
  danger: { label: '警告', icon: '✕' },
  quote: { label: '摘录', icon: '❝' },
}

export const CALLOUT_KINDS: CalloutKind[] = ['note', 'tip', 'warning', 'danger', 'quote']

const CalloutBlock = createReactBlockSpec(
  {
    type: 'callout',
    propSchema: {
      kind: {
        default: 'tip',
        values: ['note', 'tip', 'warning', 'danger', 'quote'] as const,
      },
      title: {
        default: '',
      },
    },
    content: 'inline',
  },
  {
    render: props => {
      const kind = (CALLOUT_KINDS.includes(props.block.props.kind as CalloutKind)
        ? props.block.props.kind
        : 'tip') as CalloutKind
      const meta = CALLOUT_META[kind]
      const editable = props.editor.isEditable

      const cycleKind = (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        if (!editable) return
        const next = CALLOUT_KINDS[(CALLOUT_KINDS.indexOf(kind) + 1) % CALLOUT_KINDS.length]!
        props.editor.updateBlock(props.block, { props: { kind: next } })
      }

      return (
        <div className="te-callout" data-callout={kind}>
          <div className="te-callout-head te-ui-chrome" data-te-ui="1" contentEditable={false}>
            <button
              type="button"
              className="te-callout-kind"
              title="切换提示类型"
              onMouseDown={e => {
                e.preventDefault()
                e.stopPropagation()
              }}
              onClick={cycleKind}
            >
              {meta.icon} {meta.label}
            </button>
            <input
              type="text"
              className="te-callout-title"
              maxLength={120}
              placeholder={meta.label}
              readOnly={!editable}
              defaultValue={props.block.props.title}
              key={`${props.block.id}:${props.block.props.title}`}
              onMouseDown={e => e.stopPropagation()}
              onClick={e => e.stopPropagation()}
              onKeyDown={e => {
                e.stopPropagation()
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  ;(e.currentTarget as HTMLInputElement).blur()
                  props.editor.focus()
                }
              }}
              onBlur={e => {
                const next = e.currentTarget.value.trim()
                if (next !== props.block.props.title) {
                  props.editor.updateBlock(props.block, { props: { title: next } })
                }
              }}
            />
          </div>
          <div className="te-callout-body" ref={props.contentRef} />
        </div>
      )
    },
  },
)

const WikiLinkInline = createReactInlineContentSpec(
  {
    type: 'wikiLink',
    propSchema: {
      noteId: { default: '' },
      title: { default: '' },
    },
    content: 'none',
  },
  {
    render: props => {
      const noteId = props.inlineContent.props.noteId
      const title = props.inlineContent.props.title || noteId || '未命名笔记'
      return (
        <a data-note-id={noteId} className="te-wikilink">
          {title}
        </a>
      )
    },
  },
)

const TagInline = createReactInlineContentSpec(
  {
    type: 'tag',
    propSchema: {
      tag: { default: '' },
    },
    content: 'none',
  },
  {
    render: props => {
      const tag = props.inlineContent.props.tag
      return (
        <span data-tag={tag} className="te-tag">
          #{tag}
        </span>
      )
    },
  },
)

const SubscriptStyle = createStyleSpec(
  {
    type: 'subscript',
    propSchema: 'boolean',
  },
  {
    render: () => {
      const dom = document.createElement('sub')
      return { dom, contentDOM: dom }
    },
    parse: el => (el.tagName === 'SUB' ? true : undefined),
  },
)

const SuperscriptStyle = createStyleSpec(
  {
    type: 'superscript',
    propSchema: 'boolean',
  },
  {
    render: () => {
      const dom = document.createElement('sup')
      return { dom, contentDOM: dom }
    },
    parse: el => (el.tagName === 'SUP' ? true : undefined),
  },
)

// Keep a focused, clean block set (drop audio/video/file to keep offline slash menu concise).
const { audio: _a, video: _v, file: _f, ...coreBlocks } = defaultBlockSpecs

export const toolboxSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...coreBlocks,
    callout: CalloutBlock(),
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    wikiLink: WikiLinkInline,
    tag: TagInline,
  },
  styleSpecs: {
    ...defaultStyleSpecs,
    subscript: SubscriptStyle,
    superscript: SuperscriptStyle,
  },
})

export type ToolboxBlockSchema = typeof toolboxSchema.blockSchema
export type ToolboxInlineContentSchema = typeof toolboxSchema.inlineContentSchema
export type ToolboxStyleSchema = typeof toolboxSchema.styleSchema

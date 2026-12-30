import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'

// Always keep an editable trailing paragraph after block nodes (images, tables, code blocks,
// callouts, horizontal rules, lists, quotes) so users can ALWAYS click below an image at the end.
const trailingKey = new PluginKey('toolboxTrailingNode')

export const TrailingNode = Extension.create({
  name: 'trailingNode',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: trailingKey,
        appendTransaction(_, __, state) {
          const { doc, tr, schema } = state
          const last = doc.lastChild
          const paragraph = schema.nodes.paragraph
          if (!paragraph) return null
          if (!last || last.type !== paragraph) {
            return tr.insert(doc.content.size, paragraph.create())
          }
          return null
        },
      }),
    ]
  },
})

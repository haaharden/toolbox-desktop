import { activeIdeas, live, thoughtActivity } from '../model'
import type { ReadingRevision, Snapshot, Thought, ThoughtIdea } from '../model'

export function ideaSource(id: string) {
  if (id.startsWith('dot:')) return 'Dot'
  return id.startsWith('idea:') ? '随记' : '手记'
}

// IDs are shared with Android. An explicit Dot link may arrive before its task.
// Never create a substitute in that case, or revive a deleted task on retry.
export function ideaTask(thoughtId: string, ideaId: string) {
  const link = /^dot:[^:]+:(.+)$/.exec(ideaId)?.[1]
  if (link) {
    try { return { id: decodeURIComponent(link), external: true } }
    catch { return { id: '', external: true } }
  }
  return { id: 'idea-task:' + encodeURIComponent(thoughtId) + ':' + encodeURIComponent(ideaId), external: false }
}

export function draftIsCurrent(topic: Thought, latest?: ThoughtIdea) {
  return !!topic.content.trim() && (!latest || (topic.contentAt ?? topic.updatedAt) > Math.max(latest.createdAt, latest.updatedAt))
}

export function matchesIdea(idea: ThoughtIdea, query: string) {
  return live(idea) && (idea.content.toLowerCase().includes(query) || ideaSource(idea.id).toLowerCase().includes(query))
}

export function matchesThought(topic: Thought, query: string) {
  return live(topic) && (topic.title.toLowerCase().includes(query) || topic.content.toLowerCase().includes(query)
    || topic.readings?.some(row => matchesReading(row, query))
    || topic.ideas.some(idea => matchesIdea(idea, query)))
}

export function matchesReading(row: ReadingRevision, query: string) {
  return [row.summary, row.detail, row.next].some(text => text.toLowerCase().includes(query))
    || (!row.id.startsWith('local-') && 'dot'.includes(query))
}

export type Memo = Snapshot['docs']['todos']['memos'][number]
type Entry = { key: string; at: number; title: string; preview: string; pinned: boolean }
  & ({ kind: 'memo'; item: Memo } | { kind: 'thought'; item: Thought })

// One reading list, two unchanged document collections. Opening or searching the
// list must never convert a memo, archive an item or normalize its Markdown.
export function thoughtEntries(topics: Thought[], memos: Memo[], query: string, includeArchived: boolean) {
  const rows: Entry[] = []
  for (const item of topics) {
    if (!live(item) || (query && !matchesThought(item, query))) continue
    const latest = activeIdeas(item)[0]
    const preview = item.readings?.[0]?.summary || (draftIsCurrent(item, latest) ? item.content : latest?.content) || ''
    rows.push({ kind: 'thought', key: item.id, item, title: item.title, pinned: item.pinned, at: thoughtActivity(item),
      preview: preview === item.title ? '' : preview.replace(/^#{1,3}\s+/, '') })
  }
  for (const item of memos) {
    if (!live(item) || (item.archived && !includeArchived && !query) || !item.content.toLowerCase().includes(query)) continue
    const [head, ...rest] = item.content.trim().split(/\r?\n/)
    rows.push({ kind: 'memo', key: 'memo:' + item.id, item, title: head || '随记', preview: rest.join(' '),
      pinned: false, at: item.contentAt ?? item.updatedAt })
  }
  return rows.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at || b.item.createdAt - a.item.createdAt)
}

export const compareAscii = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => compareAscii(a, b))
  return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + canonicalJson(v)).join(',') + '}'
}

export interface MergeAllHeadsOptions<T> {
  getId: (item: T) => string
  compareWinner: (a: T, b: T) => number
  getDeletedAt?: (item: T) => number | null
  retentionMs?: number
  nowMs?: number
  normalizeWinner?: (item: T) => T
}

/**
 * Full-head LWW merge: groups ALL versions across ALL heads by ID first, selects the
 * deterministic winner, and ONLY THEN prunes expired tombstones. This prevents order-dependent
 * tombstone resurrection across out-of-order sync heads.
 */
export function mergeAllHeads<T>(lists: readonly (readonly T[])[], options: MergeAllHeadsOptions<T>): T[] {
  const { getId, compareWinner, getDeletedAt, retentionMs, nowMs, normalizeWinner } = options
  const byId = new Map<string, T[]>()
  for (const list of lists) {
    for (const item of list) {
      const id = getId(item)
      let group = byId.get(id)
      if (!group) {
        group = []
        byId.set(id, group)
      }
      group.push(item)
    }
  }

  const cutoff = retentionMs !== undefined && nowMs !== undefined ? nowMs - retentionMs : null
  const merged: T[] = []
  for (const versions of byId.values()) {
    let winner = versions[0]!
    for (let i = 1; i < versions.length; i++) {
      const candidate = versions[i]!
      const cmp = compareWinner(winner, candidate)
      if (cmp < 0 || (cmp === 0 && compareAscii(canonicalJson(winner), canonicalJson(candidate)) < 0)) {
        winner = candidate
      }
    }
    const normalized = normalizeWinner ? normalizeWinner(winner) : winner
    if (cutoff !== null && getDeletedAt) {
      const deletedAt = getDeletedAt(normalized)
      if (deletedAt !== null && deletedAt < cutoff) continue
    }
    merged.push(normalized)
  }

  return merged.sort((a, b) => compareAscii(getId(a), getId(b)))
}

export function mergeAspectMap<T>(
  lists: readonly (readonly T[])[],
  getKey: (item: T) => string,
  compareWinner: (a: T, b: T) => number,
): T[] {
  return mergeAllHeads(lists, { getId: getKey, compareWinner })
}

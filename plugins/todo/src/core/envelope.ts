import { createHash } from 'node:crypto'

export type ExtMap = Record<string, unknown>

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/
const VALID_KIND_RE = /^[a-z][a-z0-9_]{0,31}$/

export interface EntityLink {
  id: string
  fromKind: string
  fromId: string
  toKind: string
  toId: string
  rel: string
  note: string
  createdAt: number
  updatedAt: number
  deletedAt: number | null
  ext: ExtMap
}

export function isPlainObject(value: unknown): value is ExtMap {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeExt(value: unknown): ExtMap {
  if (!isPlainObject(value)) return {}
  return { ...value }
}

export function isValidEntityId(id: unknown): id is string {
  return typeof id === 'string' && VALID_ID_RE.test(id)
}

export function parseEntityLink(raw: unknown): EntityLink {
  if (!isPlainObject(raw)) throw Error('关系边格式无效')
  if (
    !isValidEntityId(raw.id) ||
    typeof raw.fromKind !== 'string' || !VALID_KIND_RE.test(raw.fromKind) ||
    !isValidEntityId(raw.fromId) ||
    typeof raw.toKind !== 'string' || !VALID_KIND_RE.test(raw.toKind) ||
    !isValidEntityId(raw.toId) ||
    typeof raw.rel !== 'string' || !VALID_KIND_RE.test(raw.rel) ||
    typeof raw.createdAt !== 'number' || !Number.isSafeInteger(raw.createdAt) ||
    typeof raw.updatedAt !== 'number' || !Number.isSafeInteger(raw.updatedAt) ||
    (raw.deletedAt !== null && raw.deletedAt !== undefined && (typeof raw.deletedAt !== 'number' || !Number.isSafeInteger(raw.deletedAt)))
  ) {
    throw Error('关系边字段校验失败')
  }
  return {
    id: raw.id,
    fromKind: raw.fromKind,
    fromId: raw.fromId,
    toKind: raw.toKind,
    toId: raw.toId,
    rel: raw.rel,
    note: typeof raw.note === 'string' ? raw.note.replace(/\r\n?/g, '\n').trim() : '',
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    deletedAt: (raw.deletedAt ?? null) as number | null,
    ext: normalizeExt(raw.ext),
  }
}

export function normalizeNoteForDigest(note: string): string {
  return note.replace(/\r\n?/g, '\n').trim().replace(/\s+/g, ' ')
}

export function computeMealInputDigest(photoHash: string | null | undefined, note: string): string {
  const hashPart = (photoHash ?? '').trim().toLowerCase()
  const notePart = normalizeNoteForDigest(note)
  return createHash('sha256').update(`${hashPart}\n${notePart}`, 'utf8').digest('hex')
}

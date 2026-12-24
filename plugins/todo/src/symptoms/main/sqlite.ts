import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import sql from '../../../../../contract/symptoms-sqlite.json'
import type { SymptomData } from '../shared'
import { mergeSymptoms } from './index'

function sourceDocument(data: SymptomData): SymptomData {
  // The v1 decoder requires all these fields but discards extensions.
  if (data?.version !== 1 || !Array.isArray(data.records) || Object.keys(data).length !== 2 ||
      data.records.some(row => !row || Object.keys(row).length !== 8)) throw Error('Unsupported symptom document')
  const source = mergeSymptoms([data])
  // Restrict the probe, not daily edits, to labels nonblank on both platforms.
  if (source.records.some(r => r.labels.some(s => !/[^\s\u001c-\u001f]/u.test(s)))) {
    throw Error('Non-portable symptom label')
  }
  return source
}

function decodeJson(value: unknown): unknown {
  if (typeof value !== 'string') throw Error('Expected SQLite text')
  const result: unknown = JSON.parse(value)
  if (JSON.stringify(result) !== value) throw Error('SQLite mismatch')
  return result
}

function verify(db: DatabaseSync, source: SymptomData): SymptomData {
  if (sql.schema !== 1 || db.prepare(sql.version).get()?.user_version !== sql.schema ||
      !isDeepStrictEqual(db.prepare(sql.integrity).all().map(row => row.integrity_check), ['ok'])) {
    throw Error('SQLite mismatch')
  }
  const records = db.prepare(sql.list).all().map(row => ({
    id: row.id, occurredAt: row.occurred_at, labels: decodeJson(row.labels_json),
    severity: row.severity, note: decodeJson(row.note_json),
    createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at
  }))
  // The decoder orders by id, so stable sorting preserves the final tie-break.
  const expected = source.records.filter(row => row.deletedAt === null)
    .sort((a, b) => a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : a.createdAt - b.createdAt)
    .map(row => row.id)
  const visible = db.prepare(sql.visible).all().map(row => row.id)
  if (!isDeepStrictEqual(records, source.records) || !isDeepStrictEqual(visible, expected)) {
    throw Error('SQLite mismatch')
  }
  return mergeSymptoms([{ version: 1, records }])
}

export function readSymptomSqlite(db: DatabaseSync, source: SymptomData): SymptomData {
  return verify(db, sourceDocument(source))
}

function writeTransaction(db: DatabaseSync, source: SymptomData): void {
  db.exec('BEGIN')
  try {
    for (const statement of sql.create) db.exec(statement)
    const insert = db.prepare(sql.insert)
    for (const row of source.records) {
      insert.run(row.id, row.occurredAt, JSON.stringify(row.labels), row.severity,
        JSON.stringify(row.note), row.createdAt, row.updatedAt, row.deletedAt)
    }
    verify(db, source)
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

export function writeSymptomSqlite(db: DatabaseSync, source: SymptomData): void {
  writeTransaction(db, sourceDocument(source))
}

// Compatibility probe only. Never open or replace the local store.
export async function checkSymptomSqlite(data: SymptomData): Promise<number> {
  const source = sourceDocument(data)
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(':memory:')
  try {
    writeTransaction(db, source)
    return source.records.length
  } catch {
    throw Error('症状 SQLite 兼容性检查失败')
  } finally {
    db.close()
  }
}

import { isDeepStrictEqual } from 'node:util'
import sql from '../../../../../contract/symptoms-sqlite.json'
import type { SymptomData } from '../shared'
import { mergeSymptoms } from './index'

// Compatibility probe only. Never open or replace the local store.
export async function checkSymptomSqlite(data: SymptomData): Promise<number> {
  const { records } = mergeSymptoms([data])
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(':memory:')
  try {
    db.exec('BEGIN')
    for (const statement of sql.create) db.exec(statement)
    const insert = db.prepare(sql.insert)
    for (const row of records) {
      insert.run(row.id, row.occurredAt, JSON.stringify(row.labels), row.severity,
        JSON.stringify(row.note), row.createdAt, row.updatedAt, row.deletedAt)
    }

    const restored = db.prepare(sql.list).all().map(row => ({
      id: row.id, occurredAt: row.occurred_at, labels: JSON.parse(row.labels_json as string),
      severity: row.severity, note: JSON.parse(row.note_json as string),
      createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at
    }))
    // The decoder already orders by id, so stable sorting preserves the final tie-break.
    const expected = records.filter(row => row.deletedAt === null)
      .sort((a, b) => a.occurredAt < b.occurredAt ? -1 : a.occurredAt > b.occurredAt ? 1 : a.createdAt - b.createdAt)
      .map(row => row.id)
    const visible = db.prepare(sql.visible).all().map(row => row.id)
    if (!isDeepStrictEqual(restored, records) || !isDeepStrictEqual(visible, expected) ||
        sql.schema !== 1 || db.prepare(sql.version).get()?.user_version !== sql.schema ||
        !isDeepStrictEqual(db.prepare(sql.integrity).all().map(row => row.integrity_check), ['ok'])) {
      throw Error('SQLite mismatch')
    }
    db.exec('COMMIT')
    return records.length
  } catch {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw Error('症状 SQLite 兼容性检查失败')
  } finally {
    db.close()
  }
}

import { beforeEach, expect, test, vi } from 'vitest'
import fixture from '../contract/golden/cases/symptoms-sqlite.json'
import sql from '../contract/symptoms-sqlite.json'
import { checkSymptomSqlite } from '../plugins/todo/src/symptoms/main/sqlite'
import type { SymptomData } from '../plugins/todo/src/symptoms/shared'

const data = fixture as SymptomData
const queries = new Map<string, string>()
const events: string[] = []

// Observe only the probe's connections, without patching the native prototype.
vi.mock('node:sqlite', async importOriginal => {
  const sqlite = await importOriginal<typeof import('node:sqlite')>()
  return { DatabaseSync: class extends sqlite.DatabaseSync {
    prepare(query: string) { return super.prepare(queries.get(query) ?? query) }
    exec(statement: string) {
      super.exec(statement)
      if (statement === 'COMMIT') {
        events.push(...super.prepare(sql.visible).all().map(row => String(row.id).slice(-1)))
      } else if (statement === 'ROLLBACK') {
        const count = super.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'symptoms'").get()?.n
        events.push(`rollback:${count}`)
      }
    }
    close() { super.close(); events.push('closed') }
  } }
})

beforeEach(() => {
  queries.clear()
  events.length = 0
})

test('round-trips all fields and orders live symptoms in a fresh database each time', async () => {
  await expect(checkSymptomSqlite(data)).resolves.toBe(5)
  expect(events).toEqual(['5', '3', '1', '4', 'closed'])
  await expect(checkSymptomSqlite({ version: 1, records: [] })).resolves.toBe(0)
})

test.each([
  [sql.list, sql.list.replace('note_json', `'"changed"' AS note_json`)],
  [sql.list, sql.list + ' DESC'],
  [sql.visible, sql.visible + ' DESC'],
  [sql.version, 'SELECT 2 AS user_version'],
  [sql.integrity, "SELECT 'bad' AS integrity_check"]
])('rejects incorrect results and rolls back the schema: %s', async (query, replacement) => {
  queries.set(query, replacement)
  await expect(checkSymptomSqlite(data)).rejects.toThrow('兼容性检查失败')
  expect(events).toEqual(['rollback:0', 'closed'])
})

test('rejects unsupported documents, duplicate ids and unsafe timestamps before opening SQLite', async () => {
  const row = data.records[0]!
  await expect(checkSymptomSqlite({ ...data, version: 2 } as unknown as SymptomData)).rejects.toThrow()
  await expect(checkSymptomSqlite({ ...data, records: [row, row] })).rejects.toThrow()
  await expect(checkSymptomSqlite({ ...data, records: [{ ...row, updatedAt: 2 ** 53 }] })).rejects.toThrow()
  expect(events).toEqual([])
})

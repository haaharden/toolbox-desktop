import { mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test as base } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import fixture from '../contract/golden/cases/symptoms-sqlite.json'
import sql from '../contract/symptoms-sqlite.json'
import { mergeSymptoms, SymptomStore } from '../plugins/todo/src/symptoms/main'
import { checkSymptomSqlite, readSymptomSqlite, writeSymptomSqlite } from '../plugins/todo/src/symptoms/main/sqlite'
import type { SymptomData } from '../plugins/todo/src/symptoms/shared'

const test = base.extend<{ dir: string }>({
  dir: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'symptom-sqlite-'))
    const file = join(dir, 'symptoms.json')
    const primary = Buffer.from(JSON.stringify(fixture, null, 2) + '\n')
    const backup = Buffer.from(JSON.stringify({ version: 1, records: fixture.records.slice(1) }))
    try {
      writeFileSync(file, primary)
      writeFileSync(file + '.bak', backup)
      await use(dir)
      expect(readFileSync(file)).toEqual(primary)
      expect(readFileSync(file + '.bak')).toEqual(backup)
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }
})

function source(dir: string): SymptomData {
  return JSON.parse(readFileSync(join(dir, 'symptoms.json'), 'utf8'))
}
const database = (dir: string) => join(dir, 'candidate.sqlite')

type Fault = 'mid-insert' | 'before commit' | 'after commit'
function importFile(dir: string, data = source(dir), fault?: Fault) {
  class Writer extends DatabaseSync {
    prepare(query: string) {
      if (fault === 'mid-insert' && query === sql.insert) {
        super.exec(`CREATE TRIGGER interrupt BEFORE INSERT ON symptoms
          WHEN (SELECT count(*) FROM symptoms) = 2 BEGIN SELECT RAISE(ABORT, 'mid-insert'); END`)
      }
      return super.prepare(query)
    }
    exec(statement: string) {
      if (statement === 'COMMIT' && fault === 'before commit') throw Error(fault)
      super.exec(statement)
      if (statement === 'COMMIT' && fault === 'after commit') throw Error(fault)
    }
  }
  const db = new Writer(database(dir))
  try {
    db.exec('PRAGMA journal_mode = DELETE; PRAGMA synchronous = FULL')
    expect(db.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('delete')
    expect(db.prepare('PRAGMA synchronous').get()?.synchronous).toBe(2)
    writeSymptomSqlite(db, data)
  } finally {
    try { expect(db.isTransaction).toBe(false) } finally { db.close() }
  }
}

function inspect<T>(dir: string, read: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(database(dir), { readOnly: true })
  try { return read(db) } finally { db.close() }
}
function reopen(dir: string, data = source(dir)) {
  return inspect(dir, db => readSymptomSqlite(db, data))
}

test('reopens read-only and exports v1 JSON readable by the existing store', async ({ dir }) => {
  importFile(dir)
  const restored = reopen(dir)
  const expected = mergeSymptoms([fixture])
  expect(restored).toStrictEqual(expected)
  const exported = join(dir, 'export')
  const open = async (path: string) => {
    const store = new SymptomStore({} as PluginHostContext, path)
    await store.start()
    return store
  }
  mkdirSync(exported)
  writeFileSync(join(exported, 'symptoms.json'), JSON.stringify(restored))
  const reader = await open(exported)
  const original = await open(dir)
  expect(await reader.adapter().snapshot()).toStrictEqual(expected)
  expect(await reader.list()).toStrictEqual(await original.list())
})

for (const fault of ['mid-insert', 'before commit'] as const) {
  test(`rolls back ${fault} and retries on the same file`, ({ dir }) => {
    expect(() => importFile(dir, source(dir), fault)).toThrow(fault)
    inspect(dir, db => {
      expect(db.prepare(sql.version).get()?.user_version).toBe(0)
      expect(db.prepare('SELECT name FROM sqlite_master').all()).toEqual([])
    })
    importFile(dir)
    expect(reopen(dir)).toStrictEqual(mergeSymptoms([fixture]))
  })
}

test('a lost commit acknowledgement leaves a complete candidate for verification', ({ dir }) => {
  expect(() => importFile(dir, source(dir), 'after commit')).toThrow('after commit')
  expect(reopen(dir)).toStrictEqual(mergeSymptoms([fixture]))
})

test('rejects a different source even with identical ids, timestamps and visible order', ({ dir }) => {
  importFile(dir)
  const changed = source(dir)
  changed.records.find(row => row.deletedAt !== null)!.note += '!'
  expect(() => reopen(dir, changed)).toThrow('SQLite mismatch')
  expect(reopen(dir)).toStrictEqual(mergeSymptoms([fixture]))
})

test('rejects a non-text JSON column even when the bytes match', ({ dir }) => {
  importFile(dir)
  const db = new DatabaseSync(database(dir))
  try { db.exec('UPDATE symptoms SET note_json = CAST(note_json AS BLOB)') } finally { db.close() }
  expect(() => reopen(dir)).toThrow('Expected SQLite text')
})

test('rejects invalid and truncated files and can rebuild from JSON', ({ dir }) => {
  writeFileSync(database(dir), 'not a database')
  expect(() => reopen(dir)).toThrow()
  rmSync(database(dir))
  importFile(dir)
  truncateSync(database(dir), 100)
  expect(() => reopen(dir)).toThrow()
  rmSync(database(dir))
  importFile(dir)
  expect(reopen(dir)).toStrictEqual(mergeSymptoms([fixture]))
})

test('detects a changed JSON encoding even if the decoded value would be equal', ({ dir }) => {
  importFile(dir)
  const db = new DatabaseSync(database(dir))
  try { db.exec("UPDATE symptoms SET note_json = ' ' || note_json") } finally { db.close() }
  expect(() => reopen(dir)).toThrow('SQLite mismatch')
})

test('skips labels considered blank by either client', async ({ dir }) => {
  const data = source(dir)
  data.records[0]!.labels = [' \u001c ']
  await expect(checkSymptomSqlite(data)).rejects.toThrow('Non-portable')
})

test('rejects extensions before the v1 decoder can drop them', async ({ dir }) => {
  const data = source(dir)
  const extended = [{ ...data, future: true }, { ...data, records: data.records.map(row => ({ ...row, future: true })) }]
  for (const doc of extended) {
    await expect(checkSymptomSqlite(doc)).rejects.toThrow()
    expect(() => importFile(dir, doc)).toThrow()
  }
  importFile(dir)
  for (const doc of extended) expect(() => reopen(dir, doc)).toThrow()
})

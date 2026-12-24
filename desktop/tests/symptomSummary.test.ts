import { expect, test } from 'vitest'
import fixture from '../contract/golden/cases/symptom-summary.json'
import { mergeSymptoms } from '../plugins/todo/src/symptoms/main'
import { timeline } from '../plugins/todo/src/meals/ui/Symptoms'

// Read-only projection for the shared fixture, not a second production renderer.
const records = mergeSymptoms([fixture.data]).records.filter(row => row.deletedAt === null)
test('summary covers all live records, not tombstones', () => {
  expect(records).toHaveLength(4)
  expect(fixture.days.flatMap(d => d.rows)).toHaveLength(records.length)
})
for (const { day, rows } of fixture.days) {
  test(`symptom summary for ${day}`, () => {
    const groups = timeline([], records, day, '症状')
    expect(groups.map(group => group.day)).toEqual(rows.length ? [day] : [])
    const actual = groups.flatMap(group => group.rows.map(row => {
      if (!('symptom' in row)) throw new Error('Unexpected meal')
      const { labels, severity, note } = row.symptom
      return { time: row.time, labels: labels.join('、'), severity: severity && severity + '度', note }
    }))
    expect(actual).toEqual(rows)
  })
}

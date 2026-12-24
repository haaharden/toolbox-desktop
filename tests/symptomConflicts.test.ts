import { expect, test } from 'vitest'
import cases from '../contract/golden/cases/symptom-conflicts.json'
import { mergeSymptoms } from '../plugins/todo/src/symptoms/main'

test.each(cases.cases)('symptom conflict: $name', ({ a, b, winner }) => {
  const docs = [a, b].map(fields => ({ version: 1, records: [{ ...cases.base, ...fields }] }))
  expect(['a', 'b']).toContain(winner)
  const expected = docs[winner === 'a' ? 0 : 1]
  expect(mergeSymptoms(docs)).toEqual(expected)
  expect(mergeSymptoms([...docs].reverse())).toEqual(expected)
})

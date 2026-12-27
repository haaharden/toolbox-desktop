import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { awardDailyExercisePoints, defaultRewardData } from '../plugins/todo/src/main/rewards'
import { ledgerEntry, type FitnessGoalConfig } from '../plugins/todo/src/model'

type ExerciseCase = {
  id: string
  goal: Partial<FitnessGoalConfig>
  ledger: unknown[]
  steps: {
    day: string
    nowMs: number
    totalMinutes: number
    anaerobicMinutes: number
    added: number
    active: Record<string, number>
  }[]
}

const fixture = new URL('../contract/golden/cases/exercise-scoring.json', import.meta.url)
const cases: ExerciseCase[] = JSON.parse(readFileSync(fixture, 'utf8'))

test('exercise case IDs are complete and unique', () => {
  expect(cases.map(c => c.id).sort()).toEqual([
    'daily-boundaries', 'anaerobic-boundary', 'next-day', 'custom-units',
    'rate-disabled', 'anaerobic-disabled', 'zero-points', 'legacy-tier', 'revoked-rate', 'integer-extremes', 'partial-units',
  ].sort())
})

for (const { id, goal, ledger, steps } of cases) {
  test(id, () => {
    const data = defaultRewardData()
    data.pointsRules!.autoSince = 1
    data.ledger = ledger.map(row => ledgerEntry(row))
    expect(steps.length).toBeGreaterThan(0)
    steps.forEach((step, index) => {
      const label = `${id} step ${index + 1}`
      const added = awardDailyExercisePoints(data, step.day, step.totalMinutes, step.anaerobicMinutes, goal, step.nowMs)
      const active = data.ledger.filter(row => row.revokedAt === null)
        .map(row => [row.sourceKey, row.pointsDelta]).sort()
      expect({ added, active }, label).toEqual({ added: step.added, active: Object.entries(step.active).sort() })
    })
  })
}

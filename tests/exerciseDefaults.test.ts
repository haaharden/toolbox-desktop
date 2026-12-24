import { expect, it } from 'vitest'
import { effectiveExerciseScoring, fitnessGoal } from '../plugins/todo/src/model'
import defaults from '../contract/exercise-scoring.json'

it('keeps missing exercise fields absent while resolving the contract defaults', () => {
  const goal = fitnessGoal({})
  for (const name of Object.keys(defaults)) expect(Object.hasOwn(goal, name)).toBe(false)
  const values = Object.fromEntries(Object.entries(defaults).map(([key, field]) =>
    [key, typeof field === 'boolean' ? field : field.default]))
  expect(effectiveExerciseScoring(goal)).toEqual(values)
  expect(effectiveExerciseScoring(null)).toEqual(values)
})

it('clamps only explicit numbers and respects zero, false and in-range custom goals', () => {
  const custom = { dailyRateEnabled: false, dailyUnitMinutes: 23, dailyUnitPoints: 0,
    anaerobicEnabled: false, anaerobicMinMinutes: 21, anaerobicPoints: 0 }
  expect(effectiveExerciseScoring(fitnessGoal(custom))).toEqual(custom)
  for (const [key, setting] of Object.entries(defaults)) {
    if (typeof setting === 'boolean') continue
    for (const [raw, expected] of [[-1, setting.min], [10001, setting.max]]) {
      const input = { [key]: raw }
      expect(fitnessGoal(input)).toMatchObject({ [key]: expected })
      expect(effectiveExerciseScoring(input)).toMatchObject({ [key]: expected })
    }
  }
})

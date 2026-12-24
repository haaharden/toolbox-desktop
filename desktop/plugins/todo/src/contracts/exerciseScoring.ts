import defaults from '../../../../contract/exercise-scoring.json'

export const exercise = defaults
type Setting = typeof defaults.dailyUnitMinutes

export function exerciseValue(value: number | undefined, setting: Setting) {
  return Math.max(setting.min, Math.min(setting.max, value ?? setting.default))
}

export function inExerciseRange(value: number | null, setting: Setting) {
  return value !== null && value >= setting.min && value <= setting.max
}

export function exerciseRange(setting: Setting, separator = '–') {
  return `${setting.min}${separator}${setting.max}`
}

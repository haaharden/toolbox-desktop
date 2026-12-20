export const dailyThoughtAnswers = ['yes', 'no', 'skip', 'draft'] as const
export type DailyThoughtAnswer = typeof dailyThoughtAnswers[number]

const dailyThoughtQuestions = [
  '今天什么事情最值得你停下来想一想？',
  '今天是否有一个瞬间改变了你的看法？',
  '今天你把时间花在了真正重要的事情上吗？',
] as const

export function dailyThoughtQuestion(date: string): string {
  let hash = 0
  for (const char of date) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return dailyThoughtQuestions[hash % dailyThoughtQuestions.length]!
}

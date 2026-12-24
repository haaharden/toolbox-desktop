export const testFocus = '检查主线隔离及编辑回读'
export type TestWriter = (method: string, payload?: unknown) => Promise<unknown>

export async function createTestPlans(invoke: TestWriter) {
  const plan = async (title: string, fields: Record<string, unknown>) =>
    await invoke('savePlan', { title, ...fields }) as { id: string }
  const sub = (title: string, parent: { id: string }) => plan(title, { parentId: parent.id, pinned: true })
  const theme = await plan('交付测试主题', { pinned: true })
  const work = await plan('工作测试项', { stage: 'now', parentId: theme.id })
  const review = await sub('一级测试分支', theme)
  const research = await sub('二级测试分支', review)
  const feedback = await plan('评审测试项一', { stage: 'now', parentId: research.id, note: '测试备注' })
  const invitation = await plan('评审测试项二', { stage: 'now', parentId: research.id })
  await plan('已完成测试项', { stage: 'now', parentId: review.id, status: 'completed' })
  await plan('指南测试项', { stage: 'next', parentId: review.id })
  await plan('远期测试项', { stage: 'later', parentId: research.id })
  await plan('未分组测试项', { weight: 'secondary' })
  const privateTheme = await plan('旅行测试主题', { planGroup: 'personal', color: 'amber' })
  const route = await sub('旅行一级分支', privateTheme)
  const stops = await sub('旅行二级分支', route)
  const privatePlan = await plan('旅行测试项一', { parentId: route.id, stage: 'now' })
  await plan('旅行测试项二', { parentId: stops.id, stage: 'now' })
  await plan('旅行远期测试项', { parentId: route.id, stage: 'later' })
  return { work, privatePlan, research, invitation, feedback }
}

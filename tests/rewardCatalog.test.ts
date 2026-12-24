import { expect, it } from 'vitest'
import catalog from '../contract/reward-catalog.json'
import { defaultRewardData, upsertRewardCatalog } from '../plugins/todo/src/main/rewards'

const initialIds = ['reward_video_20m', 'reward_coffee', 'reward_treat', 'reward_game']
const addedIds = ['reward_short_video', 'reward_interest_time', 'reward_movie_break', 'reward_project_materials', 'reward_half_day_fun']

it('keeps the desktop four initial seeds and adds the other five at insertion time', () => {
  const data = defaultRewardData()
  expect(data.rewards.map(r => r.id)).toEqual(initialIds)
  expect(data.rewards.map(r => r.createdAt)).toEqual([1, 2, 3, 4])
  expect(upsertRewardCatalog(data, 123)).toBe(5)
  expect(data.rewards.map(r => r.id)).toEqual([...initialIds, ...addedIds])
  const expected = [...catalog.initial, ...catalog.additional.map(r => ({ ...r, createdAt: 123 }))]
  expect(data.rewards).toEqual(expected.map(r => ({
    ...r, updatedAt: r.createdAt, enabled: true, deletedAt: null, oneOff: false, content: '',
  })))
})

it('does not overwrite customizations or restore deleted items on later upserts', () => {
  const data = defaultRewardData()
  upsertRewardCatalog(data, 100)
  const changed = data.rewards.find(r => r.id === 'reward_short_video')!
  changed.name = '自定义'
  changed.cost = 41
  changed.enabled = false
  const deleted = data.rewards.find(r => r.id === 'reward_interest_time')!
  deleted.deletedAt = deleted.updatedAt = 110
  const before = structuredClone(data)
  expect(upsertRewardCatalog(data, 120)).toBe(0)
  expect(data).toEqual(before)
  const fresh = defaultRewardData()
  upsertRewardCatalog(fresh, 150)
  expect(fresh.rewards[4]!.name).toBe(catalog.additional[0]!.name)
})

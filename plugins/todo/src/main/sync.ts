import { decodeDocument, documentKeys } from '../model'
import type { DocumentKey, Documents, SyncStatus } from '../model'
import { cloudNames, GithubContents, githubErrorMessage } from './github'
import { equivalentForUpload, forCloud, merge, preserveLocalFold } from './merge'
import { rewardCatalogEmpty } from './rewards'

export type SyncUpdate<K extends DocumentKey> = (local: Documents[K]) => { document: Documents[K]; settled: boolean }
type SyncStore = {
  clock: () => number
  docs: () => Documents
  apply: <K extends DocumentKey>(key: K, update: SyncUpdate<K>) => Promise<boolean>
}

export async function syncDocuments(repo: string, pat: string, signal: AbortSignal, fetcher: typeof fetch, store: SyncStore) {
  const warnings: SyncStatus['warnings'] = {}
  let remoteEmpty = false
  try {
    const client = new GithubContents(repo, pat, signal, fetcher)
    await client.assertPrivate()
    const results = await Promise.all(documentKeys.map(async key => {
      try { return await syncFile(client, key, signal, store) }
      catch (error) {
        warnings[key] = cloudNames[key] + ' · ' + githubErrorMessage(error, pat)
        return false
      }
    }))
    remoteEmpty = results.some(Boolean)
  } catch (error) { warnings.connection = githubErrorMessage(error, pat) }
  return { warnings, remoteEmpty }
}

async function syncFile<K extends DocumentKey>(client: GithubContents, key: K, signal: AbortSignal, store: SyncStore) {
  const candidate = (local: Documents[K], remote: Documents[K], now: number) => forCloud(key, merge(key, local, remote, now), remote)
  for (let round = 0; round < 3; round++) {
    signal.throwIfAborted()
    const pulled = await client.pull(key)
    signal.throwIfAborted()
    const remote = pulled?.document ?? decodeDocument(key, {})
    const now = store.clock()
    const uploaded = candidate(store.docs()[key], remote, now)
    if (!pulled || !equivalentForUpload(key, uploaded, remote)) {
      if (!await client.push(key, uploaded, pulled?.sha)) continue
    }
    const settled = await store.apply(key, local => {
      signal.throwIfAborted()
      // Reapply the original remote snapshot to the latest local document before pruning either side's evidence.
      const merged = merge(key, local, remote, now)
      const latest = forCloud(key, merged, remote)
      const document = (key === 'todos' ? preserveLocalFold(merged as Documents['todos'], local as Documents['todos']) : merged) as Documents[K]
      return { document, settled: equivalentForUpload(key, latest, uploaded) }
    })
    if (settled) {
      if (key !== 'rewards') return false
      const rewards = uploaded as Documents['rewards']
      return rewardCatalogEmpty(rewards) && !rewards.ledger.length && !rewards.settledUsageDays.length
    }
  }
  throw new Error('三轮同步后文件仍在变更，请重试')
}

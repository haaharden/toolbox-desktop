import { expect, it } from 'vitest'
import { Drive, hash } from '../apps/host/src/main/drive'
import { WorkspaceCloud } from '../apps/host/src/main/workspaceCloud'
import { readLegacyCloud } from '../apps/host/src/main/workspaceLegacy'
import { WorkspaceStore } from '../apps/host/src/main/workspaceStore'
import { privateDrive } from './fixtures/privateDrive'
import { scratch } from './support'

it('does not provision missing v1 directories, read unselected groups or write while previewing old Drive', async () => {
  const records:Parameters<typeof privateDrive>[0] = []
  const service = privateDrive(records)
  let readonly = true
  const reads = new Set<string>()
  const drive = new Drive(async () => 'fixture',new AbortController().signal, async (input,init) => {
    const url = new URL(String(input))
    if (readonly) expect(init?.method).toBe('GET')
    if (url.pathname.endsWith('/about')) return Response.json({user:{permissionId:'fixture'}})
    if (url.searchParams.has('alt')) reads.add(url.pathname.split('/').at(-1)!)
    return service.send(url,init?.method ?? 'GET',Buffer.from((init?.body as Uint8Array) ?? []))
  })
  const store = new WorkspaceStore(await scratch())
  await drive.identify()
  await expect(readLegacyCloud(drive,store.base,['bad'])).rejects.toThrow()
  await expect(readLegacyCloud(drive,store.base,[])).rejects.toThrow()
  expect(await readLegacyCloud(drive,store.base,['todo','articles'])).toEqual({})
  expect(service.catalog).toHaveLength(0)

  // Build fixture using the v1 writer. From here on the reader must never
  // acknowledge, update, create a missing folder, or run the old adapters.
  readonly = false
  const files = await drive.collection('Toolbox-v1-articles-',{files:{}})
  const image = Buffer.from('image'), deleted = Buffer.from('deleted')
  for (const blob of [image,deleted]) await files.put('b-' + hash(blob),blob)
  const epoch = '000000000001-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
  async function put(id:string,parents:string[],era = '') {
    const data = {version:1, articles:[
      {id,deletedAt:null,assets:[hash(image) + '.png']},
      {id:'gone',deletedAt:1,assets:[hash(deleted) + '.jpg']},
    ]}
    const node = {v:1,scope:'articles',epoch:era,parents,data}
    const bytes = Buffer.from(JSON.stringify(node)), name = 'r-' + hash(bytes)
    await files.put(name,bytes)
    return {name,node}
  }
  const first = await put('old',[])
  await put('stale',[]) // concurrent branch from a retired generation
  const x = await put('one',[first.name],epoch), y = await put('two',[first.name],epoch)
  const ignored = await drive.collection('Toolbox-v1-todo-',{files:{}})
  const payload = Buffer.from('other group bytes')
  await ignored.put('r-' + hash(payload),payload)
  reads.clear()
  readonly = true
  expect(await readLegacyCloud(drive,store.base,['articles'])).toEqual({
    ['Toolbox-v1-articles-' + x.name]:x.node,
    ['Toolbox-v1-articles-' + y.name]:y.node,
  })
  expect(await store.legacyFile('articles/' + hash(image) + '.png')).toBe('data:image/png;base64,' + image.toString('base64'))
  expect(reads.has(records.find(r => r.name.endsWith(hash(deleted)))!.id)).toBe(false)
  expect(reads.has(records.find(r => r.name.endsWith(hash(payload)))!.id)).toBe(false)
  service.catalog.find(f=>f.name==='Toolbox')!.shared = true
  await expect(readLegacyCloud(drive,store.base,['articles'])).rejects.toThrow()
})

it('refuses a stale account in legacyCloud without changing credentials or contacting Drive', async () => {
  const vault = {
    get:async () => JSON.stringify({account:hash('bound'),grant:{refreshToken:'fixture'}}),
    set:async () => { throw Error('unexpected credential write') },
    delete:async () => { throw Error('unexpected credential delete') },
  }
  const cloud = new WorkspaceCloud(await scratch(),vault,vault,async()=>{ throw Error('unexpected sign-in') })
  await expect(cloud.invoke('legacyCloud',{account:hash('other'),scopes:['todo']})).rejects.toThrow('原 Google 账号')
})

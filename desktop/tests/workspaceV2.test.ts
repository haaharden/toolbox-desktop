import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Drive, hash } from '../apps/host/src/main/drive'
import { WorkspaceReplica } from '../apps/host/src/main/workspaceCloud'
import { WorkspaceStore } from '../apps/host/src/main/workspaceStore'
import { privateDrive } from './fixtures/privateDrive'
import { scratch } from './support'

it('serializes atomic saves, rejects damaged data and preserves the previous library', async () => {
  const store = new WorkspaceStore(await scratch())
  expect(await store.load()).toBeNull()
  const data = {schema:2,todos:[],notes:[],folders:[],migration:{manifest:['source-a']}}
  const next = {...data,notes:[{id:'b'}]}
  await Promise.all([store.save(data),store.save(next)])
  await expect(store.save({...data,schema:1})).rejects.toThrow()
  expect(await store.load()).toEqual(next)
  expect(JSON.parse(await readFile(join(store.base,'previous.json'),'utf8'))).toEqual(data)
  await store.checkpoint()
  await writeFile(store.file,'truncated')
  await expect(store.load()).rejects.toThrow()
  await expect(store.save(data)).rejects.toThrow()
  expect(await readFile(store.file,'utf8')).toBe('truncated')
  await store.recover(Buffer.from(JSON.stringify({...next,cloud:{notes:true}})))
  expect(await store.load()).toEqual({...next,cloud:{}})
  expect(await readFile(join(store.base,'recovery','interrupted-' + hash('truncated') + '.json'),'utf8')).toBe('truncated')
})

it('dehydrates large inline images to content-addressed local blobs and transparently rehydrates on load and checkpoint', async () => {
  const store = new WorkspaceStore(await scratch())
  const bigImg = 'data:image/png;base64,' + 'A'.repeat(24000)
  const doc = {
    schema: 2,
    todos: [],
    folders: [],
    notes: [
      { id: 'n1', html: `<figure data-align="center"><img src="${bigImg}" alt="shot"></figure><figure><img src="${bigImg}" alt="dup"></figure>` },
    ],
  }
  await store.save(doc)
  const onDisk = await readFile(store.file, 'utf8')
  expect(onDisk).toContain('toolbox-local-blob://b-')
  expect(onDisk).not.toContain('A'.repeat(2000))
  expect(onDisk.length).toBeLessThan(1024)

  const blobKey = onDisk.match(/toolbox-local-blob:\/\/(b-[a-f0-9]{64})/)![1]!
  expect(await readFile(join(store.blobsDir, blobKey), 'utf8')).toBe(bigImg)

  // Compact renderer load keeps toolbox-local-blob:// references small while verifying presence
  const compact = await store.loadCompact()
  expect(JSON.stringify(compact)).toContain('toolbox-local-blob://' + blobKey)
  expect(JSON.stringify(compact)).not.toContain('A'.repeat(2000))

  // Binary protocol blob reader returns verified raw PNG bytes
  const binary = await store.readBlobBinary(blobKey)
  expect(binary?.mime).toBe('image/png')
  expect(Buffer.from(binary!.bytes).toString('base64')).toBe('A'.repeat(24000))

  // Export & push helpers transparently rehydrate toolbox-local-blob:// refs
  expect(await store.rehydrateText(`<img src="toolbox-local-blob://${blobKey}">`)).toBe(`<img src="${bigImg}">`)
  expect(await store.rehydrateValue(compact)).toEqual(doc)

  // Transparent full rehydration on load (used for backups & checkpoints)
  const loaded = await store.load()
  expect(loaded).toEqual(doc)

  // Corrupting local blob fails integrity verification instead of silently returning bad bytes
  await writeFile(join(store.blobsDir, blobKey), 'tampered')
  expect(await store.readBlobBinary(blobKey)).toBeNull()
  await expect(store.load()).rejects.toThrow()
})

it('reads v1 in isolation, honors committed transactions and snapshots the original bytes', async () => {
  const root = await scratch()
  const store = new WorkspaceStore(root)
  const legacy = join(root,'plugins','todo','data')
  await mkdir(join(legacy,'articles'),{recursive:true})
  const pending = JSON.stringify({todos:{items:[{text:'committed'}]},journals:{items:[]}})
  await writeFile(join(legacy,'.pending-transaction.json'),pending)
  await writeFile(join(legacy,'todos.json'),'{}')
  await writeFile(join(legacy,'settings.json'),'{"ignored":true}')
  await writeFile(join(legacy,'thoughts.json'),'damaged')
  const fixture = { 'todos.json':{items:[{text:'committed'}]},'journals.json':{items:[]},'thoughts.json':null }
  expect(await store.legacy()).toEqual(fixture)
  expect(await store.legacy()).toEqual(fixture)
  expect(await readFile(join(legacy,'todos.json'),'utf8')).toBe('{}')
  expect(await readFile(join(store.base,'originals','documents',hash(pending)+'.json'),'utf8')).toBe(pending)
  const bytes = Buffer.from('synthetic')
  const path = 'articles/' + hash(bytes) + '.png'
  await writeFile(join(legacy,path),bytes)
  expect(await store.legacyFile(path)).toBe('data:image/png;base64,' + bytes.toString('base64'))
  await writeFile(join(legacy,path),'replaced')
  await expect(store.legacyFile(path)).rejects.toThrow()
  await expect(store.legacyFile('../settings.json')).rejects.toThrow()
  await expect(store.legacyFile('settings.json')).rejects.toThrow()
  await writeFile(join(legacy,'.pending-transaction.json'),'incomplete')
  await expect(store.legacy()).rejects.toThrow()
})

it('scopes immutable v2 snapshots, preserves offline branches and deduplicates embedded and standalone media', async () => {
  const records: Parameters<typeof privateDrive>[0] = []
  const server = privateDrive(records)
  const drive = new Drive(async () => 'synthetic',new AbortController().signal,async (input,init) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/about')) return Response.json({user:{permissionId:'fixture'}})
    return server.send(url,init?.method ?? 'GET',Buffer.from((init?.body as Uint8Array) ?? []))
  })
  await drive.identify()
  await expect(drive.identify('other-account')).rejects.toThrow()
  await drive.identify()
  const files = (scope = 'notes') => drive.collection('Toolbox-v2-' + scope + '-', {files:{}})
  const a = new WorkspaceReplica('notes'), b = new WorkspaceReplica('notes')
  const image = 'data:image/png;base64,VEVTVDI='
  const html = '<p>正文</p><img src="' + image + '"><img src="' + image + '">'
  const state = (id:string) => ({schema:2,scope:'notes',folders:[],notes:[{id,html,attachments:[{name:'图',data:image}]}]})
  await expect(a.push(await files(),state('a'))).rejects.toThrow()
  expect(await a.pull(await files())).toEqual([])
  expect(await b.pull(await files())).toEqual([])
  await expect(a.push(await files(),{...state('a'),todos:[]})).rejects.toThrow()
  await a.pull(await files())
  await expect(a.push(await files(),{...state('a'),notes:[{local:true}]})).rejects.toThrow()
  await a.pull(await files())
  await a.push(await files(),state('a'))
  await b.push(await files(),state('b'))
  expect(await b.pull(await files())).toEqual(expect.arrayContaining([state('a'),state('b')]))
  await b.push(await files(),state('merged'))
  expect(await a.pull(await files())).toEqual([state('merged')])
  await a.push(await files(),state('merged'))
  expect(records.filter(r=>r.name.startsWith('Toolbox-v2-notes-b-'))).toHaveLength(1)
  expect(records.filter(r=>r.name.startsWith('Toolbox-v2-notes-r-'))).toHaveLength(3)
  expect(server.catalog.map(r=>r.name)).toEqual(['Toolbox','_系统','v2'])
  const todos = new WorkspaceReplica('todos')
  expect(await todos.pull(await files('todos'))).toEqual([])
  await todos.push(await files('todos'),{schema:2,scope:'todos',todos:[]})
  expect(await a.pull(await files())).toEqual([state('merged')])
  const dir = await scratch()
  expect(await a.transfer(drive,dir,'pull',null)).toEqual([state('merged')])
  const resumed = new WorkspaceReplica('notes')
  expect(await resumed.transfer(drive,dir,'pull',null)).toEqual([state('merged')])
  await resumed.transfer(drive,dir,'push',state('merged'))
  expect(records).toHaveLength(5)
  records[0]!.bytes = Buffer.from('corrupt')
  await expect(files()).rejects.toThrow()
})

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { it,expect,vi } from 'vitest'
import type { PluginHostContext } from '@toolbox/sdk'
import { hash } from '../apps/host/src/main/drive'
import { Cloud } from '../apps/host/src/main/cloud'
import { TodoService } from '../plugins/todo/src/main/service'
import { focusScope } from '../plugins/todo/src/main/focusRounds'
import { phoneStatus } from '../plugins/todo/src/contracts/focus'
import { privateDrive } from './fixtures/privateDrive'
import { scratch } from './support'

vi.mock('../apps/host/src/main/google', () => ({
  refreshToken: async () => ({access_token:'test',expires_in:3600}),
}))

it('round-trips start and execution receipt through two independent scheduled Drive replicas',async () => {
  const blobs:Parameters<typeof privateDrive>[0] = []
  const drive = privateDrive(blobs)
  vi.stubGlobal('fetch',async (input:string,init:RequestInit) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/about')) return Response.json({user:{permissionId:'fixture'}})
    return drive.send(url,init.method ?? 'GET',Buffer.from((init.body as Uint8Array) ?? []))
  })
  const devices: { service: TodoService; cloud:Cloud }[] = []
  async function device() {
    const root = await scratch()
    await writeFile(join(root,'settings.json'),JSON.stringify({account:hash('fixture'),enabled:['focus']}))
    const vault = {get:async () => '{}',set:vi.fn(),delete:vi.fn()}
    const cloud:Cloud = new Cloud(root,vault,()=>[focusScope(service)],vi.fn(),vi.fn(),vi.fn())
    const service:TodoService = new TodoService({dataDir:join(root,'plugin'),window:{},cloud,
      notify:vi.fn(),registerHotkey:vi.fn(),emit:vi.fn()} as unknown as PluginHostContext)
    devices.push({service,cloud})
    await cloud.load()
    await service.start()
    await cloud.start()
    await cloud.sync()
    expect(cloud.view.rows[0]?.success).toBeTruthy()
    return {service,cloud}
  }
  try {
    const a = await device(), b = await device()
    const began = Date.now()
    await a.service.rpc.focusRound({action:'begin',minutes:25,restrict:true})
    await vi.waitFor(()=> expect(b.service.focusSnapshot().sessions).toHaveLength(1), {timeout:9000,interval:25})
    const received = Date.now()
    await b.service.change(({focus})=>{
      const s = focus.sessions[0]!
      focus.ack = {sessionId:s.id,opId:s.opId,status:'applied',at:Date.now()}
    })
    await vi.waitFor(()=>expect(phoneStatus(a.service.focusSnapshot(),Date.now(),true)).toBe('已生效'),{timeout:9000,interval:25})
    console.log('Focus Drive simulation ms',JSON.stringify({receive:received-began, roundTrip:Date.now()-began}))
    expect(blobs.every(b => b.name.startsWith('Toolbox-v1-focus-'))).toBe(true)
    const count = blobs.length
    await a.cloud.sync('focus')
    await b.cloud.sync('focus')
    expect(blobs.length).toBe(count)
    const s = a.service.focusSnapshot().sessions[0]!
    await b.service.rpc.focusRound({action:'end',id:s.id,opId:s.opId})
    await vi.waitFor(()=>expect(b.cloud.view.pending).toBe(false))
    await a.cloud.sync('focus')
    expect(a.service.focusSnapshot().sessions[0]?.endedAt).toBeTruthy()
  } finally {
    for (const d of devices) { d.cloud.stop(); await d.service.stop() }
    vi.unstubAllGlobals()
  }
},25000)

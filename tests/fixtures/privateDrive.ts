import { hash } from '../../apps/host/src/main/drive'
type Blob = { name:string; id:string; bytes:Buffer; mimeType?:string; parent?:string }
type File = Blob & {parents:string[]; appProperties:{tb:string}; mimeType:string; shared?:boolean; sha256Checksum?:string}
export function privateDrive(records:Blob[]) {
  const catalog: File[] = []
  const sheets = new Map<string,unknown[][]>()
  const etag = (file:File) => `"${file.id}-${file.sha256Checksum}"`
  const send = async (url: URL, method:string, body:Buffer, ifMatch?:string|null) => {
    const path=url.pathname, query=url.searchParams
    const json = (data:unknown) => Response.json(data)
    const meta = (file:File) => ({...file,bytes:undefined,ownedByMe:true,shared:file.shared ?? false,trashed:false,capabilities:{canEdit:true}})
    const system = () => catalog.find(f=>f.name==='_系统')?.id ?? 'system'
    const blob = (r:Blob) => meta({...r,parents:[r.parent??system()],appProperties:{tb:r.name},mimeType:r.mimeType??'application/octet-stream',sha256Checksum:hash(r.bytes)})
    if(path.endsWith('/files/root')) return new Response(null,{status:404})
    if(path.includes('/spreadsheets/')) {
      const id=path.split('/spreadsheets/')[1]!.split('/')[0]!
      if(!sheets.has(id)) return new Response(null,{status:404})
      if(method==='POST') sheets.get(id)!.push(...JSON.parse(body.toString()).values)
      return json({values:sheets.get(id)})
    }
    if(path.endsWith('/startPageToken')) return json({startPageToken:String(records.length)})
    if(method==='GET' && path.startsWith('/drive/v2/files/')) {
      const file=catalog.find(f=>f.id===path.split('/').at(-1))
      if(!file) return new Response(null,{status:404})
      const {id,mimeType,sha256Checksum,ownedByMe,shared,trashed,capabilities,parents,appProperties}=meta(file)
      return json({id,mimeType,sha256Checksum,ownedByMe,shared,capabilities,labels:{trashed},etag:etag(file),
        parents:parents.map(id=>({id})),
        properties:Object.entries(appProperties).map(([key,value])=>({key,value,visibility:'PRIVATE'}))})
    }
    if(method==='POST' || method==='PUT') {
      const multipart=path.startsWith('/upload/')
      const boundary=body.indexOf('\r\n--')
      const props=JSON.parse((multipart?body.subarray(body.indexOf('\r\n\r\n')+4,boundary):body).toString())
      const bytes=multipart ? body.subarray(body.indexOf('\r\n\r\n',boundary)+4,body.lastIndexOf('\r\n--')) : Buffer.alloc(0)
      if(method==='PUT') {
        const f=catalog.find(f=>f.id===path.split('/').at(-1))
        if(!f || !path.startsWith('/upload/drive/v2/files/') || query.get('uploadType')!=='multipart') return new Response(null,{status:400})
        if(ifMatch!==etag(f)) return new Response(null,{status:412})
        const properties: {visibility:string;key:string;value:string}[]=props.properties ?? []
        const appProperties=Object.fromEntries(properties.filter(p=>p.visibility==='PRIVATE').map(p=>[p.key,p.value]))
        const mediaHeader=body.subarray(boundary,body.indexOf('\r\n\r\n',boundary)).toString()
        if(!/content-type:\s*text\/plain\b/i.test(mediaHeader) || props.mimeType!=='text/plain' ||
            appProperties.tb!==f.appProperties.tb || appProperties.digest!==hash(bytes))
          return new Response(null,{status:400})
        Object.assign(f,{appProperties,bytes,sha256Checksum:hash(bytes)})
        return json({id:f.id})
      }
      if(props.parents[0] === 'appDataFolder') throw Error('hidden write')
      if(props.appProperties.tb.startsWith('Toolbox')) {
        if(!props.appProperties.tb.endsWith(hash(bytes))) throw Error('bad digest')
        const id=String(records.length+1)
        records.push({id,name:props.appProperties.tb,bytes,mimeType:props.mimeType,parent:props.parents[0]});return json({id})
      }
      const id='item'+(catalog.length+1)
      catalog.push({...props,id,bytes,sha256Checksum:multipart?hash(bytes):undefined})
      if(props.mimeType?.endsWith('spreadsheet')) sheets.set(id,[])
      return json({id})
    }
    if(path.startsWith('/drive/v3/files/') && path.endsWith('/export')) {
      const file=catalog.find(f=>f.id===path.split('/').at(-2))
      if(!file) return new Response(null,{status:404})
      if(method!=='GET' || query.get('mimeType')!=='text/plain' || file.mimeType!=='application/vnd.google-apps.document')
        return new Response(null,{status:400})
      return new Response(new Uint8Array(file.bytes),{headers:{'Content-Type':'text/plain; charset=UTF-8'}})
    }
    if(path.startsWith('/drive/v3/files/')) {
      const id=path.split('/').at(-1), f=catalog.find(f=>f.id===id)
      if(!query.has('alt')) return f ? json(meta(f)) : json(blob(records.find(r=>r.id===id)!))
      return new Response(new Uint8Array((f ?? records.find(r=>r.id===id))!.bytes))
    }
    const q=query.get('q') || ''
    if(query.get('spaces')!=='drive') return new Response(null,{status:400})
    const key=q.match(/value='([^']+)'/)?.[1]
    if(key) return json({files:catalog.filter(f=>{
      const parent = q.includes("'"+f.parents[0]+"' in parents")
      return q.includes(' or ') ? f.appProperties.tb===key || (parent && q.includes("name = '"+f.name+"'"))
        : f.appProperties.tb===key && parent
    }).map(f=>({...meta(f),parents:f.parents[0]==='root'?['opaque-root-id']:f.parents}))})
    const start=Number(query.get('pageToken') || 0), more=records.length>start+1?{nextPageToken:String(start+1)}:{}
    const files=records.slice(start,start+1).map(blob)
    if(path.endsWith('/changes')) return json({changes:files.map(file=>({file,fileId:file.id})),...more,newStartPageToken:String(records.length)})
    // files.list is parent-scoped. changes.list above is account-wide. Keep
    // sparse pages so clients must also advance through empty pages.
    const parent = q.match(/'([^']+)' in parents/)?.[1]
    return json({files:parent ? files.filter(f=>f.parents.includes(parent)) : files,...more})
  }
  return {send,catalog,sheets}
}

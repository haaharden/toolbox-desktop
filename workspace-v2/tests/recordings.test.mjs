import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, createHash, sign } from 'node:crypto'
import { deflateRawSync } from 'node:zlib'
import '../recordings.js'

// Like Android ZipOutputStream: DEFLATE and central-directory sizes. No filesystem extraction.
function zip(entries) {
  const chunks=[],directory=[]
  let offset=0
  for(const [name,content] of Object.entries(entries)) {
    const bytes=Buffer.from(content),packed=deflateRawSync(bytes),header=Buffer.alloc(30),record=Buffer.alloc(46)
    header.writeUInt32LE(0x04034b50);header.writeUInt16LE(name.length,26)
    record.writeUInt32LE(0x02014b50);record.writeUInt16LE(8,10)
    record.writeUInt32LE(packed.length,20);record.writeUInt32LE(bytes.length,24)
    record.writeUInt16LE(name.length,28);record.writeUInt32LE(offset,42)
    chunks.push(header,name,packed);directory.push(record,name);offset+=30+name.length+packed.length
  }
  const table=new Blob(directory),end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(directory.length/2,10)
  end.writeUInt32LE(table.size,12);end.writeUInt32LE(offset,16)
  return new Blob([...chunks,table,end])
}
function sample() {
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})
  const audio=Buffer.from('synthetic fixture'),id='20261228_090000_000+0800_0123456789abcdef'
  const day='2026-12-28',startMs=1798419600000,durationMs=6400,base=day+'/'+id
  const payload=JSON.stringify({version:1,start:{id,startMs},durationMs,bytes:audio.length,audioSha256:createHash('sha256').update(audio).digest('hex')})
  const signed={payload,publicKey:publicKey.export({format:'der',type:'spki'}).toString('base64'),signature:sign('sha256',Buffer.from(payload),privateKey).toString('base64')}
  const row={day,id,startMs,durationMs,events:[{type:'bookmark',atMs:startMs+2000}]}
  return {row,signed,pack:(bytes=audio)=>zip({'index.json':JSON.stringify([row]),[base+'.meta.json']:JSON.stringify(signed),[base+'.m4a']:bytes})}
}
test('review verifies Android ECDSA DER, times and original bytes only on demand',async()=>{
  const {row,signed,pack}=sample()
  const load=async file=>(await globalThis.ToolboxRecordings.archive(file))[0].load()
  const [clip]=await globalThis.ToolboxRecordings.archive(pack())
  assert.deepEqual(clip.marks,[2000])
  assert.equal((await clip.load()).p.start.id,row.id)
  await assert.rejects(load(pack(Buffer.from('changed'))))
  row.startMs++;await assert.rejects(load(pack()));row.startMs--
  signed.payload+=' ';await assert.rejects(load(pack()))
  await assert.rejects(globalThis.ToolboxRecordings.archive(pack().slice(0,-1)))
})

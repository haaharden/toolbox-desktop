import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../model.js'
import '../notebook.js'
const M=globalThis.ToolboxModel, N=globalThis.ToolboxNotebook
const actor='0'.repeat(32), peer='1'.repeat(32)
const base={created:1,updated:1,order:1,deleted:false,clock:{}}
const folder=(id,parent=null)=>({...base,id,parent,name:'文件夹'+id})
const note=(id,folder=null)=>({...base,id,folder,title:'文稿'+id,html:'原稿',history:[],attachments:[]})
function sample(){
  const db=M.blank()
  db.migration.reviewed=true
  db.folders=[folder('root'),folder('sub','root'),folder('deep','sub'),folder('else')]
  db.notes=[note('root','root'),note('child','sub'),note('end','deep'),note('outside','else')]
  db.notes[2].history=[{title:'旧稿',updated:1,html:'段落'}]
  db.notes[2].attachments=[{name:'图',data:'data:image/png;base64,YWJj'}]
  return M.open(db)
}
const save=async()=>true
async function trash(db,...keys) {
  const i=N.index(db)
  const {token,edits}=N.trash(i,keys,N.fingerprint(N.collect(i,keys).rows))
  await N.commit(db,edits,actor,save)
  return token
}
async function restore(db,token){
  const {missing,edits}=N.restore(N.index(db),token)
  await N.commit(db,edits,actor,save)
  return missing
}
const merge=(local,other)=>M.merge(local,'notes',[M.project(other,'notes')])
test('trash and restore only live members once, including after restart and drive roundtrip',async()=>{
  const db=sample(), separate=await trash(db,'n:child')
  const root=await trash(db,'f:root','f:sub','n:root')
  const reloaded=M.open(JSON.parse(JSON.stringify(db)))
  const second=merge(M.blank(),reloaded), i=N.index(second)
  assert.equal(i.groups.size,2)
  assert.equal(i.groups.get(root).length,5)
  assert.equal(i.all.get('n:root').clock[actor],1)
  assert.equal(i.all.get('n:child').trashBatch,separate)
  assert.equal(i.documents.length,1)
  assert.equal(await restore(second,root),false)
  const result=N.index(merge(reloaded,second))
  assert.equal(result.counts.get('root'),2)
  assert.equal(result.all.get('n:child').deleted,true)
  assert.equal(result.all.get('n:end').folder,'deep')
  assert.equal(result.all.get('n:end').history[0].title,'旧稿')
  assert.equal(result.all.get('n:end').attachments[0].name,'图')
  assert.equal(result.path('deep'),'文件夹root / 文件夹sub / 文件夹deep')
  assert.equal(result.groups.size,1)
  assert.throws(()=>N.restore(result,root))
})
test('stale plans and failed writes leave original identities and all metadata intact',async()=>{
  const db=sample(),keys=['f:root'],idx=N.index(db)
  db.cloud.notesVerifiedAt=9
  const sig=N.fingerprint(N.collect(idx,keys).rows)
  const {edits}=N.trash(idx,keys,sig),before=structuredClone(db)
  await assert.rejects(()=>N.commit(db,edits,actor,async candidate=>{
    assert.equal(candidate.notes[0].deleted,true)
    assert.equal(candidate.cloud.notesVerifiedAt,undefined)
    assert.deepEqual(db,before)
    return false
  }))
  assert.deepEqual(db,before)
  db.notes.push(note('late','deep'))
  assert.throws(()=>N.trash(N.index(db),keys,sig),/变化/)
  assert.throws(()=>N.trash(N.index(db),['n:unknown'],sig))
})
test('missing parent, legacy trash and concurrent offline work remain reachable',async()=>{
  const db=sample(),other=sample()
  const single=await trash(db,'n:child')
  const group=await trash(db,'f:root')
  other.notes.push(note('new','sub'))
  M.touch(other.notes[2],peer)
  other.notes[2].html='手机编辑'
  const received=merge(db,other), idx=N.index(received)
  assert.ok(idx.notes.get(null).some(r=>r.id==='new'))
  assert.equal(idx.all.get('n:end').deleted,true)
  assert.ok(idx.all.get('n:end').history.some(r=>r.html==='手机编辑'))
  assert.equal(await restore(received,single),true)
  assert.equal(N.index(received).all.get('n:child').folder,null)
  await restore(received,group)
  assert.equal(N.index(received).all.get('n:new').deleted,false)
  const old=structuredClone(db)
  for(const r of old.folders.concat(old.notes))delete r.trashBatch
  assert.equal(N.index(old).groups.size,6)
  assert.equal(N.index(merge(db,old)).groups.size,2)
  assert.equal(N.index(merge(old,db)).groups.size,2)
  assert.equal(await restore(old,'f:root'),false)
  assert.equal(old.folders[1].deleted,true)
  old.folders[1].trashBatch='unsafe'
  assert.throws(()=>M.open(old))
})
test('private rows never leave the device and restoration never widens scope',async()=>{
  const db=sample()
  db.notes[2].local=true
  db.folders[2].local=true
  const token=await trash(db,'f:root')
  const shared=M.project(db,'notes')
  assert.doesNotMatch(JSON.stringify(shared),/文稿end|文件夹deep|旧稿|YWJj/)
  assert.equal(N.index(merge(M.blank(),db)).groups.get(token).length,4)
  await restore(db,token)
  assert.equal(db.notes[2].local,true)
  assert.equal(db.folders[2].local,true)
})
test('moving a parent and its child preserves nesting; reject loops and support append',async()=>{
  const db=sample()
  assert.throws(()=>N.move(N.index(db),['f:root'],'deep'),/子文件夹/)
  assert.throws(()=>N.move(N.index(db),['n:end'],'gone'))
  await N.commit(db,N.move(N.index(db),['f:sub','n:child','n:root'],'else'),actor,save)
  assert.equal(db.notes[1].folder,'sub')
  assert.equal(db.folders[1].parent,'else')
  assert.equal(db.notes[0].folder,'else')
  assert.equal(N.index(db).counts.get('else'),4)
  await N.commit(db,N.move(N.index(db),['n:outside'],'else',null,true),actor,save)
  assert.deepEqual(N.index(db).notes.get('else').map(r=>r.id),['root','outside'])
})
test('large nested collections count iteratively and distinguish colliding ids',()=>{
  const db=M.blank()
  for(let i=0;i<4000;i++) db.folders.push(folder('f'+i,i?'f'+(i-1):null))
  db.notes.push(note('f0','f3999'))
  const idx=N.index(db)
  assert.equal(idx.counts.get('f0'),1)
  assert.equal(N.collect(idx,['f:f0','n:f0']).rows.length,4001)
})

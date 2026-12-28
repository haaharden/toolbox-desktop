import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../model.js'
const M=globalThis.ToolboxModel
const base={created:1,updated:1,deleted:false,order:1}
const actor='0'.repeat(32), peer='1'.repeat(32)
function sample() {
  const db=M.blank()
  db.folders.push({...base,id:'root',name:'规划',parent:null})
  db.notes.push({...base,id:'doc',title:'路线',folder:'root',html:'初稿',history:[],attachments:[]})
  db.todos.push({...base,id:'task',text:'打样',done:false})
  return db
}
const receive=(local,remote)=>M.merge(local,'notes',[M.project(remote,'notes')])
test('isolates scopes, migration details and local-only data',()=>{
  const db=sample()
  db.notes[0].extra='sensitive'
  db.folders[0].local=true
  db.migration.manifest.push({id:'secret'})
  db.cloud.account='excluded'
  const text=JSON.stringify(M.project(db,'notes'))
  assert.doesNotMatch(text,/sensitive|secret|excluded|规划|打样/)
  db.notes[0].local=true
  assert.deepEqual(M.project(db,'notes'),{schema:2,scope:'notes',folders:[],notes:[]})
  assert.deepEqual(M.project(db,'todos').todos.map(t=>t.text),['打样'])
  assert.throws(()=>receive(db,sample()),/同源/)
})
test('out-of-order offline forks keep both texts and converge after another sync',()=>{
  const a=sample(),b=sample()
  M.touch(a.notes[0],actor,30).html='电脑改稿'
  M.touch(b.notes[0],peer,20).html='手机改稿'
  const x=receive(a,b),y=receive(b,a)
  assert.deepEqual(M.project(x,'notes'),M.project(y,'notes'))
  assert.equal(x.notes[0].html,'电脑改稿')
  assert.equal(x.notes[0].history[0].html,'手机改稿')
  assert.deepEqual(receive(x,b),x)
  M.touch(x.notes[0],peer,42).html='确认稿'
  assert.equal(receive(a,x).notes[0].html,'确认稿')
})
test('concurrent trash keeps edited content, intentional restore is causal',()=>{
  const a=sample(), b=sample()
  M.touch(a.notes[0],actor,2).deleted=true
  M.touch(b.notes[0],peer,4).html='离线编辑'
  const next=receive(b,a)
  assert.equal(next.notes[0].deleted,true)
  assert.equal(next.notes[0].history[0].html,'离线编辑')
  M.touch(next.notes[0],actor,10).deleted=false
  assert.equal(receive(a,next).notes[0].deleted,false)
})
test('rejects unknown envelopes, row injection and duplicate identity before replacing local state',()=>{
  const db=sample(), remote=M.project(db,'notes')
  assert.throws(()=>M.merge(db,'todos',[remote]))
  assert.throws(()=>M.merge(db,'notes',[{...remote,schema:3}]))
  assert.throws(()=>M.open({...db,notes:[...db.notes,...db.notes]}))
  assert.throws(()=>M.open({...db,notes:[{...db.notes[0],id:'" onload="x'}]}))
  assert.deepEqual(db,sample())
})
test('manual folder nesting, move and prevention of self and descendant loops',()=>{
  const db=sample()
  db.folders.push({...base,id:'child',name:'产品',parent:null})
  M.moveFolder(db,db.folders[1],'root',actor)
  assert.equal(M.ancestors(db,'child').length,2)
  assert.throws(()=>M.moveFolder(db,db.folders[0],'child',actor))
  assert.throws(()=>M.moveFolder(db,db.folders[0],'root',actor))
  assert.throws(()=>M.moveFolder(db,db.folders[0],'missing',actor))
})
test('task done, undo and delete survive reload and stale remote state',()=>{
  const a=sample(),b=sample()
  const send=()=>M.merge(b,'todos',[M.project(M.open(a),'todos')])
  M.touch(a.todos[0],actor,7).done=true
  assert.equal(send().todos[0].done,true)
  M.touch(a.todos[0],actor,3).done=false
  assert.equal(send().todos[0].done,false)
  M.touch(a.todos[0],actor,8).deleted=true
  assert.equal(send().todos[0].deleted,true)
})
test('opposing offline moves leave both folders reachable in either merge order',()=>{
  const a=sample()
  a.folders.push({...base,id:'other',name:'其他',parent:null})
  const b=M.open(a)
  M.moveFolder(a,a.folders[0],'other',actor)
  M.moveFolder(b,b.folders[1],'root',peer)
  const x=receive(a,b),y=receive(b,a)
  assert.deepEqual(M.project(x,'notes'),M.project(y,'notes'))
  assert.ok(x.folders.some(r=>r.parent===null))
  assert.equal(x.notes.length,1)
})

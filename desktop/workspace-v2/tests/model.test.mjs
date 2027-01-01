import { test } from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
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
test('saved Android photos compare equal to compact cloud revisions without spurious history',async()=>{
  const a=sample(),b=sample()
  const data='data:image/png;base64,'+'QUJD'.repeat(5000)
  const ref='toolbox-local-blob://b-'+createHash('sha256').update(data).digest('hex')
  for(const [db,image] of [[a,data],[b,ref]]) {
    db.notes[0].html='<img src="'+image+'"><img src="data:image/png;base64,AQID">'
    db.notes[0].attachments=[{name:'image',data:image}]
  }
  const saved={...a,notes:await M.compactSavedNotes(a.notes)}
  const merged=receive(saved,b)
  assert.equal(a.notes[0].attachments[0].data,data)
  assert.equal(merged.notes[0].history.length,0)
  assert.deepEqual(merged.notes[0].attachments,[{name:'image',data:ref}])
  assert.ok(M.matchesRemote(M.project(merged,'notes'),[M.project(b,'notes')]))
  b.notes[0].attachments[0].data=ref+'/extra'
  assert.throws(()=>M.project(b,'notes'))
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

test('v2 upgrade restores scheduled days without changing task identity, content, or explicit clearing',()=>{
  const db=sample(), task=db.todos[0]
  const monday='2026-12-28'
  db.migration.manifest=[
    {kind:'todos',target:task.id,original:{planScope:'day',planTarget:monday}},
    {kind:'todos',target:'untimed',original:{planScope:'backlog'}},
    {kind:'todos',target:'alarm',original:{reminder:{date:'2026-12-30'}}},
  ]
  for(const id of ['child','untimed','alarm']) db.todos.push({...task,id,parentId:task.id})
  const next=M.open(db)
  assert.equal(next.todos[0].day,monday)
  assert.equal(next.todos[0].text,task.text)
  assert.equal(next.todos[0].updated,task.updated)
  assert.equal(next.todos[1].day,undefined)
  assert.equal(next.todos[2].day,null)
  const groups=M.taskGroups(M.orderedTodos(next.todos),false,new Date(monday+'T08:15'))
  assert.deepEqual(groups.map(g=>g.day),[monday,'2026-12-30',''])
  assert.deepEqual(groups[0].items.map(i=>i.depth),[0,1])
  next.todos[0].day=null
  assert.equal(M.open(next).todos[0].day,null)
  assert.equal(M.project(next,'todos').todos.find(t=>t.id==='alarm').day,'2026-12-30')
  assert.equal(M.validDay('2027-02-29'),false)
  assert.equal(M.validDay('2028-02-29'),true)
})
test('calendar groups use local midnight, include undated and do not mistake edits for completions',()=>{
  const rows=['2026-12-30','2027-01-01',null,'2026-12-31'].map((day,i)=>({...base,day,id:String(i),done:false,text:'t'}))
  const now=new Date(2026,11,31,23,59)
  const groups=M.taskGroups(rows,false,now)
  assert.deepEqual(groups.map(g=>g.relative),['','今天','明天','未定日期'])
  assert.equal(M.taskGroups(rows,false,new Date(2027,0,1))[2].day,'2027-01-01')
  rows[0].done=rows[1].done=true
  rows[0].doneAt=now.getTime()
  assert.deepEqual(M.taskGroups(rows,true,now).map(g=>g.day),['2026-12-31',''])
})

test('next hour rolls into tomorrow and time can be restored, synced and cleared',()=>{
  assert.deepEqual(M.nextHour(new Date(2026,11,31,23,50)),{day:'2027-01-01',time:'00:00'})
  const db=sample()
  db.migration.manifest=[{kind:'todos',target:'task',original:{reminder:{date:'2027-01-01',time:'08:10'}}}]
  const upgraded=M.open(db)
  assert.equal(upgraded.todos[0].time,'08:10')
  const remote=M.merge(M.blank(),'todos',[M.project(upgraded,'todos')])
  assert.equal(remote.todos[0].time,'08:10')
  upgraded.todos[0].time=null
  assert.equal(M.open(upgraded).todos[0].time,null)
  upgraded.todos[0].time='12:60'
  assert.throws(()=>M.open(upgraded))
})

test('legacy cycles recover once and respect an explicit stop, including sync round trips',()=>{
  const db=sample()
  db.migration.manifest=[{kind:'todos',target:'task',original:{reminder:{date:'2026-12-26',time:'08:00',
    repeat:{kind:'weekly',interval:1,weekdays:[6,2,3,4,1,5]}}}}]
  const upgraded=M.open(db), row=upgraded.todos[0]
  assert.equal(M.frequency(row.cycle),'周一至周六')
  assert.equal(M.following(row,'2026-12-26'),'2026-12-28')
  assert.equal(M.occurrence(row,'2026-12-27'),'2026-12-28')
  const copy=M.merge(M.blank(),'todos',[M.project(upgraded,'todos')]).todos[0]
  assert.deepEqual(copy.cycle,row.cycle)
  row.cycle=null
  assert.equal(M.open(upgraded).todos[0].cycle,null)
})
test('recurrence preserves anchors and stops repeats on the completed date',()=>{
  const task=(kind,day,interval=1)=>({day,time:'09:30',cycle:M.rule({kind,interval},day)})
  const monthly=task('monthly','2027-01-31')
  assert.equal(M.following(monthly,monthly.day),'2027-02-28')
  monthly.day='2027-02-28'
  assert.equal(M.following(monthly,monthly.day),'2027-03-31')
  const daily=task('daily','2026-12-28')
  assert.equal(M.frequency(daily.cycle),'每天')
  assert.equal(M.nextAlarm(daily,new Date(2026,11,28,9,30).getTime()),new Date(2026,11,29,9,30).getTime())
  assert.equal(M.following(task('daily','2026-12-31',2),'2026-12-31'),'2027-01-02')
  assert.equal(M.occurrence(task('yearly','2024-02-29'),'2027-03-01'),'2028-02-29')
})

test('an enabled scope with only imported tasks reports zero shared and keeps notes private',()=>{
  const d=sample()
  d.cloud={todos:true,notes:true,todosAt:23}
  d.todos[0].local=d.notes[0].local=d.folders[0].local=true
  assert.deepEqual(M.scopeStats(d,'todos'),{shared:0,local:1,privateFolders:0,folders:0,hidden:0})
  assert.equal(M.project(d,'todos').todos.length,0)
  const before=M.project(d,'notes')
  M.includeLocal(d,'todos')
  assert.deepEqual(M.project(d,'notes'),before)
  assert.deepEqual(M.scopeStats(d,'todos'),{shared:1,local:0,privateFolders:0,folders:0,hidden:0})
  assert.equal(d.todos[0].updated,1)
  assert.equal(d.todos[0].clock,undefined)
})
test('two private imports converge after consent on each device, preserving edits and deletes',()=>{
  const a=sample(),b=sample()
  for(const db of [a,b]) {
    db.todos[0].local=true
    db.todos.push({...db.todos[0],id:'removed'},{...db.todos[0],id:db===a?'desktop':'phone'})
  }
  M.touch(a.todos[0],actor,15).done=true
  M.touch(b.todos[1],peer,20).deleted=true
  const project=db=>M.project(db,'todos')
  M.includeLocal(a,'todos')
  assert.throws(()=>M.merge(b,'todos',[project(a)]),/本机待办/)
  M.includeLocal(b,'todos')
  const joined=M.merge(b,'todos',[project(a)])
  const final=M.merge(a,'todos',[project(joined)])
  assert.equal(final.todos.length,4)
  assert.equal(final.todos[0].done,true)
  assert.equal(final.todos[1].deleted,true)
  assert.ok(M.matchesRemote(project(final),[project(joined)]))
  assert.deepEqual(project(joined),project(final))
})
test('unmodified imports compare legacy completion dates and verify only one matching head',()=>{
  const a=sample(),b=sample()
  Object.assign(a.todos[0],{done:true,doneAt:35})
  b.todos[0].updated=10
  const head=db=>M.project(db,'todos')
  const merged=M.merge(a,'todos',[head(b)])
  assert.equal(merged.todos[0].done,true)
  assert.deepEqual(head(merged),head(M.merge(b,'todos',[head(a)])))
  assert.equal(M.matchesRemote(head(a),[]),false)
  assert.equal(M.matchesRemote(head(a),[head(b)]),false)
  assert.equal(M.matchesRemote(head(a),[head(a),head(b)]),false)
  assert.equal(M.matchesRemote(head(a),[head(a)]),true)
  assert.equal(M.matchesRemote(head(M.blank()),[]),true)
})

test('sync counts stay independent of 25 open tasks, local exclusions and deleted rows',()=>{
  const d=sample(), row=d.todos[0]
  d.todos=Array.from({length:179},(_,i)=>({...row,id:'t'+i,done:i>=25}))
  const label=()=>M.scopeSummary(d,'todos',true,true).detail
  assert.equal(label(),'已核对 179 条待办')
  d.todos[0].done=true
  assert.equal(label(),'已核对 179 条待办')
  assert.equal(M.scopeSummary(d,'todos',true,false).detail,'待核对 179 条待办')
  assert.equal(M.scopeSummary(d,'todos',false,true).detail,'同步已关闭')
  d.todos[0].deleted=true
  d.todos[1].local=true
  assert.equal(label(),'已核对 177 条待办')
  d.todos.forEach(t=>{t.local=true})
  assert.equal(label(),'暂无参与同步的待办')
  assert.equal(M.scopeSummary(d,'todos',true,true).restricted,'178 条待办、1 条已删除记录')
})
test('private folders and trash are distinct from visible shared documents',()=>{
  const d=sample()
  d.folders[0].local=true
  d.notes[0].local=true
  const label=()=>M.scopeSummary(d,'notes',true,true)
  assert.equal(label().restricted,'1 篇笔记、1 个文件夹')
  d.notes[0].deleted=true
  assert.equal(label().restricted,'1 个文件夹、1 条已删除记录')
  M.includeLocal(d,'notes')
  assert.equal(label().detail,'已核对 1 个文件夹')
  assert.equal(label().excluded,0)
})
test('repeat labels distinguish fortnightly from weekly weekdays',()=>{
  assert.equal(M.frequency({kind:'weekly',interval:2,weekdays:[1,3]}),'每2周的周一、三')
  assert.equal(M.frequency({kind:'weekly',interval:1,weekdays:[1,3]}),'每周一、三')
})

test('today includes overdue work, excludes undated and future tasks, and counts only today completions',()=>{
  const now=new Date('2026-12-28T15:00')
  const rows=['2026-12-27','2026-12-28','2026-12-29',null].map((day,i)=>({...base,day,id:'t'+i,done:false}))
  rows.push({...base,id:'done',done:true,doneAt:now.getTime()},{...base,id:'yesterday',done:true,doneAt:now.getTime()-86400000},
    {...base,id:'removed',done:false,day:'2026-12-28',deleted:true})
  const today=M.taskView(rows,'today',now)
  assert.deepEqual(today.overdue,['t0'])
  assert.equal(today.today,2)
  assert.equal(today.all,4)
  assert.equal(today.finished,1)
  assert.equal(today.done.length,1)
  const all=M.taskView(rows,'all',now)
  assert.equal(all.active.length,4)
  assert.equal(all.done.length,2)
  assert.equal(all.active.at(-1).day,'')
})

test('time order ignores manual ranks, keeps children together and is stable across replicas',()=>{
  const now=new Date('2026-12-28T16:00')
  const rows=['19:00',null,'09:00','09:00','23:00','07:30','11:00'].map((time,i)=>({
    ...base,day:'2026-12-28',id:'t'+i,order:i,done:false,time,pinned:i===4
  }))
  rows[3].cycle=M.rule({kind:'daily'},rows[3].day)
  rows[5].parentId='t0'
  rows[6].day='2026-12-27'
  const order=(list,range)=>M.taskView(list,range,now).active.flatMap(g=>g.items.map(i=>i.row.id))
  const expected=['t6','t4','t2','t3','t0','t5','t1']
  assert.deepEqual(order(rows,'today'),expected)
  assert.deepEqual(order([...rows].reverse(),'all'),expected)
  rows[0].time='08:30'
  assert.deepEqual(order(rows,'today'),['t6','t4','t0','t5','t2','t3','t1'])
  assert.deepEqual(rows.map(r=>r.order),[0,1,2,3,4,5,6])
})

test('pinned tasks lead their group, older peers preserve the mobile alarm mode',()=>{
  const db=sample()
  db.todos.push({...db.todos[0],id:'p',order:8,pinned:true,strongAlert:true,day:'2026-12-28',time:'21:00'})
  db.todos[0].day='2026-12-28'
  const old=M.project(db,'todos')
  const row=old.todos.find(t=>t.id==='p')
  delete row.strongAlert
  delete row.pinned
  M.touch(row,peer,40).text='changed'
  const merged=M.merge(db,'todos',[old])
  const first=M.taskView(merged.todos,'all',new Date('2026-12-28T10:00')).active[0].items[0].row
  assert.equal(first.text,'changed')
  assert.equal(first.pinned,true)
  assert.equal(first.strongAlert,true)
})

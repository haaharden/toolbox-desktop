import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import '../migration.js'
import '../model.js'

const { convert } = globalThis.ToolboxMigration
const model = globalThis.ToolboxModel
const fixture = async path => JSON.parse(await readFile(new URL('../../contract/' + path + '.json', import.meta.url), 'utf8'))
const assertIsolated = source => {
  const first = model.migrate(model.blank(), source).state
  const second = model.migrate(model.open(first), source)
  assert.deepEqual(second.summary, { todos:0, notes:0, folders:0 })
  assert.deepEqual(model.project(first,'todos').todos, [])
  assert.deepEqual(model.project(first,'notes').notes, [])
  assert.deepEqual(model.project(first,'notes').folders, [])
  const ids = new Set([...first.todos,...first.notes,...first.folders].map(r => r.id))
  for (const entry of source.manifest) {
    if (entry.target) assert.ok(ids.has(entry.target), entry.kind + '/' + entry.id)
    if (entry.state === 'mapped') assert.ok(entry.target)
  }
  for (const n of first.notes) assert.ok(ids.has(n.folder))
  return first
}
const original = attachment => JSON.parse(Buffer.from(attachment.data.split(',')[1], 'base64').toString('utf8'))
const trail = (state, note) => model.ancestors(state,note.folder).map(f => f.name).join('/')

test('both platforms import a recurring task just once, keeping its reminder only in the audit', async () => {
  const { initial } = await fixture('golden/repeating-parent-subtasks')
  const clone = structuredClone(initial)
  const legacy = await convert({ 'todos.json': initial })
  const mobile = await convert({ 'data.json': JSON.stringify(initial) })
  assert.deepEqual(initial,clone)
  assert.deepEqual(legacy.todos,mobile.todos)
  assert.equal(legacy.todos.length,initial.todos.filter(t=>!t.deletedAt).length)
  assert.equal(legacy.todos.filter(r=>r.text==='Routine').length,1)
  assert.ok(legacy.todos.some(r => r.done && r.text === 'Already checked' && r.parentId==='parent' && r.doneAt===20))
  assert.ok(legacy.todos.every(r => r.local && !('reminder' in r)))
  assert.equal(legacy.reminders[0].repeat.kind,'daily')
  assert.equal(legacy.reminders[0].nextAt,1796551200000)
  assertIsolated(legacy)
})

test('planning projections, revisions, untrusted strings, hierarchy, and milestones', async () => {
  const source = {
    version:6, todos:[{ id:'T', text:'去散步', nextStep:'先换鞋', hideable:true }],
    plans:[
      { id:'P', title:'总纲', nowPlacement:{ sortOrder:1 },laterPlacement:{ sortOrder:2 } },
      { id:'C1',title:'同名',sortOrder:2,parentId:'P',note:'<img src=file:///bad onerror=go>',
        milestones:[{ id:'1',title:'准备',done:true }],readings:[
          { id:'orig',at:80,summary:'',restoreOf:'@original' },
          { id:'draft',at:60,summary:'可执行',detail:'<script>no</script>',next:'明天',links:['T'] }
        ] },
      { id:'C2',title:'同名',sortOrder:0,status:'archived' },
      { id:'gone',title:'删除',deletedAt:20 }
    ]
  }
  const result = await convert({ 'todos.json':source })
  const plans = result.notes.filter(n=>trail(result,n)==='规划')
  assert.deepEqual(plans.map(r=>r.title),['同名','总纲','同名'])
  assert.match(plans[2].html,/&lt;img.*总纲.*✓ 准备/)
  assert.equal(plans[2].updated,80)
  assert.equal(plans[2].history.length,3)
  assert.match(plans[2].history[1].html,/可执行.*明天.*去散步/)
  assert.doesNotMatch(JSON.stringify(result.notes),/<img|<script>/)
  assert.equal(result.todos[0].text,'去散步')
  assert.equal(result.manifest.find(e=>e.kind==='todos').targets.length,2)
  assert.ok(result.manifest.some(e=>e.id==='gone' && e.state==='deleted'))
  assertIsolated(result)
})

test('journal topics, day-only check-ins, zero/false and missing values survive separately', async () => {
  const { journals } = await fixture('golden/daily-reflection-checkins')
  const { thoughts } = await fixture('golden/thought-journal-merge')
  const result = await convert({ 'journals.json':journals.expected, 'thoughts.json':thoughts.expected })
  assert.equal(result.warnings.length,0)
  const diary = result.notes.find(n=>n.title.endsWith('复盘'))
  assert.equal(trail(result,diary),'回顾/2026/12 月')
  const table = result.notes.find(n=>n.title.includes('运动与观察'))
  assert.match(table.html,/2026-12-15<\/td><td>0<\/td><td>0.*否/)
  assert.match(table.html,/2026-12-17<\/td><td>—/)
  assert.doesNotMatch(table.html,/2026-12-10|2026-12-11/)
  const thought = result.notes.find(n=>n.title==='Zulu')
  assert.match(thought.html,/after.*left.*right/)
  assert.doesNotMatch(thought.html,/gone/)
  assert.ok(result.manifest.some(e => e.kind==='idea' && e.state==='deleted'))
  assertIsolated(result)
})

test('Drive samples, Android FocusBook wrapper, annual archives and diet manuals', async () => {
  const [todo, habits, focus, diet] = await Promise.all(['todo','habits','focus','diet'].map(n=>fixture('drive/'+n)))
  const result = await convert({ todo, habits, 'focus.json':{data:focus.data,prefs:{blocked:['private-secret']}},
    'diet/diet-guide.json':diet, 'focus-ai.json':[{id:'task1',instruction:'never-run'}] })
  assert.equal(result.warnings.length,0)
  assert.equal(result.todos[0].text,'写读书笔记')
  assert.ok(result.notes.some(n=>n.title==='虚构手册'))
  assert.ok(result.notes.some(n=>n.html.includes('星豆 15 克')))
  assert.equal(result.notes.filter(n=>n.title==='示例提醒').length,1)
  assert.doesNotMatch(JSON.stringify(result),/private-secret|never-run/)
  const archive = result.notes.flatMap(n=>n.attachments.map(original)).flat()
  assert.ok(archive.some(r=>r.name==='早读' && r.completedDates[0]==='2026-02-02'))
  assert.ok(archive.some(r=>r.id==='desk-1' && !('restrict' in r)))
  assert.equal(result.reminders.find(r=>r.kind==='reflection').time,'20:15')
  assertIsolated(result)
})

test('verified offline images, translation, progress, meal analysis and isolated commands', async () => {
  const pic = '/9j/4AAQSkZJRgABAQEASABIAAD/2Q=='
  const digest = createHash('sha256').update(Buffer.from(pic,'base64')).digest('hex')
  const file = digest + '.jpg'
  const article = { id:'abc', title:'Article', titleZh:'译文', assets:[file], sourceUrl:'https://example.org',
    contentMarkdown:'Original ![figure](article-asset://' + file + ')', contentMarkdownZh:'中文内容' }
  const meal = { id:'M',mealType:'lunch',dateKey:'2026-12-16',note:'饭',hash:digest,analysis:{summary:'记录', foods:['菜']} }
  const paths = []
  const result = await convert({
    'articles/articles.json':{ articles:[article], progresses:[{ articleId:'abc',progress:0.25,anchor:'位置' }],
      links:[{id:'l',fromKind:'article',fromId:'abc',note:'批注1'}],commands:[{id:'c',instruction:'never-run'}] },
    'meals/meals.json':{ records:[meal,{ ...meal,id:'m2',hash:null,localImageName:'attached-abc.jpg' }] },
    'symptoms/symptoms.json':{ records:[{id:'x',occurredAt:'2026-12-16T18:10',labels:['胃痛'],note:'备注'}] }
  }, async path => { paths.push(path); return 'data:image/jpeg;base64,' + pic })
  assert.deepEqual(paths.sort(),['articles/'+file,'meals/'+file,'meals/images/attached-abc.jpg'].sort())
  assert.equal(result.warnings.length,0)
  const n = result.notes.find(r=>r.title==='译文')
  assert.equal(trail(result,n),'文章')
  assert.match(n.html,/25%.*位置.*中文内容.*Original.*批注1/)
  assert.match(n.history[0].html,/article-asset/)
  assert.doesNotMatch(JSON.stringify(result),/never-run/)
  assert.equal(result.notes.filter(r=>r.html.includes('<img src="data:image/jpeg;base64,')).length,3)
  assert.ok(result.notes.some(n=>n.html.includes('胃痛')))
  assertIsolated(result)
})

test('failures are isolated per source, blocked paths and tombstones never reach the reader', async () => {
  const calls = []
  const name = '0'.repeat(64) + '.jpg'
  const source = await convert({
    'thoughts.json':null,'data.json':'{', 'journals.json':{version:40},
    'articles/articles.json':{ articles:[{ id:'bad',title:'保留正文',contentMarkdown:'保留内容',assets:[name,'../../secrets.jpg'] },
      { id:'deleted',deletedAt:1000,assets:['1'.repeat(64)+'.png'] }] },
    'meals/meals.json':{ records:[{id:'m',localImageName:'../bad.jpg'}] },
    'todos.json':{memos:[{ id:'x',content:'正常' },{ content:'缺少 ID' }],todos:'not array'}
  },async path => { calls.push(path); return 'data:image/jpeg;base64,AAAA' })
  assert.deepEqual(calls,['articles/'+name])
  assert.ok(source.warnings.length>=8)
  assert.ok(source.notes.some(n=>n.html.includes('保留内容') && !n.html.includes('<img')))
  assert.ok(source.notes.some(n=>n.title==='正常'))
  assert.ok(source.manifest.some(e=>e.kind==='image' && e.state==='error'))
  assertIsolated(source)
})

test('duplicate snapshots do not revive deleted records or overwrite divergent texts', async () => {
  const a = { id:'a',text:'同名',updatedAt:10 }
  const b = { id:'b',text:'同名',updatedAt:10 }
  const c = { id:'c',text:'删除过',updatedAt:10 }
  const source = await convert({'todos.json':{todos:[a,b,c]},'data.json':{todos:[a,{...b,text:'另一版'},{...c,deletedAt:11}]}})
  assert.equal(source.todos.length,2)
  assert.deepEqual(source.todos.map(r=>r.id).sort(),['a','b'])
  const versions=source.manifest.filter(e=>e.kind==='todos' && e.id==='b')
  assert.ok(versions.every(e=>e.target==='b'))
  assert.deepEqual(versions.map(e=>e.original.text).sort(),['同名','另一版'].sort())
  assert.equal(versions.filter(e=>e.previous).length,1)
  assert.ok(!source.todos.some(t=>t.text.includes('删除过')))
  assert.ok(source.warnings.length>=1)
  assertIsolated(source)
})

test('same timestamp retries repair missing photos without duplicates or changing an edited draft', async () => {
  const files = { 'meals/meals.json':{records:[
    {id:'p',dateKey:'2026-12-21',mealType:'lunch',localImageName:'lunch.jpg',note:'午餐',updatedAt:20}
  ]} }
  const broken = await convert(files,async()=>{ throw Error('missing') })
  const recovered = await convert(files,async()=>'data:image/jpeg;base64,/9j/2Q==')
  const first = model.migrate(model.blank(),broken).state
  assert.ok(first.migration.warnings.length)
  const restored = model.migrate(first,recovered).state
  assert.equal(restored.notes.length,1)
  assert.equal(restored.migration.warnings.length,0)
  assert.match(restored.notes[0].html,/<img/)
  assert.doesNotMatch(first.notes[0].html,/<img/)
  assert.equal(model.migrate(restored,recovered).summary.notes,0)
  first.notes[0].html='<p>本地修改</p>'
  model.touch(first.notes[0],'1'.repeat(32),100)
  const edited = model.migrate(first,recovered).state.notes[0]
  assert.equal(edited.html,'<p>本地修改</p>')
  assert.ok(edited.history.some(h=>h.html.includes('<img')))
})

test('divergent todo, private archive and shared article retain all local sources and audit mappings', async () => {
  const versions = (task,data) => convert({
    'todos.json':{todos:[{id:'t',text:task,updatedAt:1}]},
    'articles/articles.json':{articles:[{id:'a',title:'A',contentMarkdown:'Version',updatedAt:1}]},
    'rewards.json':{ledger:[{id:'r',createdAt:1000,pointsDelta:data}]}
  })
  const first = await versions('旧稿',1)
  const old = model.migrate(model.blank(),first).state
  old.todos[0].text='用户修改'
  const article = old.notes.find(n=>n.title==='A')
  article.local=false
  const second = await versions('另一端的稿件',2)
  const draft = second.notes.find(n=>n.title==='A')
  draft.history.push({title:'A',updated:1,html:'尚未公开的原文'})
  const next = model.migrate(old,second).state
  assert.equal(next.todos.length,1)
  assert.equal(next.todos[0].text,'用户修改')
  assert.equal(next.migration.manifest.filter(e=>e.kind==='todos').at(-1).original.text,'另一端的稿件')
  const copies = next.notes.filter(n=>n.title.startsWith('A'))
  assert.equal(copies.length,2)
  assert.equal(copies[1].local,true)
  assert.equal(next.migration.manifest.filter(e=>e.kind==='articles').at(-1).target,copies[1].id)
  assert.equal(next.migration.manifest.filter(e=>e.kind==='todos').at(-1).target,next.todos[0].id)
  assert.doesNotMatch(JSON.stringify(model.project(next,'notes')),/尚未公开的原文/)
  const archive = next.notes.find(n=>n.title.includes('积分流水'))
  assert.deepEqual(archive.attachments.map(a=>original(a)[0].pointsDelta),[1,2])
  assert.deepEqual(model.migrate(model.open(next),second).state,model.open(next))
  assert.equal(article.history.length,1)
  assert.equal(old.notes.find(n=>n.title.includes('积分流水')).attachments.length,1)
})

test('a newer import never resurrects locally deleted documents or tasks', async () => {
  const version = now => convert({'data.json':{
    todos:[{id:'t',text:'任务'+now,updatedAt:now}],memos:[{id:'m',content:'随记'+now,updatedAt:now}]
  }})
  const old = model.migrate(model.blank(),await version(2)).state
  old.todos[0].deleted=old.notes[0].deleted=true
  const result = model.migrate(old,await version(3))
  assert.deepEqual(result.summary,{folders:0,todos:0,notes:0})
  assert.equal(result.state.todos.filter(t=>!t.deleted).length,0)
  assert.equal(result.state.notes.filter(t=>!t.deleted).length,0)
})

test('preserves exact task fields, manual order, grouping, category and inactive settings', async () => {
  const rows = [
    {id:'tail',text:'  同名\n条目  ',createdAt:500,updatedAt:501,sortOrder:90},
    {id:'dot:cloud-task%3Aone',text:'  同名\n条目  ',parentId:'root',createdAt:100,updatedAt:201,sortOrder:5,categoryId:'A'},
    {id:'root',text:'原始标题',createdAt:80,updatedAt:100,sortOrder:1,pinned:true,hideable:true,planId:'plan',
     reminder:{date:'2026-12-20',time:'12:03',timeZone:'Asia/Shanghai',nextAt:200,repeat:{kind:'weekly',interval:1}},strongAlert:true},
    {id:'finished',text:'已完成',done:true,doneAt:500,updatedAt:499,createdAt:9,sortOrder:100},
    {id:'blank',text:'',createdAt:1000,sortOrder:120},
    {id:'removed',text:'已删除',deletedAt:1800}
  ]
  const categories=[{id:'A',name:'原分类',collapsed:true}]
  const docs={'todos.json':{todos:rows,categories}, 'data.json':{todos:[...rows].reverse()}}
  const result=await convert(docs)
  const first=assertIsolated(result)
  assert.deepEqual(first.todos.map(r=>r.id),['root','dot:cloud-task%3Aone','tail','finished','blank'])
  assert.equal(first.todos[1].categoryName,'原分类')
  for(const task of first.todos){
    const row=rows.find(r=>r.id===task.id)
    assert.equal(task.text,row.text)
    assert.equal(task.parentId,row.parentId??null)
    assert.equal(task.created,row.createdAt)
    assert.equal(task.updated,row.updatedAt??row.createdAt)
    assert.equal(task.doneAt,row.doneAt??null)
    assert.equal(task.done,row.done===true)
    assert.equal(task.categoryId,row.categoryId??null)
    task.local=false
  }
  const audit=model.open(first).migration.manifest.filter(e=>e.file==='todos.json' && e.kind==='todos')
  assert.deepEqual(audit.map(e=>e.original),rows)
  const payload=model.project(first,'todos')
  assert.equal(payload.todos.find(t=>t.id==='root').strongAlert,true)
  assert.doesNotMatch(JSON.stringify(payload),/reminder|repeat|强提醒|planId|hideable|pinned|migration|original/)
  assert.equal(model.merge(model.blank(),'todos',[payload]).todos.find(r=>r.id==='dot:cloud-task%3Aone').parentId,'root')
})

test('only untouched private alarms recover their legacy strong setting, never an explicit downgrade',async()=>{
  const alarm={id:'alarm',text:'a',createdAt:1,strongAlert:true,reminder:{date:'2027-01-01',time:'08:00'}}
  const data=assertIsolated(await convert({'data.json':{todos:[alarm]}}))
  const row=data.todos[0]
  assert.equal(row.strongAlert,true)
  delete row.strongAlert
  assert.equal(model.open(data).todos[0].strongAlert,true)
  for(const override of [{local:false},{time:null},{done:true},{deleted:true},{clock:{['a'.repeat(32)]:1}},{strongAlert:false}]) {
    const copy=structuredClone(data)
    Object.assign(copy.todos[0],override)
    assert.notEqual(model.open(copy).todos[0].strongAlert,true)
  }
})

test('mixes manual and unranked rows by legacy schedule and handles orphan and cyclic references',async()=>{
  const data={todos:[
    {id:'later',text:'后',sortOrder:1,planScope:'day',planTarget:'2026-12-23'},
    {id:'first',text:'前',planScope:'day',planTarget:'2026-12-22'},
    {id:'last',text:'尾',sortOrder:2,planScope:'day',planTarget:'2026-12-21'}
  ]}
  const migrated=await convert({'data.json':data})
  assert.deepEqual(migrated.todos.map(r=>r.id),['first','later','last'])
  const rows=[{id:'a',parentId:'b'},{id:'b',parentId:'a'},{id:'c',parentId:'ghost'},{id:'d',parentId:'d'}]
  assert.deepEqual(model.orderedTodos(rows).map(r=>r.id).sort(),['a','b','c','d'])
})

test('older cloud and newer local copies do not fork a task or lose a source; edited copy survives retries',async()=>{
  const make=(text,updatedAt)=>({id:'a',text,updatedAt,createdAt:1})
  const source=async n=>convert({'todos.json':{todos:[make('最新'+n,n)]},
    cloud:{v:1,scope:'todo',data:{todos:{todos:[make('旧版',1)]}}}})
  const first=model.migrate(model.blank(),await source(2)).state
  const second=model.migrate(first,await source(3)).state
  assert.equal(second.todos.length,1)
  assert.equal(second.todos[0].text,'最新3')
  assert.equal(second.todos[0].updated,3)
  assert.equal(second.migration.manifest.filter(e=>e.kind==='todos').length,3)
  second.todos[0].text='编辑后'
  model.touch(second.todos[0],'1'.repeat(32),4)
  assert.equal(model.migrate(second,await source(5)).state.todos[0].text,'编辑后')
})

test('unsafe IDs are deterministically mapped including parent references, the raw ID survives backup',async()=>{
  const task={id:'含空格 " 与标记',text:'父'}
  const child={id:'child',text:'子',parentId:task.id}
  const a=await convert({'todos.json':{todos:[task,child]}})
  const b=await convert({'data.json':{todos:[child,task]}})
  assert.deepEqual(a.todos,b.todos)
  assert.equal(a.todos[1].parentId,a.todos[0].id)
  assert.notEqual(a.todos[0].id,task.id)
  assert.equal(a.manifest[0].id,task.id)
  assertIsolated(a)
})

// Run in the real isolated renderer after workspaceSmoke's two sibling notes.
export async function verifyNotebook(js) {
  await js('('+exercise.toString()+')()')
}
async function exercise() {
  const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s))
  const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  function check(condition,label){
    if(!condition) throw Error(label+': '+document.body.innerText.slice(0,320))
  }
  async function until(test,label) {
    for(let i=0;i<70;i++) {
      if(await test()) return
      await sleep(30)
    }
    check(false,'timeout '+label)
  }
  const load=()=>window.toolbox.invoke('load')
  const click=async s=>{
    const b=typeof s==='string'?$(s):s
    check(b,'missing '+s)
    b.click();await sleep(24)
  }
  function input(s,value){
    const el=$(s)
    check(el,'missing '+s)
    el.value=value
    el.dispatchEvent(new Event('input',{bubbles:true}))
  }
  function key(el,k,extra={}) {
    el.dispatchEvent(new KeyboardEvent('keydown',{key:k,cancelable:true,bubbles:true,...extra}))
  }
  const row=t=>all('[data-key]').find(el=>el.querySelector('b')?.textContent===t)
  const open=t=>row(t)?.querySelector('.doc,.nav')
  const menu=async t=>{
    const el=open(t)
    check(el,'missing row '+t)
    el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:145,clientY:180}))
    await sleep(15)
    check(!$('#shelf-menu').hidden && $('#shelf-menu .menu-label').textContent===t,'menu target '+t)
  }
  const pick=id=>click('#shelf-menu [data-lib="'+id+'"]')
  const title=()=>$('#title')?.value
  const text=$('.te-body')
  text.innerHTML='<h2>行程</h2><p>门票和天气 <a href="https://example.org/">参考</a></p>'+'<p>周末的街景</p>'.repeat(90)
  text.dispatchEvent(new Event('input',{bubbles:true}))
  await click('[data-act=read]')
  await click('.te-body a')
  check($('#link-address')?.readOnly && !$('.te-dialog[open]'),'reader does not edit links')
  await click('#dialog [data-act=cancel]')
  $('#paper').scrollTop=465
  await click(open('随笔二'))
  check($('#paper').scrollTop===465&&$('#desk').classList.contains('reading'),'reopen retained reading position')
  await click(open('随笔一'));await click(open('随笔二'))
  check($('#paper').scrollTop===465&&$('#desk').classList.contains('reading'),'switch retained reading position')
  key($('.te-body'),'f',{ctrlKey:true})
  input('#find-text','周末的街景')
  check($('#find-count').textContent==='1 / 90','in-note find')
  key($('#find-text'),'Enter')
  check($('#find-count').textContent==='2 / 90','next match')
  input('#find-text','[')
  check($('#find-count').textContent==='无匹配','literal query')
  await click('[data-act=findClose]')
  check(!$('.te-body mark'),'no editor mutations')
  $('#paper').scrollTop=465
  await click('[data-act=outline]')
  check($('.chapter')?.textContent==='行程','outline')
  await click('#dialog [data-act=cancel]')
  const body=$('.te-body')
  await menu('随笔一');await pick('remove')
  await until(()=>!row('随笔一'),'non-active deletion')
  check(title()==='随笔二'&&body===$('.te-body')&&$('#paper').scrollTop===465,'non-active deletion does not remount')
  await click('#toast [data-act=undo]')
  await until(()=>row('随笔一'),'undo')
  check(body===$('.te-body'),'undo retained editor')
  key(open('随笔一'),'F2')
  input('.inline-name','新名字');key($('.inline-name'),'Enter')
  check(row('新名字')&&title()==='随笔二','rename in place')
  await menu('新名字');await pick('pin')
  check($('.pins')?.textContent.includes('新名字'),'favorite')
  input('#query','门票')
  check($('mark')?.textContent==='门票','search text excerpt')
  key($('#query'),'Delete')
  check(row('随笔二'),'delete in search box is text editing')
  input('#query','')
  await click('[data-act=folder]')
  input('#name','旅行');await click('[data-act=saveFolder]')
  await menu('旅行');await pick('child')
  check($('#parent').selectedOptions[0].textContent==='旅行','parent from menu')
  input('#name','旧路线');await click('[data-act=saveFolder]')
  await click(open('旅行'));await click(open('旅行'))
  await click('#rail [data-act=new]')
  check($('.crumb').textContent==='随笔','browsing must not retarget new note')
  await click('#trail [data-act=discardDraft]')
  check(title()==='随笔二'&&!row('无标题笔记'),'abandoned draft returns to prior note')
  await menu('旧路线');await pick('write')
  input('#title','旧稿')
  await until(()=>row('旧稿'),'new child')
  await click(open('随笔二'))
  input('#query','新名字')
  await menu('新名字');await pick('move')
  input('#place-search','旧路线')
  await click('#places button')
  await until(()=>row('新名字')?.innerText.includes('旧路线'),'move from search')
  check($('#query').value==='新名字','keep query')
  input('#query','')
  await menu('旅行');await pick('move')
  check(!$('#places').innerText.includes('旧路线'),'prevent moving into descendants')
  await click('#dialog [data-act=cancel]')
  await menu('旅行');await pick('remove')
  check($('.recycle-info')?.textContent.includes('1 个子文件夹、2 篇笔记'),'subtree count')
  await click('[data-lib=confirm]')
  await until(()=>!row('旅行'),'recursive removal')
  check(title()==='随笔二','active outside subtree remains')
  const saved=await load()
  const batch=saved.folders.find(f=>f.name==='旅行').trashBatch
  check(batch && saved.notes.filter(n=>n.trashBatch===batch).length===2,'same persisted group')
  await click('#trash')
  check(all('.recycle').length===1,'one trash entry')
  await click('.recycle [data-lib=restore]')
  await until(()=>row('旧稿')&&row('新名字'),'restore branch')
  await click('#multiple')
  await click(open('旧稿'));await click(open('新名字'))
  check($('#batch-bar').textContent.includes('已选 2 项'),'selected')
  await click('#batch-bar [data-lib=move]')
  await click('#places [data-place=""]')
  await until(()=>$('#batch-bar').hidden,'batch move')
  await until(async()=>(await load()).notes.filter(n=>!n.folder).length===3,'batch persistence')
  const drag=(what,to)=>{
    const dataTransfer=new DataTransfer()
    const event=name=>new DragEvent(name,{dataTransfer,bubbles:true,cancelable:true})
    row(what).dispatchEvent(event('dragstart'))
    row(to).dispatchEvent(event('dragover'))
    row(to).dispatchEvent(event('drop'))
  }
  drag('新名字','旅行')
  await until(async()=>{
    const db=await load()
    return db.notes.find(n=>n.title==='新名字').folder===db.folders.find(f=>f.name==='旅行').id
  },'drag across folders')
  await click('#toast [data-act=undo]')
  await until(async()=>(await load()).notes.find(n=>n.title==='新名字').folder===null,'undo drop')
  await menu('新名字')
  key($('#shelf-menu button'),'Escape')
  check($('#shelf-menu').hidden,'escape closes menu')
  key(open('新名字'),'Delete',{isComposing:true})
  check(!!row('新名字'),'no deletion during composition')
  key(open('新名字'),'Delete')
  await until(()=>!row('新名字'),'delete hotkey')
  await click('#toast [data-act=undo]')
  await until(()=>row('新名字'),'undo hotkey removal')
  check(!$('#dialog').open,'no unexpected dialogs')
}

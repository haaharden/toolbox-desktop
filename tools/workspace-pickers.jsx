import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {DatePicker,TimePicker} from '../packages/ui/src/pickers'

// Keep the same controls, keyboard navigation and portal placement in both hosts.
const roots=new WeakMap()
function render(el,content) {
  if(!roots.has(el)) roots.set(el,createRoot(el))
  flushSync(()=>roots.get(el).render(content))
}
function dispose(el) {
  roots.get(el)?.unmount()
  roots.delete(el)
}
function controls(el,day,time,update,compact=false) {
  const change=(field,value)=>{
    if(field==='day') day=value
    else time=value
    update(day,time)
    paint()
  }
  function paint(){
    render(el,<>
      <DatePicker compact={compact} value={day||''} today={ToolboxModel.dayKey(new Date())}
        placeholder="未定日期" aria-label="安排日期" onChange={d=>change('day',d)}/>
      {day && <TimePicker compact={compact} value={time||''} clearable={!compact}
        aria-label="提醒时间" onChange={t=>change('time',t)}/>}
    </>)
  }
  paint()
}
// Mount just one row picker while editing. Commit on dismissal, not between hour/minute clicks.
function inline(button,time,save) {
  const anchor=document.createElement('div')
  anchor.className='inline-clock tb-controls'
  button.after(anchor)
  Object.assign(anchor.style,{position:'absolute',left:button.offsetLeft+'px',top:button.offsetTop+'px',
    height:button.offsetHeight+'px',width:button.offsetWidth+'px',opacity:'0',pointerEvents:'none'})
  let next=time
  render(anchor,<TimePicker compact defaultValue={time} aria-label="提醒时间"
    onChange={t=>next=t} onOpenChange={open=>{
      if(!open) queueMicrotask(()=>{
        dispose(anchor)
        anchor.remove()
        if(!button.isConnected) return
        if(next!==time) save(next)
      })
    }}/>)
  anchor.querySelector('button').click()
}
window.ToolboxPickers={controls,inline,dispose}

import {execution,compose,lookupBook,readCase,priority,run,loadGraph,router,postHandoff,describeWrite,writeHandoff,verifyHandoff,siteMode,staticSession,MARKER} from './runtime.mjs'
// Bundled synthetic artifacts load as static module assets. app.js itself makes no fetch calls.
import cases from './cases.json' with {type:'json'}
import manifest from './agent-manifest.json' with {type:'json'}
import links from './links.json' with {type:'json'}
import network from './relay.network.json' with {type:'json'}
const $=s=>document.querySelector(s),by=id=>$('#'+id)
// Mode is decided without any request: loopback only with the local marker AND an exact loopback page origin.
const tag=document.querySelector('meta[name="'+MARKER+'"]')
let site
try{site=siteMode(location.origin,tag&&{mode:tag.content,peer:tag.dataset.peer,fixture:tag.dataset.fixture})}
catch(e){by('network').textContent='Stopped · '+e.message;throw e}
const loopback=site.mode==='loopback'
const demo=loopback?null:staticSession({manifest,network,cases})
const board=loopback?site.fixture+'/board/entries':demo.board
const transport=demo?.transport
const origins=loopback?{peer:site.peer,fixture:site.fixture}:null
let current=cases[0],graph,config=null,busy=false
const states=new Map(cases.map(c=>[c,{draft:'',reviewed:false,answer:'',trace:'',question:'',history:[],write:null}]))
function consent(message){
 const allowed=confirm(message)
 const line=document.createElement('li')
 line.textContent=(allowed?'Approved · ':'Declined · ')+message.split('\n').slice(0,2).join(' ').split(' · {')[0].split(' for inference')[0].slice(0,200)
 const list=by('events')
 list.prepend(line)
 if(list.children.length>24)list.lastChild.remove()
 return allowed
}
const newKey=c=>c.id+'-'+crypto.randomUUID().slice(0,8)
const unresolved=['unknown','acknowledged','not_found','mismatch','unchecked']
// Arguments the next post would send. An unresolved write keeps its exact key and arguments.
function pending(s){
 if(!s.reviewed||!s.draft.trim())return null
 const w=s.write
 if(w&&(unresolved.includes(w.state)||w.state==='verified'&&w.args.summary===s.draft.trim()))return w.args
 s.planKey||=newKey(current)
 return {key:s.planKey,incident:current.id,team:current.team,summary:s.draft.trim()}
}
function renderWrite(){
 const s=state(),w=s.write,args=pending(s)
 let invalid=false
 let preview=''
 try{preview=args?describeWrite(postHandoff.validate(args,cases),board):'Mark the draft reviewed to prepare a simulated post.'}catch(e){preview=e.message;invalid=true}
 by('preview').textContent=preview
 by('wstate').textContent=w?w.state.replace('_',' ')+' · '+w.reason:''
 const open=w&&unresolved.includes(w.state)&&(w.state!=='not_found'||w.args.summary!==s.draft.trim())
 if(w?.state==='not_found'&&w.args.summary!==s.draft.trim())by('wstate').textContent+=' · Restore the original reviewed text to retry with this key.'
 by('post').disabled=busy||invalid||!args||open||w?.state==='verified'&&w.args.summary===s.draft.trim()
 by('verify').disabled=busy||!w||!unresolved.includes(w.state)
}
const state=()=>states.get(current)
function queue(){
 const visible=cases.filter(c=>!by('filter').selectedIndex||states.get(c).reviewed===(by('filter').selectedIndex===2))
 by('count').textContent=visible.length
 $('nav').replaceChildren()
 for(const c of visible){
 const btn=document.createElement('button')
 btn.className=current===c?'active':''
 btn.disabled=busy
 btn.innerHTML='<div class="row"><b class="'+priority(c)+'">'+priority(c)+'</b><small>'+c.time+'</small></div>'+c.title+'<span>'+c.service+' · '+(states.get(c).reviewed?'Reviewed ✓':c.region)+'</span>'
 btn.onclick=()=>{current=c;render()}
 $('nav').append(btn)
 }
 if(!visible.length)$('nav').textContent='No matching alerts'
}
function render(){
 queue()
 const c=current,s=state(),y=v=>126-v/Math.max(...c.values)*110
 const points=c.values.map((v,i)=>i*30+','+y(v)).join(' ')
 by('detail').innerHTML=`<div class="row"><small><b class="${priority(c)}">${priority(c)}</b>　${c.id}</small><small>${s.reviewed?'Reviewed ✓':'Needs review'}</small></div>
 <h2>${c.title}</h2><small>${c.service}　/　${c.region}　/　${c.time} UTC</small>
 <div class="chart"><div class="row"><div>${c.metric}<strong>${c.values.at(-1)} ${c.unit}</strong></div><small>Limit ${c.limit} ${c.unit}</small></div>
 <svg viewBox="0 0 420 135" role="img" aria-label="Minute samples ${c.values}"><defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="#477cf9" stop-opacity=".27"/><stop offset="1" stop-color="#477cf9" stop-opacity="0"/></linearGradient></defs>
 <path d="M0 20H420M0 55H420M0 90H420M0 126H420" stroke="#e6eaf0"/>
 <polygon points="0,126 ${points} 420,126" fill="url(#fill)"/>
 <path d="M0 ${y(c.limit)}H420" stroke="#ec7946" stroke-width="2" stroke-dasharray="5 5"/>
 <polyline points="${points}" stroke="#3165db" stroke-width="3" fill="none" stroke-linejoin="round"/><circle cx="417" cy="${y(c.values.at(-1))}" r="4" fill="#2455ce"/></svg>
 <div class="row"><small>−14 min</small><small>−7 min</small><small>Alert time</small></div></div>
 <h4>Evidence</h4>${c.signal}<p>Latest reading is ${(c.values.at(-1)/c.limit).toFixed(2)}× the threshold.</p>
 <div class="warn"><strong style="font-size:14px">Uncertainty</strong>${c.unknown}</div>
 <h4>Suggested checks　/　${c.book}</h4><ol>${c.steps.map(t=>'<li>'+t+'</li>').join('')}</ol><small>Suggested owner · ${c.team}</small>`
 by('draft').value=s.draft
 by('ask').value=s.question
 by('trace').textContent=s.trace
 by('answer').textContent=s.answer
 by('review').textContent=s.reviewed?'Reopen':'Mark reviewed'
 by('note').textContent=''
 by('mode').textContent=config?'Model · '+config.model+' · '+new URL(config.base).origin:'Simulation · deterministic'
 by('run').disabled=busy||!graph
 // Static demo: local peer and MCP stay disabled so nothing contacts the visitor's localhost.
 if(!loopback){by('peer').disabled=by('mcp').disabled=true;by('peer').checked=by('mcp').checked=false}
 by('site').textContent=loopback?'Loopback mode · local fixture on '+site.fixture:'Static demo · in-browser synthetic board · local peer and MCP disabled'
 renderWrite()
}
function lock(value){
 busy=value
 document.querySelectorAll('main button,main input,main textarea,main select,#settings').forEach(el=>el.disabled=value)
 render()
}
async function connect(){
 graph=null
 if(!loopback){graph=demo.graph;by('network').textContent='Static · 3 agents ready';render();return}
 lock(true)
 try{graph=await loadGraph();by('network').textContent=by('peer').checked?'Local + review · approval on run':'Local · 3 agents ready'}
 catch(e){by('network').textContent=e.message}
 finally{lock(false)}
}
by('peer').onchange=connect
by('filter').onchange=queue
by('ask').oninput=e=>state().question=e.target.value
by('draft').oninput=e=>{state().draft=e.target.value;state().reviewed=false;by('review').textContent='Mark reviewed';queue();renderWrite();$('#detail .row small:last-child').textContent='Needs review'}
by('copy').onclick=async()=>{try{await navigator.clipboard.writeText(state().draft);by('note').textContent='Draft copied'}catch{by('note').textContent='Select draft and copy manually'}}
by('review').onclick=()=>{if(!state().draft.trim()){by('note').textContent='Prepare a draft first';return}state().reviewed=!state().reviewed;render()}
document.querySelectorAll('form .pills button').forEach(b=>b.onclick=()=>{state().question=by('ask').value=b.textContent;$('form').requestSubmit()})
$('form').onsubmit=async e=>{
 e.preventDefault()
 if(busy||!graph)return
 const s=state(),question=s.question.trim()||'Handoff'
 const draft=/handoff/i.test(question)
 if(draft&&s.draft&&!confirm('Replace the current draft?'))return
 s.answer='';lock(true)
 try{
 const budget=execution(),trace=[]
 let peer
 if(loopback&&by('peer').checked){
 const ref=links.networks.relay.review
 if(new URL(ref).origin!==origins.peer)throw Error('Peer binding mismatch')
 peer=await compose(ref,manifest,consent,budget,[location.origin+'/relay'])
 }
 const data=readCase.handler({id:current.id},cases)
 if(loopback&&by("mcp").checked)data.steps=await lookupBook(data.book,consent,origins.fixture,budget)
 const result=await run(graph,data,question,config,(name,text)=>{
 if(trace.at(-1)!==name)trace.push(name)
 by('trace').textContent='Running '+name+'…'
 by('answer').textContent=text
 },s.history,{budget,peer,approve:consent})
 s.history=[...s.history,{question,answer:result}].slice(-4)
 s.trace=(by("mcp").checked?"MCP · ":"")+(config?'Model':'Simulation')+' · '+(!loopback?'Static':by('peer').checked?'Peer':'Local')+' · '+trace.join(' → ')
 if(draft){s.draft=result;s.reviewed=false;s.trace+=' · Draft ready'}else s.answer=result
 }catch(err){s.trace='Stopped · '+err.message}
 finally{lock(false)}
}
// One POST per click. After unknown or acknowledged, posting stays disabled until a separate read runs.
// A not_found read lets the operator post again manually with the same idempotency key.
by('post').onclick=async()=>{
 const s=state(),args=pending(s)
 if(busy||!args)return
 lock(true)
 try{
 const result=await writeHandoff(args,cases,{simulate:by('simulate').value,base:board,transport,approve:consent})
 if(result.state==='not_sent'&&s.write?.state==='not_found'){s.write.reason=result.reason;return}
 s.write=result
 if(s.write.state!=='not_sent')s.planKey=''
 }catch(e){s.write={state:'not_sent',reason:e.message,args}}
 finally{lock(false)}
}
by('verify').onclick=async()=>{
 const s=state()
 if(busy||!s.write)return
 lock(true)
 try{
 const v=await verifyHandoff(s.write.args,{base:board,transport,approve:consent})
 s.write={...s.write,state:v.state,reason:v.reason}
 }finally{lock(false)}
}
const dialog=$('dialog')
by('settings').onclick=()=>{
 by('provider').selectedIndex=config?1:0
 by('base').value=config?.base||''
 by('model').value=config?.model||''
 by('key').value=config?.key||''
 by('error').textContent=''
 dialog.showModal()
}
dialog.onclose=()=>by('key').value=''
by('cancel').onclick=()=>dialog.close()
by('clear').onclick=()=>{config=null;dialog.close();render()}
by('prefs').onsubmit=e=>{
 e.preventDefault()
 try{
 const base=by('base').value.trim(),model=by('model').value.trim(),key=by('key').value.trim()
 if(by('provider').selectedIndex){
 router(base)
 if(!model||!key)throw Error('Enter model and key')
 config={base,model,key}
 }else config=null
 dialog.close();render()
 }catch(err){by('error').textContent=err.message}
}
await connect()

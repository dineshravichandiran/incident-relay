import test from 'node:test'
import assert from 'node:assert/strict'
import {validate,run,router,readCase,loadGraph,decode,priority} from './runtime.mjs'
import net from './relay.network.json' with {type:'json'}
import manifest from './agent-manifest.json' with {type:'json'}
import cases from './cases.json' with {type:'json'}
const entry=manifest.networks[0],graph=validate(net,entry)
test('all fixtures produce grounded handoffs',async()=>{
 for(const c of cases){
 const trace=[],output=await run(graph,c,'handoff',null,n=>trace.push(n))
 assert.deepEqual(trace,['analyst','guide','coordinator'])
 for(const v of [c.id,c.book,c.unknown,c.signal,...c.steps,priority(c)])assert.ok(output.includes(v))
 }
})
test('reject duplicate, missing, cycle, executable, schema and wrong front',()=>{
 for(const mutate of [a=>a[2].name='analyst',a=>a[0].tools.pop(),a=>a[1].tools.push('coordinator'),a=>a[0].code='unsupported',a=>delete a[0].function.parameters,a=>a[0].tools[0]='unknown']){
 const n=structuredClone(net);mutate(n.tools);assert.throws(()=>validate(n,entry))
 }
 assert.throws(()=>validate(net,{...entry,front_man:'guide'}))
})
test('invocation budget even after graph mutation',async()=>{
 const g=structuredClone(graph)
 g.get('coordinator').tools.push('guide')
 await assert.rejects(run(g,cases[0],''),/limit/)
})
test('read scope and router policy',()=>{
 for(const args of [{id:'no'},{id:cases[0].id,x:1}])assert.throws(()=>readCase.handler(args,cases))
 assert.throws(()=>router('http://invalid.test'))
 assert.throws(()=>router('https://invalid.test/?x=1'))
})
test('peer consent before each GET, exact lookup and omitted credentials',async t=>{
 let calls=0,data=manifest
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
 calls++;assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');assert.equal(opts.headers,undefined)
 return Response.json(url.pathname.includes('manifest')?data:net)
 })
 await assert.rejects(loadGraph(true,()=>false),/declined/);assert.equal(calls,0)
 await assert.rejects(loadGraph(true,()=>calls===0),/declined/);assert.equal(calls,1)
 assert.equal((await loadGraph(true,()=>true)).size,3)
 data={networks:[{...entry,name:'other'}]}
 await assert.rejects(loadGraph(true,()=>true),/exact/)
})
const stream=(items,end=true)=>new ReadableStream({start(c){
 const wire=items.map(delta=>'data: '+JSON.stringify({choices:[{delta}]})+'\n\n').join('')+(end?'data: [DONE]\n\n':'')
 for(const byte of new TextEncoder().encode(wire))c.enqueue(Uint8Array.of(byte))
 c.close()
}})
test('split SSE, truncated stream, streamed tool fragments and bad tools',async()=>{
 const seen=[]
 assert.equal(await decode(stream([{content:'A'},{content:'✓'}]),s=>seen.push(s)),'A✓')
 assert.deepEqual(seen,['A','A✓'])
 await assert.rejects(decode(stream([],false),()=>{}),/Incomplete/)
 const deltas=[{tool_calls:[{id:'one',index:0,function:{name:'read_case',arguments:'{"id":'}}]},{tool_calls:[{index:0,function:{arguments:'"IR-2048"}'}}]}]
 const result=await decode(stream(deltas),()=>{},true)
 assert.equal(readCase.handler(JSON.parse(result.args),cases).id,'IR-2048')
 await assert.rejects(decode(stream(deltas),()=>{}),/Unexpected/)
 deltas[0].tool_calls[0].function.name='other'
 await assert.rejects(decode(stream(deltas),()=>{},true),/Missing/)
})
import {lookupBook,boundHistory,HISTORY_TURNS,HISTORY_CHARS,postHandoff,boardUrl,describeWrite,writeHandoff,verifyHandoff} from './runtime.mjs'
import {start} from './fixture.mjs'

// Starts the synthetic fixture on an ephemeral loopback port. Browser fetch sends Origin
// automatically; Node fetch does not, so the wrapper adds it and counts requests.
async function fixture(t,opts={}){
 const server=await start({port:0,slowMs:300,...opts})
 const base='http://127.0.0.1:'+server.address().port
 const real=globalThis.fetch,seen=[]
 t.mock.method(globalThis,'fetch',(url,o={})=>{
 seen.push((o.method||'GET')+' '+new URL(url).pathname)
 return real(url,{...o,headers:{...o.headers,Origin:'http://127.0.0.1:8740'}})
 })
 t.after(()=>{server.closeAllConnections();server.close()})
 return {server,base,board:base+'/board/entries',seen,posts:()=>seen.filter(s=>s.startsWith('POST /board')).length}
}
const c0=cases[0],good={key:'IR-2048-test0001',incident:c0.id,team:c0.team,summary:'Synthetic handoff for review.'}

test('fixture binds only to loopback and rejects other origins',async t=>{
 const f=await fixture(t)
 assert.equal(f.server.address().address,'127.0.0.1')
 const {request}=await import('node:http')
 const status=origin=>new Promise((ok,err)=>request(f.base+'/board/entries/IR-2048-test0001',{headers:origin?{Origin:origin}:{}},res=>{res.resume();ok(res.statusCode)}).on('error',err).end())
 assert.equal(await status(''),403)
 assert.equal(await status('http://elsewhere.invalid'),403)
 assert.equal(await status('http://127.0.0.1:8740'),404)
})
const withConfirm=(t,fn)=>{const prev=globalThis.confirm;globalThis.confirm=fn;t.after(()=>globalThis.confirm=prev)}
test('write arguments are validated before any request',()=>{
 assert.deepEqual(postHandoff.validate({...good,summary:'  x  '},cases).summary,'x')
 for(const bad of [null,[],{...good,extra:'1'},{...good,team:'Other'},{...good,incident:'IR-0000'},{...good,key:'short'},{...good,key:'bad key with spaces'},{...good,summary:'   '},{...good,summary:'x'.repeat(1201)},{...good,summary:5}])
 assert.throws(()=>postHandoff.validate(bad,cases))
 for(const u of ['https://127.0.0.1:8742/board/entries','http://localhost:8742/board/entries','http://example.invalid/board/entries','http://127.0.0.1:8742/other','http://127.0.0.1:8742/board/entries?x=1','http://u:p@127.0.0.1:8742/board/entries'])
 assert.throws(()=>boardUrl(u))
})
test('approval shows destination and exact arguments; decline sends nothing',async t=>{
 const f=await fixture(t)
 let prompt=''
 const r=await writeHandoff(good,cases,{base:f.board,approve:m=>{prompt=m;return false}})
 assert.equal(r.state,'not_sent');assert.equal(f.seen.length,0)
 assert.ok(prompt.includes('POST '+f.board))
 for(const v of Object.values(good))assert.ok(prompt.includes(JSON.stringify(v)))
 assert.ok(describeWrite(good,f.board).startsWith('POST '+f.board+'\n'))
})
test('HTTP acknowledgement is not verification; separate read verifies',async t=>{
 const f=await fixture(t)
 const w=await writeHandoff(good,cases,{base:f.board,approve:()=>true})
 assert.equal(w.state,'acknowledged');assert.match(w.reason,/Not verified/)
 assert.deepEqual(f.seen,['POST /board/entries'])
 const v=await verifyHandoff(w.args,{base:f.board,approve:()=>true})
 assert.equal(v.state,'verified');assert.equal(f.seen[1],'GET /board/entries/'+good.key)
 assert.equal((await verifyHandoff({...good,summary:'different'},{base:f.board,approve:()=>true})).state,'mismatch')
 assert.equal((await writeHandoff({...good,summary:'different'},cases,{base:f.board,approve:()=>true})).state,'rejected')
})
test('post-write timeout after commit is unknown, sent once, then verified by read',async t=>{
 const f=await fixture(t)
 const w=await writeHandoff(good,cases,{base:f.board,approve:()=>true,timeout:60,simulate:'slow-ack'})
 assert.equal(w.state,'unknown');assert.match(w.reason,/Timed out/)
 await new Promise(r=>setTimeout(r,400))
 assert.equal(f.posts(),1)
 assert.equal((await verifyHandoff(w.args,{base:f.board,approve:()=>true})).state,'verified')
 assert.equal(f.posts(),1)
})
test('lost write is unknown, never retried, and read reports not found',async t=>{
 const f=await fixture(t)
 const w=await writeHandoff(good,cases,{base:f.board,approve:()=>true,timeout:60,simulate:'drop'})
 assert.equal(w.state,'unknown')
 await new Promise(r=>setTimeout(r,400))
 assert.equal(f.posts(),1)
 assert.equal((await verifyHandoff(w.args,{base:f.board,approve:()=>true})).state,'not_found')
 assert.equal((await verifyHandoff(w.args,{base:f.board,approve:()=>false})).state,'unchecked')
 assert.equal(f.posts(),1)
})
test('history is bounded in turns and characters',()=>{
 const h=boundHistory(Array.from({length:10},(_,i)=>({question:'q'+i,answer:'a'.repeat(5000)})))
 assert.equal(h.length,HISTORY_TURNS);assert.equal(h[0].question,'q6')
 assert.ok(h.every(t=>t.answer.length===HISTORY_CHARS))
})
test('model run: streamed tool call delegation, bounded history, four consented requests',async t=>{
 const bodies=[],sse=items=>new Response(items.map(d=>'data: '+JSON.stringify({choices:[{delta:d}]})+'\n\n').join('')+'data: [DONE]\n\n')
 withConfirm(t,()=>true)
 t.mock.method(globalThis,'fetch',async(url,o)=>{
 assert.equal(String(url),'https://router.invalid/v1/chat/completions');assert.equal(o.credentials,'omit')
 const b=JSON.parse(o.body);bodies.push(b)
 if(b.tool_choice)return sse([{tool_calls:[{index:0,id:'c1',function:{name:'read_case',arguments:'{"id":"'+c0.id+'"}'}}]}])
 return sse([{content:'ok '+bodies.length}])
 })
 const history=Array.from({length:9},(_,i)=>({question:'q'+i,answer:'x'.repeat(2000)}))
 const out=await run(graph,c0,'handoff',{base:'https://router.invalid/v1',model:'m',key:'synthetic'},()=>{},history)
 assert.equal(out,'ok 4');assert.equal(bodies.length,4)
 assert.ok(bodies.every(b=>b.stream===true))
 const tool=bodies[1].messages.find(m=>m.role==='tool')
 assert.equal(JSON.parse(tool.content).id,c0.id)
 const coord=JSON.parse(JSON.parse(bodies[3].messages[1].content).input)
 assert.equal(coord.history.length,HISTORY_TURNS);assert.ok(coord.history.every(h=>h.answer.length===HISTORY_CHARS))
 assert.equal(coord.results.analyst,'ok 2');assert.equal(coord.results.guide,'ok 3')
})
test('model run stops when inference consent is declined',async t=>{
 let calls=0
 withConfirm(t,()=>false)
 t.mock.method(globalThis,'fetch',async()=>{calls++})
 await assert.rejects(run(graph,c0,'handoff',{base:'https://router.invalid/v1',model:'m',key:'synthetic'}),/declined/)
 assert.equal(calls,0)
})
test('MCP handshake, discovery and approved call against the loopback fixture',async t=>{
 const f=await fixture(t),asked=[]
 const steps=await lookupBook('RB-17',m=>{asked.push(m);return true},f.base)
 assert.deepEqual(steps,c0.steps)
 assert.equal(asked.length,4);assert.ok(asked[3].includes('tools/call')&&asked[3].includes('RB-17'))
 await assert.rejects(lookupBook('RB-404',()=>true,f.base),/unavailable/)
 await assert.rejects(lookupBook('RB-17',()=>true,'http://example.invalid'),/loopback/)
})
import {parsePorts,startAll,DEFAULT_PORTS} from './server.mjs'
import {loopbackOrigin,PEER,FIXTURE} from './runtime.mjs'
import {createServer} from 'node:http'
test('port configuration: defaults, overrides and invalid values',()=>{
 assert.deepEqual(parsePorts({}),{app:8740,peer:8741,fixture:8742})
 assert.deepEqual(parsePorts({RELAY_APP_PORT:'',RELAY_PEER_PORT:undefined}),DEFAULT_PORTS)
 assert.equal(PEER,'http://127.0.0.1:8741');assert.equal(FIXTURE,'http://127.0.0.1:8742')
 assert.deepEqual(parsePorts({RELAY_APP_PORT:'18740',RELAY_PEER_PORT:'18741',RELAY_FIXTURE_PORT:'18742'}),{app:18740,peer:18741,fixture:18742})
 for(const bad of ['80','0','65536','abc','18740.0','-1',' 18740','1e4','0x2000'])
 assert.throws(()=>parsePorts({RELAY_APP_PORT:bad}),/RELAY_APP_PORT/)
 assert.throws(()=>parsePorts({RELAY_APP_PORT:'18740',RELAY_PEER_PORT:'18740'}),/differ/)
 assert.throws(()=>parsePorts({RELAY_FIXTURE_PORT:'8740'}),/differ/)
})
test('loopback origin checks are exact',()=>{
 assert.equal(loopbackOrigin('http://127.0.0.1:18741'),'http://127.0.0.1:18741')
 assert.equal(loopbackOrigin('http://127.0.0.1:18741/'),'http://127.0.0.1:18741')
 for(const bad of ['http://localhost:18741','https://127.0.0.1:18741','http://127.0.0.1','http://127.0.0.1:18741/x','http://127.0.0.1:18741?a=1','http://127.0.0.1:18741#a','http://u:p@127.0.0.1:18741','http://[::1]:18741','http://127.0.0.2:18741','http://example.invalid:18741'])
 assert.throws(()=>loopbackOrigin(bad),undefined,bad)
})
test('alternative ports: config, exact fixture origin, peer and write paths',async t=>{
 const run=await startAll({app:0,peer:0,fixture:0},{slowMs:200})
 t.after(run.close)
 const {app,peer,fixture}=run.ports,o=p=>'http://127.0.0.1:'+p
 assert.equal(new Set([app,peer,fixture]).size,3)
 assert.deepEqual(await (await fetch(o(app)+'/config.json')).json(),{peer:o(peer),fixture:o(fixture)})
 assert.equal((await fetch(o(peer)+'/cases.json')).status,404)
 assert.equal((await fetch(o(peer)+'/config.json')).status,404)
 assert.equal((await loadGraph(true,()=>true,o(peer))).size,3)
 const {request}=await import('node:http')
 const status=origin=>new Promise((ok,err)=>request(o(fixture)+'/board/entries/IR-2048-test0001',{headers:{Origin:origin}},res=>{res.resume();ok(res.statusCode)}).on('error',err).end())
 assert.equal(await status(o(app)),404)
 assert.equal(await status('http://127.0.0.1:8740'),403)
 assert.equal(await status(o(peer)),403)
 const real=globalThis.fetch
 t.mock.method(globalThis,'fetch',(url,opt={})=>real(url,{...opt,headers:{...opt.headers,Origin:o(app)}}))
 assert.deepEqual(await lookupBook('RB-17',()=>true,o(fixture)),c0.steps)
 const board=o(fixture)+'/board/entries',w=await writeHandoff(good,cases,{base:board,approve:()=>true})
 assert.equal(w.state,'acknowledged')
 assert.equal((await verifyHandoff(w.args,{base:board,approve:()=>true})).state,'verified')
})
// Reserve ports by binding our own placeholder servers. Nothing outside this test is touched.
const hold=port=>new Promise((ok,err)=>{const s=createServer();s.once('error',err);s.listen(port,'127.0.0.1',()=>ok(s))})
const release=s=>new Promise(r=>s.close(()=>r()))
for(const role of ['app','peer','fixture'])test('port collision on '+role+' fails closed and releases other ports',async t=>{
 const blocker=await hold(0),taken=blocker.address().port
 let contacted=0;blocker.on('connection',s=>{contacted++;s.destroy()})
 t.after(()=>release(blocker))
 const free=[];for(let i=0;i<2;i++){const s=await hold(0);free.push(s.address().port);await release(s)}
 const others=['app','peer','fixture'].filter(r=>r!==role),ports={[role]:taken,[others[0]]:free[0],[others[1]]:free[1]}
 await assert.rejects(startAll(ports),/EADDRINUSE.*Nothing was started/)
 assert.equal(contacted,0)
 for(const p of free)await release(await hold(p))
})
test('server command exits non-zero on invalid config or collision',async t=>{
 const {execFile}=await import('node:child_process')
 const cli=env=>new Promise(ok=>execFile(process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{PATH:process.env.PATH,...env},timeout:5000},(err,stdout,stderr)=>ok({code:err?.code,stdout,stderr})))
 const bad=await cli({RELAY_APP_PORT:'80',RELAY_PEER_PORT:'18741',RELAY_FIXTURE_PORT:'18742'})
 assert.equal(bad.code,1);assert.match(bad.stderr,/RELAY_APP_PORT/);assert.equal(bad.stdout,'')
 const blocker=await hold(0),taken=blocker.address().port
 let contacted=0;blocker.on('connection',s=>{contacted++;s.destroy()})
 t.after(()=>release(blocker))
 const free=[];for(let i=0;i<2;i++){const s=await hold(0);free.push(s.address().port);await release(s)}
 const r=await cli({RELAY_APP_PORT:String(free[0]),RELAY_PEER_PORT:String(free[1]),RELAY_FIXTURE_PORT:String(taken)})
 assert.equal(r.code,1);assert.match(r.stderr,/EADDRINUSE/);assert.equal(r.stdout,'');assert.equal(contacted,0)
})
import {siteMode,staticSession,memoryBoard,MEMORY_BOARD,MEMORY_LABEL,BOARD} from './runtime.mjs'
import {marker} from './server.mjs'
import {readFile} from 'node:fs/promises'
const localMarker={mode:'loopback',peer:'http://127.0.0.1:18741',fixture:'http://127.0.0.1:18742'}
test('site mode: loopback needs the marker and an exact loopback page origin',()=>{
 assert.deepEqual(siteMode('http://127.0.0.1:18740',localMarker),{mode:'loopback',page:'http://127.0.0.1:18740',peer:localMarker.peer,fixture:localMarker.fixture})
 assert.deepEqual(siteMode('http://127.0.0.1:18740',null),{mode:'static'})
 assert.deepEqual(siteMode('http://127.0.0.1:18740',{...localMarker,mode:'other'}),{mode:'static'})
})
test('remote origin with the local marker stays static',()=>{
 for(const page of ['https://demo.example','https://127.0.0.1.example','http://localhost:18740','https://127.0.0.1:18740','http://127.0.0.2:18740','http://[::1]:18740','null','file://',''])
 assert.deepEqual(siteMode(page,localMarker),{mode:'static'},page)
})
test('local marker with invalid or overlapping origins fails closed',()=>{
 for(const bad of [{...localMarker,peer:'http://localhost:18741'},{...localMarker,fixture:'https://demo.example'},{...localMarker,fixture:undefined},{...localMarker,peer:'http://127.0.0.1:18740'},{...localMarker,fixture:localMarker.peer}])
 assert.throws(()=>siteMode('http://127.0.0.1:18740',bad))
})
test('marker only in served loopback page; checker markers in static HTML',async t=>{
 const html=await readFile(new URL('./index.html',import.meta.url),'utf8')
 assert.ok(!html.includes('name="relay-mode"'))
 assert.match(html,/<input id="ask" data-agent-check="input"/)
 assert.match(html,/<button class="primary" id="run" data-agent-check="send"/)
 const run=await startAll({app:0,peer:0,fixture:0});t.after(run.close)
 const o=p=>'http://127.0.0.1:'+p,served=await (await fetch(o(run.ports.app)+'/')).text()
 assert.ok(served.includes(marker(run.ports)))
 assert.ok(served.includes('data-peer="'+o(run.ports.peer)+'" data-fixture="'+o(run.ports.fixture)+'"'))
 assert.ok(!(await (await fetch(o(run.ports.peer)+'/agent-manifest.json')).text()).includes('relay-mode'))
 assert.equal((await fetch(o(run.ports.peer)+'/')).status,404)
})
test('app.js makes no fetch calls of its own; network calls sit behind the loopback gate',async()=>{
 const src=await readFile(new URL('./app.js',import.meta.url),'utf8')
 assert.ok(!/\bfetch\s*\(/.test(src))
 assert.ok(!src.includes('config.json'))
 assert.match(src,/if\(!loopback\)\{graph=demo\.graph;[^}]*return\}/)
 assert.match(src,/loopback&&by\("mcp"\)\.checked/)
})
test('static session: handoff, write, late-ack, lost request and verify make no requests',async t=>{
 let requests=0
 t.mock.method(globalThis,'fetch',async()=>{requests++;throw Error('network used')})
 const s=staticSession({manifest,network:net,cases,slowMs:200})
 assert.equal(s.board,MEMORY_BOARD);assert.equal(s.graph.size,3)
 const out=await run(s.graph,c0,'handoff',null)
 assert.ok(out.includes(c0.id))
 let posts=0
 const transport=Object.assign((u,o)=>{if(o?.method==='POST')posts++;return s.transport(u,o)},{memory:true})
 const opts={base:s.board,transport,approve:()=>true}
 let prompt=''
 const w=await writeHandoff(good,cases,{...opts,approve:m=>{prompt=m;return true}})
 assert.ok(prompt.includes('POST '+MEMORY_BOARD)&&prompt.includes(MEMORY_LABEL)&&prompt.includes(JSON.stringify(good.key)))
 assert.equal(w.state,'acknowledged')
 assert.equal((await verifyHandoff(w.args,opts)).state,'verified')
 assert.equal((await writeHandoff(good,cases,opts)).state,'acknowledged') // identical repeat with the same key
 assert.equal((await writeHandoff({...good,summary:'changed'},cases,opts)).state,'rejected')
 const late={...good,key:'IR-2048-late0001'},lw=await writeHandoff(late,cases,{...opts,timeout:50,simulate:'slow-ack'})
 assert.equal(lw.state,'unknown')
 assert.equal((await verifyHandoff(late,opts)).state,'verified')
 const lost={...good,key:'IR-2048-lost0001'},dw=await writeHandoff(lost,cases,{...opts,timeout:50,simulate:'drop'})
 assert.equal(dw.state,'unknown')
 await new Promise(r=>setTimeout(r,300))
 assert.equal((await verifyHandoff(lost,opts)).state,'not_found')
 assert.equal(posts,5)
 assert.equal(requests,0)
})
test('memory board cannot be mixed with loopback or network destinations',async()=>{
 const tr=memoryBoard(cases)
 await assert.rejects(writeHandoff(good,cases,{base:BOARD,transport:tr,approve:()=>true}),/in-browser/)
 await assert.rejects(writeHandoff(good,cases,{base:MEMORY_BOARD,approve:()=>true}),/in-browser/)
 await assert.rejects(verifyHandoff(good,{base:MEMORY_BOARD,approve:()=>true}),/in-browser/)
 assert.ok(describeWrite(good,MEMORY_BOARD).endsWith('('+MEMORY_LABEL+')'))
 assert.ok(!describeWrite(good).includes(MEMORY_LABEL))
})
test('MCP denial before discovery and before call',async t=>{
 const seen=[]
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
 const {id,method}=JSON.parse(opts.body)
 seen.push(method)
 assert.equal(opts.credentials,'omit')
 return Response.json({jsonrpc:'2.0',id,result:id===1?{protocolVersion:'2025-06-18',capabilities:{tools:{}}}:{tools:[{name:'get_runbook'}]}})
 })
 await assert.rejects(lookupBook('RB-17',()=>false),/declined/)
 assert.equal(seen.length,0)
 await assert.rejects(lookupBook('RB-17',msg=>!msg.includes('tools/call')),/declined/)
 assert.deepEqual(seen,['initialize','notifications/initialized','tools/list'])
})

import {compose,execution} from './runtime.mjs'
import review from './review.network.json' with {type:'json'}
test('schema order is immaterial; execution and ambiguous references fail closed',()=>{
 const n=structuredClone(net)
 const p=n.tools[0].function.parameters
 n.tools[0].function.parameters={required:p.required,type:p.type,properties:p.properties}
 assert.equal(validate(n,entry).size,3)
 n.tools[0].tools.push('analyst')
 assert.throws(()=>validate(n,entry))
 n.tools[0].tools.pop()
 n.tools[0].function.parameters.properties.input.type='number'
 assert.throws(()=>validate(n,entry))
})
test('published links, CORS, actual second origin and caller result path',async t=>{
 const site=await startAll({app:0,peer:0,fixture:0})
 t.after(site.close)
 const app='http://127.0.0.1:'+site.ports.app
 const policy=await (await fetch(app+'/agent-manifest.json')).json()
 const links=await (await fetch(app+'/links.json')).json()
 const ref=links.networks.relay.review
 const approvals=[],trace=[]
 const peer=await compose(ref,policy,m=>{approvals.push(m);return true})
 assert.equal(peer.front,'reviewer')
 assert.equal(approvals.length,2)
 const response=await fetch(new URL('review.network.json',ref))
 assert.equal(response.headers.get('access-control-allow-origin'),'*')
 assert.match(response.headers.get('content-type'),/application\/json/)
 await run(graph,c0,'handoff',null,name=>trace.push(name),[],{peer})
 assert.deepEqual(trace,['analyst','guide','review/reviewer','coordinator'])
})
test('denied origin, denial after discovery, URL substitution, cycles and call limits',async t=>{
 const ref=PEER+'/review'
 let requests=0,doc=structuredClone(manifest),data=structuredClone(review)
 t.mock.method(globalThis,'fetch',async url=>{
 requests++
 return Response.json(url.pathname.endsWith('agent-manifest.json')?doc:data)
 })
 const yes=()=>true
 await assert.rejects(compose(ref,{...manifest,peer_policy:{mode:'closed',deny_origins:[PEER]}},yes),/Blocked/)
 await assert.rejects(compose(ref,manifest,()=>false),/declined/)
 await assert.rejects(compose(ref,manifest,yes,execution(90000,0)),/limit/)
 assert.equal(requests,0)
 await assert.rejects(compose(ref,manifest,()=>requests===0),/declined/)
 assert.equal(requests,1)
 doc.networks[1].hocon='https://blocked.invalid/net.json'
 await assert.rejects(compose(ref,manifest,yes),/Blocked/)
 assert.equal(requests,2)
 doc=manifest
 data.tools[0].tools=[ref]
 await assert.rejects(compose(ref,manifest,yes),/cycle/)
 await assert.rejects(compose(PEER+'/absent',manifest,yes),/exact/)
 await assert.rejects(compose(ref,manifest,yes,execution(),['a','b','c']),/depth/)
})
test('caller router isolation, no private context at peer, caller receives delegated model text',async t=>{
 const doc=structuredClone(manifest)
 doc.llm_router.base_url='https://other.invalid'
 doc.networks[1].hocon=PEER+'/data/peer.json'
 const bodies=[]
 t.mock.method(globalThis,'fetch',async (url,o)=>{
 if(String(url).startsWith(PEER+'/')){
 assert.equal(o.headers,undefined);assert.equal(o.body,undefined);assert.equal(o.credentials,'omit')
 assert.equal(o.redirect,'error');assert.equal(o.referrerPolicy,'no-referrer')
 if(url.pathname==='/agents/agent-manifest.json')return Response.json(doc)
 assert.equal(url.pathname,'/data/peer.json')
 return Response.json(review)
 }
 assert.equal(url,'https://router.invalid/v1/chat/completions')
 const body=JSON.parse(o.body)
 bodies.push(body)
 assert.equal(body.model,'exercise')
 const delta=body.tool_choice?{tool_calls:[{index:0,id:'one',function:{name:'read_case',arguments:JSON.stringify({id:c0.id})}}]}:{content:'reply '+bodies.length}
 return new Response(stream([delta]))
 })
 const peer=await compose(PEER+'/agents/review',manifest,()=>true)
 const output=await run(graph,c0,'private question',{base:'https://router.invalid/v1',model:'exercise',key:'synthetic'},()=>{},[{question:'prior turn'}],{peer,approve:()=>true})
 assert.equal(output,'reply 5')
 assert.doesNotMatch(JSON.stringify(bodies[3]),/private question|prior turn|read_case|post_handoff/)
 assert.match(JSON.stringify(bodies[4]),/reply 4/)
})
test('one execution deadline prevents further calls after slow consent',async t=>{
 let calls=0
 t.mock.method(globalThis,'fetch',()=>{calls++})
 const budget=execution(5)
 await new Promise(resolve=>setTimeout(resolve,15))
 await assert.rejects(run(graph,c0,'handoff',null,()=>{},[],{budget}),/timeout|deadline/i)
 await assert.rejects(lookupBook('RB-17',()=>true,FIXTURE,budget),/timeout|deadline/i)
 assert.equal(calls,0)
})
test('MCP session is scoped to one run; paginated discovery and SSE are consented',async t=>{
 const approvals=[]
 t.mock.method(globalThis,'fetch',async(url,o)=>{
 const {id,method,params}=JSON.parse(o.body)
 assert.equal(o.headers.Authorization,undefined)
 if(id===1){
 assert.equal(o.headers['Mcp-Session-Id'],undefined)
 return Response.json({jsonrpc:'2.0',id,result:{protocolVersion:'2025-06-18',capabilities:{tools:{}}}},{headers:{'Mcp-Session-Id':'fixture-only'}})
 }
 assert.equal(o.headers['Mcp-Session-Id'],'fixture-only')
 if(!id)return new Response(null,{status:202})
 if(id===2)return Response.json({jsonrpc:'2.0',id,result:{tools:[],nextCursor:'page-two'}})
 if(method==='tools/list'){
 assert.equal(params.cursor,'page-two')
 return Response.json({jsonrpc:'2.0',id,result:{tools:[{name:'get_runbook'}]}})
 }
 const result={content:[{type:'text',text:JSON.stringify({book:c0.book,steps:c0.steps})}]}
 return new Response('data: {"method":"notifications/progress"}\r\n\r\ndata: '+JSON.stringify({jsonrpc:'2.0',id,result})+'\r\n\r\n',{headers:{'Content-Type':'text/event-stream'}})
 })
 assert.deepEqual(await lookupBook(c0.book,m=>{approvals.push(m);return true}),c0.steps)
 assert.equal(approvals.length,5)
 assert.match(approvals.at(-1),/get_runbook/)
})
test('coordinator may propose text only, cannot smuggle a destination or write',async t=>{
 const proposal={summary:'Synthetic review pending.'}
 const urls=[]
 t.mock.method(globalThis,'fetch',async(url,o)=>{
 urls.push(String(url))
 const b=JSON.parse(o.body)
 const fn=b.tools?.[0].function
 const delta=fn?{tool_calls:[{index:0,id:'proposal',function:{name:fn.name,arguments:JSON.stringify(fn.name==='read_case'?{id:c0.id}:proposal)}}]}:{content:'sample'}
 return new Response(stream([delta]))
 })
 const ask=()=>run(graph,c0,'handoff',{model:'example',key:'synthetic',base:'https://router.invalid/v1'},()=>{},[],{approve:()=>true})
 assert.equal(await ask(),proposal.summary)
 proposal.destination='other'
 await assert.rejects(ask(),/Invalid handoff/)
 assert.equal(urls.length,8)
 assert.ok(urls.every(url=>url==='https://router.invalid/v1/chat/completions'))
})
test('implicit consent and truncated completions cannot count as success',async t=>{
 t.mock.method(globalThis,'fetch',()=>assert.fail('No request allowed'))
 assert.equal((await writeHandoff(good,cases,{approve:()=>undefined})).state,'not_sent')
 const body=new Response('data: {"choices":[{"finish_reason":"length"}]}\n\ndata: [DONE]\n\n').body
 await assert.rejects(decode(body,()=>{}),/Incomplete/)
})

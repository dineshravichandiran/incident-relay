// Data-only graph profile. No downloaded code or dynamic imports.
const label=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const validName=n=>typeof n==='string'&&label.test(n)&&!Object.hasOwn(Object.prototype,n)
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join('|')===keys.split(' ').sort().join('|')
const text=v=>typeof v==='string'&&v.trim().length>0
function parameterSchema(p){
 return exact(p,'type properties required')&&p.type==='object'&&exact(p.properties,'input')&&
 exact(p.properties.input,'type')&&p.properties.input.type==='string'&&Array.isArray(p.required)&&p.required.length===1&&p.required[0]==='input'
}
export function validate(net,entry){
 const agents=net?.tools,meta=net?.metadata
 if(!exact(net,'metadata tools')||!Array.isArray(agents)||!agents.length||agents.length>12||
 !validName(entry?.name)||!validName(entry.front_man)||!text(meta?.description)||
 meta.name!==entry.name||meta.front_man!==entry.front_man||JSON.stringify(net).length>24000)throw Error('Unsupported network')
 const graph=new Map()
 for(const a of agents){
 if(!exact(a,'name function instructions tools')||!validName(a.name)||graph.has(a.name)||!text(a.instructions)||
 !exact(a.function,'description parameters')||!text(a.function.description)||!parameterSchema(a.function.parameters)||
 !Array.isArray(a.tools)||a.tools.length>6||new Set(a.tools).size!==a.tools.length)throw Error('Invalid agent or schema')
 graph.set(a.name,a)
 }
 const seen=new Set()
 function walk(name,path=[]){
 if(path.includes(name))throw Error('Delegation cycle')
 if(path.length>=6)throw Error('Depth limit exceeded')
 if(!graph.has(name))throw Error('Missing agent reference')
 seen.add(name)
 for(const child of graph.get(name).tools)walk(child,[...path,name])
 }
 walk(entry.front_man)
 if(seen.size!==agents.length)throw Error('Unreachable agent')
 graph.front=entry.front_man
 graph.network=entry.name
 return graph
}

export function execution(ms=90000,maxCalls=20){
 const end=performance.now()+Math.min(ms,90000)
 const signal=AbortSignal.timeout(Math.min(ms,90000))
 let calls=Math.min(maxCalls,20)
 return {signal,check(contact=false){
 signal.throwIfAborted()
 if(performance.now()>=end)throw Error('Execution deadline exceeded')
 if(contact&&--calls<0)throw Error('Remote call limit exceeded')
 }}
}
function permitted(url,policy){
 const dev=url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port
 if((url.protocol!=='https:'&&!dev)||url.username||url.password||url.search||url.hash||
 policy?.peer_policy?.mode!=='closed'||!Array.isArray(policy.allowed_peers)||!policy.allowed_peers.includes(url.origin)||
 !Array.isArray(policy.peer_policy.deny_origins)||policy.peer_policy.deny_origins.includes(url.origin))throw Error('Blocked peer origin '+url.origin)
}
export async function readJSON(response,limit=65536){
 if(!response.ok||!response.body)throw Error('Artifact unavailable')
 let value=''
 for await(const part of response.body.pipeThrough(new TextDecoderStream())){
 value+=part
 if(value.length>limit)throw Error('Artifact size limit exceeded')
 }
 return JSON.parse(value)
}
// The caller owns the origin list, limits and adapter. Never merge a peer manifest into them.
export async function compose(reference,policy,approve,budget=execution(),ancestry=[],cache=new Map()){
 const address=new URL(reference)
 permitted(address,policy)
 const name=address.pathname.split('/').pop()
 if(!validName(name))throw Error('Missing exact network name')
 if(ancestry.includes(address.href))throw Error('Composition cycle')
 if(ancestry.length>=3)throw Error('Composition depth limit exceeded')
 if(cache.has(address.href))return cache.get(address.href)
 const base=new URL('.',address)
 async function get(path,purpose){
 const url=new URL(path,base)
 permitted(url,policy)
 budget.check()
 if(approve('GET '+url+' · '+purpose+' for '+name+'; public data only.')!==true)throw Error('Peer contact declined')
 budget.check(true)
 const r=await fetch(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.any([budget.signal,AbortSignal.timeout(8000)])})
 const data=await readJSON(r)
 budget.check()
 return data
 }
 const manifest=await get('agent-manifest.json','discover network')
 const entries=manifest.networks?.filter(n=>n.name===name)
 if(entries?.length!==1||!text(entries[0].hocon)||entries[0].coded_tools||manifest.coded_tools)throw Error('Missing exact network or unsupported executable')
 const entry=entries[0],net=await get(entry.hocon,'read network instructions')
 const remote=[]
 // Extract declared network edges before validating internal references.
 if(!Array.isArray(net.tools)||net.tools.length>12)throw Error('Invalid network')
 for(const a of net.tools){
 if(!Array.isArray(a.tools))throw Error('Invalid tools')
 a.tools=a.tools.filter(ref=>{
 if(typeof ref!=='string'||!/^https?:\/\//.test(ref))return true
 remote.push([a.name,ref])
 return false
 })
 }
 const graph=validate(net,entry)
 if(remote.length>3)throw Error('Composition edge limit exceeded')
 graph.delegates=new Map()
 graph.identity=address.href
 for(const [parent,ref] of remote){
 const child=await compose(ref,policy,approve,budget,[...ancestry,address.href],cache)
 const children=graph.delegates.get(parent)||[]
 children.push(child)
 graph.delegates.set(parent,children)
 }
 cache.set(address.href,graph)
 return graph
}

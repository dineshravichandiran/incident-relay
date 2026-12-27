// Loopback-only servers for the app, the peer artifacts and the synthetic fixture.
// Ports default to 8740/8741/8742 and can be changed with RELAY_APP_PORT,
// RELAY_PEER_PORT and RELAY_FIXTURE_PORT. If any port cannot be bound, every
// server already started is closed and startup fails. No existing listener is contacted.
import {start as startFixture} from './fixture.mjs'
import {createServer} from 'node:http'
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
export const HOST='127.0.0.1'
export const DEFAULT_PORTS=Object.freeze({app:8740,peer:8741,fixture:8742})
export const PORT_ENV=Object.freeze({app:'RELAY_APP_PORT',peer:'RELAY_PEER_PORT',fixture:'RELAY_FIXTURE_PORT'})
export const origin=port=>'http://'+HOST+':'+port

export function parsePorts(env={}){
 const ports={}
 for(const [role,name] of Object.entries(PORT_ENV)){
 const raw=env[name]
 if(raw===undefined||raw===''){ports[role]=DEFAULT_PORTS[role];continue}
 if(!/^[0-9]{1,5}$/.test(raw))throw Error(name+' must be a decimal port number')
 const n=Number(raw)
 if(n<1024||n>65535)throw Error(name+' must be between 1024 and 65535')
 ports[role]=n
 }
 if(new Set(Object.values(ports)).size!==3)throw Error('App, peer and fixture ports must differ')
 return ports
}

export const marker=bound=>'<meta name="relay-mode" content="loopback" data-peer="'+origin(bound.peer)+'" data-fixture="'+origin(bound.fixture)+'">'
const appFiles=['index.html','app.js','runtime.mjs','composition.mjs','style.css','cases.json']
const pubFiles=['agent-manifest.json','relay.network.json','review.network.json','links.json']
function staticServer(role,bound){
 return createServer(async(req,res)=>{
 const file=req.url==='/'?'index.html':req.url.slice(1)
 // The app learns the actual peer and fixture origins from the server that bound them.
 if(role==='app'&&file==='config.json'){
 res.setHeader('Content-Type','application/json')
 return res.end(JSON.stringify({peer:origin(bound.peer),fixture:origin(bound.fixture)}))
 }
 const pub=pubFiles.includes(file)
 if(!pub&&(role==='peer'||!appFiles.includes(file)))return res.writeHead(404).end()
 if(pub)res.setHeader('Access-Control-Allow-Origin','*')
 res.setHeader('Content-Type',({'html':'text/html','css':'text/css','json':'application/json'})[file.split('.').pop()]||'text/javascript')
 try{
 const body=await readFile(new URL(file,import.meta.url))
 if(file==='agent-manifest.json'||file==='links.json'){
 const doc=JSON.parse(body)
 const peer=origin(bound.peer)
 if(file==='links.json')doc.networks.relay.review=peer+'/review'
 else doc.allowed_peers=doc.allowed_peers.map(value=>value===origin(DEFAULT_PORTS.peer)?peer:value)
 return res.end(JSON.stringify(doc))
 }
 // Explicit local opt-in: only the app server marks the page for loopback mode.
 // The browser also requires the page origin itself to be exact loopback.
 if(role==='app'&&file==='index.html')return res.end(String(body).replace('<meta charset="utf-8">','<meta charset="utf-8">'+marker(bound)))
 res.end(body)
 }catch{res.writeHead(500).end()}
 })
}
function listen(server,port){
 return new Promise((resolve,reject)=>{
 server.once('error',reject)
 server.listen(port,HOST,()=>{server.off('error',reject);resolve(server)})
 })
}
const closeOne=s=>new Promise(r=>{s.closeAllConnections?.();s.close(()=>r())})

// Port 0 (ephemeral) is accepted here for tests; parsePorts does not allow it from the environment.
export async function startAll(ports=DEFAULT_PORTS,{slowMs}={}){
 const servers=[],bound={}
 try{
 for(const role of ['app','peer']){
 servers.push(await listen(staticServer(role,bound),ports[role]))
 bound[role]=servers.at(-1).address().port
 }
 servers.push(await startFixture({port:ports.fixture,origin:origin(bound.app),...(slowMs?{slowMs}:{})}))
 bound.fixture=servers.at(-1).address().port
 }catch(e){
 await Promise.all(servers.map(closeOne))
 throw Error('Could not bind '+HOST+' ports app '+ports.app+', peer '+ports.peer+', fixture '+ports.fixture+' ('+(e.code||e.message)+'). Nothing was started.')
 }
 return {ports:bound,close:()=>Promise.all(servers.map(closeOne))}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
 const {ports}=await startAll(parsePorts(process.env))
 console.log('app     '+origin(ports.app)+'/')
 console.log('peer    '+origin(ports.peer))
 console.log('fixture '+origin(ports.fixture)+' (MCP and simulated board)')
 }catch(e){console.error(e.message);process.exit(1)}
}

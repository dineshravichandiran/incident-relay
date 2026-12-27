// Synthetic loopback fixture: MCP runbook reads and a simulated handoff board.
// It always binds to 127.0.0.1 and keeps board entries in memory only.
import {createServer} from 'node:http'
import cases from './cases.json' with {type:'json'}
const tool={name:'get_runbook',description:'Read an invented exercise runbook',inputSchema:{type:'object',properties:{book:{type:'string'}},required:['book'],additionalProperties:false}}
const HOST='127.0.0.1'
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function readBody(req){
 let body=''
 for await(const part of req){body+=part;if(body.length>4096)throw Error('Body too large')}
 return JSON.parse(body)
}
const fields=['key','incident','team','summary']
export function start({port=8742,origin='http://127.0.0.1:8740',slowMs=8000}={}){
 const board=new Map()
 const server=createServer(async(req,res)=>{
 const url=new URL(req.url,'http://'+HOST)
 if(req.headers.origin!==origin||url.search)return res.writeHead(403).end()
 res.setHeader('Access-Control-Allow-Origin',origin)
 res.setHeader('Access-Control-Allow-Headers','Content-Type, MCP-Protocol-Version, X-Simulate')
 res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS')
 if(req.method==='OPTIONS')return res.writeHead(204).end()
 try{
 if(url.pathname==='/mcp'){
 if(req.method!=='POST')return res.writeHead(405).end()
 const {id,method,params}=await readBody(req)
 let result
 if(method==='initialize')result={protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'exercise',version:'1'}}
 else if(method==='notifications/initialized')return res.writeHead(202).end()
 else if(method==='tools/list')result={tools:[tool]}
 else if(method==='tools/call'&&params.name===tool.name){
 const c=cases.find(c=>c.book===params.arguments.book)
 if(!c)throw Error()
 result={content:[{type:'text',text:JSON.stringify({book:c.book,steps:c.steps})}]}
 }else throw Error()
 return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id,result}))
 }
 if(url.pathname==='/board/entries'&&req.method==='POST'){
 const entry=await readBody(req)
 if(!entry||Object.keys(entry).sort().join()!==fields.slice().sort().join()||!cases.some(c=>c.id===entry.incident&&c.team===entry.team))return res.writeHead(422).end()
 const mode=req.headers['x-simulate']
 // drop: the request is lost before commit. slow-ack: commit, then acknowledge late.
 if(mode==='drop'){await sleep(slowMs);return res.destroy()}
 const prior=board.get(entry.key)
 if(prior&&JSON.stringify(prior)!==JSON.stringify(entry))return res.writeHead(409).end()
 board.set(entry.key,entry)
 if(mode==='slow-ack')await sleep(slowMs)
 return res.writeHead(202,{'Content-Type':'application/json'}).end(JSON.stringify({accepted:true,key:entry.key}))
 }
 const m=url.pathname.match(/^\/board\/entries\/([A-Za-z0-9-]{8,64})$/)
 if(m&&req.method==='GET'){
 const entry=board.get(m[1])
 if(!entry)return res.writeHead(404).end()
 return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(entry))
 }
 res.writeHead(404).end()
 }catch{if(!res.headersSent)res.writeHead(400).end()}
 })
 // Reject on bind errors (for example EADDRINUSE) so callers can fail closed.
 return new Promise((resolve,reject)=>{
 server.once('error',reject)
 server.listen(port,HOST,()=>{server.off('error',reject);resolve(server)})
 })
}

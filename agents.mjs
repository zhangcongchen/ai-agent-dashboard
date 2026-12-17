import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,stat} from 'node:fs/promises'
import {homedir} from 'node:os'
const run=promisify(execFile),home=homedir(),base=home+'/Library/Caches/com.meta.endo/HatchEmbedDurableCache/'
const stamp=()=>Date.now()
async function rows(path,query){
 let stdout
 try{({stdout}=await run('/usr/bin/sqlite3',['-readonly','-json',home+path,query],{timeout:7000}))}
 catch(e){
 if(await stat(home+path+'-wal').catch(()=>null))throw e
 ;({stdout}=await run('/usr/bin/sqlite3',['-json','file:'+home+path+'?immutable=1',query],{timeout:7000}))
 }
 return JSON.parse(stdout||'[]')
}
export async function gem(){
 let list=await rows('/.gemini/antigravity/conversation_summaries.db',`select status,not_fully_idle n,killed k,last_modified_time t from conversation_summaries where nesting_depth=0 order by last_modified_time desc limit 60`)
 return list.map(r=>({state:r.k?'interrupted':r.status==='CASCADE_RUN_STATUS_IDLE'&&!r.n?'idle':r.status==='CASCADE_RUN_STATUS_RUNNING'&&stamp()-Date.parse(r.t)<120000?'running':'unknown'}))
}
export async function muse(){
 const file=base+'chat-main-transcript.json'
 if((await stat(file)).size>12000000)throw Error()
 const a=JSON.parse(await readFile(file,'utf8')),m=a.messagesById[a.messageIds.at(-1)]
 const time=Number(m?.analytics?.serverCompletedAtMs)
 if(m?.role!=='assistant')return []
 if(m.isTextStreaming&&stamp()-a.cachedAtMs<30000)return [{name:'主聊天 · 正在输出',state:'running'}]
 if(!m.isTextStreaming&&time>0&&time<=stamp())return [{name:'主聊天 · 上次回复 '+new Date(time).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}),state:'reply'}]
 return []
}
import {begin,quota,hints} from './quota.mjs'
let tasks={},checked=0
export function start(){
 async function poll(){
 const [g,m]=await Promise.allSettled([gem(),muse()])
 tasks={g:g.value,m:m.value};checked=stamp()
 setTimeout(poll,5000).unref()
 }
 poll();begin()
}
export function snapshot(){return {quota,hints,tasks:stamp()-checked<20000?tasks:{},checked}}

import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFile,writeFile,rename} from 'node:fs/promises'
import {homedir} from 'node:os'
import {fileURLToPath} from 'node:url'
const home=homedir(),run=promisify(execFile)
const local=p=>fileURLToPath(new URL('./data/'+p,import.meta.url))
export function parse(raw){
 let group=false, rows=new Map()
 const text=raw.replace(/\x1b\[[0-9;]*m/g,'').replace(/\r/g,'\n')
 const explicit=/gemini/i.test(text)
 for(const line of text.split('\n')){
  if(/claude|\bgpt|other models/i.test(line)){group=false;continue}
  if(/gemini/i.test(line))group=true
  if(explicit&&!group)continue
  const m=line.match(/(\d+(?:\.\d+)?)\s*%/)
  if(!m||+m[1]>100)continue
  const key=/week(?:ly)?|7[- ]?days?|\b7d\b|每周/i.test(line)?'每周':/five[- ]?hours?|\b5[- ]?h(?:ou)?r?s?\b|5\s*小时/i.test(line)?'5 小时':null
  if(!key||rows.has(key))continue
  const value=/\bused\b|已使用/i.test(line)?100-Number(m[1]):Number(m[1])
  const rest=line.slice(m.index+m[0].length)
  const reset=rest.match(/\d{4}-\d\d-\d\d[ T]\d\d:\d\d|(?:\d+\s*(?:days?|hours?|minutes?|[dhms])[, ]*)+/i)?.[0]||''
  rows.set(key,{label:key,value,reset:reset?'重置 '+reset.trim():''})
 }
 return ['5 小时','每周'].map(k=>rows.get(k)).filter(Boolean)
}
export function museQuota(text){
 const r=text.match(/周限额重置时间\s*[：:]?\s*(\d+月\d+日)/),w=text.split('额外的使用额度')[0].match(/已使用\s*(\d+(?:\.\d+)?)\s*%/),x=text.match(/剩余\s*([\d.,]+)\s*([亿万]?)\s*个?词元/)
 if(!w||!r||+w[1]>100)return null
 return {items:[{label:'每周',value:100-Number(w[1]),reset:r[1]+'重置'}],extra:x?x[1]+x[2]:undefined}
}
export const quota={}
export const hints={g:'正在查询 Gemini…',m:'请导入 Muse 使用情况截图'}
async function save(k,data){
 if(!data?.items?.length||data.at<=(quota[k]?.at||0))return
 quota[k]=data
 const file=local('quota-'+k+'.json')
 await writeFile(file+'.tmp',JSON.stringify(data),{mode:0o600})
 await rename(file+'.tmp',file)
}
export async function begin(){
 for(const k of ['g','m'])try{const a=JSON.parse(await readFile(local('quota-'+k+'.json'),'utf8'));if(a.items?.length&&a.at<=Date.now())quota[k]=a}catch{}
 hints.g='打开 Gemini 模型用量页';hints.m='打开 Muse 通用设置';await visible()
 setInterval(visible,7000).unref()
}
export function gemView(s){
 const items=[]
 for(const [label,re] of [['5 小时',/Five Hour Limit Remaining([^%]{0,240}?)\b(\d+(?:\.\d+)?)%/i],['每周',/Weekly Limit Remaining([^%]{0,240}?)\b(\d+(?:\.\d+)?)%/i]]){
  const m=s.match(re)
  if(m&&+m[2]<=100)items.push({label,value:+m[2],reset:m[1].match(/refresh in ([\d ,a-z]+)/i)?.[1]?.trim()||''})
 }
 return items.length?{items}:null
}
async function visible(){
 try{
 const file=JSON.parse(await readFile(local('view-quota.json'),'utf8'))
 for(const k of ['g','m']){
 const raw=file[k]
 if(!raw||raw.at>Date.now()||raw.at<=(quota[k]?.at||0))continue
 const parsed=k==='m'?museQuota(raw.text):gemView(raw.text)
 if(parsed)await save(k,{...parsed,at:raw.at,via:raw.source==='screen'?'截图导入':'设置页快照'})
 }
 }catch{}
}
